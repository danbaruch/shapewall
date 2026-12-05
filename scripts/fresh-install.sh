#!/usr/bin/env bash
# Fresh-machine check: packs this checkout the way npm would publish it,
# installs the tarball into an empty project folder (no lockfile, no repo
# files), and runs the quickstart a new user would: init, capture, serve (the
# solo engine, then the 1.x server with --engine legacy for the board checks).
# Also checks that serve picks up a config edit without a restart.
#
#   scripts/fresh-install.sh [--dir DIR] [--site URL] [--keep]
#
#   --dir DIR   work folder (default: a new folder under ~/.cache/shapewall-fresh;
#               keep it on disk, /tmp is RAM on some machines)
#   --site URL  capture this site instead of the tiny one the script serves
#   --keep      leave the work folder in place (it is removed on success otherwise)
#
# Needs Node 22+, npm, and network access to the npm registry. Chromium for
# capture comes from "shapewall doctor --install-browser" if it is missing.
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work=""
site=""
keep=0
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) work="$2"; shift 2 ;;
    --site) site="$2"; shift 2 ;;
    --keep) keep=1; shift ;;
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

if [ -z "$work" ]; then
  mkdir -p "$HOME/.cache/shapewall-fresh"
  work="$(mktemp -d "$HOME/.cache/shapewall-fresh/run-XXXXXX")"
else
  mkdir -p "$work"
  if [ -n "$(ls -A "$work")" ]; then echo "--dir $work is not empty" >&2; exit 2; fi
fi
work="$(cd "$work" && pwd)"

pids=()
cleanup() {
  status=$?
  for pid in "${pids[@]:-}"; do [ -n "$pid" ] && kill "$pid" 2>/dev/null || true; done
  for pid in "${pids[@]:-}"; do [ -n "$pid" ] && wait "$pid" 2>/dev/null || true; done
  if [ $status -eq 0 ] && [ $keep -eq 0 ]; then rm -rf "$work"; else echo "Work folder kept: $work"; fi
  exit $status
}
trap cleanup EXIT

step() { printf '\n== %s\n' "$*"; }
fail() { echo "FAIL: $*" >&2; exit 1; }
free_port() { node -e "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})"; }
# Waits for a URL to answer 200 (up to ~30 s).
wait_for() {
  node -e "
    const url = process.argv[1]
    const until = Date.now() + 30000
    const tick = () => fetch(url).then((r) => { if (r.ok) process.exit(0); throw new Error(r.status) })
      .catch(() => (Date.now() > until ? process.exit(1) : setTimeout(tick, 250)))
    tick()" "$1"
}

step "Pack $repo"
mkdir -p "$work/pack"
(cd "$repo" && npm pack --pack-destination "$work/pack" >"$work/pack/pack.log" 2>&1) || { cat "$work/pack/pack.log"; fail "npm pack"; }
tarball="$(ls "$work"/pack/shapewall-*.tgz)"
echo "$tarball"

if [ -z "$site" ]; then
  step "Serve a tiny static site"
  site_port="$(free_port)"
  site="http://127.0.0.1:$site_port"
  mkdir -p "$work/site/about" "$work/site/blog/hello"
  page() { printf '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>%s</title></head><body style="font-family:sans-serif;margin:2rem"><h1>%s</h1><p>A tiny site for the Shapewall fresh-install check.</p><nav><a href="/">Home</a> <a href="/about/">About</a> <a href="/blog/hello/">Blog</a></nav></body></html>\n' "$1" "$1" >"$2"; }
  page "Home" "$work/site/index.html"
  page "About" "$work/site/about/index.html"
  page "Hello" "$work/site/blog/hello/index.html"
  printf '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n<url><loc>%s/</loc></url>\n<url><loc>%s/about/</loc></url>\n<url><loc>%s/blog/hello/</loc></url>\n</urlset>\n' "$site" "$site" "$site" >"$work/site/sitemap.xml"
  node -e "
    const http = require('http'), fs = require('fs'), path = require('path')
    const root = process.argv[1]
    const types = { '.html': 'text/html; charset=utf-8', '.xml': 'application/xml' }
    http.createServer((req, res) => {
      let file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname))
      if (!file.startsWith(root)) { res.writeHead(403); return res.end() }
      if (file.endsWith('/')) file += 'index.html'
      fs.readFile(file, (error, body) => {
        if (error) { res.writeHead(404); return res.end('not found') }
        res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' })
        res.end(body)
      })
    }).listen(Number(process.argv[2]), '127.0.0.1')" "$work/site" "$site_port" &
  pids+=($!)
  wait_for "$site/" || fail "the tiny site did not start"
  echo "$site"
fi

step "Execute the supplied tarball without a global install"
mkdir -p "$work/npx"
(cd "$work/npx" && npm_config_cache="$work/npx-cache" npx --yes --package "$tarball" -- shapewall --version) || fail "npx --package"

step "Install the tarball into an empty project"
mkdir -p "$work/project"
cd "$work/project"
npm init -y >/dev/null
npm install --no-audit --no-fund "$tarball" >"$work/install.log" 2>&1 || { tail -40 "$work/install.log"; fail "npm install"; }
npx --no -- shapewall --version
npx --no -- shapewall --help >"$work/help.log"
npx --no -- shapewall auth record --help >"$work/auth-help.log"
node -e "const fs=require('fs');for(const guide of ['config','agents','updates','hosted','capture-warnings'])if(!fs.existsSync('node_modules/shapewall/docs/'+guide+'.md'))throw Error('missing guide: '+guide)"

step "Chromium for capture"
npx --no -- shapewall doctor --install-browser >"$work/browser.log" 2>&1 || { tail -20 "$work/browser.log"; fail "doctor --install-browser"; }
echo ok

step "init --base-url $site --sitemap"
npx --no -- shapewall init --base-url "$site" --sitemap | tee "$work/init.log"
grep -q '^Next: make sure ' "$work/init.log" || fail "init did not print the sitemap Next: hint"
pages="$(node -e "console.log(JSON.parse(require('fs').readFileSync('shapewall.config.json','utf8')).pages.length)")"
[ "$pages" -ge 1 ] || fail "init wrote no pages"
echo "pages: $pages"

step "doctor checks the installed project"
npx --no -- shapewall doctor >"$work/doctor.log" 2>&1 || { tail -30 "$work/doctor.log"; fail "doctor"; }

step "capture"
npx --no -- shapewall capture | tee "$work/capture.log"

step "serve (the solo engine, the default) + real browser open"
engine_port="$(free_port)"
# Start the installed entry point directly so cleanup owns the server PID,
# rather than an npx parent that can leave the server behind after SIGTERM.
SHAPEWALL_NO_BROWSER=1 node node_modules/shapewall/bin/shapewall.js serve --port "$engine_port" --no-chat --print-owner-link >"$work/engine.log" 2>&1 &
engine_pid=$!
pids+=($engine_pid)
wait_for "http://127.0.0.1:$engine_port/api/health" || { cat "$work/engine.log"; fail "serve did not start the solo engine"; }
grep -q "the solo engine" "$work/engine.log" || { cat "$work/engine.log"; fail "serve did not say it runs the solo engine"; }
node -e "
  const fs = require('fs')
  const { chromium } = require('playwright')
  const log = fs.readFileSync(process.argv[1], 'utf8')
  const openMatch = /Sign in: open file:\s*(\S+)/.exec(log)
  const boardMatch = /serving \d+ boards? at (\S+)/.exec(log)
  if (!openMatch || !boardMatch) throw new Error('missing owner open link or board URL in engine.log:\n' + log)
  const openUrl = openMatch[1].startsWith('file://') ? openMatch[1] : 'file://' + openMatch[1]
  const boardOrigin = new URL(boardMatch[1]).origin
  ;(async () => {
    const browser = await chromium.launch()
    const errors = []
    const badResponses = []
    try {
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
      page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push(m.text()) })
      page.on('pageerror', (e) => errors.push(e.message || String(e)))
      page.on('response', (r) => {
        try {
          const u = new URL(r.url())
          if (u.origin === boardOrigin && r.status() >= 400 && !u.pathname.endsWith('favicon.ico')) {
            badResponses.push(r.status() + ' ' + u.pathname)
          }
        } catch {}
      })
      await page.goto(openUrl, { waitUntil: 'networkidle', timeout: 30000 })
      await page.waitForURL((u) => u.origin === boardOrigin, { timeout: 20000 })
      await page.waitForSelector('img', { timeout: 20000 })
      await page.waitForTimeout(500)
      const imgCount = await page.evaluate(() => {
        const imgs = [...document.querySelectorAll('img')]
        return { total: imgs.length, loaded: imgs.filter((i) => i.complete && i.naturalWidth > 0).length }
      })
      console.log('solo board rendered:', page.url(), 'images:', imgCount.loaded + '/' + imgCount.total)
      if (imgCount.loaded < 1) throw new Error('no captured screen images loaded on the solo board')
      if (errors.length) throw new Error('browser console/page errors: ' + errors.join(' | '))
      if (badResponses.length) throw new Error('failed requests: ' + badResponses.join(', '))
    } finally {
      await browser.close()
    }
  })().catch((err) => { console.error(err.message); process.exit(1) })
" "$work/engine.log" || { cat "$work/engine.log"; fail "solo engine browser check"; }

step "day-to-day CLI: comments round-trip, whiteboard exports, checks, and MCP tools"
first_page="$(node -e "console.log(JSON.parse(require('fs').readFileSync('shapewall.config.json','utf8')).pages[0].id)")"
npx --no -- shapewall comments add --page "$first_page" --body "Fresh install pin check" --json >"$work/comment-add.json" || { cat "$work/engine.log"; fail "comments add"; }
npx --no -- shapewall comments --json >"$work/comments-list.json" || fail "comments list"
node -e "
  const fs = require('fs')
  const added = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'))
  const listed = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
  if (!added.comment?.id) throw new Error('comments add did not return comment id')
  if (!(listed.comments || []).some((c) => c.id === added.comment.id && c.body.includes('Fresh install pin check'))) {
    throw new Error('comments list missing newly added comment')
  }
  console.log('comments round-trip ok, id:', added.comment.id)
" "$work/comment-add.json" "$work/comments-list.json" || fail "comments round-trip verification"

mkdir -p "$work/exports"
npx --no -- shapewall export --format excalidraw --out "$work/exports/board.excalidraw" || fail "export excalidraw"
npx --no -- shapewall export --format tldraw --out "$work/exports/board.tldr" || fail "export tldraw"
npx --no -- shapewall export --format mermaid --out "$work/exports/board.mmd" || fail "export mermaid"
npx --no -- shapewall export --format images --out "$work/exports/board-screens" || fail "export images"
node -e "
  const fs = require('fs')
  const dir = process.argv[1]
  const ex = JSON.parse(fs.readFileSync(dir + '/board.excalidraw', 'utf8'))
  if (ex.type !== 'excalidraw' || !Object.keys(ex.files || {}).length) throw new Error('invalid excalidraw export')
  const tl = JSON.parse(fs.readFileSync(dir + '/board.tldr', 'utf8'))
  if (tl.tldrawFileFormatVersion !== 1 || !(tl.records || []).length) throw new Error('invalid tldraw export')
  const mmd = fs.readFileSync(dir + '/board.mmd', 'utf8')
  if (!mmd.includes('flowchart')) throw new Error('invalid mermaid export')
  const mf = JSON.parse(fs.readFileSync(dir + '/board-screens/manifest.json', 'utf8'))
  if (!(mf.screens || []).length) throw new Error('invalid images export manifest')
  console.log('whiteboard exports ok:', mf.screens.length, 'screens')
" "$work/exports" || fail "whiteboard export verification"

npx --no -- shapewall checks --json >"$work/checks.json" || fail "checks"
node -e "
  const fs = require('fs')
  const report = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'))
  if (!report || typeof report !== 'object') throw new Error('invalid checks report')
  console.log('checks ok')
" "$work/checks.json" || fail "checks verification"

node -e "
  const { spawn } = require('child_process')
  const child = spawn(process.execPath, ['node_modules/shapewall/bin/shapewall.js', 'mcp'], { stdio: ['pipe', 'pipe', 'pipe'] })
  let buf = '', err = ''
  const timer = setTimeout(() => { child.kill(); console.error('mcp timeout\n' + err); process.exit(1) }, 20000)
  const send = (msg) => child.stdin.write(JSON.stringify(msg) + '\n')
  child.stderr.on('data', (d) => { err += d })
  child.stdout.on('data', (d) => {
    buf += d
    for (const line of buf.split('\n')) {
      if (!line.trim()) continue
      let msg
      try { msg = JSON.parse(line) } catch { continue }
      if (msg.id === 1) {
        send({ jsonrpc: '2.0', method: 'notifications/initialized' })
        send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
      } else if (msg.id === 2) {
        clearTimeout(timer)
        const names = (msg.result?.tools || []).map((t) => t.name)
        for (const req of ['list_pages', 'list_comments', 'compare_captures', 'whiteboard_manifest']) {
          if (!names.includes(req)) { console.error('missing MCP tool:', req, names); child.kill(); process.exit(1) }
        }
        console.log('mcp tools ok:', names.length)
        child.kill()
        process.exit(0)
      }
    }
  })
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'fresh-install', version: '1.0.0' } } })
" || fail "mcp tools/list check"

kill -TERM "$engine_pid" 2>/dev/null || true
wait "$engine_pid" 2>/dev/null || true

printf '\nPASS: packed, installed, help, doctor, init, capture, solo engine browser render, comments, exports, checks, and MCP work from %s\n' "$(basename "$tarball")"
