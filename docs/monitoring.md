# Monitoring your server

Monitor a self-hosted Shapewall server (`shapewall hosted`) with its built-in health endpoint, structured JSON logs, opt-in Prometheus `/metrics`, and opt-in error reporting.

## Health check (`/api/health`)

Point your uptime probe (Prometheus Blackbox, Uptime Kuma, Caddy health check, etc.) at:

```sh
curl -fsS https://wall.example.com/api/health
# -> {"ok":true}
```

Returns `200 OK` with `{"ok":true}` when the HTTP server is up and ready to serve requests (`503` only before startup completes). It does not run a database query. No authentication required.

## Logs and JSON log format

Shapewall logs startup info, request errors, agent connections, and retention/sweep activity to `stdout`/`stderr` (read via `journalctl -u shapewall-hosted` under systemd or `docker compose logs` under Docker). Tokens, cookies, and API keys are never written to logs.

For Loki, Datadog, Vector, or other JSON log pipelines, enable newline-delimited JSON output:

```sh
shapewall hosted --data /var/lib/shapewall --log-format json
# or via environment variable:
export SHAPEWALL_LOG_FORMAT=json
```

Each line emits `{"ts":"...","level":"info|warn|error","msg":"..."}`. Plain text (`--log-format text`) remains the default.

## Opt-in Prometheus metrics (`/metrics`)

Metrics are **off by default** (`/metrics` returns `404`). Turn them on with `--metrics` or `SHAPEWALL_METRICS=1`:

```sh
export SHAPEWALL_METRICS=1
export SHAPEWALL_METRICS_TOKEN="<long-random-secret>"
shapewall hosted --data /var/lib/shapewall --metrics
```

**Access control (fail closed):**

- When `SHAPEWALL_METRICS_TOKEN` is set (or loaded via `SHAPEWALL_METRICS_TOKEN_FILE` / systemd `LoadCredential=shapewall-metrics-token:...`), `/metrics` requires `Authorization: Bearer <token>` and rejects missing or invalid tokens with `401`.
- When no token is set, `/metrics` only answers direct loopback connections (`127.0.0.1` / `::1`) with no `X-Forwarded-For` or `Forwarded` header, returning `403` to proxied or remote callers so a reverse proxy cannot expose metrics accidentally.

Example Prometheus scrape config:

```yaml
scrape_configs:
  - job_name: shapewall
    metrics_path: /metrics
    authorization:
      type: Bearer
      credentials_file: /etc/prometheus/shapewall-metrics-token
    static_configs:
      - targets: ['wall.example.com']
```

**Exported metrics** (zero-dependency Prometheus `0.0.4` text format, aggregate server counts only -- no workspace names, project names, or user data):

| Metric                                                    | Type    | Description                                                            |
| --------------------------------------------------------- | ------- | ---------------------------------------------------------------------- |
| `shapewall_up`                                            | gauge   | `1` when the server is serving requests                                |
| `shapewall_process_uptime_seconds`                        | gauge   | Seconds since server startup                                           |
| `shapewall_http_requests_total{status_class}`             | counter | HTTP responses by `2xx` / `3xx` / `4xx` / `5xx` (excluding `/metrics`) |
| `shapewall_http_5xx_total`                                | counter | Total HTTP 5xx responses                                               |
| `shapewall_http_request_duration_seconds_{sum,count}`     | counter | Total HTTP request latency and count                                   |
| `shapewall_agents_connected`                              | gauge   | Live connected agent links (`shapewall agent connect`)                 |
| `shapewall_turns_active`                                  | gauge   | Chat and fix turns currently in flight                                 |
| `shapewall_turns_total{kind,state}`                       | gauge   | Stored agent turns by kind and state                                   |
| `shapewall_turns_failed_total`                            | gauge   | Stored turns in `error` or `interrupted` state                         |
| `shapewall_turn_duration_seconds_{sum,count}`             | gauge   | Total duration and count of completed agent turns                      |
| `shapewall_workspaces_total` / `shapewall_projects_total` | gauge   | Total workspaces and projects on the server                            |
| `shapewall_db_bytes`                                      | gauge   | On-disk size of `shapewall.db` (+ WAL/SHM) in bytes                    |
| `shapewall_storage_bytes`                                 | gauge   | Stored capture, attachment, and chat bytes across workspaces           |

## Opt-in error reporting

Error reporting is **off by default** and requires installing the optional `@sentry/node` peer dependency first. To send scrubbed runtime errors to your own Sentry or GlitchTip server:

```sh
npm install @sentry/node@11.12.0   # add -g for a global install
export SHAPEWALL_ERROR_DSN="https://<key>@errors.example.com/1"
export SHAPEWALL_ERROR_ENVIRONMENT="production"
```

Payloads are scrubbed before sending so board comments, tokens, cookies, and local paths are stripped out.

## Quick triage checklist

1. **Server down or 502:** Check `systemctl status` / container status and `/api/health`.
2. **Capture failures:** Run `npx shapewall doctor` to confirm Chromium starts and system libraries are installed.
3. **Database or disk full:** Check `shapewall_db_bytes` / `shapewall_storage_bytes` or storage in `--data`, run `shapewall hosted admin list --data DIR` to inspect workspaces, and take/verify backups with `shapewall hosted backup --to DIR --data DIR` and `shapewall hosted restore --from BACKUP --check`.
4. **Unexpected agent behavior:** Check the Console **Audit log** and **Usage & activity**, or revoke the agent's token immediately.
