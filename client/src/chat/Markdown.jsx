// A small Markdown renderer for chat replies. It builds React elements (never
// HTML strings), so model output cannot inject markup or script. Covers what
// models write: paragraphs, headings, lists, quotes, fenced code, tables,
// rules, and inline code, bold, italics, strikethrough and links. An open
// code fence (mid-stream) renders as code until it closes.
//
// Inside the chat panel (RefsContext), references to the board become chips
// (refs.js): [[comment:12]]-style tokens, "#12", a page's path, and an exact
// page title or journey name in code or bold, only for things the board has.
// Code blocks get a language label and a Copy button (CodeBlock.jsx).

import { Fragment, useMemo } from 'react'
import CodeBlock from './CodeBlock'
import { useEdgeFade } from '../lib/edgeFade'
import { RefChip, useRefs } from './RefChip'
import { plainToken, resolveName, resolvePath, resolveToken } from './refs'

function safeHref(value) {
  try {
    const url = new URL(value)
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

const INLINE =
  /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|\*\*([^*]+?)\*\*|__([^_]+?)__|~~([^~]+?)~~|\*([^*\s][^*]*?)\*|(?<![\w])_([^_\s][^_]*?)_(?![\w])|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])|\[\[(comment|page|journey|check):([A-Za-z0-9][A-Za-z0-9:_./-]{0,119})\]\]|(?<![\w&#/])#(\d{1,9})\b|(?<![\w/.:~-])(\/[A-Za-z0-9](?:[\w\-./]*[\w/])?)/g

// While streaming, wrap each word token in a stable-keyed span so newly arrived
// words dissolve in smoothly without re-animating earlier text.
function pushText(out, slice, keyPrefix, streaming, counter) {
  if (!slice) return
  if (!streaming) {
    out.push(slice)
    return
  }
  const leading = /^\s+/.exec(slice)?.[0] || ''
  if (leading) out.push(leading)
  const rest = slice.slice(leading.length)
  if (!rest) return
  for (const match of rest.matchAll(/\S+\s*/g)) {
    out.push(
      <span key={`${keyPrefix}-w${counter.n++}`} className="sw-stream-word">
        {match[0]}
      </span>,
    )
  }
}

// `refs`: the board's reference index (refs.js buildRefIndex), or null.
export function renderInline(text, keyPrefix = 'i', refs = null, streaming = false) {
  const out = []
  let last = 0
  let index = 0
  const wordCounter = { n: 0 }
  for (const match of text.matchAll(INLINE)) {
    if (match.index > last) pushText(out, text.slice(last, match.index), keyPrefix, streaming, wordCounter)
    const key = `${keyPrefix}-${index++}`
    const named = (value) => (refs ? resolveName(refs, value) : null)
    const wrapStream = (node) =>
      streaming ? (
        <span key={key} className="sw-stream-word">
          {node}
        </span>
      ) : (
        node
      )
    if (match[2] !== undefined) {
      const ref = named(match[2])
      out.push(
        wrapStream(
          ref ? (
            <RefChip key={streaming ? undefined : key} item={ref} className="font-mono">
              {match[2]}
            </RefChip>
          ) : (
            <code key={streaming ? undefined : key} className="rounded bg-surface-2 px-1 py-px font-mono text-[0.9em]">
              {match[2]}
            </code>
          ),
        ),
      )
    } else if (match[3] !== undefined || match[4] !== undefined) {
      const ref = named(match[3] ?? match[4])
      out.push(
        wrapStream(
          ref ? (
            <RefChip key={streaming ? undefined : key} item={ref}>
              {match[3] ?? match[4]}
            </RefChip>
          ) : (
            <strong key={streaming ? undefined : key}>{renderInline(match[3] ?? match[4], key, refs, streaming)}</strong>
          ),
        ),
      )
    } else if (match[5] !== undefined) {
      out.push(wrapStream(<del key={streaming ? undefined : key}>{renderInline(match[5], key, refs, streaming)}</del>))
    } else if (match[6] !== undefined || match[7] !== undefined) {
      out.push(wrapStream(<em key={streaming ? undefined : key}>{renderInline(match[6] ?? match[7], key, refs, streaming)}</em>))
    } else if (match[8] !== undefined) {
      const href = safeHref(match[9])
      out.push(
        href ? (
          wrapStream(
            <a
              key={streaming ? undefined : key}
              href={href}
              target="_blank"
              rel="noreferrer noopener"
              className="text-accent underline underline-offset-2"
            >
              {renderInline(match[8], key, null, streaming)}
            </a>,
          )
        ) : (
          <Fragment key={key}>{match[0]}</Fragment>
        ),
      )
    } else if (match[10] !== undefined) {
      const href = safeHref(match[10])
      out.push(
        href
          ? wrapStream(
              <a
                key={streaming ? undefined : key}
                href={href}
                target="_blank"
                rel="noreferrer noopener"
                className="break-all text-accent underline underline-offset-2"
              >
                {match[10]}
              </a>,
            )
          : match[10],
      )
    } else if (match[11] !== undefined) {
      // A token from the agent: a chip when the board has it, else plain text.
      const ref = resolveToken(refs, match[11], match[12])
      out.push(ref ? wrapStream(<RefChip key={streaming ? undefined : key} item={ref} />) : plainToken(match[11], match[12]))
    } else if (match[13] !== undefined) {
      const ref = resolveToken(refs, 'comment', match[13])
      out.push(ref ? wrapStream(<RefChip key={streaming ? undefined : key} item={ref} />) : match[0])
    } else if (match[14] !== undefined) {
      const ref = resolvePath(refs, match[14])
      out.push(
        ref
          ? wrapStream(
              <RefChip key={streaming ? undefined : key} item={ref} className="font-mono">
                {match[14]}
              </RefChip>,
            )
          : match[0],
      )
    }
    last = match.index + match[0].length
  }
  if (last < text.length) pushText(out, text.slice(last), keyPrefix, streaming, wordCounter)
  return out
}

const isTableRow = (line) => /^\s*\|.*\|\s*$/.test(line)
const isTableRule = (line) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)
const cells = (line) =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim())

const MAX_BLOCK_DEPTH = 12

// Splits Markdown into blocks: { type, ... }. Bounded recursion depth keeps
// deeply nested blockquotes or lists from overflowing the call stack.
export function parseBlocks(source, depth = 0) {
  const raw = String(source || '').replace(/\r\n/g, '\n')
  if (depth >= MAX_BLOCK_DEPTH) return raw.trim() ? [{ type: 'paragraph', text: raw.trim() }] : []
  const lines = raw.split('\n')
  const blocks = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const fence = /^\s*(```|~~~)\s*([\w+.-]*)/.exec(line)
    if (fence) {
      const body = []
      i += 1
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++])
      i += 1
      blocks.push({ type: 'code', lang: fence[2], text: body.join('\n') })
      continue
    }
    if (!line.trim()) {
      i += 1
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].replace(/\s+#+\s*$/, '') })
      i += 1
      continue
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push({ type: 'rule' })
      i += 1
      continue
    }
    if (isTableRow(line) && i + 1 < lines.length && isTableRule(lines[i + 1])) {
      const head = cells(line)
      const rows = []
      i += 2
      while (i < lines.length && isTableRow(lines[i])) rows.push(cells(lines[i++]))
      blocks.push({ type: 'table', head, rows })
      continue
    }
    if (/^\s*>/.test(line)) {
      const body = []
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''))
      blocks.push({ type: 'quote', blocks: parseBlocks(body.join('\n'), depth + 1) })
      continue
    }
    const item = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(line)
    if (item) {
      const ordered = /\d/.test(item[2])
      const items = []
      const indent = item[1].length
      while (i < lines.length) {
        const next = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/.exec(lines[i])
        if (next && next[1].length <= indent + 1 && /\d/.test(next[2]) === ordered) {
          items.push([next[3]])
          i += 1
        } else if (lines[i].trim() && items.length && (/^\s{2,}/.test(lines[i]) || next)) {
          // Continuation lines and nested lists belong to the last item.
          items.at(-1).push(lines[i].replace(/^\s{2,4}/, ''))
          i += 1
        } else break
      }
      blocks.push({
        type: 'list',
        ordered,
        start: ordered ? parseInt(item[2], 10) : 1,
        items: items.map((body) => parseBlocks(body.join('\n'), depth + 1)),
      })
      continue
    }
    const body = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(```|~~~|#{1,6}\s|>|([-*+]|\d{1,9}[.)])\s)/.test(lines[i]) &&
      !(isTableRow(lines[i]) && isTableRule(lines[i + 1] || ''))
    ) {
      body.push(lines[i++])
    }
    if (!body.length) body.push(lines[i++])
    blocks.push({ type: 'paragraph', text: body.join('\n') })
  }
  return blocks
}

const HEADINGS = { 1: 'text-base', 2: 'text-[15px]', 3: 'text-sm', 4: 'text-sm', 5: 'text-[13px]', 6: 'text-[13px]' }

function Block({ block, id, streaming = false }) {
  const context = useRefs()
  const refs = context?.index || null
  switch (block.type) {
    case 'code':
      return <CodeBlock lang={block.lang} text={block.text} touch={Boolean(context?.touch)} />
    case 'heading': {
      const Tag = `h${Math.min(block.level + 2, 6)}`
      return <Tag className={`${HEADINGS[block.level]} font-semibold text-fg`}>{renderInline(block.text, id, refs, streaming)}</Tag>
    }
    case 'rule':
      return <hr className="border-line" />
    case 'quote':
      return (
        <blockquote className="space-y-2 border-l-2 border-line pl-3 text-muted">
          {block.blocks.map((child, index) => (
            <Block key={index} block={child} id={`${id}-${index}`} streaming={streaming} />
          ))}
        </blockquote>
      )
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul'
      return (
        <Tag
          className={block.ordered ? 'list-decimal space-y-1 pl-5' : 'list-disc space-y-1 pl-5'}
          start={block.ordered && block.start !== 1 ? block.start : undefined}
        >
          {block.items.map((children, index) => (
            <li key={index} className="space-y-1.5 pl-0.5">
              {children.map((child, childIndex) =>
                child.type === 'paragraph' ? (
                  <p key={childIndex} className="whitespace-pre-wrap">
                    {renderInline(child.text, `${id}-${index}-${childIndex}`, refs, streaming)}
                  </p>
                ) : (
                  <Block key={childIndex} block={child} id={`${id}-${index}-${childIndex}`} streaming={streaming} />
                ),
              )}
            </li>
          ))}
        </Tag>
      )
    }
    case 'table':
      return (
        <ScrollBox>
          <table className="w-full border-collapse text-[12px]">
            <thead>
              <tr>
                {block.head.map((cell, index) => (
                  <th key={index} className="min-w-28 border border-line bg-surface-2 px-2 py-1 text-left font-semibold">
                    {renderInline(cell, `${id}-h${index}`, refs, streaming)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, index) => (
                    <td key={index} className="min-w-28 border border-line px-2 py-1 align-top">
                      {renderInline(cell, `${id}-${rowIndex}-${index}`, refs, streaming)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollBox>
      )
    default:
      return <p className="whitespace-pre-wrap">{renderInline(block.text, id, refs, streaming)}</p>
  }
}

export default function Markdown({ text, className, streaming = false }) {
  const blocks = useMemo(() => parseBlocks(text), [text])
  return (
    <div className={className} data-sw-markdown="true">
      {blocks.map((block, index) => (
        <Block key={index} block={block} id={`b${index}`} streaming={streaming} />
      ))}
    </div>
  )
}

// Plain text for reading aloud: no code, no markup. With lines, each block
// (paragraph, list item, heading) stays on its own line, so the natural voice
// can pause between them even when they have no full stop.
export function speakableText(text, { lines = false } = {}) {
  const plain = String(text || '')
    .replace(/```[\s\S]*?(```|$)/g, ' (code) ')
    // Board references (refs.js): "comment 12", or the page's id.
    .replace(/\[\[comment:(\d{1,9})\]\]/g, 'comment $1')
    .replace(/\[\[(?:page|journey|check):([^\]\s]{1,120})\]\]/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*([-*+]|\d+[.)])\s+/gm, '')
    .replace(/\|/g, ' ')
    .replace(/[*_~]{1,3}/g, '')
    .replace(/https?:\/\/\S+/g, 'link')
  if (!lines) return plain.replace(/\s+/g, ' ').trim()
  return plain
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

// A table wider than the answer scrolls sideways in its own box, faded at
// the edge that has more columns behind it. Each column keeps a readable
// width (min-w-28 above) instead of squeezing to a word per line on a phone.
function ScrollBox({ children }) {
  const fade = useEdgeFade()
  return (
    <div
      ref={fade.ref}
      onScroll={fade.onScroll}
      className="overflow-x-auto"
      style={fade.style}
      data-sw-chat-table-scroll={fade.style ? 'fade' : 'true'}
    >
      {children}
    </div>
  )
}
