# Monitoring your server

Monitor a self-hosted Shapewall server (`shapewall hosted`) with its built-in health endpoint, structured logs, and opt-in error reporting.

## Health check (`/api/health`)

Point your uptime probe (Prometheus Blackbox, Uptime Kuma, Caddy health check, etc.) at:

```sh
curl -fsS https://wall.example.com/api/health
# -> {"ok":true}
```

Returns `200 OK` when the HTTP server and SQLite database are healthy, and `503` if the database is unreachable. No authentication required.

## Logs

Shapewall logs startup info, request errors, agent connections, and retention/sweep activity to `stdout`/`stderr` (read via `journalctl -u shapewall-hosted` under systemd or `docker compose logs` under Docker). Tokens, cookies, and API keys are never written to logs.

## Opt-in error reporting

Error reporting is **off by default**. To send scrubbed runtime errors to your own Sentry or GlitchTip server:

```sh
export SHAPEWALL_ERROR_DSN="https://<key>@errors.example.com/1"
export SHAPEWALL_ERROR_ENVIRONMENT="production"
```

Payloads are scrubbed before sending so board comments, tokens, cookies, and local paths are stripped out.

## Quick triage checklist

1. **Server down or 502:** Check `systemctl status` / container status and `/api/health`.
2. **Capture failures:** Run `npx shapewall doctor` to confirm Chromium starts and system libraries are installed.
3. **Database or disk full:** Check storage in `--data`, run `shapewall hosted admin` to inspect workspace quotas, and verify recent backups with `shapewall hosted backup` / `restore`.
4. **Unexpected agent behavior:** Check **Console > Audit log** and **Console > Usage**, or revoke the agent's token immediately.
