// The `next` target of /signin?next=...: where to go once signed in. Only a
// path on this site: one leading slash and nothing that could make a browser
// leave the origin (an absolute URL, a protocol-relative //host, a
// backslash that some browsers read as a slash, control characters or
// whitespace), and only to a page (PAGE). Anything else is the home page.
const ALLOWED = /^\/(?![/\\])[\w\-./?=&%+~,:@!$'()*;]*$/
// And only a page people open: the console's own pages and boards (/w/..., /s/...), never a server endpoint
// such as /api/ or /auth/ (a GET there could do something, or just show JSON).
const PAGE = /^\/(?:$|[?]|(?:account|console|device|invite)(?:$|[/?])|w\/|s\/)/

export function safeNext(value) {
  if (typeof value !== 'string' || value.length > 2048 || !ALLOWED.test(value) || !PAGE.test(value)) return '/'
  // An encoded slash or backslash right after the first one would decode into //host on a server that
  // decodes before routing.
  if (/^\/%(2f|5c)/i.test(value)) return '/'
  try {
    const base = 'https://shapewall.invalid'
    const url = new URL(value, base)
    if (url.origin !== base) return '/'
  } catch {
    return '/'
  }
  return value
}

// Whether the sign-in page was given a usable `next` (not the home page by default).
export const hasNext = (search) => safeNext(new URLSearchParams(search).get('next')) !== '/'
