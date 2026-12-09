import { safeHttpUrl } from '../lib/utils.js'

// Web addresses in a piece of text: [{ text }, { text, href }, ...]. A
// sentence's closing punctuation after an address is not part of it.
const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/gi
export function splitLinks(text) {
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
    if (match.index > last) out.push({ text: raw.slice(last, match.index) })
    out.push({ text: url, href })
    last = match.index + url.length
  }
  if (last < raw.length || !out.length) out.push({ text: raw.slice(last) })
  return out
}
