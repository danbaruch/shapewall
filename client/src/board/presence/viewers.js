// Who is viewing, by person: your own other tabs are not other viewers, and
// someone with two tabs open is one viewer (the tab that moved last is the
// one to follow). `viewing` counts you, the people here and anyone the
// server counts without a name (a public link's viewers).
export function viewers(peers, count, me) {
  const people = new Map()
  let mine = 0
  for (const peer of peers) {
    if (me && peer.person === me) {
      mine += 1
      continue
    }
    const key = peer.person || `id:${peer.id}`
    const held = people.get(key)
    // Prefer a tab with a view to follow.
    if (!held || (!held.viewport && peer.viewport)) people.set(key, peer)
  }
  const others = [...people.values()]
  const unnamed = Math.max(0, count - 1 - peers.length)
  return { others, viewing: Math.max(1, 1 + others.length + unnamed), myOtherTabs: mine }
}
