#!/usr/bin/env bash
# Pre-release real-world day-to-day QA harness (intended for local workstation runs on ibuypower, not CI):
# 1. Real installed ACP agent CLI checks (claude-agent-acp, codex-acp, gemini) when present on PATH.
# 2. Docker image build + real capture smoke when docker daemon is reachable.
# 3. 50-page capture scale & process-leak soak (100 shots desktop + phone), checking duration,
#    output completeness, and zero orphaned Chromium processes left behind.
#
# Usage:
#   scripts/qa-real-day-to-day.sh [--pages N] [--skip-docker] [--skip-agents]
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
pages_count=50
skip_docker=0
skip_agents=0

while [ $# -gt 0 ]; do
  case "$1" in
    --pages) pages_count="$2"; shift 2 ;;
    --skip-docker) skip_docker=1; shift ;;
    --skip-agents) skip_agents=1; shift ;;
    -h|--help) sed -n '2,12p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

mkdir -p "$HOME/.cache/shapewall-qa"
work="$(mktemp -d "$HOME/.cache/shapewall-qa/soak-XXXXXX")"
pids=()
cleanup() {
  status=$?
  for pid in "${pids[@]:-}"; do [ -n "$pid" ] && kill "$pid" 2>/dev/null || true; done
  for pid in "${pids[@]:-}"; do [ -n "$pid" ] && wait "$pid" 2>/dev/null || true; done
  rm -rf "$work"
  exit $status
}
trap cleanup EXIT

step() { printf '\n== %s\n' "$*"; }
free_port() { node -e "const s=require('net').createServer().listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})"; }

if [ "$skip_agents" -eq 0 ]; then
  step "Real ACP / coding agent CLI availability & version probe"
  found_any=0
  for bin in claude-agent-acp codex-acp gemini claude codex; do
    if command -v "$bin" >/dev/null 2>&1; then
      found_any=1
      ver="$("$bin" --version 2>&1 | head -n 1 || true)"
      echo "  ok   $bin -> ${ver:-present}"
    else
      echo "  skip $bin (not on PATH)"
    fi
  done
  if [ "$found_any" -eq 0 ]; then
    echo "  note: no local agent CLIs found on PATH"
  fi
fi

if [ "$skip_docker" -eq 0 ]; then
  step "Docker build + real capture smoke"
  if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    (cd "$repo" && docker build -t shapewall:qa-local .)
    d_port="$(free_port)"
    node -e 'require("http").createServer((req, res) => { res.writeHead(200, {"content-type":"text/html"}); res.end("<!doctype html><html><body><h1>Docker QA</h1></body></html>"); }).listen(Number(process.argv[1]), "127.0.0.1")' "$d_port" &
    pids+=($!)
    mkdir -p "$work/docker-cap"
    chmod 777 "$work/docker-cap"
    printf '{"baseUrl":"http://127.0.0.1:%s","pages":[{"id":"home","path":"/","title":"Home"}]}\n' "$d_port" > "$work/docker-cap/shapewall.config.json"
    docker run --rm --network host -v "$work/docker-cap:/work" shapewall:qa-local capture
    test -s "$work/docker-cap/.shapewall/site/captures/home.desktop.png"
    echo "  ok   docker capture wrote home.desktop.png"
  else
    echo "  skip docker (not installed or daemon not running)"
  fi
fi

step "Scale & process-leak soak: capturing $pages_count pages ($((pages_count * 2)) shots)"
soak_port="$(free_port)"
node -e '
  const http = require("http")
  const total = Number(process.argv[1])
  const port = Number(process.argv[2])
  http.createServer((req, res) => {
    const m = /^\/page-(\d+)$/.exec(req.url || "")
    const n = m ? Number(m[1]) : 1
    const next = n < total ? `/page-${n + 1}` : "/page-1"
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page ${n}</title></head><body style="font-family:sans-serif;padding:24px"><h1>Screen ${n}</h1><p>Scale soak test page ${n} of ${total}.</p><a href="${next}">Next screen</a></body></html>`)
  }).listen(port, "127.0.0.1")
' "$pages_count" "$soak_port" &
pids+=($!)

mkdir -p "$work/soak"
node -e '
  const fs = require("fs")
  const total = Number(process.argv[1])
  const port = Number(process.argv[2])
  const pages = []
  for (let i = 1; i <= total; i += 1) {
    pages.push({ id: `page-${i}`, path: `/page-${i}`, title: `Page ${i}`, group: `Group ${Math.ceil(i / 10)}` })
  }
  fs.writeFileSync(process.argv[3], JSON.stringify({ title: "Soak App", baseUrl: `http://127.0.0.1:${port}`, pages }, null, 2))
' "$pages_count" "$soak_port" "$work/soak/shapewall.config.json"

before_chrome="$(pgrep -fc 'chrome-headless-shell|chromium' || true)"
start_ts="$(date +%s)"
(cd "$work/soak" && node "$repo/bin/shapewall.js" capture >"$work/soak/capture.log" 2>&1) || {
  tail -n 40 "$work/soak/capture.log"
  echo "FAIL: soak capture exited nonzero" >&2
  exit 1
}
end_ts="$(date +%s)"
sleep 1
after_chrome="$(pgrep -fc 'chrome-headless-shell|chromium' || true)"

png_count="$(find "$work/soak/.shapewall" -path '*/captures/*.png' ! -name '*.thumb.png' | wc -l | tr -d ' ')"
expected_pngs="$((pages_count * 2))"
echo "  captured $png_count/$expected_pngs PNGs in $((end_ts - start_ts))s (chromium procs before=$before_chrome after=$after_chrome)"
if [ "$png_count" -ne "$expected_pngs" ]; then
  echo "FAIL: expected $expected_pngs PNGs, got $png_count" >&2
  exit 1
fi
if [ "$after_chrome" -gt "$before_chrome" ]; then
  echo "FAIL: orphaned Chromium processes detected (before=$before_chrome, after=$after_chrome)" >&2
  exit 1
fi

printf '\nPASS: day-to-day QA harness completed cleanly\n'
