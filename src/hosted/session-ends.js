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
//   active   replaced here         startSession / signIn: the cookie this        none: the new session's
//                                  browser already had (any account) ends        signed_in says it
//   active   evicted by the cap    tailnet-routes.js signIn: past the newest     session_ended {reason: 'replaced'}
//                                  TAILNET_DEVICE_SESSIONS per device and ip,    one per session
//                                  or TAILNET_SESSIONS per login (least
//                                  recently used first)
//   active   signed out here       POST /auth/logout                             signed_out
//   active   signed out elsewhere  DELETE /auth/sessions/:id, revoke-others,     session_revoked, sessions_revoked,
//                                  passkey removed, recovery sign-in, unlink     passkey_removed, signed_in, tailnet_unlinked
//                                                                                (their detail.ended lists the sessions)
//   active   expired               readSession finds it past its idle or         session_ended {reason: 'expired'}
//                                  maximum age (a row nobody presents again
//                                  is never read, and so never logged)
//   active   operator-ended        operator-access.js setPasskeys off,           session_ended {reason: 'operator'}
//                                  relinkMember, unlinkMember;                   one per session
//                                  operator.js removePasskeyOf
//
// Every end deletes the row. A cookie is a random token whose hash was the
// row's key, and tokens are never issued twice, so an ended cookie can never
// match a session again: nothing revives it. What is left is the event's
// `ended` list: a hash of the row's hash (endTag), never the token or the row
// key itself. GET /auth/me looks the cookie up there (endedReason), tells the
// sign-in page why in one line, and clears the cookie.

import { sha256 } from '../shared/account-tokens.js'
import { prepareSql } from '../shared/sqlite.js'
import { auditAccount } from './tenancy.js'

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

// How far back (in audit_log ids) a stale cookie is looked up. Bounds the
// lookup to an index range whatever the log's size; a cookie older than that
// is told only that it ended.
const LOOKBACK_IDS = 100_000

export const endTag = (tokenHash) => sha256(`ended:${tokenHash}`).slice(0, 32)

// The rows (token_hash, user_id, user_agent, via, tailnet_login) a DELETE is about to end.
export function rowsOf(db, where, params) {
  return prepareSql(db, `SELECT token_hash, id, user_id, user_agent, ip, via, tailnet_login FROM sessions WHERE ${where}`).all(params)
}

export function deleteRows(db, rows) {
  const del = prepareSql(db, 'DELETE FROM sessions WHERE token_hash = :hash')
  for (const row of rows) del.run({ hash: row.token_hash })
}

// Server-side ends (cap, expiry, operator): one account event per session,
// on the account it belonged to.
export function recordEnded(db, rows, reason, { at, ip = null, extra = {} }) {
  if (!END_REASONS.includes(reason)) throw new Error(`unknown session end: ${reason}`)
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
        ended: [endTag(row.token_hash)],
      },
    })
}

// The `ended` list for an event that ends sessions as part of something else (rows or their token hashes).
export const endedTags = (items) => (items || []).map((item) => endTag(typeof item === 'string' ? item : item.token_hash))

// Why the session behind these candidate hashes ended: { reason, at } or null
// (never a session here, or too long ago). `hashes`: every hash the cookie's
// token could have been stored under (src/hosted/auth.js tokenHashes).
export function endedReason(db, hashes) {
  const tags = [...new Set(hashes.filter(Boolean).map(endTag))].slice(0, 3)
  if (!tags.length) return null
  while (tags.length < 3) tags.push(tags[0])
  const top = prepareSql(db, 'SELECT COALESCE(MAX(id), 0) AS n FROM audit_log').get({}).n
  const row = prepareSql(
    db,
    `SELECT a.action, a.at, json_extract(a.detail, '$.reason') AS reason FROM audit_log a, json_each(a.detail, '$.ended') e
     WHERE a.workspace_id IS NULL AND a.id > :floor AND e.value IN (:a, :b, :c) ORDER BY a.id DESC LIMIT 1`,
  ).get({ floor: Math.max(0, top - LOOKBACK_IDS), a: tags[0], b: tags[1], c: tags[2] })
  if (!row) return null
  const reason = row.action === 'session_ended' ? row.reason : REASON_OF_ACTION[row.action]
  return { reason: END_REASONS.includes(reason) ? reason : 'elsewhere', at: row.at }
}

// An account event's detail as the account's owner sees it: the lookup
// tags stay on the server, the count of sessions ended does not.
export function publicDetail(detail) {
  if (!detail || !Array.isArray(detail.ended)) return detail
  const { ended, ...rest } = detail
  return { ...rest, sessionsEnded: ended.length }
}

// The operator's command line ends sessions (operator-access.js, operator.js): deleted, and each in its
// account's activity as the operator's doing. Returns how many ended.
export function endSessionsAsOperator(db, where, params, at) {
  const rows = rowsOf(db, where, params)
  deleteRows(db, rows)
  recordEnded(db, rows, 'operator', { at, extra: { by: 'operator' } })
  return rows.length
}
