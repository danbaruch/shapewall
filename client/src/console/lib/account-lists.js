// The Account page's two long lists, made short: Signed-in devices grouped by
// device and address, and Account activity with repeats folded together.
// Plain functions, so test/console-account-lists.test.js checks them without a browser.

// Sessions of the same device label, address and way of signing in are one row:
// { key, device, ip, via, sessions, count, current, lastSeenAt, createdAt }.
// The row with this browser comes first, then the most recently active.
export function groupSessions(list = []) {
  const groups = new Map()
  for (const item of list) {
    const key = [item.device || '', item.ip || '', item.via || ''].join('\u0000')
    let group = groups.get(key)
    if (!group) {
      group = { key, device: item.device || null, ip: item.ip || null, via: item.via || null, sessions: [] }
      groups.set(key, group)
    }
    group.sessions.push(item)
  }
  const latest = (items, field) => items.reduce((best, item) => (!best || String(item[field]) > String(best) ? item[field] : best), null)
  const earliest = (items, field) => items.reduce((best, item) => (!best || String(item[field]) < String(best) ? item[field] : best), null)
  return [...groups.values()]
    .map((group) => ({
      ...group,
      count: group.sessions.length,
      current: group.sessions.some((item) => item.current),
      others: group.sessions.filter((item) => !item.current),
      lastSeenAt: latest(group.sessions, 'lastSeenAt'),
      createdAt: earliest(group.sessions, 'createdAt'),
    }))
    .sort((a, b) => Number(b.current) - Number(a.current) || String(b.lastSeenAt).localeCompare(String(a.lastSeenAt)))
}

// Whether every session came in the same way (then the page says it once, not on every row).
export const sameVia = (list = []) => (list.length && list.every((item) => item.via === list[0].via) ? list[0].via : null)

// A phone or tablet, from the device label ("Safari on iPhone", "Chrome on Android").
export const isMobileDevice = (device) => /\b(iOS|iPhone|iPad|iPod|Android)\b/i.test(String(device || ''))

// Account activity, newest first: consecutive entries that read the same (same label, device and
// address) fold into the newest, with `count` and `earliestAt` (the oldest of the run).
export function collapseEvents(events = [], keyOf) {
  const out = []
  for (const event of events) {
    const key = keyOf(event)
    const last = out[out.length - 1]
    if (last && last.key === key) {
      last.count += 1
      last.earliestAt = event.at
      continue
    }
    out.push({ ...event, key, count: 1, earliestAt: event.at })
  }
  return out
}
