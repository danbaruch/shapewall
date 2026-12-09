// The hosted database: one SQLite file (WAL), opened with node:sqlite.
//
// Why node:sqlite and not better-sqlite3: Shapewall is mostly a CLI that
// people run with npx, and a native addon would be downloaded and built for
// every one of them, hosted or not. node:sqlite ships with Node (22.13+ without
// a flag), has the same synchronous API shape, and the hosted server is one
// process on one host. The cost is an ExperimentalWarning on Node 22, which the
// hosted entry point filters (see quietSqliteWarning).
//
// Tenant tables carry workspace_id on every row. Only src/hosted/tenancy.js
// writes SQL against them (test/hosted-tenancy.test.js checks that).

import { openSqlite, transaction } from '../shared/sqlite.js'
export { MIN_NODE, nodeSupportsSqlite, transaction } from '../shared/sqlite.js'

// Node 22 prints one ExperimentalWarning when node:sqlite loads. Other
// warnings still print.
export function quietSqliteWarning() {
  const original = process.emitWarning
  process.emitWarning = function emitWarning(warning, ...args) {
    const text = typeof warning === 'string' ? warning : warning?.message
    const type = typeof args[0] === 'string' ? args[0] : args[0]?.type
    if (type === 'ExperimentalWarning' && /SQLite/i.test(String(text))) return
    return original.call(process, warning, ...args)
  }
}

const MIGRATIONS = [
  // 1: accounts, workspaces, projects, comments, tokens, audit
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    handle TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    webauthn_user_id TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  );
  CREATE TABLE passkeys (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    public_key BLOB NOT NULL,
    counter INTEGER NOT NULL DEFAULT 0,
    transports TEXT NOT NULL DEFAULT '[]',
    device_type TEXT,
    backed_up INTEGER NOT NULL DEFAULT 0,
    nickname TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    last_used_at TEXT,
    recovery_added_at TEXT
  );
  CREATE INDEX passkeys_user ON passkeys(user_id);
  CREATE TABLE recovery_codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    used_at TEXT
  );
  CREATE INDEX recovery_codes_user ON recovery_codes(user_id);
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    verified_at TEXT NOT NULL,
    via TEXT NOT NULL DEFAULT 'passkey' CHECK (via IN ('passkey', 'recovery'))
  );
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE TABLE challenges (
    token_hash TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    challenge TEXT NOT NULL,
    user_id TEXT,
    data TEXT NOT NULL DEFAULT '{}',
    expires_at TEXT NOT NULL
  );
  CREATE TABLE setup_codes (
    code_hash TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
  );

  CREATE TABLE workspaces (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    created_by TEXT,
    created_at TEXT NOT NULL,
    CHECK (workspace_id = id)
  );
  CREATE TABLE memberships (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
    created_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, user_id)
  );
  CREATE INDEX memberships_user ON memberships(user_id);
  CREATE TABLE invites (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
    created_by TEXT,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    used_by TEXT,
    revoked_at TEXT
  );
  CREATE INDEX invites_workspace ON invites(workspace_id);
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    slug TEXT NOT NULL,
    name TEXT NOT NULL,
    created_by TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (workspace_id, slug)
  );
  CREATE TABLE boards (
    workspace_id TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    board_id TEXT NOT NULL,
    definition TEXT NOT NULL,
    next_comment INTEGER NOT NULL DEFAULT 1,
    pushed_at TEXT,
    push_count INTEGER NOT NULL DEFAULT 0,
    bytes INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    PRIMARY KEY (project_id, board_id)
  );
  CREATE INDEX boards_workspace ON boards(workspace_id);
  CREATE TABLE comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    board_id TEXT NOT NULL,
    number INTEGER NOT NULL,
    page_id TEXT NOT NULL,
    viewport TEXT NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    body TEXT NOT NULL,
    author TEXT NOT NULL,
    author_handle TEXT,
    author_user_id TEXT,
    author_token_id TEXT,
    anchor TEXT,
    capture_version TEXT,
    status TEXT NOT NULL CHECK (status IN ('open', 'resolved')),
    resolution TEXT,
    fix_ref TEXT,
    replies TEXT NOT NULL DEFAULT '[]',
    agent_status TEXT,
    agent_status_at TEXT,
    reopen_count INTEGER NOT NULL DEFAULT 0,
    reopened_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    resolved_at TEXT,
    UNIQUE (project_id, board_id, number)
  );
  CREATE INDEX comments_workspace ON comments(workspace_id, project_id, board_id);
  CREATE TABLE api_tokens (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    prefix TEXT NOT NULL,
    scopes TEXT NOT NULL,
    created_by TEXT,
    created_at TEXT NOT NULL,
    expires_at TEXT,
    last_used_at TEXT,
    revoked_at TEXT
  );
  CREATE INDEX api_tokens_workspace ON api_tokens(workspace_id, project_id);
  CREATE TABLE pushes (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    board_id TEXT NOT NULL,
    token_id TEXT,
    definition TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open', 'committed', 'failed')),
    files INTEGER NOT NULL DEFAULT 0,
    bytes INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    finished_at TEXT
  );
  CREATE INDEX pushes_workspace ON pushes(workspace_id, project_id);
  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id TEXT,
    user_id TEXT,
    token_id TEXT,
    action TEXT NOT NULL,
    target TEXT,
    ip TEXT,
    detail TEXT NOT NULL DEFAULT '{}',
    at TEXT NOT NULL
  );
  CREATE INDEX audit_workspace ON audit_log(workspace_id, id);
  `,
  // 2: user management. Share links (view or guest-comment links to one
  // project), the workspace switch for them, last activity per membership,
  // invite expiry choice and email, session ids and devices for the Account
  // page, and guest authorship on comments.
  `
  ALTER TABLE workspaces ADD COLUMN share_links INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE memberships ADD COLUMN last_active_at TEXT;
  ALTER TABLE invites ADD COLUMN email TEXT;
  ALTER TABLE invites ADD COLUMN emailed_at TEXT;
  ALTER TABLE sessions ADD COLUMN id TEXT;
  ALTER TABLE sessions ADD COLUMN user_agent TEXT;
  ALTER TABLE sessions ADD COLUMN ip TEXT;
  UPDATE sessions SET id = 'se_' || lower(hex(randomblob(12))) WHERE id IS NULL;
  CREATE UNIQUE INDEX sessions_id ON sessions(id);
  ALTER TABLE comments ADD COLUMN author_share_id TEXT;
  ALTER TABLE audit_log ADD COLUMN share_id TEXT;
  CREATE TABLE shares (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('view', 'comment')),
    passcode_hash TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    last_used_at TEXT,
    opens INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX shares_workspace ON shares(workspace_id, project_id);
  `,
  // 3: emoji reactions on comments (replies keep theirs in the replies JSON)
  // and when a comment's text was last edited.
  `
  ALTER TABLE comments ADD COLUMN reactions TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE comments ADD COLUMN edited_at TEXT;
  `,
  // 4: a note on invites ("for Sam, design"), shown in the pending list, and
  // when the account's owner last saw the security notice (a recovery code
  // was used), so it shows once on the next sign-in.
  `
  ALTER TABLE invites ADD COLUMN note TEXT;
  ALTER TABLE users ADD COLUMN security_seen_at TEXT;
  `,
  // 5: hosted access (W6). Pending "shapewall login"s in the database (they
  // survive a restart; the approved token is sealed to the CLI's device code),
  // one row per share link guest (so one guest can be ended), public projects
  // (a workspace switch and a public id per project), the RP ID each passkey
  // was made for and the admin idle clock per session (for moving a server to
  // a new origin and for the 12-hour admin idle expiry), rebind tokens for a
  // move, and a small key/value table for server state (origin, moves).
  `
  CREATE TABLE device_logins (
    device_hash TEXT PRIMARY KEY,
    user_code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    ip TEXT,
    seal_key TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied')),
    result TEXT
  );
  CREATE INDEX device_logins_expiry ON device_logins(expires_at);
  CREATE TABLE guest_sessions (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    share_id TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    ip_prefix TEXT,
    device TEXT,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    ended_at TEXT,
    ended_by TEXT
  );
  CREATE INDEX guest_sessions_share ON guest_sessions(workspace_id, share_id);
  ALTER TABLE workspaces ADD COLUMN public_projects INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE projects ADD COLUMN public_id TEXT;
  ALTER TABLE projects ADD COLUMN public_at TEXT;
  ALTER TABLE projects ADD COLUMN public_by TEXT;
  CREATE UNIQUE INDEX projects_public_id ON projects(public_id);
  ALTER TABLE passkeys ADD COLUMN rp_id TEXT;
  ALTER TABLE sessions ADD COLUMN admin_seen_at TEXT;
  CREATE TABLE rebind_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    from_origin TEXT NOT NULL,
    to_origin TEXT NOT NULL,
    fresh INTEGER NOT NULL DEFAULT 0,
    ip TEXT,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
  );
  CREATE INDEX rebind_tokens_user ON rebind_tokens(user_id);
  CREATE TABLE server_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  `,
  // 6: scoped dispatch, project budgets, and command approvals. Existing
  // comments intentionally start unvouched.
  `
  ALTER TABLE projects ADD COLUMN agent_policy TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE comments ADD COLUMN dispatch_hash TEXT;
  ALTER TABLE comments ADD COLUMN dispatch_by TEXT;
  ALTER TABLE comments ADD COLUMN dispatch_at TEXT;
  ALTER TABLE comments ADD COLUMN imported INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE comments ADD COLUMN run_approved INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE agent_claims (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    board_id TEXT NOT NULL,
    comment_number INTEGER NOT NULL,
    token_id TEXT NOT NULL,
    hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    ended_at TEXT
  );
  CREATE INDEX agent_claims_project ON agent_claims(workspace_id, project_id, created_at);
  CREATE TABLE agent_approvals (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL,
    comment_number INTEGER NOT NULL,
    token_id TEXT NOT NULL,
    comment_hash TEXT NOT NULL,
    claim_id TEXT NOT NULL,
    command TEXT NOT NULL,
    command_hash TEXT NOT NULL,
    reason TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    answered_by TEXT,
    answered_at TEXT
  );
  `,
  // 7: operator tools. A workspace suspended by the server operator
  // (read-only, share links off, tokens refused; the reason is shown to its
  // admins), a per-workspace retention setting (how many older versions per
  // page and viewport to keep; NULL = the server default), the operator log
  // (every `shapewall hosted admin` action, kept when a workspace is deleted)
  // and abuse reports from the public report form.
  `
  ALTER TABLE workspaces ADD COLUMN suspended_at TEXT;
  ALTER TABLE workspaces ADD COLUMN suspended_reason TEXT;
  ALTER TABLE workspaces ADD COLUMN retention_versions INTEGER;
  CREATE TABLE operator_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    operator TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT,
    detail TEXT NOT NULL DEFAULT '{}',
    at TEXT NOT NULL
  );
  CREATE TABLE reports (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    reason TEXT NOT NULL CHECK (reason IN ('copyright', 'personal_data', 'malware_phishing', 'illegal', 'other')),
    details TEXT NOT NULL DEFAULT '',
    contact TEXT,
    target_workspace TEXT,
    ip_hash TEXT,
    created_at TEXT NOT NULL,
    closed_at TEXT,
    closed_note TEXT
  );
  CREATE INDEX reports_open ON reports(closed_at, created_at);
  `,
  // 8: one-way local imports, scoped idempotency and conflict snapshots.
  `
  ALTER TABLE device_logins ADD COLUMN purpose TEXT;
  ALTER TABLE comments ADD COLUMN import_author_kind TEXT NOT NULL DEFAULT 'local';
  ALTER TABLE comments ADD COLUMN imported_by TEXT;
  ALTER TABLE comments ADD COLUMN imported_at TEXT;
  ALTER TABLE comments ADD COLUMN import_orphan INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE comments ADD COLUMN imported_reactions TEXT NOT NULL DEFAULT '[]';
  CREATE TABLE import_sessions (
    workspace_id TEXT NOT NULL, project_id TEXT NOT NULL, session_id TEXT NOT NULL,
    token_id TEXT NOT NULL, created_at TEXT NOT NULL, committed_at TEXT,
    PRIMARY KEY(workspace_id, project_id, session_id),
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
  );
  CREATE TABLE import_batches (
    workspace_id TEXT NOT NULL, project_id TEXT NOT NULL, session_id TEXT NOT NULL,
    batch_key TEXT NOT NULL, token_id TEXT NOT NULL, payload_hash TEXT NOT NULL, result TEXT NOT NULL,
    PRIMARY KEY(workspace_id, project_id, session_id, batch_key),
    FOREIGN KEY(workspace_id, project_id, session_id) REFERENCES import_sessions(workspace_id, project_id, session_id) ON DELETE CASCADE
  );
  CREATE TABLE comment_imports (
    workspace_id TEXT NOT NULL, project_id TEXT NOT NULL, board_id TEXT NOT NULL,
    import_key TEXT NOT NULL, comment_number INTEGER NOT NULL, source_hash TEXT NOT NULL,
    remote_hash TEXT NOT NULL, imported_at TEXT NOT NULL,
    PRIMARY KEY(workspace_id, project_id, board_id, import_key),
    FOREIGN KEY(project_id, board_id) REFERENCES boards(project_id, board_id) ON DELETE CASCADE
  );
  `,
  // 9: canonical, bounded profile images, independent of workspace data.
  `
  CREATE TABLE user_avatars (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    png BLOB NOT NULL CHECK(length(png) <= 524288),
    digest TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  `,
  // 10: reports are private unless the creator explicitly includes them in a link.
  `ALTER TABLE shares ADD COLUMN include_checks INTEGER NOT NULL DEFAULT 0 CHECK(include_checks IN (0, 1));`,
  // 11: images and drawings on comments and replies. The image records and
  // the drawing are JSON on the comment row (replies keep theirs in the
  // replies JSON); the image bytes are BLOBs here, not in the board folder,
  // which every push replaces. A row belongs to one comment (and reply) and
  // goes with it; rows without a comment are images a `shapewall share`
  // import uploaded first (import_session, import_ref) and attaches in a
  // later batch, swept when never attached.
  `
  ALTER TABLE comments ADD COLUMN images TEXT;
  ALTER TABLE comments ADD COLUMN drawing TEXT;
  CREATE TABLE comment_files (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    board_id TEXT NOT NULL,
    file TEXT NOT NULL,
    comment_number INTEGER,
    reply_id INTEGER,
    name TEXT NOT NULL,
    media_type TEXT NOT NULL CHECK (media_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
    bytes INTEGER NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    data BLOB NOT NULL CHECK (length(data) <= 10485760),
    import_session TEXT,
    import_ref TEXT,
    created_at TEXT NOT NULL,
    PRIMARY KEY (project_id, board_id, file),
    FOREIGN KEY (project_id, board_id, comment_number) REFERENCES comments(project_id, board_id, number) ON DELETE CASCADE
  );
  CREATE INDEX comment_files_comment ON comment_files(workspace_id, project_id, board_id, comment_number);
  CREATE INDEX comment_files_import ON comment_files(workspace_id, project_id, import_session, import_ref);
  `,
  // 12: agents (0.4.0). A project API token that may take work (the claim
  // scope) is an agent: this row gives it a face (kind, icon, tint, machine),
  // an audience (who may send it work), an approval rule and who may change
  // or answer it. The name stays the token's. A project has a default
  // agent; a comment can be addressed to one agent (NULL: any agent); a
  // claim remembers which agent took it. agent_runs is the usage record of
  // each comment an agent took (who asked, which agent, when, how it ended;
  // never comment or answer text), shaped for the usage dashboard, whose
  // token and cost columns stay NULL until an agent reports them.
  //
  // Every token that already has the claim scope becomes an agent of kind
  // "watcher" with the audience it had in effect before: everyone the
  // project's agent policy trusts (audience_inherited marks that it was
  // never chosen). Agents made from now on start with "owner".
  `
  CREATE TABLE agents (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    id TEXT PRIMARY KEY,
    token_id TEXT NOT NULL UNIQUE REFERENCES api_tokens(id) ON DELETE CASCADE,
    kind TEXT NOT NULL DEFAULT 'watcher',
    icon TEXT,
    tint TEXT,
    machine TEXT,
    capabilities TEXT NOT NULL DEFAULT '{}',
    audience TEXT NOT NULL DEFAULT 'owner' CHECK (audience IN ('owner', 'members', 'trusted')),
    audience_users TEXT NOT NULL DEFAULT '[]',
    audience_inherited INTEGER NOT NULL DEFAULT 0,
    approval_rule TEXT NOT NULL DEFAULT 'ask' CHECK (approval_rule IN ('ask', 'auto')),
    approval_change_role TEXT NOT NULL DEFAULT 'admin' CHECK (approval_change_role IN ('admin', 'owner')),
    approval_answer_role TEXT NOT NULL DEFAULT 'admin' CHECK (approval_answer_role IN ('admin', 'owner')),
    created_by TEXT,
    created_at TEXT NOT NULL,
    approved_by TEXT,
    approved_at TEXT,
    last_seen_at TEXT
  );
  CREATE INDEX agents_project ON agents(workspace_id, project_id);
  ALTER TABLE projects ADD COLUMN default_agent_id TEXT;
  ALTER TABLE comments ADD COLUMN agent_id TEXT;
  ALTER TABLE agent_claims ADD COLUMN agent_id TEXT;
  INSERT INTO agents (workspace_id, project_id, id, token_id, kind, audience, audience_inherited, created_by, created_at,
    approved_by, approved_at, last_seen_at)
  SELECT workspace_id, project_id, 'ag_' || lower(hex(randomblob(12))), id, 'watcher', 'trusted', 1, created_by, created_at,
    created_by, created_at, last_used_at
  FROM api_tokens WHERE scopes LIKE '%"claim"%';
  UPDATE agent_claims SET agent_id = (SELECT a.id FROM agents a WHERE a.token_id = agent_claims.token_id);
  CREATE TABLE agent_runs (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL DEFAULT 'fix',
    agent_id TEXT,
    claim_id TEXT,
    board_id TEXT,
    comment_number INTEGER,
    thread_id TEXT,
    asked_by TEXT,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    outcome TEXT,
    model TEXT,
    effort TEXT,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cached_tokens INTEGER,
    cost_micros INTEGER,
    steps INTEGER
  );
  CREATE INDEX agent_runs_time ON agent_runs(workspace_id, started_at);
  CREATE INDEX agent_runs_project ON agent_runs(workspace_id, project_id, started_at);
  CREATE INDEX agent_runs_agent ON agent_runs(workspace_id, agent_id, started_at);
  CREATE INDEX agent_runs_person ON agent_runs(workspace_id, asked_by, started_at);
  CREATE INDEX agent_runs_claim ON agent_runs(workspace_id, claim_id);
  `,
  // 13: connected agents and chat (0.5.0). `shapewall agent connect` holds a
  // link to the server and members chat with the agent on the board. A
  // thread belongs to a board ("board" and "comment-<n>" are shared, a
  // "chat-..." is its starter's own) and names the agent it talks to. Its
  // messages are stored here (the person's text, the agent's answer with its
  // cards in their final state); a turn is one question on its way through
  // an agent, whose live events stay in memory. A device login remembers
  // what the machine said it runs (meta), for the approval page.
  `
  ALTER TABLE device_logins ADD COLUMN meta TEXT;
  CREATE TABLE chat_threads (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    board_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    agent_id TEXT,
    owner_user_id TEXT,
    title TEXT,
    title_source TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, project_id, board_id, thread_id)
  );
  CREATE TABLE chat_messages (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    board_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    id TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    author_user_id TEXT,
    agent_id TEXT,
    turn_id TEXT,
    body TEXT NOT NULL,
    bytes INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX chat_messages_thread ON chat_messages(workspace_id, project_id, board_id, thread_id, created_at);
  CREATE TABLE chat_turns (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    id TEXT PRIMARY KEY,
    board_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'chat',
    state TEXT NOT NULL DEFAULT 'queued',
    acked_seq INTEGER NOT NULL DEFAULT 0,
    started_by TEXT,
    user_message_id TEXT,
    run_id TEXT,
    comment_number INTEGER,
    created_at TEXT NOT NULL,
    ended_at TEXT
  );
  CREATE INDEX chat_turns_thread ON chat_turns(workspace_id, project_id, board_id, thread_id, created_at);
  CREATE INDEX chat_turns_agent ON chat_turns(workspace_id, agent_id, state);
  `,
  // 14: approvals and edits from a hosted board (0.6.0). chat_permissions is
  // one row per permission card a connected agent asked during a fix: what
  // it asked (the card, as hashed), its state, who answered and when. The
  // usage record of a run gains how many requests it asked and how they
  // ended. Additive; an older build ignores all of it.
  `
  CREATE TABLE chat_permissions (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    turn_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    board_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    card TEXT NOT NULL,
    card_hash TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    answered_by TEXT,
    answered_at TEXT,
    PRIMARY KEY (workspace_id, turn_id, id)
  );
  CREATE INDEX chat_permissions_board ON chat_permissions(workspace_id, project_id, board_id, state);
  ALTER TABLE agent_runs ADD COLUMN approvals_asked INTEGER;
  ALTER TABLE agent_runs ADD COLUMN approvals_allowed INTEGER;
  ALTER TABLE agent_runs ADD COLUMN approvals_denied INTEGER;
  ALTER TABLE agents ADD COLUMN approval_rule_by TEXT;
  `,
  // 15: the Usage dashboard and people's activity (0.7.0). The usage record
  // of a turn gains what the dashboard shows and nothing else: how long it
  // took (duration_ms: the server's own clock; agent_ms: what the agent said),
  // its tool calls counted by type (tools, JSON of name to count), requests
  // allowed without asking and who answered the others (approvals_auto,
  // approvals_by: JSON of user id to counts), the context window as the agent
  // reported it, and the person who connected the agent (agent_owner: they
  // may read everything that ran on their machine). Never text.
  // saved_views: a person's named filters on the Usage and Activity pages
  // (a name and a query string; a view never widens what its reader may see).
  // retention_usage_days: how long a workspace keeps usage records (NULL: the
  // server default). Indexes for the activity filters. Additive; an older
  // build ignores all of it (docs/hosted.md, "Rolling back").
  `
  ALTER TABLE agent_runs ADD COLUMN agent_owner TEXT;
  ALTER TABLE agent_runs ADD COLUMN duration_ms INTEGER;
  ALTER TABLE agent_runs ADD COLUMN agent_ms INTEGER;
  ALTER TABLE agent_runs ADD COLUMN tools TEXT;
  ALTER TABLE agent_runs ADD COLUMN approvals_auto INTEGER;
  ALTER TABLE agent_runs ADD COLUMN approvals_by TEXT;
  ALTER TABLE agent_runs ADD COLUMN window_used INTEGER;
  ALTER TABLE agent_runs ADD COLUMN window_size INTEGER;
  UPDATE agent_runs SET agent_owner = (SELECT a.created_by FROM agents a WHERE a.id = agent_runs.agent_id);
  UPDATE agent_runs SET duration_ms = MAX(0, CAST(ROUND((julianday(ended_at) - julianday(started_at)) * 86400000) AS INTEGER))
    WHERE ended_at IS NOT NULL;
  CREATE INDEX agent_runs_owner ON agent_runs(workspace_id, agent_owner, started_at);
  CREATE INDEX agent_runs_thread ON agent_runs(workspace_id, project_id, board_id, thread_id);
  CREATE TABLE saved_views (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    page TEXT NOT NULL CHECK (page IN ('usage', 'activity')),
    name TEXT NOT NULL,
    query TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX saved_views_user ON saved_views(workspace_id, user_id, page);
  ALTER TABLE workspaces ADD COLUMN retention_usage_days INTEGER;
  CREATE INDEX audit_workspace_at ON audit_log(workspace_id, at);
  CREATE INDEX audit_workspace_user ON audit_log(workspace_id, user_id, id);
  CREATE INDEX audit_account_user ON audit_log(user_id, id) WHERE workspace_id IS NULL;
  `,
  // 16: layouts of the Usage dashboard (0.7.0). One row per layout: a
  // person's own (kind 'person', subject their user id), the workspace's
  // default that people start from (kind 'default', subject ''), and the
  // layout a saved view carries (kind 'view', subject the view's id). The
  // layout is JSON, checked on the way in and again on the way out
  // (src/hosted/usage-layout.js). One new table and nothing else: an older
  // build ignores it (docs/hosted.md, "Migration 16 and rollback").
  // The ledger below runs 16 and 17 in whichever order they reach a database: one made on the tailnet
  // sign-in branch (17 ran, 16 absent) runs 16 later, and one that ran 16 first runs 17 next.
  `
  CREATE TABLE usage_layouts (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('person', 'default', 'view')),
    subject TEXT NOT NULL,
    layout TEXT NOT NULL,
    updated_by TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, kind, subject)
  );
  `,
  // 17. Step-up as a workspace's choice (step_up: a JSON object, '{}' is all off;
  // src/hosted/step-up.js), and tailnet sign-in (src/hosted/tailnet.js): the
  // tailnet login an account is linked to, the one a session came in with
  // (such a session works only on requests that carry that identity), the
  // one an invite is for, and the logins that arrived and belong to nobody
  // yet. users.tailnet_user_id: Tailscale's own id of the user behind the
  // linked login (a login string can be given to someone else later; the id
  // cannot). passkeys.tailnet_added_from: set (to the device's label) on a
  // passkey that a tailnet session added with no passkey check, the first
  // of its account; with recovery_added_at as its 24 hour clock.
  // server_settings: what the operator switched for the whole server
  // (src/hosted/passkey-policy.js: passkeys on a tailnet sign-in server).
  // Additive; an older build ignores all of it (docs/hosted.md,
  // "Rolling back").
  `
  ALTER TABLE workspaces ADD COLUMN step_up TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE users ADD COLUMN tailnet_login TEXT;
  ALTER TABLE users ADD COLUMN tailnet_linked_at TEXT;
  ALTER TABLE users ADD COLUMN tailnet_user_id TEXT;
  ALTER TABLE passkeys ADD COLUMN tailnet_added_from TEXT;
  CREATE TABLE server_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX users_tailnet_login ON users(tailnet_login) WHERE tailnet_login IS NOT NULL;
  ALTER TABLE sessions ADD COLUMN tailnet_login TEXT;
  ALTER TABLE invites ADD COLUMN tailnet_login TEXT;
  CREATE TABLE tailnet_visitors (
    login TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    visits INTEGER NOT NULL DEFAULT 1
  );
  `,
  // 18. A tailnet sign-in is recorded as one (0.9.0). sessions.via gains the
  // value 'tailnet', and every session that came in by tailnet identity
  // (tailnet_login set) is marked so. Before, such a session was stored as
  // via 'passkey' with its login beside it: the code read it as a tailnet
  // session (src/hosted/auth.js viaOf, from tailnet_login), but the row said
  // passkey to anyone who read the table. SQLite cannot change a CHECK in
  // place, so the table is rebuilt the way SQLite documents it (new table,
  // copy, drop, rename, indexes again), inside the ledger's transaction:
  // either all of it happens or none. Nothing references sessions (no
  // foreign key, trigger or view), so the drop cascades to nothing. A row
  // whose account is gone (only possible if foreign keys were ever off;
  // such a session can never be read) is not copied rather than failing the
  // start. A login is never '' (the code reads '' as no login, the SQL here
  // as one; no code writes it, so only a hand-made row can have it): the
  // copy turns a '' login into NULL and keeps that row's via: it is then a
  // session with no login like any other, found by the hash of its token
  // (one stored under a tailnet hash is never found, the stricter end), and
  // a check keeps '' out from then on. The last CHECK keeps
  // 'tailnet' to rows that carry a login; a row with a login may still say
  // 'passkey', which is what a previous build writes if it runs on this
  // database (docs/hosted.md, "Migration 18 and rollback"), and is read as a
  // tailnet session all the same.
  `
  CREATE TABLE sessions_v18 (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    verified_at TEXT NOT NULL,
    via TEXT NOT NULL DEFAULT 'passkey' CHECK (via IN ('passkey', 'recovery', 'tailnet')),
    id TEXT,
    user_agent TEXT,
    ip TEXT,
    admin_seen_at TEXT,
    tailnet_login TEXT,
    CHECK (tailnet_login IS NULL OR tailnet_login <> ''),
    CHECK (via <> 'tailnet' OR (tailnet_login IS NOT NULL AND tailnet_login <> ''))
  );
  INSERT INTO sessions_v18
    (token_hash, user_id, created_at, last_seen_at, expires_at, verified_at, via, id, user_agent, ip, admin_seen_at, tailnet_login)
    SELECT token_hash, user_id, created_at, last_seen_at, expires_at, verified_at,
      CASE WHEN tailnet_login IS NOT NULL AND tailnet_login <> '' THEN 'tailnet' ELSE via END,
      id, user_agent, ip, admin_seen_at, NULLIF(tailnet_login, '')
    FROM sessions WHERE user_id IN (SELECT id FROM users);
  DROP TABLE sessions;
  ALTER TABLE sessions_v18 RENAME TO sessions;
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE UNIQUE INDEX sessions_id ON sessions(id);
  `,
  // 19. A heartbeat on agent claims (0.12.5). agent_claims.heartbeat_at is
  // when the agent holding the claim was last heard from (a token call, or
  // the keepalive of its open stream; src/hosted/agents.js seen). A claim
  // whose heartbeat is older than CLAIM_HEARTBEAT.staleMs is handed to a
  // person (src/hosted/claim-sweep.js): a machine that died while it held a
  // comment no longer leaves it "Agent working" until its token is revoked.
  // Open claims start from the time of the upgrade, so none is swept before
  // its agent had a full window to be heard from. Additive; an older build
  // ignores the column (docs/hosted.md, "Migration 19 and rollback").
  `
  ALTER TABLE agent_claims ADD COLUMN heartbeat_at TEXT;
  UPDATE agent_claims SET heartbeat_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE ended_at IS NULL;
  `,
  // 20. Who ended an agent claim (1.0). agent_claims.ended_by is 'sweep'
  // (its agent went silent, src/hosted/claim-sweep.js) or 'person' (a person
  // cleared, resolved or changed the comment on the board); NULL for every
  // other end (the agent's own status write, a revoke, an earlier build).
  // The token whose claim a sweep or a person ended may not write a status
  // on that comment afterwards (src/hosted/token-api.js): a late "done" no
  // longer overwrites the hand-off. Additive; an older build ignores it.
  `
  ALTER TABLE agent_claims ADD COLUMN ended_by TEXT;
  `,
  // 21. The legacy token scope "comment" goes (1.0). Before 0.4.0 a token
  // could hold "comment", which every later build read as "reply" and
  // "status" together. Each stored token that still says "comment" now says
  // "reply" and "status" instead (each once, in the place "comment" had), so
  // it can do exactly what it could before; no other token changes, and a
  // second run finds nothing to do. New tokens may no longer ask for it
  // (src/hosted/tokens.js). An older build reads the rewritten list as it is
  // (docs/hosted.md, "Migration 21 and rollback"). Only a JSON array is
  // rewritten, and only its string "comment" entries; anything else in it
  // (numbers, null, nested JSON) stays as it was, in its place. A scopes value
  // that is not an array is left alone (it never named a scope).
  `
  UPDATE api_tokens SET scopes = (
    SELECT json_group_array(
      CASE type WHEN 'text' THEN value WHEN 'null' THEN json('null') WHEN 'true' THEN json('true') WHEN 'false' THEN json('false') ELSE json(value) END
    ) FROM (
      SELECT value, type, MIN(pos) AS pos FROM (
        SELECT j.value AS value, j.type AS type, j.key * 2 AS pos FROM json_each(api_tokens.scopes) AS j
          WHERE NOT (j.type = 'text' AND j.value = 'comment')
        UNION ALL SELECT 'reply', 'text', j.key * 2 FROM json_each(api_tokens.scopes) AS j
          WHERE j.type = 'text' AND j.value = 'comment'
        UNION ALL SELECT 'status', 'text', j.key * 2 + 1 FROM json_each(api_tokens.scopes) AS j
          WHERE j.type = 'text' AND j.value = 'comment'
      ) GROUP BY value, type ORDER BY pos
    )
  )
  WHERE json_valid(scopes) AND json_type(scopes) = 'array'
    AND EXISTS (SELECT 1 FROM json_each(api_tokens.scopes) AS j WHERE j.type = 'text' AND j.value = 'comment');
  `,
  // 22. When a shared thread's agent answers (1.3.0). chat_threads.respond_mode
  // is 'mention' (the default: only an @mention of the agent or Send to
  // agent starts a turn) or 'always' (every message, set by the person who
  // connected the thread's agent; src/agent/triggers.js). Private chats
  // ignore it: they answer every message of their owner. Every thread
  // starts as 'mention', so shared threads stop answering every message on
  // upgrade. Additive; an older build ignores the column and answers every
  // message again (docs/hosted.md, "Migration 22 and rollback").
  // respond_agent_id is the agent 'always' was set for: it holds only while
  // the thread still talks to that agent, so a thread that went to another
  // agent (on this build or an older one) answers mentions only.
  `
  ALTER TABLE chat_threads ADD COLUMN respond_mode TEXT NOT NULL DEFAULT 'mention';
  ALTER TABLE chat_threads ADD COLUMN respond_agent_id TEXT;
  `,
  // 23. Thread trust (1.4.0, src/agent/thread-trust.js): whether a thread
  // may still get its agent's extensions (skills and MCP servers from the
  // machine's agent config folder). chat_threads.tainted is 1 once the
  // thread carried text nobody can vouch for, and never goes back to 0;
  // taint_authors is the JSON array of the user ids whose text it carried.
  // Only chat-store.js writes them, through nextThreadTrust. Every thread
  // that exists now is tainted: who wrote its history was never kept, so it
  // fails closed. A thread started after the upgrade starts clean.
  // trust_v is the stamp of the thread as this build last judged it (its
  // agent and its newest message, chat-store.js trustStamp): an older build
  // that writes in the thread, or starts one, leaves it out of date, and the
  // thread then reads as tainted, so a rollback and upgrade again without
  // the rollback SQL still fails closed. Additive; an older build ignores
  // the columns (it has no extensions to give) (docs/hosted.md, "Migration
  // 23 and rollback").
  `
  ALTER TABLE chat_threads ADD COLUMN tainted INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE chat_threads ADD COLUMN taint_authors TEXT;
  ALTER TABLE chat_threads ADD COLUMN trust_v TEXT;
  UPDATE chat_threads SET tainted = 1;
  `,
  // 24. The solo engine's schema (1.5.0, experimental: shapewall serve
  // --engine hosted runs this server for one project on loopback), in three
  // parts. Nothing a team server does changes (docs/hosted.md, "Migration 24
  // and rollback").
  //
  // 1. comments.environment: the id of the board environment a comment was
  //    made on, as the board names it (an id like config.js ID_RE). A hosted
  //    push keeps one environment, 'default' (src/hosted/push.js), so every
  //    existing comment and every comment a team board makes is 'default'; a
  //    solo board keeps the project's real environments. Retention does not
  //    read it: a comment's capture_version is only ever a version of the
  //    default environment, so every pinned version stays.
  // 2. sessions.via gains 'local': the solo owner's sign-in through the
  //    one-time link from the terminal (no passkey, no tailnet). A local
  //    session never carries a tailnet login and never counts as a passkey
  //    check: its verified_at must stay the "never verified" mark
  //    (accounts/auth.js NEVER_VERIFIED) on this build and on an older one
  //    that reads the row (src/hosted/auth.js passedPasskey). A passkey that
  //    confirms it (/auth/reauth/verify) makes it a passkey session in the
  //    same UPDATE. Same rebuild as 18: SQLite cannot change a CHECK in
  //    place, so new table, copy, drop, rename, indexes again, inside the
  //    ledger's transaction. Every row is copied as it is, except (as in
  //    18) a session whose account is gone, which can never be read and
  //    would fail the new table's foreign key.
  // 3. solo_binding: which project a solo data folder serves and the live
  //    config file it reads (shapewall.config.json, an absolute path), with
  //    the board ids that file declared when it was last read. At most one
  //    row (id = 1); a data folder with a row is a solo one, so a team
  //    server can tell it apart. Removing the project removes the binding.
  //    Its one writer (src/hosted/solo/binding.js) takes the workspace from
  //    the project's row and stores only valid board ids.
  `
  ALTER TABLE comments ADD COLUMN environment TEXT NOT NULL DEFAULT 'default'
    CHECK (length(environment) BETWEEN 1 AND 64 AND environment NOT GLOB '*[^a-z0-9-]*' AND environment NOT GLOB '-*');
  CREATE TABLE sessions_v24 (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    verified_at TEXT NOT NULL,
    via TEXT NOT NULL DEFAULT 'passkey' CHECK (via IN ('passkey', 'recovery', 'tailnet', 'local')),
    id TEXT,
    user_agent TEXT,
    ip TEXT,
    admin_seen_at TEXT,
    tailnet_login TEXT,
    CHECK (tailnet_login IS NULL OR tailnet_login <> ''),
    CHECK (via <> 'tailnet' OR (tailnet_login IS NOT NULL AND tailnet_login <> '')),
    CHECK (via <> 'local' OR (tailnet_login IS NULL AND verified_at = '1970-01-01T00:00:00.000Z'))
  );
  INSERT INTO sessions_v24
    (token_hash, user_id, created_at, last_seen_at, expires_at, verified_at, via, id, user_agent, ip, admin_seen_at, tailnet_login)
    SELECT token_hash, user_id, created_at, last_seen_at, expires_at, verified_at, via, id, user_agent, ip, admin_seen_at, tailnet_login
    FROM sessions WHERE user_id IN (SELECT id FROM users);
  DROP TABLE sessions;
  ALTER TABLE sessions_v24 RENAME TO sessions;
  CREATE INDEX sessions_user ON sessions(user_id);
  CREATE UNIQUE INDEX sessions_id ON sessions(id);
  CREATE TABLE solo_binding (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
    config_path TEXT NOT NULL CHECK (config_path <> ''),
    board_ids TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(board_ids) AND json_type(board_ids) = 'array'),
    bound_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  `,
  // 25. A comment's GitHub links on the solo engine (2.0.0, plan R5d:
  // `shapewall github` through the engine's token API, and `migrate`
  // carrying the 1.x links over). comments.github is the comment's
  // { issue, pulls } as the local store keeps it (src/store.js cleanGithub:
  // the issue made from it, the pull requests linked to it), or NULL for
  // none. Its writers (src/hosted/comments.js setGithubIssue and
  // recordGithubPull, the migrate writer) store only what cleanGithub
  // returns. A team server never writes it: the token routes that do are
  // the solo engine's only. Nothing else changes (docs/hosted.md,
  // "Migration 25 and rollback").
  `
  ALTER TABLE comments ADD COLUMN github TEXT
    CHECK (github IS NULL OR (json_valid(github) AND json_type(github) = 'object'));
  `,
  // 26. Workspace policy for member-connected agents: whether regular members
  // may run `shapewall agent connect` to bring their own machine's agent (1 = on
  // by default; owner toggle in Settings). Turning it off immediately pauses
  // existing member-connected agents and refuses new member connections.
  `
  ALTER TABLE workspaces ADD COLUMN member_agents INTEGER NOT NULL DEFAULT 1
    CHECK (member_agents IN (0, 1));
  `,
  // 27. Unified hosted notifications: project-level channels (Slack webhook/bot,
  // Discord webhook/bot, Buzz, Telegram, Email via Resend/SMTP, signed webhook)
  // with AES-256-GCM encrypted secrets, plus per-user notification preferences
  // (triggers, chat IDs for @pings and bot DMs, email, and personal DM webhook).
  `
  CREATE TABLE project_notification_channels (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
    kind TEXT NOT NULL CHECK (kind IN ('slack', 'discord', 'buzz', 'telegram', 'email', 'webhook')),
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    events TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(events) AND json_type(events) = 'array'),
    boards TEXT CHECK (boards IS NULL OR (json_valid(boards) AND json_type(boards) = 'array')),
    config_public TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(config_public) AND json_type(config_public) = 'object'),
    secrets_enc TEXT NOT NULL DEFAULT '',
    last_status TEXT CHECK (last_status IS NULL OR last_status IN ('ok', 'error')),
    last_error TEXT,
    last_sent_at TEXT,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX project_notification_channels_proj ON project_notification_channels(workspace_id, project_id);
  CREATE INDEX project_notification_channels_ws_global ON project_notification_channels(workspace_id) WHERE project_id IS NULL;

  CREATE TABLE user_notification_prefs (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    email TEXT,
    email_enabled INTEGER NOT NULL DEFAULT 0 CHECK (email_enabled IN (0, 1)),
    dm_enabled INTEGER NOT NULL DEFAULT 1 CHECK (dm_enabled IN (0, 1)),
    triggers TEXT NOT NULL DEFAULT '{"mentions":true,"replies":true,"agentNeedsOk":true,"agentDone":true}'
      CHECK (json_valid(triggers) AND json_type(triggers) = 'object'),
    handles TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(handles) AND json_type(handles) = 'object'),
    personal_webhook_public TEXT CHECK (personal_webhook_public IS NULL OR (json_valid(personal_webhook_public) AND json_type(personal_webhook_public) = 'object')),
    personal_webhook_enc TEXT,
    updated_at TEXT NOT NULL
  );
  `,
  // 28. Per-agent settings (safety narrowing, PR draft mode, @agent mention filter,
  // and daily/concurrency limits) stored directly on each agent so agents can be
  // configured independently without a separate project-wide policy form.
  `
  ALTER TABLE agents ADD COLUMN settings TEXT NOT NULL DEFAULT '{}'
    CHECK (json_valid(settings) AND json_type(settings) = 'object');
  `,
  // 29. Custom uploaded icons for hosted agents: canonical 256x256 RGBA8 PNGs
  // validated by cleanAvatar, tenant-scoped and cascade-deleted with the agent.
  `
  CREATE TABLE agent_icons (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    digest TEXT NOT NULL CHECK (length(digest) = 64),
    png BLOB NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, agent_id)
  );
  `,
  // 30. Why a session ended, for the browser that held it (src/hosted/session-ends.js).
  // tag is endTag(token_hash): a hash of the session row's key, never the
  // token. Written in the same transaction as the session's DELETE by
  // rememberEnded only; swept after ENDED_KEEP_DAYS there; read by primary key
  // on an anonymous GET /auth/me. Additive: an older build never reads it.
  // Rollback to a build before 30 (it refuses a database whose ledger is
  // newer than it knows): with the server stopped,
  //   DROP TABLE ended_sessions; DELETE FROM schema_migrations WHERE version = 30; PRAGMA user_version = 29;
  // Nothing else depends on it; browsers then lose only the one-line reason.
  `
  CREATE TABLE ended_sessions (
    tag TEXT PRIMARY KEY CHECK (length(tag) = 32),
    reason TEXT NOT NULL CHECK (reason IN ('replaced', 'expired', 'operator', 'elsewhere', 'passkey_removed', 'recovery', 'unlinked')),
    at TEXT NOT NULL
  ) WITHOUT ROWID;
  CREATE INDEX ended_sessions_at ON ended_sessions(at);
  `,
]

export const openDatabase = (file) => openSqlite(file, migrate)

// A database made by a build of 0.7.0 from before it was released, when the
// sign-in migration still had the number 16 (now 17; 16 is the saved Usage
// layouts'). Its ledger says "16 ran", which now means something else: the
// real 16 would never run, and 17 would run on top of its own tables and
// fail. Told apart by what is there: the ledger has 16 and not 17, the
// sign-in tables exist and usage_layouts does not. Repaired in place: what
// that early build did not have yet is added (each piece only if missing),
// and the ledger is corrected to "17 ran, 16 did not", so that both end
// applied once. A database where 16 is really the layouts' is left alone.
function repairEarlySignIn(db) {
  const has = (version) => Boolean(db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?').get(version))
  const table = (name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name))
  const column = (name, col) =>
    db
      .prepare(`PRAGMA table_info(${name})`)
      .all()
      .some((row) => row.name === col)
  if (!has(16) || has(17) || table('usage_layouts') || !table('tailnet_visitors') || !column('users', 'tailnet_login')) return
  if (!column('workspaces', 'step_up')) db.exec("ALTER TABLE workspaces ADD COLUMN step_up TEXT NOT NULL DEFAULT '{}'")
  if (!column('users', 'tailnet_linked_at')) db.exec('ALTER TABLE users ADD COLUMN tailnet_linked_at TEXT')
  if (!column('users', 'tailnet_user_id')) db.exec('ALTER TABLE users ADD COLUMN tailnet_user_id TEXT')
  if (!column('passkeys', 'tailnet_added_from')) db.exec('ALTER TABLE passkeys ADD COLUMN tailnet_added_from TEXT')
  if (!column('sessions', 'tailnet_login')) db.exec('ALTER TABLE sessions ADD COLUMN tailnet_login TEXT')
  if (!column('invites', 'tailnet_login')) db.exec('ALTER TABLE invites ADD COLUMN tailnet_login TEXT')
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_tailnet_login ON users(tailnet_login) WHERE tailnet_login IS NOT NULL')
  db.exec('CREATE TABLE IF NOT EXISTS server_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)')
  db.prepare('DELETE FROM schema_migrations WHERE version = 16').run()
  db.prepare('INSERT INTO schema_migrations(version) VALUES (17)').run()
}

// A ledger allows reserved workstreams to land out of order. user_version is
// still the highest applied number, but an absent reserved migration is never
// marked applied. Legacy databases (before the ledger) have contiguous 1..4.
export function migrate(db, migrations = MIGRATIONS) {
  transaction(db, () => {
    const hadLedger = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get()
    const current = db.prepare('PRAGMA user_version').get().user_version
    db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)')
    if (!hadLedger) {
      if (current > 4)
        throw new Error('Database has untracked migrations newer than version 4; restore its pre-upgrade backup before continuing.')
      for (let version = 1; version <= current; version += 1) db.prepare('INSERT INTO schema_migrations(version) VALUES (?)').run(version)
    }
    if (migrations === MIGRATIONS) {
      repairEarlySignIn(db)
      const maxApplied = db.prepare('SELECT COALESCE(MAX(version), 0) AS n FROM schema_migrations').get().n
      if (maxApplied > migrations.length) {
        throw new Error(
          `Database schema version ${maxApplied} is newer than this Shapewall build (supports up to ${migrations.length}). Upgrade Shapewall or restore a compatible backup before opening this database.`,
        )
      }
    }
    for (let index = 0; index < migrations.length; index += 1) {
      if (!migrations[index] || db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?').get(index + 1)) continue
      db.exec(migrations[index])
      db.prepare('INSERT INTO schema_migrations(version) VALUES (?)').run(index + 1)
    }
    const highest = db.prepare('SELECT COALESCE(MAX(version),0) AS n FROM schema_migrations').get().n
    db.exec(`PRAGMA user_version = ${highest}`)
  })
}

// Schema feature checks stay beside migrations; tenant modules never use the raw handle.
export function hasCommentPolicy(db) {
  return db
    .prepare('PRAGMA table_info(comments)')
    .all()
    .some((column) => column.name === 'imported')
}
