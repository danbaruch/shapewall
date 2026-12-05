import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { encodePng } from '../src/png.js'
import { buildExcalidraw, buildMermaid, buildTldraw, buildZip, imageDimensions, planWhiteboard } from '../src/shared/whiteboard.js'
import { defaultWhiteboardOut, exportWhiteboard } from '../src/whiteboard-export.js'
import { main } from '../src/cli.js'

function makePng(width, height, rgb = [15, 118, 110]) {
  const pixels = Buffer.alloc(width * height * 4)
  for (let i = 0; i < width * height; i += 1) {
    pixels[i * 4] = rgb[0]
    pixels[i * 4 + 1] = rgb[1]
    pixels[i * 4 + 2] = rgb[2]
    pixels[i * 4 + 3] = 255
  }
  return encodePng({ width, height, channels: 4, colorType: 6, pixels })
}

function makeFixtureProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-wb-'))
  const outDir = path.join(root, '.shapewall')
  const capDir = path.join(outDir, 'app', 'captures')
  fs.mkdirSync(capDir, { recursive: true })

  fs.writeFileSync(path.join(capDir, 'home.desktop.png'), makePng(144, 96, [15, 118, 110]))
  fs.writeFileSync(path.join(capDir, 'home.phone.png'), makePng(39, 84, [15, 118, 110]))
  fs.writeFileSync(path.join(capDir, 'pricing.desktop.png'), makePng(144, 180, [59, 130, 246]))
  fs.writeFileSync(path.join(capDir, 'pricing.phone.png'), makePng(39, 84, [59, 130, 246]))
  fs.writeFileSync(path.join(capDir, 'settings.desktop.png'), makePng(144, 96, [245, 158, 11]))

  const manifest = {
    capturedAt: '2026-12-05T12:00:00.000Z',
    pages: {
      home: {
        desktop: { capturedAt: '2026-12-05T12:00:00.000Z', links: ['pricing'] },
        phone: { capturedAt: '2026-12-05T12:00:00.000Z' },
      },
      pricing: {
        desktop: { capturedAt: '2026-12-05T12:00:00.000Z', links: ['settings'] },
        phone: { capturedAt: '2026-12-05T12:00:00.000Z' },
      },
      settings: { desktop: { capturedAt: '2026-12-05T12:00:00.000Z' } },
    },
  }
  fs.writeFileSync(path.join(capDir, 'manifest.json'), JSON.stringify(manifest))

  const config = {
    title: 'Sample App',
    baseUrl: 'http://127.0.0.1:3000',
    outputDir: '.shapewall',
    boards: [
      {
        id: 'app',
        title: 'Sample App',
        groups: ['Marketing', 'Account'],
        pages: [
          { id: 'home', path: '/', title: 'Home', group: 'Marketing' },
          { id: 'pricing', path: '/pricing', title: 'Pricing', group: 'Marketing' },
          { id: 'settings', path: '/settings', title: 'Settings', group: 'Account', viewports: ['desktop'] },
        ],
        journeys: [
          {
            id: 'upgrade',
            name: 'Upgrade flow',
            steps: ['home', 'pricing', 'settings'],
          },
        ],
      },
    ],
  }
  const configPath = path.join(root, 'shapewall.config.json')
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2))
  return { root, configPath }
}

test('imageDimensions reads PNG width and height from IHDR', () => {
  const png = makePng(144, 180)
  assert.deepEqual(imageDimensions(png), { width: 144, height: 180 })
  assert.equal(imageDimensions(new Uint8Array([1, 2, 3])), null)
})

test('planWhiteboard lays out grouped screens, arrows, and journey flows deterministically', () => {
  const pages = [
    { id: 'home', title: 'Home', path: '/', group: 'Marketing' },
    { id: 'pricing', title: 'Pricing', path: '/pricing', group: 'Marketing' },
    { id: 'settings', title: 'Settings', path: '/settings', group: 'Account' },
  ]
  const boardPlan = planWhiteboard({
    title: 'Sample',
    boardId: 'app',
    pages,
    groups: ['Marketing', 'Account'],
    links: { home: ['pricing'], pricing: ['settings'] },
    viewport: 'desktop',
    includeArrows: true,
  })
  assert.equal(boardPlan.frames.length, 2)
  assert.deepEqual(
    boardPlan.frames.map((f) => f.title),
    ['Marketing', 'Account'],
  )
  assert.equal(boardPlan.screens.length, 3)
  assert.equal(boardPlan.arrows.length, 2)
  assert.deepEqual(
    boardPlan.arrows.map((a) => [a.fromPageId, a.toPageId]),
    [
      ['home', 'pricing'],
      ['pricing', 'settings'],
    ],
  )

  const journeyPlan = planWhiteboard({
    title: 'Sample',
    boardId: 'app',
    pages,
    journey: { id: 'upgrade', name: 'Upgrade flow', paths: [{ labels: [], steps: ['home', 'pricing', 'settings'] }] },
    viewport: 'all',
    includeArrows: true,
  })
  assert.equal(journeyPlan.frames.length, 1)
  assert.equal(journeyPlan.frames[0].title, 'Upgrade flow (Journey)')
  // 3 pages x 2 viewports = 6 screen cards
  assert.equal(journeyPlan.screens.length, 6)
  assert.equal(journeyPlan.arrows.length, 2)
  assert.equal(journeyPlan.screens[0].stepNumber, 1)
  assert.match(journeyPlan.screens[0].fileName, /^01-home-desktop\.png$/)
})

test('buildExcalidraw and buildTldraw emit valid schemas with embedded assets and bound arrows', () => {
  const plan = planWhiteboard({
    title: 'Sample',
    boardId: 'app',
    pages: [
      { id: 'home', title: 'Home', path: '/', group: 'Marketing' },
      { id: 'pricing', title: 'Pricing', path: '/pricing', group: 'Marketing' },
    ],
    groups: ['Marketing'],
    links: { home: ['pricing'] },
  })
  const assets = new Map(plan.screens.map((s) => [s.id, { mimeType: 'image/png', dataURL: 'data:image/png;base64,iVBORw0KGgo=' }]))

  const excal = buildExcalidraw(plan, assets, { now: 1700000000000 })
  assert.equal(excal.type, 'excalidraw')
  assert.equal(excal.version, 2)
  assert.equal(Object.keys(excal.files).length, 2)
  const exImages = excal.elements.filter((e) => e.type === 'image')
  const exArrows = excal.elements.filter((e) => e.type === 'arrow')
  assert.equal(exImages.length, 2)
  assert.equal(exArrows.length, 1)
  assert.equal(exArrows[0].startBinding.elementId, exImages[0].id)
  assert.equal(exArrows[0].endBinding.elementId, exImages[1].id)
  assert.deepEqual(exImages[0].boundElements, [{ id: exArrows[0].id, type: 'arrow' }])

  const tldr = buildTldraw(plan, assets)
  assert.equal(tldr.tldrawFileFormatVersion, 1)
  assert.equal(tldr.schema.schemaVersion, 2)
  assert.equal(tldr.schema.sequences['com.tldraw.shape.arrow'], 8)
  assert.equal(tldr.schema.sequences['com.tldraw.shape.text'], 4)
  assert.equal(tldr.records.filter((r) => r.typeName === 'asset').length, 2)
  assert.equal(tldr.records.filter((r) => r.typeName === 'shape' && r.type === 'image').length, 2)
  assert.equal(tldr.records.filter((r) => r.typeName === 'shape' && r.type === 'frame').length, 1)
  assert.equal(tldr.records.filter((r) => r.typeName === 'binding' && r.type === 'arrow').length, 2)
  // ProseMirror / tldraw rejects empty `{ type: 'text', text: '' }` nodes inside richText.
  for (const r of tldr.records) {
    const para = r.props?.richText?.content?.[0]
    if (para?.content) {
      for (const node of para.content) assert.ok(node.text && node.text.length > 0, 'no empty richText text nodes')
    }
  }
})

test('buildZip creates a valid uncompressed ZIP archive', () => {
  const zip = buildZip([
    { name: '01-marketing/home-desktop.png', bytes: makePng(8, 8) },
    { name: 'manifest.json', bytes: '{"ok":true}' },
  ])
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  // Local file header signature at byte 0
  assert.equal(view.getUint32(0, true), 0x04034b50)
  // End of central directory signature at the end
  assert.equal(view.getUint32(zip.length - 22, true), 0x06054b50)
  // Entry count = 2
  assert.equal(view.getUint16(zip.length - 12, true), 2)
})

test('CLI shapewall export --format excalidraw, tldraw, and images writes valid artifacts', async () => {
  const { root, configPath } = makeFixtureProject()
  try {
    const exOut = path.join(root, 'wall.excalidraw')
    const lines1 = []
    const code1 = await main(['export', '--config', configPath, '--format', 'excalidraw', '--out', exOut], {
      out: (s) => lines1.push(s),
      err: () => {},
    })
    assert.equal(code1, 0)
    const exJson = JSON.parse(fs.readFileSync(exOut, 'utf8'))
    assert.equal(exJson.type, 'excalidraw')
    assert.equal(exJson.elements.filter((e) => e.type === 'image').length, 3)
    assert.equal(exJson.elements.filter((e) => e.type === 'arrow').length, 2)
    // Pricing had a taller 144x180 PNG -> taller height than 144x96 Home
    const homeEl = exJson.elements.find((e) => e.type === 'image' && e.x < 400)
    const pricingEl = exJson.elements.find((e) => e.type === 'image' && e.x > 400 && e.height > homeEl.height)
    assert.ok(pricingEl, 'preserves real PNG aspect ratio')

    const tlOut = path.join(root, 'upgrade.tldr')
    const code2 = await main(
      ['export', '--config', configPath, '--format', 'tldraw', '--journey', 'upgrade', '--viewport', 'all', '--out', tlOut],
      { out: () => {}, err: () => {} },
    )
    assert.equal(code2, 0)
    const tlJson = JSON.parse(fs.readFileSync(tlOut, 'utf8'))
    assert.equal(tlJson.tldrawFileFormatVersion, 1)
    // home (2) + pricing (2) + settings (1 desktop-only) = 5 screens
    assert.equal(tlJson.records.filter((r) => r.typeName === 'shape' && r.type === 'image').length, 5)

    const imgDir = path.join(root, 'screens')
    const code3 = await main(['export', '--config', configPath, '--format', 'images', '--no-arrows', '--out', imgDir], {
      out: () => {},
      err: () => {},
    })
    assert.equal(code3, 0)
    const manifest = JSON.parse(fs.readFileSync(path.join(imgDir, 'manifest.json'), 'utf8'))
    assert.equal(manifest.counts.screens, 3)
    assert.equal(manifest.counts.arrows, 0)
    for (const s of manifest.screens) {
      assert.ok(fs.existsSync(path.join(imgDir, s.file)), `expected ${s.file}`)
      assert.equal(s.sourcePath, undefined, 'portable manifest omits machine path')
    }

    const mmdOut = path.join(root, 'upgrade.mmd')
    const code4 = await main(['export', '--config', configPath, '--format', 'mermaid', '--journey', 'upgrade', '--out', mmdOut], {
      out: () => {},
      err: () => {},
    })
    assert.equal(code4, 0)
    const mmdText = fs.readFileSync(mmdOut, 'utf8')
    assert.match(mmdText, /^flowchart LR\n/)
    assert.match(mmdText, /p_home\["1\. Home"\]/)
    assert.match(mmdText, /p_home --> p_pricing/)
    assert.match(mmdText, /p_pricing --> p_settings/)

    // Overwrite safety: refuses non-empty unrelated folder
    const busyDir = path.join(root, 'unrelated')
    fs.mkdirSync(busyDir)
    fs.writeFileSync(path.join(busyDir, 'keep.txt'), 'important')
    const { loadConfig } = await import('../src/config.js')
    const cfg = loadConfig(configPath)
    assert.throws(() => exportWhiteboard(cfg, { format: 'images', out: busyDir }), /not empty/)

    assert.equal(defaultWhiteboardOut({ format: 'excalidraw', boardId: 'app', journeyId: 'upgrade' }), 'app-upgrade.excalidraw')
    assert.equal(defaultWhiteboardOut({ format: 'tldraw', boardId: 'app' }), 'app.tldr')
    assert.equal(defaultWhiteboardOut({ format: 'mermaid', boardId: 'app', journeyId: 'upgrade' }), 'app-upgrade.mmd')
    assert.equal(defaultWhiteboardOut({ format: 'images', boardId: 'app' }), 'app-screens')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('planWhiteboard filters global and section-wide navbar hubs and buildMermaid emits subgraphs', () => {
  const pages = [
    { id: 'home', title: 'Home', path: '/', group: 'Marketing' },
    { id: 'features', title: 'Features', path: '/features', group: 'Marketing' },
    { id: 'pricing', title: 'Pricing', path: '/pricing', group: 'Marketing' },
    { id: 'blog', title: 'Blog', path: '/blog', group: 'Marketing' },
    { id: 'checkout', title: 'Checkout', path: '/checkout', group: 'App' },
  ]
  // Every marketing page links to the other marketing pages (navbar), while only pricing links to checkout (real flow).
  const links = {
    home: ['features', 'pricing', 'blog'],
    features: ['home', 'pricing', 'blog'],
    pricing: ['home', 'features', 'blog', 'checkout'],
    blog: ['home', 'features', 'pricing'],
  }
  const plan = planWhiteboard({
    title: 'Nav Filter',
    boardId: 'app',
    pages,
    groups: ['Marketing', 'App'],
    links,
    includeArrows: true,
  })
  // Navbar targets (home, pricing, features, blog linked by >=50% of Marketing pages) are filtered out;
  // only the unique pricing -> checkout flow survives!
  assert.deepEqual(
    plan.arrows.map((a) => [a.fromPageId, a.toPageId]),
    [['pricing', 'checkout']],
  )
  const mmd = buildMermaid(plan)
  assert.match(mmd, /^flowchart TB\n/)
  assert.match(mmd, /subgraph g_marketing\["Marketing"\]/)
  assert.match(mmd, /subgraph g_app\["App"\]/)
  assert.match(mmd, /p_pricing --> p_checkout/)
})

test('tldraw export maintains valid schema sequences and non-empty ProseMirror richText nodes', () => {
  const pages = [
    { id: 'home', title: 'Home', path: '/', group: 'Marketing' },
    { id: 'pricing', title: 'Pricing', path: '/pricing', group: 'Marketing' },
  ]
  const plan = planWhiteboard({
    title: 'Schema Check',
    boardId: 'app',
    pages,
    groups: ['Marketing'],
    links: { home: ['pricing'] },
    viewport: 'desktop',
    includeArrows: true,
  })
  const assets = new Map()
  for (const s of plan.screens) {
    assets.set(s.id, { mimeType: 'image/png', dataURL: 'data:image/png;base64,AAAA' })
  }
  const tldr = buildTldraw(plan, assets)
  assert.equal(tldr.schema.schemaVersion, 2)
  assert.ok(tldr.schema.sequences['com.tldraw.shape.arrow'] >= 8, 'arrow schema must be >= 8 (richText)')
  assert.ok(tldr.schema.sequences['com.tldraw.shape.text'] >= 3, 'text schema must be >= 3 (richText)')
  assert.ok(tldr.schema.sequences['com.tldraw.shape.frame'] >= 1, 'frame schema must be >= 1')
  assert.ok(tldr.schema.sequences['com.tldraw.binding.arrow'] >= 1, 'arrow binding schema must be >= 1')

  const walkRichText = (node, context) => {
    if (!node || typeof node !== 'object') return
    if (node.type === 'text') {
      assert.ok(typeof node.text === 'string' && node.text.length > 0, `${context}: ProseMirror rejects empty text nodes`)
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) walkRichText(child, context)
    }
  }
  for (const record of tldr.records) {
    if (record.props?.richText) walkRichText(record.props.richText, `${record.typeName}:${record.id}`)
  }
})
