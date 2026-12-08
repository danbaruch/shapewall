# Agent recipes

Copy-paste commands to connect your coding agent to a Shapewall board -- interactively in the board chat, via MCP, or automatically with `shapewall watch`.

## Claude Code

**Interactive board chat:** Run `npx shapewall serve --open`, open **Agent**, and click **Connect** next to Claude Code (install `claude-agent-acp` if prompted).

**MCP in Claude Code terminal / desktop:**

```sh
npx shapewall agent setup --claude
```

**Automatic watcher (`shapewall watch`):** Comment JSON is passed on stdin and at `$SHAPEWALL_COMMENT_FILE` (with `$SHAPEWALL_COMMENT_ID` and `$SHAPEWALL_PAGE_ID`):

```sh
npx shapewall watch --exec 'claude -p "Read the Shapewall comment JSON on stdin (comment #$SHAPEWALL_COMMENT_ID on $SHAPEWALL_PAGE_ID), fix the UI, recapture with npx shapewall capture --only $SHAPEWALL_PAGE_ID, and reply."'
```

## Codex

**Interactive board chat:** Run `npx shapewall serve --open`, open **Agent**, and click **Connect** next to Codex (install `codex-acp` if prompted).

**MCP in Codex:**

```sh
npx shapewall agent setup --codex
```

**Automatic watcher:**

```sh
npx shapewall watch --exec 'codex exec "Read the Shapewall comment JSON at $SHAPEWALL_COMMENT_FILE (comment #$SHAPEWALL_COMMENT_ID on $SHAPEWALL_PAGE_ID), fix the UI, and recapture with npx shapewall capture --only $SHAPEWALL_PAGE_ID."'
```

## Antigravity

**Interactive board chat:** Run `npx shapewall serve --open`, open **Agent**, and click **Connect** next to **Antigravity** (runs `agy acp --sandbox`; sign in once with `agy acp --login`).

## Gemini CLI & goose

- **Gemini CLI:** Click **Connect** in the **Agent** panel (uses `gemini --acp`).
- **goose:** Click **Connect** in the **Agent** panel (uses `goose acp --with-builtin developer`).

## Local models (Ollama, LM Studio, vLLM)

Open **Console > Agents** and set up **Custom endpoint or ACP command** (under **Add another agent** if one is already connected), then enter your local OpenAI-compatible URL (no API key needed for loopback):

```sh
SHAPEWALL_AGENT_BASE_URL=http://127.0.0.1:11434/v1 \
SHAPEWALL_AGENT_MODEL=qwen2.5-coder:14b \
npx shapewall serve --open
```

## Hosted team server (remote agents)

Connect an interactive agent from your workstation to a hosted server:

```sh
npx shapewall agent connect --remote https://wall.example.com --name "Claude (workstation)"
```

Or run a background watcher against a hosted server with a scoped project token (`swp_...`; pass `--pass-token` if the child command runs remote `shapewall` CLI commands):

```sh
SHAPEWALL_REMOTE=https://wall.example.com SHAPEWALL_TOKEN=swp_... \
npx shapewall watch --remote "$SHAPEWALL_REMOTE" --pass-token --exec 'claude -p "Read the comment JSON on stdin (comment #$SHAPEWALL_COMMENT_ID on $SHAPEWALL_PAGE_ID), fix it, and reply."'
```
