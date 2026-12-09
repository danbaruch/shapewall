// How a hosted account session ends, what the account's own activity log
// says about it, and how the browser that held it learns why.
//
// The lifecycle of one row in `sessions` (every writer is listed; nothing
// else creates or deletes a session row):
//
//   from     to                    where                                        account event (once)
//   -        active                auth-routes.js startSession (passkey,        signed_in / account_created
//                                  recovery), tailnet-routes.js signIn
//   active   active (slid)         accounts/auth.js readSession, once an hour    none
//   active   replaced here         startSession / signIn: the cookie this        same account: none (its new
//                                  browser already had ends                      signed_in says it); another
//                                                                                account (tailnet signIn):
//                                                                                session_ended {reason: 'replaced'}
//                                                                                on that account
//   active   evicted by the cap    tailnet-routes.js signIn: past the newest     session_ended {reason: 'replaced'}
//                                  TAILNET_DEVICE_SESSIONS per device and ip,    one per session
//                                  or TAILNET_SESSIONS per login (least
//                                  recently used first; never the session
//                                  that sign-in just made)
//   active   signed out here       POST /auth/logout                             signed_out
//   active   signed out elsewhere  DELETE /auth/sessions/:id, revoke-others,     session_revoked, sessions_revoked,
//                                  passkey removed, recovery sign-in, unlink     passkey_removed, signed_in, tailnet_unlinked
//                                                                                (detail.sessionsEnded counts them)
//   active   expired               readSession finds it past its idle or         session_ended {reason: 'expired'}
//                                  maximum age (a row nobody presents again
//                                  is never read, and so never logged)
//   active   operator-ended        operator-access.js setPasskeys off,           session_ended {reason: 'operator'}
//                                  relinkMember, unlinkMember;                   one per session
//                                  operator.js removePasskeyOf
//
// Every end deletes the row. A cookie is a random token whose hash was the
// row's key, and tokens are never issued twice, so an ended cookie can never
// match a session again: nothing revives it. What is left is one row in
// `ended_sessions` (migration 30): a hash of the row's hash (endTag, never the
// token or the row key itself), why, and when, kept ENDED_KEEP_DAYS. An
// anonymous GET /auth/me whose cookie is no live session looks it up there by
// key (endedReason: a few primary-key reads, never the audit log), tells the
// sign-in page why in one line, and clears the cookie, found or not. A cookie
// that is still a live session row (one this request may not use: a tailnet
// session seen without its identity, say) is left alone.
//
// Every writer of `ended_sessions` is in this file (rememberEnded). It runs in
// the caller's transaction when there is one (tailnet-routes.js signIn holds
// one around its whole sequence).

import { sha256 } from '../shared/account-tokens.js'
import { prepareSql } from '../shared/sqlite.js'
import { auditAccount } from './tenancy.js'
import { publicDetail } from './activity-core.js'

// Why a session ended, as the sign-in page and Account activity name it.
export const END_REASONS = Object.freeze(['replaced', 'expired', 'operator', 'elsewhere', 'passkey_removed', 'recovery', 'unlinked'])

// What an account event that ended other sessions means for the browser that held one.
const REASON_OF_ACTION = Object.freeze({
  session_revoked: 'elsewhere',
  sessions_revoked: 'elsewhere',
  passkey_removed: 'passkey_removed',
  signed_in: 'recovery',
  tailnet_unlinked: 'unlinked',
})

// How long a browser can still be told why its session ended. Sessions last
// at most 90 days from sign-in; a cookie that comes back later than this is
// cleared with no reason given.
export const ENDED_KEEP_DAYS = 30
const DAY_MS = 86_400_000

export const endTag = (tokenHash) => sha256(`ended:${tokenHash}`).slice(0, 32)

// The rows (token_hash, user_id, user_agent, via, tailnet_login) a DELETE is about to end.
export function rowsOf(db, where, params) {
  return prepareSql(db, `SELECT token_hash, id, user_id, user_agent, ip, via, tailnet_login FROM sessions WHERE ${where}`).all(params)
}

export function deleteRows(db, rows) {
  const del = prepareSql(db, 'DELETE FROM sessions WHERE token_hash = :hash')
  for (const row of rows) del.run({ hash: row.token_hash })
}

// Keeps why these sessions (rows, or their token hashes) ended, for their
// browsers' next visit, and sweeps what is older than ENDED_KEEP_DAYS.
// Returns how many.
export function rememberEnded(db, items, reason, at) {
  if (!END_REASONS.includes(reason)) throw new Error(`unknown session end: ${reason}`)
  const hashes = (items || []).map((item) => (typeof item === 'string' ? item : item?.token_hash)).filter(Boolean)
  if (!hashes.length) return 0
  const put = prepareSql(db, 'INSERT OR REPLACE INTO ended_sessions (tag, reason, at) VALUES (:tag, :reason, :at)')
  for (const hash of hashes) put.run({ tag: endTag(hash), reason, at })
  const cutoff = new Date(Date.parse(at) - ENDED_KEEP_DAYS * DAY_MS).toISOString()
  prepareSql(db, 'DELETE FROM ended_sessions WHERE at < :cutoff').run({ cutoff })
  return hashes.length
}

// Server-side ends (cap, expiry, operator, another account signing in on
// this browser): one account event per session, on the account it belonged to.
export function recordEnded(db, rows, reason, { at, ip = null, extra = {} }) {
  rememberEnded(db, rows, reason, at)
  for (const row of rows)
    auditAccount(db, {
      userId: row.user_id,
      action: 'session_ended',
      target: row.id || null,
      ip,
      at,
      detail: {
        reason,
        ...(row.user_agent ? { device: row.user_agent } : {}),
        ...(row.tailnet_login ? { via: 'tailnet' } : {}),
        ...extra,
      },
    })
}

// An event that ends sessions as part of something else (a revoke, a passkey
// removed, a recovery sign-in, an unlink): remembers why for each, and returns
// what to merge into that event's detail ({} when none ended).
export function noteEnded(db, action, items, at) {
  const n = rememberEnded(db, items, REASON_OF_ACTION[action] || 'elsewhere', at)
  return n ? { sessionsEnded: n } : {}
}

// What GET /auth/me does with the cookie of a browser that is not signed in.
// `hashes`: every hash the cookie's token could have been stored under
// (src/hosted/auth.js tokenHashes).
//   { live: true }              still a live session row: leave the cookie alone
//   { ended: { reason, at } }   ended here lately: say why, clear the cookie
//   { ended: null }             unknown, or ended too long ago: clear the cookie
// At most three primary-key reads on `sessions` and three on `ended_sessions`.
export function endedReason(db, hashes) {
  const list = [...new Set((hashes || []).filter(Boolean))].slice(0, 3)
  if (!list.length) return { ended: null }
  const live = prepareSql(db, 'SELECT 1 AS n FROM sessions WHERE token_hash = :hash')
  if (list.some((hash) => live.get({ hash }))) return { live: true }
  const find = prepareSql(db, 'SELECT reason, at FROM ended_sessions WHERE tag = :tag')
  for (const hash of list) {
    const row = find.get({ tag: endTag(hash) })
    if (row) return { ended: { reason: END_REASONS.includes(row.reason) ? row.reason : 'elsewhere', at: row.at } }
  }
  return { ended: null }
}

// An account event's detail as its reader sees it: activity-core.js publicDetail, shared with the workspace
// Activity and Audit log.
export { publicDetail }

// The operator's command line ends sessions (operator-access.js, operator.js):
// deleted, and each in its account's activity as the operator's doing.
// Returns how many ended.
export function endSessionsAsOperator(db, where, params, at) {
  const rows = rowsOf(db, where, params)
  deleteRows(db, rows)
  recordEnded(db, rows, 'operator', { at, extra: { by: 'operator' } })
  return rows.length
}
