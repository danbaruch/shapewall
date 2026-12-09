// Test-only SQLite rollback fixtures extracted from historical pre-1.2 migration steps.
export const ROLLBACK_17 =
  'DROP TABLE tailnet_visitors; DROP INDEX users_tailnet_login; ALTER TABLE users DROP COLUMN tailnet_login; ALTER TABLE users DROP COLUMN tailnet_linked_at; ALTER TABLE users DROP COLUMN tailnet_user_id; ALTER TABLE passkeys DROP COLUMN tailnet_added_from; DROP TABLE server_settings; ALTER TABLE sessions DROP COLUMN tailnet_login; ALTER TABLE invites DROP COLUMN tailnet_login; ALTER TABLE workspaces DROP COLUMN step_up; DELETE FROM schema_migrations WHERE version = 17;'
export const ROLLBACK_18 =
  "BEGIN IMMEDIATE;\nCREATE TABLE sessions_v17 (\n  token_hash TEXT PRIMARY KEY,\n  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n  created_at TEXT NOT NULL,\n  last_seen_at TEXT NOT NULL,\n  expires_at TEXT NOT NULL,\n  verified_at TEXT NOT NULL,\n  via TEXT NOT NULL DEFAULT 'passkey' CHECK (via IN ('passkey', 'recovery')),\n  id TEXT,\n  user_agent TEXT,\n  ip TEXT,\n  admin_seen_at TEXT,\n  tailnet_login TEXT\n);\nINSERT INTO sessions_v17\n  (token_hash, user_id, created_at, last_seen_at, expires_at, verified_at, via, id, user_agent, ip, admin_seen_at, tailnet_login)\n  SELECT token_hash, user_id, created_at, last_seen_at, expires_at, verified_at,\n    CASE WHEN via = 'tailnet' THEN 'passkey' ELSE via END,\n    id, user_agent, ip, admin_seen_at, tailnet_login\n  FROM sessions;\nDROP TABLE sessions;\nALTER TABLE sessions_v17 RENAME TO sessions;\nCREATE INDEX sessions_user ON sessions(user_id);\nCREATE UNIQUE INDEX sessions_id ON sessions(id);\nDELETE FROM schema_migrations WHERE version = 18;\nPRAGMA user_version = 17;\nCOMMIT;\n"
export const ROLLBACK_19 = 'ALTER TABLE agent_claims DROP COLUMN heartbeat_at; DELETE FROM schema_migrations WHERE version = 19;'
export const ROLLBACK_23 =
  'ALTER TABLE chat_threads DROP COLUMN trust_v;\nALTER TABLE chat_threads DROP COLUMN taint_authors;\nALTER TABLE chat_threads DROP COLUMN tainted;\nDELETE FROM schema_migrations WHERE version = 23;\nPRAGMA user_version = 22;\n'
export const ROLLBACK_24 =
  "BEGIN IMMEDIATE;\nDROP TABLE solo_binding;\nCREATE TABLE sessions_v23 (\n  token_hash TEXT PRIMARY KEY,\n  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n  created_at TEXT NOT NULL,\n  last_seen_at TEXT NOT NULL,\n  expires_at TEXT NOT NULL,\n  verified_at TEXT NOT NULL,\n  via TEXT NOT NULL DEFAULT 'passkey' CHECK (via IN ('passkey', 'recovery', 'tailnet')),\n  id TEXT,\n  user_agent TEXT,\n  ip TEXT,\n  admin_seen_at TEXT,\n  tailnet_login TEXT,\n  CHECK (tailnet_login IS NULL OR tailnet_login <> ''),\n  CHECK (via <> 'tailnet' OR (tailnet_login IS NOT NULL AND tailnet_login <> ''))\n);\nINSERT INTO sessions_v23\n  (token_hash, user_id, created_at, last_seen_at, expires_at, verified_at, via, id, user_agent, ip, admin_seen_at, tailnet_login)\n  SELECT token_hash, user_id, created_at, last_seen_at, expires_at, verified_at, via, id, user_agent, ip, admin_seen_at, tailnet_login\n  FROM sessions WHERE via <> 'local';\nDROP TABLE sessions;\nALTER TABLE sessions_v23 RENAME TO sessions;\nCREATE INDEX sessions_user ON sessions(user_id);\nCREATE UNIQUE INDEX sessions_id ON sessions(id);\nALTER TABLE comments DROP COLUMN environment;\nDELETE FROM schema_migrations WHERE version = 24;\nPRAGMA user_version = 23;\nCOMMIT;\n"
export const ROLLBACK_25 =
  'BEGIN IMMEDIATE;\nALTER TABLE comments DROP COLUMN github;\nDELETE FROM schema_migrations WHERE version = 25;\nPRAGMA user_version = 24;\nCOMMIT;\n'
export const ROLLBACK_26 =
  'BEGIN IMMEDIATE;\nALTER TABLE workspaces DROP COLUMN member_agents;\nDELETE FROM schema_migrations WHERE version = 26;\nPRAGMA user_version = 25;\nCOMMIT;\n'
export const ROLLBACK_27 =
  'BEGIN IMMEDIATE;\nDROP TABLE user_notification_prefs;\nDROP TABLE project_notification_channels;\nDELETE FROM schema_migrations WHERE version = 27;\nPRAGMA user_version = 26;\nCOMMIT;\n'
export const ROLLBACK_28 =
  'BEGIN IMMEDIATE;\nALTER TABLE agents DROP COLUMN settings;\nDELETE FROM schema_migrations WHERE version = 28;\nPRAGMA user_version = 27;\nCOMMIT;\n'
export const ROLLBACK_29 =
  "BEGIN IMMEDIATE;\nUPDATE agents SET icon = NULL WHERE icon LIKE 'upload:%';\nDROP TABLE agent_icons;\nDELETE FROM schema_migrations WHERE version = 29;\nPRAGMA user_version = 28;\nCOMMIT;\n"
// The rollback of migration 30 as src/hosted/db.js gives it.
export const ROLLBACK_30 =
  'BEGIN IMMEDIATE;\nDROP TABLE ended_sessions;\nDELETE FROM schema_migrations WHERE version = 30;\nPRAGMA user_version = 29;\nCOMMIT;\n'
