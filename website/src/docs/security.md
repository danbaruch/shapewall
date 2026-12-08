Shapewall renders your captured screens interactively on the wall so you can click real elements and pin comments -- without letting captured pages run code or leak data.

## Inert live HTML snapshots

When Shapewall captures a screen, it saves a sanitized HTML snapshot alongside the PNG screenshot:

- **No JavaScript runs:** Every `<script>`, inline `on*` event handler, `javascript:` URL, `<iframe src>`, `<object>`, and `<embed>` is stripped at capture time.
- **Strict sandbox & CSP:** Live frames load inside `<iframe sandbox>` with a strict `Content-Security-Policy` (`default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'`), so snapshots cannot run scripts, call APIs, read cookies, or phone home.
- **Separate origin on hosted servers:** On a hosted team server, snapshots can be served from a dedicated `SHAPEWALL_HOSTED_USERCONTENT_ORIGIN` domain for full browser origin isolation.

## Local & hosted access

- **Local board (`shapewall serve`):** Listens on `127.0.0.1` only and checks the `Host` header. Your local browser signs in via a one-time terminal link (`--open`).
- **Team mode (`serve --team`) & hosted server (`shapewall hosted`):** Uses passwordless WebAuthn passkeys or verified Tailscale Serve identity headers, role-based access (`owner`, `admin`, `member`, `viewer`), scoped project tokens (`swp_...`), and full audit logging (explore [Usage](/demo/console.html#/w/ws_4c756d000000000000000001/usage) and [Activity](/demo/console.html#/w/ws_4c756d000000000000000001/activity) in the live demo).
- **Guest share links:** Off by default per workspace (enabled in Workspace Settings, then created per project). Guests cannot manage settings, view private checks, or trigger agents.

## Secrets and files

- `shapewall init` adds `.shapewall/`, `shapewall-export/`, and `*.auth.json` to `.gitignore` automatically.
- API keys, GitHub tokens, and webhook secrets live in environment variables or `0600` files -- never in `shapewall.config.json` and never printed in logs.
- Uploaded comment images (PNG, JPEG, WebP, GIF -- never SVG) are byte-sniffed, validated for dimensions and size, and stripped of metadata (PNGs are decoded and re-encoded; JPEG, WebP, and GIF are parsed to drop EXIF, XMP, and comment chunks).

## Agent safety

Comments, replies, and captured page text are untrusted input. Shapewall wraps all board content as data, requires explicit human triggers (`Fix with agent` or `@mention`), isolates code changes on git branches with approval prompts, and blocks private/metadata IPs in agent browser checks. See [Agent hardening](/docs/agent-hardening) and [Agent capabilities](/docs/agent-capabilities).

## Known limits <a id="known-limits"></a>

- **Canvas & WebGL:** Interactive DOM pinning works on HTML/SVG elements; canvas-only screens still capture as crisp PNGs and accept coordinate pins.
- **Third-party fonts/images blocked during capture:** If a captured page fails to load an image, the snapshot shows the same broken state (helpful for spotting missing assets).
- **Prompt injection:** No framing eliminates prompt injection 100% if an agent is given unrestricted shell access on untrusted input. Keep shared-board agents scoped, on branches, and sandboxed ([Agent hardening](/docs/agent-hardening)).
- **Browser speech dictation:** Clicking the microphone icon uses your browser's built-in speech recognition service (in Chrome, audio is processed by Google).

To report a security issue, see `SECURITY.md` in the repository or use the [contact page](/contact).
