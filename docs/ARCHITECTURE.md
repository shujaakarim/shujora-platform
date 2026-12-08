# Phase 2 — Architecture & planning

## Technical stack (and why)

| Layer | Choice | Reason |
|---|---|---|
| Runtime | Node.js 22+ (tested on 22.23) | One language for server and browser; runs on any VPS or PaaS. |
| Web framework | Express 4 | Mature, small, well understood. |
| Views | Nunjucks server-side templates | Pages work without JavaScript, are fast, and are indexable (SEO). |
| Database | SQLite (better-sqlite3, WAL mode) with SQL migrations | Zero-administration, transactional, easy to back up as one file. Appropriate for a personal research community of hundreds to low thousands of members. A PostgreSQL move is straightforward if the platform grows (schema uses portable SQL). |
| Auth | Own DB-backed sessions (hashed token cookie) + bcrypt (cost 12) | No third-party auth dependency; sessions can be revoked server-side. |
| Uploads | Multer (memory) → magic-byte validation → private `storage/uploads` | Files never touch disk before validation; never served statically. |
| Email | Nodemailer over SMTP (env-configured); dev/test write to an outbox folder | No credentials in code. |
| Front end | Hand-written CSS design system, vanilla JS, GSAP + ScrollTrigger (self-hosted) | No build step; strict CSP (`script-src 'self'`). |
| Tests | `node:test` + supertest; Playwright for browser checks | No extra test framework. |

The old site was static HTML with no backend, so nothing constrained the stack.

## Sitemap

```
Public                                    Member portal (/portal, approved members)
/                    Home                 /portal                 Dashboard
/about               About                /portal/status          Application status (pending accounts)
/experience          Experience timeline  /portal/profile         Profile, photo, CV, preferences, password, deactivate
/research            Research areas       /portal/notifications   Notifications
/research/acrc       ACRC research page   /portal/directory       Member directory (search)
/research/:area      5 area pages         /portal/members/:id     Member profile (+ report)
/projects            Projects             /portal/opportunities   Open opportunities → apply
/projects/:slug      Project detail       /portal/applications    My applications & join requests
/publications        Publications         /portal/projects        My workspaces; request to join
/collaborate         Collaborate          /portal/publications    Submit a publication for review
/opportunities/:slug Opportunity
/documents           Research materials   Workspace (/workspace/:project, members only)
/documents/:id/request  Access request    overview · discussion · tasks & milestones · documents (versions) · team · authorship
/access/:token       Time-limited download
/contact             Contact form         Admin control centre (/admin, owner & research admins)
/privacy /terms /guidelines (drafts)      overview · members · projects · opportunities & applications · publications
/login /register /forgot-password          · documents · access requests · messages · moderation · announcements
/reset-password /verify-email              · GitHub · portfolio pages · site content · audit log
/sitemap.xml /robots.txt /healthz
```

## Entity–relationship diagram

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--o{ tokens : "verify / reset"
  users ||--o{ notifications : receives
  users ||--o{ files : uploads
  users }o--|| files : "photo, cv"
  users ||--o{ project_members : joins
  projects ||--o{ project_members : team
  projects ||--o{ project_requests : "join requests"
  projects ||--o{ tasks : has
  projects ||--o{ milestones : has
  projects ||--o{ posts : "discussion / announcements"
  posts ||--o{ posts : replies
  projects ||--o{ documents : has
  documents ||--o{ document_versions : versions
  document_versions }o--|| files : stores
  documents ||--o{ access_requests : "requested by visitors"
  projects ||--o{ opportunities : "linked to"
  opportunities ||--o{ applications : receives
  users ||--o{ applications : submits
  projects ||--o{ authorship_claims : has
  authorship_claims ||--o{ authorship_reviews : "documented decisions"
  users ||--o{ publications : submits
  users ||--o{ reports : files
  users ||--o{ audit_log : performs
  github_repos ||--o| portfolio_projects : "shown on"
```

Plus: `contact_messages`, `pages` (editable Markdown pages), `settings` (key/value), `schema_migrations`. Full DDL with constraints and indexes: `src/db/migrations/001_init.sql`.

Integrity rules enforced **in the database**: unique case-insensitive email; at most one owner (partial unique index); role/status enumerations (CHECK); one application per member per opportunity; one pending join request per member per project; version numbers unique per document; foreign keys with cascade/set-null as appropriate.

## Roles

| Role | Scope |
|---|---|
| Owner / Super Administrator | Everything. Exactly one. Created only from the server command line (`npm run create-owner`). Cannot be suspended, demoted or deleted through the UI. |
| Research Administrator | Reviews members, projects, opportunities, publications, documents, access requests, moderation. Cannot assign roles, delete accounts, view the audit log, edit site content, or act on other admins/the owner. |
| Project Lead | Per-project: edits project details, manages team and join requests, announcements, milestones, assigns/deletes tasks, reviews authorship claims (never their own). Global role is a label; lead rights come from `project_members.project_role = 'lead'`. |
| Research Collaborator / Member | Approved members: profile, directory, opportunities, applications, join requests, workspace participation, authorship proposals, publication submissions, reports. |
| Pending / suspended / rejected / deactivated | Pending-approval accounts can sign in only to see status and edit their profile. Others cannot sign in. |
| Public visitor | Public pages, contact form, document access requests. |

## Permission matrix (enforced server-side in `src/lib/permissions.js` and route guards)

| Permission | Owner | Research admin | Project lead* | Collaborator / member | Visitor |
|---|:-:|:-:|:-:|:-:|:-:|
| Open admin centre | ✓ | ✓ | | | |
| Approve / reject applicants | ✓ | ✓ | | | |
| Suspend / reactivate | ✓ | ✓ (not admins/owner) | | | |
| Delete accounts | ✓ (typed confirmation) | | | | |
| Assign roles | ✓ (owner role never) | | | | |
| Create projects, set leads | ✓ | ✓ | | | |
| Manage own project, team, requests | ✓ | ✓ | ✓ | | |
| Review authorship claims | ✓ | ✓ | ✓ (not own) | | |
| Opportunities & application decisions | ✓ | ✓ | | apply | |
| Publications: verify & publish | ✓ | ✓ | | submit | |
| Documents & access decisions | ✓ | ✓ | upload in workspace | upload in workspace | request |
| Moderation | ✓ | ✓ | delete in own project | report | |
| GitHub featuring | ✓ | ✓ | | | |
| Site content, settings, profile data | ✓ | | | | |
| Audit log | ✓ | | | | |

\* per project.

## Request / API architecture

The platform is server-rendered: every form posts to an Express route that validates, authorises, writes in a transaction where needed, records an audit entry for privileged actions, sends notifications, and redirects (Post/Redirect/Get). There is no client-side state to drift from the server. Main route groups:

- `src/routes/public.js` — public pages, contact, document access, sitemap.
- `src/routes/auth.js` — register, verify, login/logout, forgot/reset.
- `src/routes/portal.js` — member portal.
- `src/routes/workspace.js` — project workspaces.
- `src/routes/admin.js` — control centre.
- `GET /healthz` — JSON health check for monitoring.

The GitHub integration (`src/lib/github.js`) is a server-side service: paginated listing via `Link` headers, ETag conditional requests, rate-limit tracking, error recording, scheduled refresh (`GITHUB_SYNC_HOURS`) plus a manual "Refresh" button.

## Security model (summary)

- bcrypt password hashing (cost 12), password policy, generic login errors, timing-equalised unknown-user path, 5-attempt lockout (15 min), IP rate limits on login/registration/reset/contact/access requests.
- Session token in an `HttpOnly`, `SameSite=Lax` (`Secure` in production) cookie; only its SHA-256 is stored; rotation on login; all sessions revoked on password reset/change and suspension.
- CSRF: HMAC synchroniser token on every state-changing request; multipart allowed only on allow-listed upload routes, which verify after parsing.
- SQL: prepared statements everywhere; LIKE wildcards escaped.
- XSS: Nunjucks autoescaping; Markdown rendered then sanitised (allow-list); strict CSP with no inline scripts or styles.
- Uploads: size limits, content (magic-byte) validation per type, random names, private storage outside the web root, `Content-Disposition: attachment` + `nosniff`, optional ClamAV scan (`CLAMSCAN_PATH`).
- Access-controlled downloads; restricted documents via hashed, expiring, download-capped tokens that can be revoked.
- Owner protection in code and in the database; administrators cannot act on themselves or on peers.
- Open-redirect protection on `next=` parameters; honeypots on public forms; security headers via Helmet (HSTS in production).
- Errors never leak stack traces; privileged actions are written to `audit_log` with actor and IP.

## Deployment plan
See `DEPLOYMENT.md`.
