# Phase 7 — Test report

All results below were **actually executed** on 30 October 2026 (Node.js 22.23.4, Linux). Nothing is reported as passing that was not run.

## Summary

| Check | Result |
|---|---|
| Automated tests (`npm test`, 9 suites) | **60 / 60 passed**, 0 failed, ~28 s |
| `npm audit` | 0 known vulnerabilities |
| Every public page (25 URLs incl. sitemap, robots, 404) | HTTP 200 / expected codes |
| Every portal, workspace and admin page (37 URLs) | HTTP 200 (automated) |
| Mobile layout, 390 px, 8 key pages | No horizontal overflow (Playwright measurement) |
| Browser end-to-end (Chromium via Playwright) | Login, project creation, task creation, confirmation dialog (cancel and confirm), mobile menu open/Escape — all worked; **0 console errors and 0 CSP violations** |
| Clean install from the zip contents (`npm ci` in an empty folder) | Installed without compiling; 60 / 60 tests passed; `create-owner` worked |
| Owner bootstrap script (`create-owner`) | Created owner; signed in with it in the browser |
| Backup script | Backup written; SQLite `integrity_check` = ok; row counts match |
| Production start without `APP_SECRET` | Refuses to start (intended) |
| Production start with secret | HSTS header and `Secure; HttpOnly; SameSite=Lax` cookies confirmed |

## Defects found by testing and fixed
1. A rejected CSRF request rendered the error page before template data existed → **500 instead of 403**. Fixed by setting safe template defaults before any database access.
2. With the database unavailable, every request (including `/healthz`) failed with 500 → health check now returns **503** and pages show a generic error without leaking internals.
3. Form dropdowns crashed when the current value was empty (`null`) → invalid project/opportunity forms returned 500 instead of a 400 with field errors. Fixed in the select macro.
4. GitHub test picked up a `GITHUB_TOKEN` from the build machine's environment → tests now pin their configuration (the app's behaviour was correct: the token is optional and server-side only).
5. Browser reported aborted page-transition animations after admin form submissions → transitions limited to public pages; no console errors remain.
6. A clean `npm ci` tried to compile the SQLite driver from C++ source (needs a compiler, fails on most laptops) although it ships prebuilt binaries for Windows, macOS and Linux → added `.npmrc` (`ignore-scripts=true`); also corrected the documented minimum to **Node.js 22** (required by the driver).
7. Visual fixes from screenshots: oversized hero headline, pipeline list indentation, duplicate arrow on "previous project" link.

## Automated tests executed

**Registration, verification and approval**
- ✅ registers with photo and CV, sends verification email, stays pending
- ✅ unverified account cannot sign in
- ✅ verification moves to pending approval (not approved) and notifies admins
- ✅ pending member can sign in but only sees status page
- ✅ owner approves; member gains access and is notified
- ✅ duplicate registration does not create a second account or reveal existence (case-insensitive email)
- ✅ invalid input is rejected with field errors
- ✅ a text file disguised as PNG is rejected
- ✅ oversized upload is rejected
- ✅ expired verification token is refused

**Login, lockout, password reset, suspension**
- ✅ wrong password and unknown email give the same generic error
- ✅ account locks after 5 failed attempts, even with the right password
- ✅ open redirect via `next` parameter is blocked
- ✅ session cookie is HttpOnly + SameSite and logout destroys the session
- ✅ password reset: single-use token, signs out other sessions, new password works
- ✅ forgot-password does not reveal whether an email exists
- ✅ suspension ends active sessions and blocks sign-in; reactivation restores
- ✅ profile edit with new photo; member can deactivate own account (password + typed confirmation)

**Projects, opportunities, workspaces, authorship, publications**
- ✅ admin creates a project and assigns a leader (leader notified); invalid project input → 400
- ✅ private workspace is closed to non-members
- ✅ join request → lead accepts → member gains workspace access (no duplicate pending requests)
- ✅ opportunity: draft is hidden, open accepts one application, acceptance adds to project; decisions are final
- ✅ closed or past-deadline opportunities refuse applications
- ✅ tasks: members create; only leads assign to others or delete; milestones lead-only
- ✅ discussion: members post, only leads announce; reports reach moderators; moderator removal
- ✅ documents: upload, new version, team-only download; executable disguised as PDF rejected
- ✅ authorship: proposal required, no self-review, review note required, decision documented
- ✅ publication submissions stay private until approved; status shown honestly
- ✅ broadcast announcement reaches project members only
- ✅ every portal, workspace and admin page renders for the owner

**Restricted document access**
- ✅ restricted documents cannot be downloaded directly
- ✅ request → approve → time/count-limited link → expire → revoke; forged token refused
- ✅ rejected request emails the requester and grants nothing
- ✅ opening access requires confirming co-author and licence rights

**GitHub integration (mocked API)**
- ✅ paginates, keeps public owned repos only, new repos stay unfeatured, curation preserved, languages stored
- ✅ uses ETag; 304 keeps data; rate limit and API failures keep cached data; scheduled sync waits for reset
- ✅ network exceptions are contained
- ✅ optional server-side token is sent only to the API, never rendered

**CSRF, headers and input handling**
- ✅ POST without CSRF token is rejected
- ✅ a token from another browser does not work
- ✅ multipart POST to a non-upload route is rejected (no CSRF bypass)
- ✅ security headers are set (CSP, frame-ancestors, nosniff, no X-Powered-By)
- ✅ user-supplied markdown is sanitised (XSS)
- ✅ template output is escaped (XSS)
- ✅ SQL injection attempt in search is treated as text
- ✅ honeypot submissions are silently dropped
- ✅ contact form stores the message and notifies admins
- ✅ magic-byte detection ignores extension and declared type

**Role-based authorisation and owner protection**
- ✅ permission matrix
- ✅ ordinary member cannot open the admin area
- ✅ member cannot promote themselves or approve accounts
- ✅ research admin cannot assign roles, delete, view audit log, or touch the owner
- ✅ owner cannot be demoted or deleted, and ownership cannot be granted from the UI
- ✅ deletion requires typed email confirmation; audit log records it
- ✅ a second owner cannot exist (database constraint)
- ✅ CV files are private: other members are refused (403), admins can download
- ✅ uploads are not reachable through the static folder
- ✅ member photos are only visible to signed-in approved members

**Failure handling and abuse**
- ✅ health check 503 and graceful 500 page when the database is unavailable
- ✅ contact form limited to 5 submissions per hour per client (429)

## Not tested here (be explicit)
| Area | Why | What to do |
|---|---|---|
| Live GitHub API | Blocked from the build environment | After deploying: *Admin → GitHub → Refresh* |
| Real SMTP delivery | No SMTP credentials | Register a test account after configuring SMTP |
| ClamAV scanning | ClamAV not installed here | Install, set `CLAMSCAN_PATH`, upload a file |
| Real fonts in screenshots | Google Fonts blocked here (fallback fonts rendered) | Check the live site |
| Safari / Firefox / real phones | Only Chromium available | Quick manual pass after deployment |
| Load / concurrency | Not in scope | SQLite WAL handles a personal community comfortably |
| Screen-reader walkthrough | No assistive tech available | Semantics/labels/ARIA were implemented and reviewed in code |
