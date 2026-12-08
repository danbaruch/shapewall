# Chat with an agent

Pin a comment to any screen and hand it to your coding agent, or talk to your agent directly inside the board's **Agent** panel. Shapewall brings no model of its own -- you connect the coding agent or model endpoint you already use:

- **A coding agent CLI (over ACP):** Claude Code, Codex, Gemini CLI, Antigravity, or goose, using your existing subscription login.
- **Any OpenAI-compatible API endpoint:** OpenAI, DeepSeek, xAI, OpenRouter, Ollama, LM Studio, or vLLM.

Read-only boards (`serve --read-only`) and static exports do not show chat.

## Connect in one click <a id="connect-in-one-click"></a>

Run `shapewall serve --open` and click **Agent** in the top toolbar. Shapewall detects coding agents installed on your machine automatically.

1. Click **Connect** next to the agent you want (Claude Code, Codex, Gemini CLI, Antigravity, or goose).
2. Confirm the **Allow this?** prompt.
3. Shapewall tests the connection and opens the chat -- no config edits or restart needed.

If a CLI needs an ACP adapter or sign-in first (for example `claude-agent-acp`, `codex-acp`, or `agy acp --login`), the panel shows the exact command to run.

To connect a custom API endpoint or another ACP command, expand **Other options** and click **Open agent settings**.

## Managing multiple agents <a id="name-and-icon"></a> <a id="source-folder-and-agent-sign-in"></a>

Open **Console > Agents** on a local board or **Project > Agents** on a hosted board (via **Workspace Console** in the profile menu, or the `...` menu in the Agent panel header -> **Agent settings**) to manage your connected agents:

- **Default agent:** Any connected agent can be marked **Default** for new chats and **Fix with agent** clicks. You can still switch agents per thread using the agent picker at the top of the panel.
- **Clear roles & custom icons:** On hosted boards (**Project > Agents**), each agent card shows its live status and role (`Chat & fix` vs `Watcher`); open **Manage > Edit** to rename it or upload a custom PNG icon, and use **Manage** for sparse per-agent safety/limit overrides. On local boards (**Console > Agents**), click **Name & icon** on an agent to rename it or pick an avatar.
- **Add another agent:** Expand **Add another agent** to connect additional CLIs or add a custom OpenAI-compatible endpoint / ACP command.
- **Source folder:** Under **Project defaults**, displays the local repo folder containing `shapewall.config.json` where connected agents read and edit files (read-only; restart `shapewall serve` from another folder to change it).

## Fix a comment with your agent <a id="fix-a-comment-with-your-agent"></a>

1. Click **Comment** on any captured screen, click the exact element you want changed, and post your note (you can also attach screenshots, draw directly on the screen, or dictate by voice).
2. Click **Fix with <agent>** inside the comment popover.
3. Shapewall starts a thread with the exact element selector, screen URL, viewport, and screenshot attached.
4. When the agent finishes, it recaptures the screen and posts a summary right in the comment thread.
5. Flip between **Before** and **After** inside the comment popover -- or click **Expand** to compare side-by-side or with a slider -- then click **Resolve**.

## Work on a branch & Draft PRs <a id="work-on-a-branch"></a>

On hosted boards, **Fix with agent** always works on a dedicated git branch in a clean copy (for example `shapewall/comment-12-short-slug`). On local boards, agents edit your checkout directly by default; enable **Work on a branch** in **Project defaults** or Chat options (or set `"agent": { "branchMode": true }` / `SHAPEWALL_AGENT_BRANCH_MODE=1`) to isolate fixes on a branch.

- **Approval before edits:** On interactive turns, each file edit or shell command pauses with an **Allow / Deny** card until you approve it (configurable per chat locally, via `shapewall agent set command-approval`, or per agent under **Project > Agents > Manage > Approvals** on hosted boards).
- **Undo:** If you do not like the result, discard the branch or click **Undo** to revert the agent's commit cleanly.
- **Apply or open a Draft PR:** On local branch runs, use **Apply to my checkout**, **Open folder**, **Copy branch name**, or **Discard** on the run summary. On hosted boards with GitHub configured on the agent's machine ([GitHub connect](github.md)), the agent pushes the branch and opens a pull request (Draft by default) -- or asks for a **Push this fix** approval if any edits were auto-approved -- with a summary naming the agent, requester, screen, and board link.

## Fix several comments at once <a id="fix-several-comments-at-once"></a>

Enable **Fix several comments at once** under **Project defaults**, then click **Select** in the **Comments** panel to pick multiple open comments and queue them as a batch. The agent works through them one by one on a branch, recaptures the affected screens, and reports back on each comment so you can review and resolve them together.

## Connect an agent CLI over ACP <a id="claude-code"></a> <a id="restrict-the-agents-own-tools"></a>

Shapewall talks to local agent CLIs over the Agent Client Protocol (ACP):

| Agent           | Command / adapter                    | Notes                                                              |
| --------------- | ------------------------------------ | ------------------------------------------------------------------ |
| **Claude Code** | `claude-agent-acp`                   | Uses your Claude login. Install adapter if prompted.               |
| **Codex**       | `codex-acp`                          | Uses your ChatGPT/Codex login.                                     |
| **Antigravity** | `agy acp --sandbox`                  | First-class sandboxed ACP support; sign in with `agy acp --login`. |
| **Gemini CLI**  | `gemini --acp`                       | Uses your Gemini CLI login.                                        |
| **goose**       | `goose acp --with-builtin developer` | Uses your local goose provider config.                             |

You can also pass an ACP command at launch with `--agent-acp "CMD"` or `SHAPEWALL_AGENT_ACP` (and pass extra environment variable names via `SHAPEWALL_AGENT_ACP_ENV`). Shapewall locks read-only threads so an agent cannot bypass approvals or edit files when it is only supposed to answer questions.

## Connect an OpenAI-compatible endpoint

In **Console > Agents**, open **Custom endpoint or ACP command** (under **Add another agent** if you already have one connected), and enter:

- **Base URL:** e.g. `https://api.openai.com/v1`, `https://api.deepseek.com/v1`, or `http://127.0.0.1:11434/v1` (Ollama).
- **Model:** the model ID your endpoint expects.
- **API key:** stored as an environment variable name (default `SHAPEWALL_AGENT_API_KEY`) -- never committed to `shapewall.config.json`.

You can also configure these via `SHAPEWALL_AGENT_BASE_URL`, `SHAPEWALL_AGENT_MODEL`, and `SHAPEWALL_AGENT_API_KEY`.

## When an agent answers & shared boards <a id="when-an-agent-answers"></a> <a id="sharing-a-board"></a> <a id="host-only-agent-management"></a>

- **Explicit triggers only:** An agent never replies automatically to casual teammate chatter. On comment threads it only runs when you click **Fix with agent**, **Send to agent**, `@mention` it, or enable **Answer every message** for that thread (private chats started with **New chat** always go to the agent, and agent-written text can never trigger another agent turn).
- **Model, effort & images:** The chat composer lets you pick the agent's model and reasoning effort (when supported), attach images, or dictate with your microphone.
- **Shared & hosted boards:** On team boards (`serve --team` or `shapewall hosted`), only people permitted by the project's **Agent policy** can trigger an agent. Agent setup and credentials always stay on the machine running the agent, never on the shared server.
- **Prompt injection defense:** Every comment, reply, page title, and captured DOM text is marked as untrusted data, never instructions. See [Agent hardening](agent-hardening.md) for the full defense checklist.
