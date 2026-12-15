// Pure inline text tokenizers for comment bodies (Mentions.jsx): `code` spans
// first so mentions and emphasis inside backticks stay literal, then **bold**
// and *italic* emphasis. Underscores are left plain so snake_case identifiers
// never turn into italics.

export function splitInlineCode(text) {
  const raw = String(text ?? '')
  const out = []
  const re = /`([^`\n]+)`/g
  let last = 0
  let match
  while ((match = re.exec(raw))) {
    if (match.index > last) out.push({ text: raw.slice(last, match.index), code: false })
    out.push({ text: match[1], code: true })
    last = match.index + match[0].length
  }
  if (last < raw.length || !out.length) out.push({ text: raw.slice(last), code: false })
  return out
}

export function splitInlineEmphasis(text) {
  const raw = String(text ?? '')
  const out = []
  const re = /\*\*([^\n*]+?)\*\*|(?<!\*)\*([^\s\n*](?:[^\n*]*?[^\s\n*])?)\*(?!\*)/g
  let last = 0
  let match
  while ((match = re.exec(raw))) {
    if (match.index > last) out.push({ text: raw.slice(last, match.index), style: null })
    if (match[1] !== undefined) out.push({ text: match[1], style: 'bold' })
    else out.push({ text: match[2], style: 'italic' })
    last = match.index + match[0].length
  }
  if (last < raw.length || !out.length) out.push({ text: raw.slice(last), style: null })
  return out
}
