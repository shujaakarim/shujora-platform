-- SHUJORA platform: initial schema
PRAGMA foreign_keys = ON;

CREATE TABLE files (
  id              INTEGER PRIMARY KEY,
  owner_user_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('photo','cv','document','manuscript','resource')),
  original_name   TEXT NOT NULL,
  stored_name     TEXT NOT NULL UNIQUE,
  mime            TEXT NOT NULL,
  size            INTEGER NOT NULL,
  sha256          TEXT NOT NULL,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at      TEXT
);

CREATE TABLE users (
  id                   INTEGER PRIMARY KEY,
  email                TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash        TEXT NOT NULL,
  full_name            TEXT NOT NULL,
  country              TEXT,
  organization         TEXT,
  position             TEXT,
  research_interests   TEXT,
  skills               TEXT,
  bio                  TEXT,
  linkedin_url         TEXT,
  portfolio_url        TEXT,
  reason_for_joining   TEXT,
  photo_file_id        INTEGER REFERENCES files(id) ON DELETE SET NULL,
  cv_file_id           INTEGER REFERENCES files(id) ON DELETE SET NULL,
  role                 TEXT NOT NULL DEFAULT 'member'
                         CHECK (role IN ('owner','research_admin','project_lead','collaborator','member')),
  status               TEXT NOT NULL DEFAULT 'pending_verification'
                         CHECK (status IN ('pending_verification','pending_approval','approved','rejected','suspended','deactivated')),
  is_owner             INTEGER NOT NULL DEFAULT 0,
  directory_visible    INTEGER NOT NULL DEFAULT 1,
  email_notifications  INTEGER NOT NULL DEFAULT 1,
  email_verified_at    TEXT,
  approved_at          TEXT,
  approved_by          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status_reason        TEXT,
  failed_login_count   INTEGER NOT NULL DEFAULT 0,
  locked_until         TEXT,
  last_login_at        TEXT,
  created_at           TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at           TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_users_status ON users(status);
CREATE UNIQUE INDEX idx_single_owner ON users(is_owner) WHERE is_owner = 1;

CREATE TABLE sessions (
  id_hash       TEXT PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at  TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at    TEXT NOT NULL,
  ip            TEXT,
  user_agent    TEXT
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE tokens (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        TEXT NOT NULL CHECK (type IN ('verify_email','reset_password')),
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_tokens_user ON tokens(user_id, type);

CREATE TABLE audit_log (
  id           INTEGER PRIMARY KEY,
  actor_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action       TEXT NOT NULL,
  target_type  TEXT,
  target_id    INTEGER,
  details      TEXT,
  ip           TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_audit_created ON audit_log(created_at);

CREATE TABLE notifications (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT,
  link        TEXT,
  read_at     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_notifications_user ON notifications(user_id, read_at);

CREATE TABLE contact_messages (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  email       TEXT NOT NULL,
  subject     TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'general' CHECK (kind IN ('general','collaboration','research','opportunity')),
  message     TEXT NOT NULL,
  ip          TEXT,
  status      TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','read','archived')),
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE projects (
  id                  INTEGER PRIMARY KEY,
  slug                TEXT NOT NULL UNIQUE,
  title               TEXT NOT NULL,
  summary             TEXT NOT NULL,
  description         TEXT,
  objectives          TEXT,
  research_questions  TEXT,
  methodology         TEXT,
  visibility          TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('public','private')),
  status              TEXT NOT NULL DEFAULT 'planning' CHECK (status IN ('planning','active','paused','completed')),
  progress            INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  accepts_requests    INTEGER NOT NULL DEFAULT 0,
  lead_user_id        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE project_members (
  project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_role  TEXT NOT NULL DEFAULT 'member' CHECK (project_role IN ('lead','member')),
  added_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  joined_at     TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (project_id, user_id)
);
CREATE INDEX idx_pm_user ON project_members(user_id);

CREATE TABLE project_requests (
  id           INTEGER PRIMARY KEY,
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','rejected','withdrawn')),
  decided_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_at   TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX idx_pr_pending ON project_requests(project_id, user_id) WHERE status = 'pending';

CREATE TABLE opportunities (
  id                      INTEGER PRIMARY KEY,
  slug                    TEXT NOT NULL UNIQUE,
  title                   TEXT NOT NULL,
  description             TEXT NOT NULL,
  research_problem        TEXT,
  domain                  TEXT,
  required_skills         TEXT,
  responsibilities        TEXT,
  expected_contributions  TEXT,
  positions               INTEGER NOT NULL DEFAULT 1 CHECK (positions >= 1),
  deadline                TEXT,
  status                  TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','closed','filled')),
  project_id              INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  created_by              INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at              TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at              TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE applications (
  id                   INTEGER PRIMARY KEY,
  opportunity_id       INTEGER NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  user_id              INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  motivation           TEXT NOT NULL,
  relevant_experience  TEXT,
  availability         TEXT,
  status               TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','accepted','rejected','withdrawn')),
  decision_note        TEXT,
  decided_by           INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_at           TEXT,
  created_at           TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (opportunity_id, user_id)
);

CREATE TABLE tasks (
  id           INTEGER PRIMARY KEY,
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  description  TEXT,
  assignee_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status       TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo','in_progress','done')),
  due_date     TEXT,
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_tasks_project ON tasks(project_id);

CREATE TABLE milestones (
  id           INTEGER PRIMARY KEY,
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  description  TEXT,
  due_date     TEXT,
  status       TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','achieved')),
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE posts (
  id          INTEGER PRIMARY KEY,
  project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  author_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL DEFAULT 'discussion' CHECK (kind IN ('discussion','announcement')),
  title       TEXT,
  body        TEXT NOT NULL,
  parent_id   INTEGER REFERENCES posts(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at  TEXT,
  deleted_by  INTEGER REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX idx_posts_project ON posts(project_id, parent_id);

CREATE TABLE reports (
  id           INTEGER PRIMARY KEY,
  reporter_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  target_type  TEXT NOT NULL CHECK (target_type IN ('post','user')),
  target_id    INTEGER NOT NULL,
  reason       TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  resolved_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE documents (
  id                  INTEGER PRIMARY KEY,
  project_id          INTEGER REFERENCES projects(id) ON DELETE CASCADE,
  title               TEXT NOT NULL,
  description         TEXT,
  access              TEXT NOT NULL DEFAULT 'project' CHECK (access IN ('public','restricted','project')),
  license_note        TEXT,
  current_version_id  INTEGER,
  created_by          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now')),
  deleted_at          TEXT
);

CREATE TABLE document_versions (
  id           INTEGER PRIMARY KEY,
  document_id  INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version      INTEGER NOT NULL,
  file_id      INTEGER NOT NULL REFERENCES files(id),
  change_note  TEXT,
  uploaded_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (document_id, version)
);

CREATE TABLE access_requests (
  id              INTEGER PRIMARY KEY,
  document_id     INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  requester_name  TEXT NOT NULL,
  requester_email TEXT NOT NULL,
  user_id         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reason          TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','revoked')),
  token_hash      TEXT UNIQUE,
  expires_at      TEXT,
  max_downloads   INTEGER NOT NULL DEFAULT 5,
  download_count  INTEGER NOT NULL DEFAULT 0,
  decision_note   TEXT,
  decided_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decided_at      TEXT,
  ip              TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE authorship_claims (
  id                      INTEGER PRIMARY KEY,
  project_id              INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id                 INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  output_title            TEXT NOT NULL,
  contribution_statement  TEXT NOT NULL,
  credit_roles            TEXT,
  status                  TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved','rejected','needs_revision','withdrawn')),
  created_at              TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at              TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE authorship_reviews (
  id           INTEGER PRIMARY KEY,
  claim_id     INTEGER NOT NULL REFERENCES authorship_claims(id) ON DELETE CASCADE,
  reviewer_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  decision     TEXT NOT NULL CHECK (decision IN ('approved','rejected','needs_revision')),
  note         TEXT NOT NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE publications (
  id              INTEGER PRIMARY KEY,
  title           TEXT NOT NULL,
  authors         TEXT NOT NULL,
  venue           TEXT,
  year            INTEGER,
  status          TEXT NOT NULL CHECK (status IN ('published','under_review','submitted','preprint','in_progress')),
  abstract        TEXT,
  doi             TEXT,
  url             TEXT,
  project_id      INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  document_id     INTEGER REFERENCES documents(id) ON DELETE SET NULL,
  review_status   TEXT NOT NULL DEFAULT 'approved' CHECK (review_status IN ('pending','approved','rejected')),
  is_public       INTEGER NOT NULL DEFAULT 0,
  submitted_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  review_note     TEXT,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE github_repos (
  id              INTEGER PRIMARY KEY,
  gh_id           INTEGER UNIQUE,
  name            TEXT NOT NULL UNIQUE,
  full_name       TEXT,
  description     TEXT,
  html_url        TEXT NOT NULL,
  homepage        TEXT,
  language        TEXT,
  languages_json  TEXT,
  topics_json     TEXT,
  stars           INTEGER,
  forks           INTEGER,
  is_fork         INTEGER NOT NULL DEFAULT 0,
  archived        INTEGER NOT NULL DEFAULT 0,
  pushed_at       TEXT,
  featured        INTEGER NOT NULL DEFAULT 0,
  hidden          INTEGER NOT NULL DEFAULT 0,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  discovered_at   TEXT NOT NULL DEFAULT (datetime('now')),
  last_synced_at  TEXT,
  source          TEXT NOT NULL DEFAULT 'api' CHECK (source IN ('api','seed'))
);

CREATE TABLE portfolio_projects (
  id              INTEGER PRIMARY KEY,
  slug            TEXT NOT NULL UNIQUE,
  title           TEXT NOT NULL,
  tagline         TEXT NOT NULL,
  category        TEXT,
  period          TEXT,
  context         TEXT,
  problem         TEXT,
  contribution    TEXT,
  implementation  TEXT,
  pipeline_json   TEXT,
  languages       TEXT,
  libraries       TEXT,
  dataset         TEXT,
  features_json   TEXT,
  status          TEXT NOT NULL,
  repo_name       TEXT,
  demo_url        TEXT,
  screenshots_json TEXT,
  limitations     TEXT,
  published       INTEGER NOT NULL DEFAULT 1,
  featured        INTEGER NOT NULL DEFAULT 0,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  updated_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE pages (
  slug        TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  body_md     TEXT NOT NULL,
  is_draft_notice INTEGER NOT NULL DEFAULT 0,
  updated_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE settings (
  key    TEXT PRIMARY KEY,
  value  TEXT
);
