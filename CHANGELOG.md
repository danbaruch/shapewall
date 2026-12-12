# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/).

## Unreleased

## 1.5.0 - 2026-12-12

### Added

- **Fix a pin with a local coding agent.** Open your own text pin, select Codex, Claude Code, Antigravity or goose, and review the request and project folder. When you approve, the agent can edit that checkout. Review the recaptured page before resolving the pin. From the terminal, use `shapewall agent fix ID --agent NAME`.
- **Recapture from the board:** One Recapture menu in the board's top bar (in More on a phone) recaptures all pages, the focused group, pages you tick in the sidebar, or pages with open comments, each with its page count. On a local board it captures right away and can run Checks after. On a hosted board a machine running `shapewall watch --remote` with a push token takes the job and pushes just those pages; the board shows each page capturing, "Recapturing 3 of 12" with Cancel, and any failures. With no machine connected it shows the `shapewall push --pages ... --capture` command to copy. This is on by default for `shapewall watch --remote`: when its token has the `push` scope and a `shapewall.config.json` is in the folder, members of the project can ask that machine to recapture pages from its config and push them. It says so when it starts; turn it off with `--no-board-recapture`. These pushes are paid for by the job and do not count against the token's hourly push limit.
- **Update available:** When a newer Shapewall is out, the person who runs it (on a team server, each workspace's owners and admins) sees a dot on their avatar and an Update available row at the top of the profile menu. It opens About and updates on the version jump, a What's new link to the release notes, and the commands to update for an npm project, a git clone or a hosted server, each with a Copy button (or Update now where an update helper is set up). Nobody else sees it, and a static export or the public demo shows none. To find out, the server asks the npm registry for the latest version number once a day, nothing else; the browser never does. Turn it off with `SHAPEWALL_UPDATE_CHECK=off`.

### Changed

- **Navigation:** The top of the sidebar says where you are: the workspace and the project you are in, on the board and in the console. Click it (or the logo, with the sidebar collapsed, or the title on a phone) for the workspace's projects, Workspace home, Members and Workspace settings, your other workspaces, and Create workspace in the console. Account and security, appearance and sign out stay in the menu under your avatar. The sidebar's Workspace and Account and security rows are gone, and on the board so is the Board row: the switcher, search and the page tree lead. Guests, share links and public boards keep the plain board name.
- **Console on phones: one section picker:** Workspace pages and Account and security pick the section from one button that names where you are and opens the full list, grouped like the sidebar. The sideways row of pills that showed three sections and hid the rest is gone.
- **Workspace console tidy-up:** Pages keep the same left edge as you move between them. API tokens made for an agent say which agent and offer Manage agent; the filters read Active, Stopped, Revoked or expired and All, and agree with the stopped-token notice. One filled button per page for its main action, the rest outlined. The workspace is renamed with a Rename button and dialog, like a project. The Audit log sits beside Activity under Usage & activity. People has Invite people on every tab. Token and share link rows line up in columns. Workspace settings and agent lists use shorter copy ("Trusted members").
- **Phone layouts:** On a phone the board has an Agent button beside Comments, carrying the agent activity mark; the More menu keeps screen size, pages and journeys. Member rows put the role picker beside the name, Access shows a person's level beside the name, and an agent's details read as label and value with Edit and Revoke on the same left edge. Agent safety toggles show the project default and what the setting does on one line, and a row keeps its height when a setting turns Custom.
- **Getting around the console:** On a phone a project page leads with an All projects back link.
- **Comment card on desktop:** A new comment is the text and one row of buttons: attach and draw on the left, the microphone and Post on the right, and Cancel is the X beside the page name. Once you draw, the ink, Undo and Clear take a line of their own.
- **Checks put performance and accessibility first:** The overview, the issue list and the tabs lead with Performance and Accessibility; SEO comes last.
- **Roomier Agents and Notifications pages:** Agent rows on a project's Agents tab are laid out in columns with the owner and mode on their own line, and notification channels have more space between rows.
- **One page width across the console:** Every workspace, project and account page uses the same column, which widens on large and ultrawide screens.
- **Smoother sidebar:** The sidebar slides open and closed instead of snapping (no motion with reduced motion on).
- **Steady panel tabs:** Comments, Agent and Checks in the top bar keep their size and place; only the panel under them resizes.
- **Hover on every control:** Segmented controls, tabs and filter pills show a light background (or a faint underline) on hover.
- **Simpler agent chat:** Thumbs up and down rate an answer in one tap, with no reasons form or note. Prompt chips are shown in the demo only; a real agent gets an empty box. Read aloud uses your browser's voices: pick a voice and a speed. The downloadable natural voices are off for now.
- **Microphone and Send as a pair:** In the agent chat and in comment and reply boxes the microphone is a quiet grey circle the same size as Send (32 px on a desktop, 44 px on touch), and Post, Save and Cancel beside it are 32 px tall. While it listens it turns into a grey Stop with a pulsing ring, in the same place, so only Send is filled with the accent colour.
- **Agent rows on phones:** On a project's Agents tab, the agent's details and its Manage button line up with the agent's name.
- **Account and security:** Notification copy says what each field is for and how to find your chat IDs; chat ID fields fold away when chat messages are off. A personal destination is removed with a labelled Remove button, and signing out a device is no longer a red button.

- **Product tour and guides.** The new tour and four captioned walkthroughs cover setup, a local Codex edit, signed-in captures and team access.

### Removed

- **Select text on live pages:** The page bar no longer has Select text. Comments already record the text of the element they are pinned to, and Open in a new tab (↗) opens the page for copying.

### Fixed

- **Typing on a phone.** The reply and agent chat controls stay above the on-screen keyboard as the viewport changes.
- **Dictation in the chat:** Starting and stopping dictation no longer shifts the buttons: Cancel, Stop and Send sit exactly where attach, the microphone and Send were.
- **Phone Agent sheet:** The composer stays at the foot of the sheet. Only the conversation scrolls; a drag or the keyboard opening no longer scrolls the whole sheet and leaves a gap under the composer.

## 1.4.0 - 2026-12-10

### Added

- **Rename a project:** Project settings has a Rename action next to the project name. Admins and owners can use it, and each rename is recorded in the audit log. The project's id, board address and tokens stay the same.
- **Keyboard shortcuts sheet:** Press `?` on the board (outside a text field) for the list of board shortcuts. It is also in the command palette.
- **Who is viewing:** The viewer count on hosted boards opens a list of who is here, with Follow beside each person. Your own other tabs count once.

### Changed

- **One phone look across the board, chat and console:** Small print is at least 12 px on phones everywhere (badges, menu headings, captions, the footer version), and every text field is 16 px there so iOS does not zoom in. Cancel buttons look the same in every dialog. Sideways-scrolling rows (tabs, filter pills, prompt chips, wide tables) share one edge fade. Times read the same everywhere ("3 days ago", "1 week ago", never "last week"). Toasts on the board use the console's type size on phones, and an empty chat history uses the standard empty state.
- **Badges explain themselves on a tap:** Badges whose meaning was only in a hover tooltip (Revoked, Checks included, Passcode, roles, token scopes, sessions and more) open the same explanation on a tap on phones. **Create token** says under the button why it is not ready yet.
- **Quieter Revoke on share links and tokens:** On phones Revoke is a normal button at the right end of the row's last line, beside the expiry, instead of a full-width red button on every row. It still asks first.
- **Agent chat on phones:** The Agent sheet has one header row less: the agent, the chat's **...** menu and the close share a row above your chats, and while you type with the keyboard up that row of chats steps aside so more of the conversation shows. Prompt chips and wide tables in answers fade at an edge with more behind them, and table columns keep a readable width instead of one word per line. In a shared chat the Send to agent button carries its name on phones. Answer chips (like a page name) are 26 px tall with a full-size tap area; the composer's hint is one short line ("Ask about this board"); the shared chat in your chat history shows its time and message count instead of repeating "Shared with everyone"; an agent that only reads and answers is badged **Chat**, not **Chat & fix**.
- **Guardrails form:** Member chips are finger-sized on phones, Save and Reset stay on the right when they wrap, and leaving the page with unsaved guardrails asks first.
- **Compare on phones:** The swap button is a full 44 px square.
- **Console on phones:** A button beside a card's or row's text now goes under it, full width, so the text keeps the card's width (Share links, Make default, Configure guardrails, signed-in devices, notices). The project page drops the breadcrumb on phones: the title switches projects, Open board sits beside it and the line under it is shorter. Tab rows and the Usage filters fade at an edge with more to scroll and keep the current tab in view. On an agent's page, Who can use this agent and Approvals are one card with Change on the right of each, Safety & behavior and What it can do sit flat in the card, and the link back to the agents list sits right above the agent. Revoke on share links and tokens shares the row with the other action, as a full button. Dialog actions stay pinned to the bottom of the sheet while the form scrolls, fields use 16 px text so phones do not zoom, and help tips, inline links and Usage chart controls have finger-sized targets. With a phone on its side the top bar scrolls away.
- **Clearer times:** "Last last week" and "last 6 days ago" now read "last opened 1 week ago", "last push 6 days ago", "last sent" and "Not opened yet"; the agent fact "Shapewall" reads "Shapewall version". The note on removing a board sits under the board list.
- **Project guardrails:** The project's agent policy is now called **Project guardrails** everywhere. It is split into **Who can send work**, **Defaults** and **Hard limits**. The shell, browser and draft pull request switches read as limits and show what is in effect on the agent's machine, for example "Allowed here, but off on its machine". The trust tier picker runs Solo, Team, Open, with one line each on what it allows and a link to the tier table. Saving guardrails that let nobody send work now warns first and asks for confirmation.
- **Manage agent:** The agent header now shows labelled facts, including **Responds to**. **Make default** has its own row and its own toast. Each per-agent setting shows its project default, or Custom with Reset beside it. Choosing the project's value again removes the override, and existing rows that equal the default now read as **Project default**. Watchers hide the switches that only connected agents use, with one line saying why. Someone who did not connect the agent sees which changes only the connector can make before saving, and an invalid limit says what is wrong.
- **One address per agent page:** Project tabs and agent pages are now separate history entries and each has its own window title. The older `/w/<workspace>/agents/<project>/<agent>` links redirect to `?tab=agents&agent=`.
- **Agent tokens:** API tokens shows which agent uses each token, with a **Manage agent** link. Revoking an agent's token says which agent will disconnect. Tokens that may take comments but are not listed as agents are marked and named.
- **Remove board moved to Settings:** Removing a board is now in the project's danger area and needs the board's name typed out.
- **Agent opens your private chat:** The **Agent** button now opens your most recent private chat with the agent (a new one if you have none, saved when you send the first message), where every message gets an answer. The shared **Board chat** is one pick away in your chats, marked as shared with everyone on the board; there the agent answers only when you `@mention` it unless **Answer every message** is on.
- **One name per agent action:** **Fix with <agent>** starts a fix (also for another try), **Send to agent** asks about a comment without fixing it, and **View the fix** shows the result. In a shared thread the plain send button now says **Post without asking the agent**.
- **Tidier chat menu:** The chat's **...** menu keeps this chat's actions, read aloud and the shared thread's **Answer every message**. What the agent can do comes from its real settings, and the commands for Claude Code / Codex sit folded under **Agent** with the full command visible.
- **Model and effort menus:** Older versions of a model family fold under **More models**, so **Effort** stays in view. "Xhigh" reads **Extra high**, and a default model shows the model it runs.
- **Signed-in devices you can read:** Account and security groups sessions from the same device and address into one row with a count and the latest use, marks this browser, and says "All signed in by tailnet" once instead of on every row. "Sign out of this browser" sits on its own row and asks first; "Sign out other devices" stays in the header. Account activity folds repeated sign-ins into one line with a count and shows more on request.
- **Account page navigation:** The section list now includes Sign-in and Delete account, highlights the section you are reading, keeps the address in step, and stays pinned at the top on phones. The page title matches its heading.
- **Personal notifications:** The form shows when there are unsaved changes, warns before you leave with them, and "Send test" waits until your changes are saved. Removing a destination asks first. Examples in the fields are marked "e.g.".
- **Workspace Activity and Audit log:** Each page says what it is for: Activity is the readable feed of what people and agents did, Audit log is the complete record with filters and export. Activity shows only the fields that changed, in the words the settings screens use, and wraps on phones. The circular links between Activity and Usage are gone.
- **Workspace rail:** Agents and API tokens across all projects have their own entries, and an unknown workspace address opens Projects.
- **Workspace copy:** Settings says that switches save at once and lists only what you can change; Access explains its icons and tells same-named tokens apart; Notifications, Add channel, Usage and Invites use plain words and say what is missing.
- **Pins show the comment number:** A pin's badge is the comment's `#id`; the reply count is in its label and preview.
- **New comments open straight away:** After Post, the new thread opens and comment mode turns off, on desktop and on phones.
- **Wider comments panel on big screens:** Past 1920 px the right panel grows to about 500 px, small text gets a 12 px floor, card titles use free space instead of truncating, and Fit uses more of a wide canvas.
- **Clearer comment filters:** Agent and thread states are grouped, labels match the list's chips, and "@me" is the one word for mentions of you.
- **Compact reaction pills:** Emoji reactions are small pills (emoji and count) on every screen size instead of large circles on phones; your own reactions have an accent tint and outline. Taps on phones still get a full-size target.
- **Phone thread sheet shows the comment first:** On phones, **Fix** shares the row with previous / next, resolve and more instead of a band of its own; Reopened and agent states sit above the comment as small chips; the title is one line with an icon for the capture; the drawing, pinned element and page notes share one line of chips; and the reply box is one line (image, draw, text, mic, send) until the reply needs more room. On hosted boards the agent buttons sit under the comment on phones.
- **Phone comments list starts higher:** The state and mention filters fold under a **Filters** button beside the search (with a count when one is on), the search says "Search comments", and page chips are 12 px.
- **Phones held sideways:** The comments sheet scrolls as one, so comments show; a thread uses the dialog's full height; dialog headers and margins are slimmer under 500 px tall.
- **Smaller phone fixes on the board:** The viewer chip in the top bar is an eye that explains itself on tap; Checks' refresh sits beside the environment instead of on a row of its own; the More sheet's labels and the Checks summary are 12 px; the More button's agent count is readable.
- **Threads sit beside their card:** An open thread on desktop goes into free canvas beside its page when there is room, shows "N of M" between Previous and Next, and links web addresses in messages.
- **Agents panel on phones:** Each agent's Chat button sits under its name, full width, with Manage beside it, instead of squeezing the description into a narrow column. Small print there and in the chat is 12 px on phones.

### Fixed

- **Chat image thumbnails:** A page screenshot attached to a chat message shows as a thumbnail instead of a sliver a few pixels wide.
- **Card tooltips on touch:** A card badge's tooltip (like a compare change) no longer stays open after a tap; it closes on the next touch, scroll or zoom.
- **Guest drawing note:** "You can still draw on the page" shows only where drawing is offered.
- **Element tag and draft pin:** The tag naming the element you are commenting on stops short of your draft pin instead of running under it.
- **Agent chat on a phone on its side:** The Agent sheet fits a landscape phone: its header is one row, the prompt chips give way, and the conversation and the composer (with Send) stay on screen instead of the composer falling off the end.
- **Chat settings fit the screen:** The chat's **...** menu no longer runs past the bottom of a phone screen; it scrolls inside.
- **Long permission buttons wrap:** "Allow edits to <file> in this chat" wraps inside its button on phones instead of running past both edges.
- **Agents know who they are:** An agent is told the name and `@handles` it goes by on the board, so a message that mentions its own handle reads as talking to it.
- **Mentions that reach nobody say so:** A chat message, comment or reply that mentions an agent handle that gets no answer there shows a short line under it with the handle or button that works. The `@` list and the mention filter show each agent once (with **Chat** or **Watcher** when two share a name) and no longer offer names of plain login tokens.
- **Usage and model chip:** The usage control is a still pie with its percent, not a spinner-like arc, the model chip no longer cuts off its name, and the token breakdown names cached tokens.
- **Agent badge:** When comments only wait for someone to review them, the count on **Agent** (and on the phone's **...** button) is a quiet outlined count that says "wait for you to review", not an alert.
- **Chat titles:** Automatic chat titles no longer end with a period, and titles saved earlier show without it.
- **Fix notes say what works:** After a fix is recaptured, the note on the comment says to reply with what is still wrong and choose **Fix with <agent>** again. It no longer asks for a "not yet" reply, which never started another fix.
- **Disabled Save looks disabled:** In dark mode, Save in the agent dialogs (Edit, Who can send work, Approvals) no longer looks clickable when there is nothing to save.
- **Tailnet sign-in keeps your link:** Opening a board or page link in a browser that is not yet signed in through the tailnet now lands on that link after sign-in instead of stopping at "You are signed in as". Only same-site paths are followed. The sign-in page no longer asks the server for passkey options when Tailscale is the only sign-in.
- **Ended sessions say why:** A session ended by the device limit, by expiry, by the server operator or from another device is recorded in Account activity, and that browser's sign-in page says why in one line instead of signing straight back in. The device limit now ends the least recently used session and never the one just signed in. The reason is kept for 30 days.
- **Removing claim access asks first:** "Remove claim access" on API tokens confirms and says what stops working.
- **Checks say "Not checked":** A Checks category no view was checked for reads "Not checked", never "No issues".
- **Reopened threads:** Reopening a thread clears an agent's old status in the list, pins and thread; older rows that carry both show it as past history.
- **Phone board chrome:** On phones the viewers and Follow chips share one compact row, hide under an open sheet, and the demo's Try this chip sits in the tools row instead of stacking on it.
- **Mention picker:** It no longer offers the system user or yourself.
- **Composer and board details:** Drawing no longer moves the composer's buttons; narrow (phone) cards keep their comment badge; the capture dot turns grey when captures are over a week old; the Views menu shows an off state; pin dots and history badges have 24 px targets; Tab reaches viewers and Follow before the cards, and a focused card has a clear ring; the before and after ring no longer hides the change; plainer wording in several places.
- **Phone keyboard no longer hides the composer:** On phones, the comment thread, Agent and other bottom sheets now sit on top of the on-screen keyboard, so the reply box keeps its whole button row (image, Draw on the page, microphone, send) in view. Typing a rating note or editing a message in the Agent sheet scrolls the field into view together with its Cancel / Save buttons.
- **Live demo: the agent answers what you asked:** In the live demo, **Fix with <agent>** talks about the element and page the comment is pinned to, the chat answers questions about a page with that page's open comments, and requests the demo cannot answer get a plain note on what it can do. The agent's reply on a fixed comment now says to reply with what is still wrong and choose **Fix with <agent>** again, which runs the fix on that reply, and the demo no longer claims a page was recaptured.
- **Live demo: agent settings work as in the app:** Per-agent settings in the demo show **Custom** and **Project default** and reset as the app does, and only the person who connected an agent may loosen its settings or widen who can use it.
- **Live demo copy:** The Notifications page has the right tab title, and the Checks sample data no longer uses builder wording.

### Upgrading

- Hosted servers (`shapewall hosted`) apply one additive database migration on their first start: migration 30 adds the `ended_sessions` table, which keeps why a session ended for 30 days. Back up first with `shapewall hosted backup --to DIR`. To roll back to 1.3.4, drop `ended_sessions` and remove version 30 from `schema_migrations`.

## 1.3.4 - 2026-12-08

### Changed

- **Two agent guides instead of six:** The agent docs are now [Agents](https://shapewall.com/docs/agents) (which mode to pick, Board Chat, MCP, `AGENTS.md`, `shapewall watch` and copy-paste recipes) and [Agent security](https://shapewall.com/docs/agent-security) (prompt injection defenses, Solo/Team/Open capability tiers, `shapewall agent sandbox` and a printable hardening checklist). The old `/docs/chat`, `/docs/agent-workflow`, `/docs/agent-recipes`, `/docs/agent-hardening`, `/docs/agent-capabilities` and `/docs/starter-agent` pages redirect to them, and every link in the CLI, `shapewall doctor` and the app points at the new pages.
- **Accurate docs:** A full accuracy pass across the docs fixed CLI flags and exit codes, `shapewall.config.json` fields, checks and journeys, ACP adapters, the `watch --exec` contract, MCP tools, GitHub and notification setup, and solo vs team behavior. Troubleshooting now lives in the [FAQ](https://shapewall.com/docs/faq).
- **Smaller package:** Contributor-only docs (architecture, design system) moved to `docs/internals/` and are no longer shipped in the npm package.

### Fixed

- **Solo sign-in instructions:** The local sign-in screen and the passkey notice now give the right command, `shapewall serve --open`.

## 1.3.3 - 2026-12-08

### Changed

- **Clearer Board Chat options & direct Agent settings link:** Replaced the Board Chat header's sliders icon with a compact menu trigger (`...`), organized the popover into labeled **Agent**, **Project setting**, **Read aloud**, and **This chat** sections, opened top mobile InfoTips downward so they never cover the Agent header, and linked **Agent settings** directly from both the Agent dropdown and Chat options in hosted and demo modes.
- **Sparse per-agent settings overrides:** Per-agent settings in **Manage <agent>** now store only explicit overrides on top of project defaults (showing **Project default** vs **Custom** with per-field **Reset** and **Reset all** actions), enforce stricter board-level draft-PR guardrails, prevent non-connectors from loosening an agent's safety policy, and warn before leaving with unsaved edits.
- **Wider optional peer dependency ranges:** Relaxed optional `@sentry/node` and `lighthouse` peer dependency ranges (`^11.0.0`, `^13.0.0`) so `npm install shapewall` installs cleanly alongside other minor versions.
- **Public project confirmation & stronger share passcodes:** Making a hosted project public now opens a confirmation dialog naming what becomes visible, and passcode-protected share links require at least 8 characters with tighter rate limiting.

### Security

- **Recovery session & auth hardening:** Restricted recovery-code sessions from dismissing owner security notices or calling write endpoints until passkey setup completes, surfaced non-dismissable held-passkey banners across active sessions, rotated session cookies on reauthentication upgrades, enforced `adminIdle` by caller role on writes, bounded in-memory rate-limit maps with IPv6 `/64` bucketing, added dedicated upload rate limits, and rechecked shell permission before approving command cards.

### Fixed

- **Agent claim lifecycle & routing:** Fixed stale claim cleanup so active claim holders can finish work and dead tokens move comments to `needs-human`, fixed mention-only default-agent routing on plain comments, isolated reply errors from status updates in remote agent links, rejected turns with `agent_busy` when queues are full, expanded live change events (including live agent icon updates), and cleared imported local `queued`/`working` statuses.
- **Capture preservation, pin re-anchoring & import integrity:** Preserved each failing page's last good capture on partial recapture failures, re-anchored pins on screenshot view using element maps, added PID-namespace/hostname lock safety, checked push upload sizes before committing, stabilized import fingerprinting, preserved staged images for active import sessions, and refused starting against a newer database schema.
- **Agent browser teardown, docs parity & UI resilience:** Serialized agent-browser teardown so profile directories are cleanly removed on close/dispose, aligned CLI/config/hosted docs with the actual implementation, fixed same-host port-change rebind warnings, refreshed console session state on `401 signed_out`, fixed skip-to-content focus, validated demo `localStorage` state on load, capped Markdown block recursion depth, honored `prefers-reduced-motion`, RFC 2047-encoded non-ASCII SMTP subjects, and fixed public changelog formatting.

## 1.3.2 - 2026-12-07

### Added

- **Custom uploaded icons for hosted agents:** Hosted team workspaces can upload a custom picture for each agent in **Edit agent** (validated and normalized to a 256x256 PNG, served to signed-in workspace members on Console and Board, and cleaned up when switching back to a built-in icon). Picture upload stays disabled in the static public demo.

### Changed

- **Single-model Console IA for per-project Agents and API tokens:** Removed duplicate `Agents` and `API tokens` entries from the **Workspace-wide** sidebar so per-project resources live inside each project; added **My agents** inside projects for non-admin members; unified **Who can send work** wording; and kept legacy `/agents` and `/tokens` deep links valid as read-only overviews.
- **Per-agent safety, behavior, and limit setup:** Moved per-agent safety switches (draft PRs, `@agent` mention trigger, shell commands, browser actions, maximum trust tier) and collapsible daily/concurrency limits directly into **Manage <agent>**, while collapsing **Project guardrails & defaults** into a disclosure row on **Project -> Agents**.

### Security

- **Dependency security updates:** Updated `zod` and `minimatch` to resolve Dependabot alerts.

### Fixed

- **Docker capture readiness:** Fixed readiness waits during Docker-based captures.

### Upgrading

- Self-hosted servers (`shapewall hosted`) automatically apply additive schema updates on startup to store per-agent settings and custom agent icons. Back up first with `shapewall hosted backup --to DIR`; downgrading to `1.3.1` after upgrading is not supported.

## 1.3.1 - 2026-12-05

### Added

- **Whiteboard export (Excalidraw, tldraw, Mermaid, and grouped PNGs):** Added `shapewall export --format excalidraw|tldraw|mermaid|images` (with `--journey`, `--viewport`, and `--no-arrows`), a compact in-board **Views -> Export for whiteboard** dialog with live Mermaid preview and one-click copy, and a read-only `whiteboard_manifest` MCP tool across both local and remote/hosted MCP servers so coding agents can push captured screens and flow coordinates into FigJam or Miro.
- **Smart flow-arrow filtering:** Automatically filters repeated navbar/sidebar hub links on whole-board whiteboard exports (defaulting arrows off on whole-board Excalidraw/tldraw exports and on for Journeys and Mermaid flowcharts).

### Fixed

- **tldraw v2 import compatibility & phone dialog polish:** Updated `.tldr` schema sequences and ProseMirror `richText` nodes so exported `.tldr` files open cleanly in live `tldraw.com` with zero migration or editor errors, and tightened the Mermaid Copy button label on narrow phone viewports.
- **Cross-platform, fresh-install, and end-to-end reliability:** Added full-suite CI verification for packed-tarball solo-engine installs, WebKit (Safari engine) rendering, macOS and Windows core checks, hosted SQLite upgrade and CLI backup/restore parity, Notifications and Whiteboard Export UI flows, and rendered website/docs link and anchor checks.

## 1.3.0 - 2026-12-05

### Added

- **Unified hosted & local notifications engine:** Added workspace-global and per-project notification channels for Slack, Discord, Buzz, Telegram, Email (BYO SMTP or Resend), and signed webhooks, plus personal user notification preferences, multiple personal destinations, opt-in `notify` token/MCP scope, CLI `shapewall notify add/remove/list/test`, SSRF/DNS/SMTP hardening, and dedicated Workspace, Project, and Account Notifications pages.
- **On-board `@me` mention triage:** Added an unread mention badge, soft self-mention pill highlights, and quick filtering for comments mentioning you directly on the board.
- **Project details card & Account mobile jump pills:** Added a `Project details` card (name, slug, copyable Project ID, created date) above `Delete project` on Project Settings, and horizontal section jump pills on phone widths in Account and security.

### Changed

- **Console information architecture overhaul:** Split the sidebar cleanly into **Projects** vs **Workspace-wide** sections with explicit `Project`, `Workspace`, and `Personal` scope badges; consolidated Project settings into five dedicated tabs (`Boards & sharing`, `Agents`, `API tokens`, `Notifications`, `Settings`) with smooth tab/panel transitions; unified `Usage & activity` and `People` hubs; and split the live demo into two projects (`Brackwell` and `Lumen Notes`) so workspace-global vs project-scoped settings are immediately clear.
- **Overhauled Project Agents & Agent policy flow:** Moved agent onboarding into a clean `+ Connect agent` dialog once a project has agents; rebuilt **Agent policy** into three clear sections (`Who can send work`, `Triggers & daily limits`, `Safety & capabilities` including shell/browser limits and model tier) with a workspace member pick list instead of a raw handle input and dirty-aware `Reset`/`Save` controls; and unified the demo Console Agents view with the real hosted Agents pages.

### Fixed

- **Console settings state transitions, touch targets, and accessibility:** Decoupled Account `Personal destinations` out of the main preferences `<form>` so adding/removing destinations never clobbers unsaved notification edits; prevented browser/Android Back from dismissing sticky one-time secret dialogs (`SecretResultDialog`); fixed watcher-only agent role badges (`Watcher` vs `Chat & fix`), post-revoke navigation from Agent Manage view, and cross-tab `Agents` / `API tokens` count syncing; fixed popover exit-ghost double-flash on click-away; wired reactive `#hash` scrolling for `/account#account-notifications`; raised mobile tab bar touch targets to 44 px; and hardened dialog error clearing, keyboard submit, and screen-reader semantics across all console settings pages.

## 1.2.6 - 2026-12-02

### Changed

- **Clearer multi-agent role labels across board and console:** Added `Chat & fix` vs `Watcher` role badges on the Project page Agents card, unsplit Board Agents panels, and mixed Send-to-agent menus; added a `Picks up queued comments in the background` capability line on background watcher cards; appended `· Chat` / `· Watcher` to multi-agent Follow chips with role-specific tooltips; and labeled hosted agent comment replies `AGENT · WATCHER` or `AGENT · CHAT` when the project's agent list identifies their role.
- **Tailscale Signed-in devices polish:** Extracted Tailscale peer node names (`ComputedName` / short `Name`) from `whois` and appended them to tailnet session device labels (e.g. `Chrome on Linux · surface`), while capping repeated fresh sessions from the same `(device, ip)` at `3` without lowering the `20`-session cap across distinct devices.
- **Direct Project Agent Policy links:** Added an `#agent-policy` anchor with smooth scroll on the Project page and linked directly to it from the Manage Agent **Who may send it work** card and audience dialog.

### Fixed

- **Board top bar spacing & inline code in comments:** Snapped the `Follow <agent>` and `<N> viewing` bars up to `top-3` (phone `Follow` at `top-16`) when no canvas tip or banner is visible; rendered single-line `` `code` `` spans in comment threads as monospace code chips instead of raw backticks; and fixed `agent-browser-sandbox` E2E test resilience when Chromium commits `chrome-error://` asynchronously after blocked navigation.

## 1.2.5 - 2026-12-02

### Security

- **Hardened PNG decoding, WebSocket presence, SSRF, and external URLs:** Validated PNG dimensions, interlace, and decompressed size before decoding across push, comment media, diff, and CI image paths; added WebSocket backpressure checks to presence broadcasts and SSE stream caps to local board events; restricted external links to `http`/`https` via `safeHttpUrl`; expanded egress/SSRF checks to reject link-local, unspecified, multicast, and special IPv6 ranges while keeping configured loopback dev origins; updated `ws` to `8.23.1` and `cross-spawn` to `7.1.2`.
- **Tightened hosted agent approvals, turn revocation & chat attachments:** Enforced live agent, audience, owner, and `approvals: none` checks on hosted watch approvals; cancelled active turns and agent links immediately on policy/audience narrowing or workspace, project, board, and account deletion; cleaned hosted chat image attachments, re-checked session and thread access after async validation, and hardened sandbox CSP/CORP headers; enforced passkey checks on tailnet unlink and sliding renewal on local account cookies.

### Fixed

- **UI/UX, accessibility & state-machine polish:** Kept the Before/After compare slider knob and corner labels sticky inside tall scrollable captures and automatically fell back History to slider layout on narrow screens; decoupled `InfoTip` help buttons from `<label>` wrappers so clicking labels focuses their inputs; fixed Usage dashboard layout save races, Edit-layout `Escape` dismissal when confirmation dialogs are open, `TurnDrawer` focus restoration on `Escape`, and Chart/Table toggle `aria-label`s; hardened Console async loading/pagination deduplication, form submission guards, per-dialog action error isolation, chat search refresh after rename/archive/delete, Journey delete confirmation reset/cancel, and 44 px mobile touch targets.

## 1.2.4 - 2026-12-01

### Added

- **App-wide contextual tooltips & `InfoTip` helper:** Added concise hover/focus tooltips and subtle `?` `InfoTip` help triggers across Settings & Agents (including Project defaults), Board & Checks (Web Vitals `LCP`/`TBT`/`CLS`, category summaries, SEO, batch fixes, compare/history/journey bars, network warnings, presence), Chat (Respond, Read aloud, run summary actions, permissions), Share, and Console/Account/Usage/Activity. Upgraded `<Tooltip>` to keep disabled-button hover explanations reachable everywhere and prevented tooltips from auto-opening on overlay focus or touch taps while keeping mobile `?` taps open until dismissed.

### Changed

- **Full-width Before/After comment preview & compare lightbox:** Expanded resolved-comment Before/After previews to full width inside the comment popover with a clean **Before** / **After** flip toggle and **Expand** button opening a large **Before & after** modal with **Side by side** and **Slider** modes plus **Near the pin / Whole frame** (`Esc` closes only the lightbox). Unified the connected-agent rename/icon button label to **Name & icon**.

## 1.2.3 - 2026-11-30

### Changed

- **Streamlined local and demo Console Agents page:** Removed the redundant top default-agent radio list in favor of a `Default` badge and inline **Set default** action on each connected agent row; tucked unconnected CLIs and custom endpoint setup into a collapsible **Add another agent** drawer (auto-open when no agent is connected); moved the bottom **Chat connection** form into a **Custom endpoint or ACP command** modal dialog; and renamed **How fixes run** to **Project defaults** (explicitly scoped to every agent in the project) with the compact **Source folder** row included.

## 1.2.2 - 2026-11-30

### Added

- **Antigravity CLI (`agy acp --sandbox`) first-class support:** Added Antigravity across ACP agent detection, Settings presets, read-only mode locking (`default` and `plan`, filtering out `accept-edits` and `auto`), login hints (`agy acp --login`), hosted/device agent kinds, Demo Console, and chat docs.
- **Self-hosted GitHub App support (`shapewall github app-setup`):** Shared team agents can now authenticate with a private GitHub App owned by your account or org (`SHAPEWALL_GITHUB_APP_ID` + `SHAPEWALL_GITHUB_APP_PRIVATE_KEY_FILE`), minting 1-hour repo-scoped installation tokens in memory, committing as `<slug>[bot]`, pushing over HTTPS without touching `.git/config`, and leaving human engineers unblocked to review and approve PRs.
- **Rich PR provenance & Draft PR default/toggle:** Agent-opened pull requests now default to Draft PRs (configurable via the Project Console's **Open agent pull requests as drafts** toggle, `github.draftPr`, or `SHAPEWALL_GITHUB_DRAFT_PR`) and include a structured provenance block naming the agent, requester, approver(s), page/viewport context, and public board comment link.

### Changed

- **ACP settings & Gemini CLI safety polish:** Added Gemini CLI to read-only ACP mode locking (`default` / `plan`), added concrete restriction guidance for Antigravity and Gemini CLI to the ACP safety callout, and hid the redundant manual **This model takes images** toggle on the **ACP agent** tab (kept on **OpenAI-compatible**, since ACP adapters advertise vision capability automatically).

## 1.2.1 - 2026-11-29

### Added

- **Board Chat image attachments & clipboard paste for connected agents:** Connected agents that advertise image support can now receive pasted screenshots (including Chromium/Wayland `clipboardData.items` paste) and uploaded images on hosted and solo-engine boards, with magic-byte verification, quota checks, and private-chat access enforcement.
- **Model & thinking-level pickers on hosted and solo-engine boards:** Connected ACP agents advertise safe execution options (`model` and `thought_level` only -- never permission modes) so you can choose model and thinking effort per chat without weakening the machine's approval ceiling.
- **Agent ownership & member-connected agents:** Workspace members can now run `shapewall agent connect` to bring their own machine's coding agent (governed by an Owner toggle in Workspace Settings, on by default), manage only their own agents under **My agents**, and answer `--approvals owner` cards on their own agents. Only the person who connected an agent can widen who may use it; workspace admins and owners can always narrow or revoke any agent.

### Changed

- **Dedicated Manage Agent screen (`/w/:ws/agents/:pid/:aid`) & owner visibility:** Split the Console's project Agents list (now a compact, scannable overview grouped into Interactive agents vs Background watchers) from each agent's focused Manage screen, surfaced explicit **Owner** columns and labels across all Agents views, tightened Member/Viewer console isolation, and explained approval-role locks when the agent's machine locks approvals to its connector.
- **Minimal Board Agent panel & deep links:** Grouped connected agents into **Interactive (chat & fixes)** vs **Background watchers (queued comments)**, removed noisy capability chips from the side panel so rows stay minimal, and made agent rows and settings buttons link straight to each agent's Manage screen.
- **Clearer capability cards:** Renamed capability modes to **Board chat** and **Fixing a comment** with plain-language descriptions, added a one-line explanation of why widening happens on the agent's machine, and tucked copyable CLI commands behind a collapsible **Change on its machine** toggle.

## 1.2.0 - 2026-11-28

### The solo engine (start alone, invite when ready)

Shapewall 1.2 makes the solo engine the default local board: `shapewall serve` runs the same engine as the team server, for
one project and one owner, on this machine only, with its data in `.shapewall/.engine/`. Start alone with
`npx shapewall init && npx shapewall capture && npx shapewall serve --open` (no account to make), and invite people over your
tailnet when you are ready with `shapewall serve --team`.

- **Start alone, invite when ready (`shapewall serve --team`):** One command (or **Invite people** in the console) puts your
  local board on your tailnet via `tailscale serve` with tailnet sign-in, on the same data with nothing copied; `--team-port`
  switches the HTTPS port in place and `shapewall serve --team off` takes it back to this machine only.
- **One model underneath for every CLI & MCP command:** `comments`, `watch`, `mcp`, `open`, `export`, `github`, `capture`,
  `checks`, `journeys` and `variant` all talk to the solo engine once it holds the project -- starting it headless when
  `serve` is not running and stopping it cleanly on exit or `SIGINT`.
- **Automatic upgrade & rollback from 1.0/1.1:** In a project with earlier 1.0/1.1 comments or chat, the first `serve` backs
  up `.shapewall/` to `.shapewall/backup-1x-<time>/` and moves captures, comments, replies, drawings, images, GitHub links,
  chat threads and local passkey accounts into `.shapewall/.engine/`. Undo any time with `shapewall migrate --rollback`, or
  keep the legacy 1.x board server with `serve --engine legacy` (deprecated, removed in 2.0). Imported comments wait for your
  OK (**Send to agents** / `shapewall comments approve --imported`) before agents can pick them up.

### Added

- **Agent setup, discovery & plugin:** `shapewall init` adds a Shapewall section to `AGENTS.md` (and a one-line `CLAUDE.md`
  import) so coding agents find the board automatically; `shapewall agent setup` registers the MCP server with Claude Code and
  Codex safely with backups and `--remove`. Includes the experimental Claude Code and Codex plugin (`plugins/shapewall/`) with
  board skills and MCP launcher.
- **Deep links & Follow agent:** `shapewall open` (for local, solo engine, and `--remote` boards) and MCP `board_link` build
  links to a board, page, comment, viewport, before/after compare, or follow mode (`--follow`). Turn on **Follow agent** on the
  board to follow an agent from pin to pin and open before/after on recapture.
- **MCP capture & compare tools:** Added `recapture_pages`, `compare_captures`, `get_page_capture`, `board_link`,
  `add_comment`, and single-page push (`shapewall push --page`) across local, solo engine, and remote MCP servers.
- **Board agent capabilities & OS sandbox:** Connected agents run inside a restricted session (project `CLAUDE.md` / `AGENTS.md`
  instructions loaded safely without user allow rules or hooks), with opt-in branch edit diff cards, named project commands
  (`commands.test`, `build`, `dev`, `lint`), bubblewrap sandboxed shell on Linux, throwaway app-only browser verification, and
  a unified capability view in the console and `shapewall agent status`.
- **Shared-thread triggers & loop protection:** On shared boards, agents start a turn only when `@mentioned`, via **Send to
  agent**, or via **Fix with**; agent-authored text never triggers another agent turn.
- **Per-comment imported approval & export guest gate:** Select individual imported comments in **Send to agents**; `shapewall
  export` excludes share-link guest comments and images by default (opt in with `--include-guests`).

### Changed & Removed

- **Removed deprecated 0.x/1.x spellings** (each now prints a one-line error naming its replacement): `hosted --setup`
  (`hosted setup`), `variant rm` (`variant remove`), `export --noindex` (`--no-index`), `audit` (`checks lighthouse`),
  `--production` (`--build-mode`), `agent run|watch|doctor|build-image` (`agent sandbox ...`), `capture --yes`, config keys
  `versions` (`keepVersions`), `notifications.boardUrl` / `github.boardUrl` (`boardUrl`), `agent.localSession: "own"`, and
  `SHAPEWALL_USERCONTENT_ORIGIN` (`SHAPEWALL_HOSTED_USERCONTENT_ORIGIN`).
- **Hardened team-mode, solo engine & client UI:** Blocked invited admins from altering owner agent policy or creating extra
  projects on solo team listeners; gated comment export endpoints to the owner CLI token; isolated shutdown cleanup; prevented
  headless CLI runs from pruning version history; fixed `TeamCard` suspended/error states, `InvitesSection` team-mode prompt,
  solo loopback copy, and desktop/phone camera framing.

## 1.1.0 - 2026-11-24

### Added

- Tailnet sign-in (`shapewall hosted --tailscale --tailnet-sign-in`) and the local board's owner check under
  `serve --tailscale` now work with the server on macOS (Standalone Tailscale app or open-source `tailscaled`) and Windows,
  not only Linux. Each system's own socket table proves that a request came from tailscaled; the Mac App Store version of
  Tailscale is refused with the Standalone app as the fix. See [On macOS and Windows](docs/hosted.md#on-macos-and-windows).

## 1.0.1 - 2026-11-23

### Fixed

- The comment composer's tools no longer run under Post in a narrow comment card: the row wraps, and Post moves to its own line
  when the tools need the room. On phones the "Draw on the page" label shortens instead of running under the microphone.
- Hosted: editing a comment that an agent has already taken (queued or working) takes it back from that agent, so it can be sent
  again as edited. Before, the edit left it stuck as queued until the stale-claim sweep.

## 1.0.0 - 2026-11-23

Shapewall shows your whole app on one wall: every screen on desktop and phone, the flows between them, and comments your coding
agent reads as instructions and builds from, over JSON, `shapewall watch` or MCP. 1.0.0 starts the Semantic Versioning promise:
what stays stable within 1.x, what is experimental and which files on disk you can rely on are in
[Stability and versioning](docs/stability.md).

### Upgrading from 0.x

The agent contract is settled. Scripts and agents that read Shapewall's JSON need these updates:

- **One comment shape.** Every comment write and `comments get --json` (local and `--remote`), the `watch` line, the
  `watch --exec` stdin and `$SHAPEWALL_COMMENT_FILE`, and the MCP `get_comment` and `add_comment` results print
  `{ trust, note, board, comment }`, with the comment in the item shape of `comments --json`. `comments reply --json` adds
  `reply`; `comments delete --json` prints `{ board, deleted }`.
- **`board` is always an object**, `{ id, title, baseUrl }`, in agent JSON, event log lines and `events --json`. `board.dir` is
  gone.
- **Trust fields** (`trust: "untrusted"` and `note`) come with comment text everywhere an agent reads it: the `watch` line, the
  `--exec` stdin and file, `comments add|selectors --json`, `events --json` and the MCP results.
- **Replies match comments:** `guest`, `handle` and `agent` are `authorGuest`, `authorHandle` and `authorAgent`, and `images` and
  `markup` sit under `files`. MCP `reply_to_comment` returns `comment.replyCount`; `set_comment_status` adds `changed`, and a
  refused move says why (`refused`, `note`).
- **One done rule for `watch --exec`**, local and `--remote`: exit 0 plus a reply from the command is `done`, anything else is
  `needs-human`. `watch --remote` without `--pass-token` no longer takes a silent exit 0 as `done`.
- **Events:** `comment.status_changed` is `comment.agent_status_changed` (a channel filter with the old name still works, with a
  warning). Hosted `/api/v1/events` use the local event names. Webhook bodies and event log records carry `version: 1`; the
  webhook signature is unchanged.
- **MCP:** new tools `add_comment` (local) and `list_selectors`; `mcp --remote` adds `list_journeys`, reports the server's error
  code on a refused call, and its `get_comment` matches the local one.
- **`capture --json`** reports its counts as `totals: { shots, ok, failed, expected }`.
- **Exit codes** are one table (`shapewall --help`): `audit` exits 2 when some views were partial or failed, a stopped `checks`
  exits 130 or 143, and `init` exits 0 with a warning when the app did not answer.
- **Default author:** comments and replies written on a local board or from the CLI without `--author` are signed with your name
  (`SHAPEWALL_USER_NAME`, git's `user.name`, else the system user) instead of `agent`. Commands an agent runs still sign as
  `agent`.
- Capture version ids are opaque strings: compare them, never parse them.

Command line, config and install:

- **Lighthouse and `@sentry/node` are optional:** `npm install lighthouse@13.6.0` for `checks lighthouse`, and
  `npm install @sentry/node@11.12.0` for opt-in error reports (`SHAPEWALL_ERROR_DSN`). `doctor --install-browser` downloads only
  the headless Chromium; the full one is fetched the first time `auth record` opens a sign-in window.
- **The sandboxed starter agent** moved under `agent sandbox run|watch|doctor|build-image` and is experimental. `agent connect` is
  unchanged.
- **The local `serve` HTTP API is internal.** Agents use the CLI, the MCP server or the hosted `/api/v1`.
- Durations on the command line take `s`, `m` or `h` (`90s`, `10m`, `2h`); a number alone keeps its old unit.
- Agent worktrees and `watch --remote` downloads follow the config's `outputDir`. On Windows, `shapewall login` keeps its
  credentials in `%APPDATA%\shapewall\`.
- Node.js 22.19 or later is required everywhere (`package.json` already said so).
- Hosted servers run migrations 20 and 21 at start. Back up first;
  [Upgrading from older versions](docs/hosted.md#upgrading-from-older-versions) in the hosted guide has the rollback notes.

Deprecated, still working through 1.x with a one-line warning, removed in 2.0: `hosted --setup` (use `hosted setup`), `variant rm`
(`variant remove`), `export --noindex` (`--no-index`), `audit` (`checks lighthouse`; also `audit --production` and `audit BOARD`),
`agent run|watch|doctor|build-image` (`agent sandbox ...`), `capture --yes`, the config keys `versions` (`keepVersions`),
`notifications.boardUrl` and `github.boardUrl` (the top-level `boardUrl`), and `SHAPEWALL_USERCONTENT_ORIGIN`
(`SHAPEWALL_HOSTED_USERCONTENT_ORIGIN`).

Removed: `agent run --profile claude-code` and `--profile codex` (they were placeholders), the unused `X-Shapewall-Client`
request header, and the legacy hosted token scope `comment`: stored tokens are rewritten to `reply` and `status`, which is what
the scope always meant, and creating one with `comment` is refused.

Earlier 0.x releases were previews.
