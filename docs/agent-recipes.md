# Agent recipes

Copy-paste commands to connect your coding agent to a Shapewall board -- interactively in the board chat, via MCP, or automatically with `shapewall watch`.

## Claude Code

**Interactive board chat:** Run `npx shapewall serve --open`, open **Agent**, and click **Connect** next to Claude Code (install `claude-agent-acp` if prompted).

**MCP in Claude Code terminal / desktop:**

```sh
npx shapewall agent setup --claude
```

**Automatic watcher (`shapewall watch`):**

```sh
npx shapewall watch --exec 'claude -p "Read and fix Shapewall comment #{{id}} on {{page}} ({{url}}): {{body}}. Recapture with npx shapewall capture --page {{page}} and reply."'
```

## Codex

**Interactive board chat:** Run `npx shapewall serve --open`, open **Agent**, and click **Connect** next to Codex (install `codex-acp` if prompted).

**MCP in Codex:**

```sh
npx shapewall agent setup --codex
```

**Automatic watcher:**

```sh
npx shapewall watch --exec 'codex exec "Fix Shapewall comment #{{id}} on {{page}} ({{url}}): {{body}}. Recapture with npx shapewall capture --page {{page}}."'
```

## Antigravity

**Interactive board chat:** Run `npx shapewall serve --open`, open **Agent**, and click **Connect** next to **Antigravity** (runs `agy acp --sandbox`; sign in once with `agy acp --login`).

## Gemini CLI & goose

- **Gemini CLI:** Click **Connect** in the **Agent** panel, or launch with `shapewall serve --open --agent-acp "gemini --experimental-acp"`.
- **goose:** Click **Connect** in the **Agent** panel, or launch with `shapewall serve --open --agent-acp "goose acp"`.

## Local models (Ollama, LM Studio, vLLM)

Open **Console > Agents > Add another agent > Custom endpoint** and enter your local OpenAI-compatible URL (no API key needed for loopback):

```sh
SHAPEWALL_AGENT_BASE_URL=http://127.0.0.1:11434/v1 \
SHAPEWALL_AGENT_MODEL=qwen2.5-coder:14b \
npx shapewall serve --open
```

## Hosted team server (remote agents)

Connect an interactive agent from your workstation to a hosted server:

```sh
npx shapewall agent connect --remote https://wall.example.com --as "Claude (workstation)"
```

Or run a background watcher against a hosted server with a scoped project token (`swp_...`):

```sh
SHAPEWALL_REMOTE=https://wall.example.com SHAPEWALL_TOKEN=swp_... \
npx shapewall watch --remote "$SHAPEWALL_REMOTE" --exec 'claude -p "Fix comment #{{id}}..."'
```
