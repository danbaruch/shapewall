// In-page links: which docs links the router takes (only its own pages; the live demo and files load as
// themselves), and location hashes, including a malformed one, which must not break the page.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyLaunch, fromRepoDoc, renderMarkdown } from '../scripts/markdown.mjs'
import { hashId, routerHref } from '../src/links.js'
import { DEMO_SITE_PATHS, DEMO_URL, DOCS, ROUTES } from '../src/routes.js'

const WEBSITE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REPO_ROOT = path.resolve(WEBSITE_DIR, '..')

test('docs links: the router takes its own pages, never the live demo or a file', () => {
  for (const route of ROUTES) assert.equal(routerHref(route.path), route.path, route.path)
  assert.equal(routerHref('/docs/config#pages'), '/docs/config#pages')
  assert.equal(routerHref('/features/'), '/features/')
  assert.equal(routerHref('/features?x=1'), '/features?x=1')
  for (const href of [DEMO_URL, '/demo', '/demo/#board', '/lumen/', '/og/home.png']) assert.equal(routerHref(href), null, href)
  for (const href of ['https://example.com/', '//example.com/x', '#section', 'mailto:a@example.com', '', null])
    assert.equal(routerHref(href), null, String(href))
})

test('every root-relative link in Getting Started is either a router page or loads as its own document', () => {
  const md = fs.readFileSync(new URL('../src/docs/getting-started.md', import.meta.url), 'utf8')
  const links = [...md.matchAll(/\]\((\/[^)\s]*)\)/g)].map((match) => match[1])
  const demo = links.filter((href) => href.startsWith('/demo'))
  assert.ok(demo.length >= 2, 'the guide links the live demo')
  for (const href of demo) assert.equal(routerHref(href), null, `${href} is a full page load`)
})

test('location hashes: an encoded anchor decodes, a missing one is null, a malformed escape does not throw', () => {
  assert.equal(hashId('#getting-started'), 'getting-started')
  assert.equal(hashId('#caf%C3%A9'), 'café')
  assert.equal(hashId(''), null)
  assert.equal(hashId('#'), null)
  assert.equal(hashId(undefined), null)
  assert.equal(hashId('#%E0%A4%A'), null)
  assert.equal(hashId('#100%'), null)
})

test('authored links and images preserve literal quotes and ampersands in HTML attributes', () => {
  const { html } = renderMarkdown(`[Guide](/docs?x=1&y=2 'A "quoted" guide')\n\n![Badge](/badge?x=1&y=2)`)
  assert.ok(html.includes('href="/docs?x=1&amp;y=2"'))
  assert.ok(html.includes('title="A &quot;quoted&quot; guide"'))
  assert.ok(html.includes('src="/badge?x=1&amp;y=2"'))
})

test('every internal link and heading anchor across all published docs resolves to a real route and heading', () => {
  const routeSet = new Set(ROUTES.map((route) => route.path))
  const staticPrefixes = [DEMO_URL, '/demo', '/setup.md', '/llms.txt', '/sitemap.xml', '/robots.txt', '/og/', '/media/', ...DEMO_SITE_PATHS]
  const renderedByPath = new Map()

  for (const doc of DOCS) {
    const filePath = doc.repo ? path.join(REPO_ROOT, 'docs', `${doc.repo}.md`) : path.join(WEBSITE_DIR, 'src', 'docs', `${doc.file}.md`)
    assert.ok(fs.existsSync(filePath), `missing doc markdown: ${filePath}`)
    const md = fs.readFileSync(filePath, 'utf8')
    const adapted = applyLaunch(doc.repo ? fromRepoDoc(md) : md)
    const rendered = renderMarkdown(adapted)
    const ids = new Set()
    for (const match of rendered.html.matchAll(/\bid="([^"]+)"/g)) ids.add(match[1])
    for (const heading of rendered.headings || []) if (heading.id) ids.add(heading.id)
    renderedByPath.set(doc.path, { doc, html: rendered.html, ids })
  }

  const broken = []
  for (const [docPath, { html, ids }] of renderedByPath.entries()) {
    for (const match of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)) {
      const href = match[1].replace(/&amp;/g, '&')
      if (/^(https?:|mailto:|tel:)/i.test(href)) continue
      if (href.startsWith('#')) {
        const anchor = hashId(href)
        if (anchor && !ids.has(anchor)) broken.push(`${docPath}: missing same-page anchor ${href}`)
        continue
      }
      if (!href.startsWith('/')) {
        broken.push(`${docPath}: unrewritten relative href ${href}`)
        continue
      }
      const [rawBase, rawHash] = href.split('#')
      const cleanBase = rawBase.split('?')[0].replace(/\/+$/, '') || '/'
      if (staticPrefixes.some((prefix) => rawBase === prefix || rawBase.startsWith(prefix))) continue
      if (rawBase.endsWith('.md') && routeSet.has(rawBase.slice(0, -3))) continue
      if (!routeSet.has(cleanBase)) {
        broken.push(`${docPath}: broken route link ${href}`)
        continue
      }
      if (rawHash && renderedByPath.has(cleanBase)) {
        const anchor = hashId(`#${rawHash}`)
        if (anchor && !renderedByPath.get(cleanBase).ids.has(anchor)) {
          broken.push(`${docPath}: missing anchor #${anchor} on ${cleanBase}`)
        }
      }
    }
  }
  assert.deepEqual(broken, [], `Broken doc links/anchors:\n${broken.join('\n')}`)
})

test('every relative file link inside repo docs/ (including internals/) points to a real file in the repository', () => {
  const docsDir = path.join(REPO_ROOT, 'docs')
  const entries = [
    ...fs
      .readdirSync(docsDir)
      .filter((name) => name.endsWith('.md'))
      .map((name) => ({ dir: docsDir, label: `docs/${name}`, filePath: path.join(docsDir, name) })),
    ...(fs.existsSync(path.join(docsDir, 'internals'))
      ? fs
          .readdirSync(path.join(docsDir, 'internals'))
          .filter((name) => name.endsWith('.md'))
          .map((name) => ({
            dir: path.join(docsDir, 'internals'),
            label: `docs/internals/${name}`,
            filePath: path.join(docsDir, 'internals', name),
          }))
      : []),
  ]
  const broken = []
  for (const { dir, label, filePath } of entries) {
    const md = fs.readFileSync(filePath, 'utf8')
    const stripped = md.replace(/```[\s\S]*?```/g, '')
    for (const match of stripped.matchAll(/!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const href = match[1]
      if (/^(https?:|mailto:|#|\/)/i.test(href)) continue
      const targetRel = href.split('#')[0].split('?')[0]
      if (!targetRel) continue
      const resolved = path.resolve(dir, targetRel)
      if (!fs.existsSync(resolved)) broken.push(`${label}: missing target ${href}`)
    }
  }
  assert.deepEqual(broken, [], `Broken repo doc links:\n${broken.join('\n')}`)
})
