import { safeHttpUrl } from '../lib/utils.js'

// Web addresses in a piece of text: [{ text }, { text, href }, ...]. A
// sentence's closing punctuation after an address is not part of it.
const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/gi
export function splitLinks(text, origin = globalThis.location?.origin) {
  const raw = String(text ?? '')
  const out = []
  let last = 0
  for (const match of raw.matchAll(URL_RE)) {
    let url = match[0]
    while (/[.,;:!?)\]}'"]$/.test(url)) {
      // Keep a closing bracket that closes one opened inside the address.
      if (url.endsWith(')') && (url.match(/\(/g) || []).length >= (url.match(/\)/g) || []).length) break
      url = url.slice(0, -1)
    }
    const href = safeHttpUrl(url)
    if (!href) continue
    const parsed = new URL(href)
    if (parsed.username || parsed.password) continue
    const prefix = raw.slice(last, match.index)
    const end = match.index + url.length
    // Shorten Markdown links to this board only. Never hide another host.
    const label = parsed.origin === origin && raw[end] === ')' && /\[([^[\]\n]{1,80})\]\($/.exec(prefix)
    const before = label ? prefix.slice(0, label.index) : prefix
    if (before) out.push({ text: before })
    out.push({ text: label ? label[1] : url, href })
    last = end + (label ? 1 : 0)
  }
  if (last < raw.length || !out.length) out.push({ text: raw.slice(last) })
  return out
}
