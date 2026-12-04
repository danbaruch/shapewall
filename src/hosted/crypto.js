// Random tokens, hashes and signed URLs for the hosted server. Every secret
// that reaches a client (session, invite, API token, recovery code) is stored
// only as its SHA-256; secrets are 32 random bytes (recovery codes 16), so a
// plain hash is enough (nothing to brute-force, unlike a password).

import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

import { randomToken, sha256 } from '../shared/account-tokens.js'
export * from '../shared/account-tokens.js'

const scryptAsync = promisify(scrypt)
const SCRYPT = { N: 16384, r: 8, p: 1 }

export { ID_PATTERNS } from '../remote/ids.js'

// API tokens: swp_ + 43 base64url characters (32 bytes).
export const API_TOKEN_RE = /^swp_[A-Za-z0-9_-]{43}$/
export function newApiToken() {
  const token = `swp_${randomToken(32)}`
  return { token, hash: sha256(token), prefix: token.slice(0, 12) }
}

// Ids that only the hosted server makes (the clients in src/remote never see them).
export const SHARE_ID_RE = /^sh_[a-f0-9]{24}$/
export const SESSION_ID_RE = /^se_[a-f0-9]{24}$/

// Share link passcodes are short and chosen by people, so unlike the random
// secrets above they get a salted, slow hash (scrypt). The link's own 32-byte
// token is still required; the passcode is a second thing to know.
// Off the event loop (scrypt runs in the libuv pool).
export async function hashPasscode(passcode) {
  const salt = randomBytes(16)
  const hash = await scryptAsync(String(passcode), salt, 32, SCRYPT)
  return ['scrypt', salt.toString('base64url'), hash.toString('base64url')].join('$')
}
export async function checkPasscode(passcode, stored) {
  const [kind, salt, hash] = String(stored || '').split('$')
  if (kind !== 'scrypt' || !salt || !hash) return false
  const actual = await scryptAsync(String(passcode), Buffer.from(salt, 'base64url'), 32, SCRYPT)
  return safeEqual(actual.toString('base64url'), hash)
}

export function safeEqual(a, b) {
  const left = Buffer.from(String(a))
  const right = Buffer.from(String(b))
  return left.length === right.length && timingSafeEqual(left, right)
}

// Signed, short-lived URLs for captured files (the usercontent path).
export function signPath(secret, value) {
  return createHmac('sha256', secret).update(value).digest('base64url')
}

// A usercontent URL's signature: over its parts as one JSON array, so no
// part can run into the next (ids and file names have no slash, but the
// share part is optional).
export function signUsercontent(secret, parts) {
  return signPath(secret, JSON.stringify(parts.map((part) => String(part ?? ''))))
}

const SECRET_KEY_INFO = 'shapewall-hosted-secrets-v1'
function deriveSecretKey(secret) {
  return Buffer.from(hkdfSync('sha256', Buffer.from(String(secret)), '', SECRET_KEY_INFO, 32))
}

// Authenticated encryption (AES-256-GCM) for operator/project/user secrets
// stored in SQLite (notification webhooks, bot tokens, SMTP passwords).
export function encryptSecret(secret, plaintext) {
  const key = deriveSecretKey(secret)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return JSON.stringify({ v: 1, iv: iv.toString('base64url'), ct: ct.toString('base64url'), tag: tag.toString('base64url') })
}

export function decryptSecret(secret, sealed) {
  if (!sealed) return null
  const parsed = JSON.parse(sealed)
  if (parsed?.v !== 1 || typeof parsed.iv !== 'string' || typeof parsed.ct !== 'string' || typeof parsed.tag !== 'string') {
    throw new Error('Invalid encrypted secret payload.')
  }
  const iv = Buffer.from(parsed.iv, 'base64url')
  const tag = Buffer.from(parsed.tag, 'base64url')
  if (iv.length !== 12 || tag.length !== 16) throw new Error('Invalid encrypted secret payload.')
  const key = deriveSecretKey(secret)
  const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(Buffer.from(parsed.ct, 'base64url')), decipher.final()]).toString('utf8')
}
