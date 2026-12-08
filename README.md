# SHUJORA Research & Technologies — platform

Research portfolio of **Shujaat Karim** and the **SHUJORA Labs** research collaboration platform: public website, member portal, project workspaces and an owner-controlled administration centre.

```bash
npm install
cp .env.example .env        # for local use: NODE_ENV=development, BASE_URL=http://localhost:3000
npm run create-owner -- --email shujaatkarim.hunzai@gmail.com --name "Shujaat Karim"
npm start                   # http://localhost:3000
npm test                    # 60 automated tests
```

## Documentation
| File | Contents |
|---|---|
| `docs/AUDIT.md` | Phase 1 audit: CV, GitHub repositories, old website, inconsistencies to fix |
| `docs/ARCHITECTURE.md` | Stack, sitemap, ER diagram, roles, permission matrix, routes, security model |
| `docs/DESIGN.md` | Brand identity, logo, colour, type, motion, accessibility |
| `docs/DEPLOYMENT.md` | Install, VPS/Docker/PaaS deployment, SMTP, backups, go-live checklist |
| `docs/TEST_REPORT.md` | What was tested, results, defects fixed, what was not tested |

## Status — implemented, tested, configurable, unfinished

**Implemented and tested:** public site (home, about, experience, research + 5 area pages, ACRC, projects + detail pages, publications, collaborate, opportunities, contact, research materials, legal drafts, sitemap, robots, structured data); registration with photo/CV upload, email verification, admin approval, login, lockout, logout, password reset, profile editing, deactivation; six account statuses; roles and server-side permission matrix with owner protection; member directory; research opportunities and applications; projects with leads, join requests, private workspaces (discussion, announcements, tasks, milestones, versioned documents, team management); documented authorship proposal/review; publication submission and verification with honest statuses; restricted document access requests with expiring, download-limited, revocable links; secure uploads; in-app and email notifications; announcements; moderation and reports; audit log; contact inbox; GitHub integration with caching, pagination, rate-limit handling and admin featuring; content management for pages, brand settings, profile data and project pages; backups.

**Externally configurable (needs your accounts):** SMTP email, domain and HTTPS, optional `GITHUB_TOKEN`, optional ClamAV.

**Not done / your decisions:**
- The **website RAR archive was not received**; the old site was audited from the public `portfolio` repository instead.
- Legal pages are **drafts** and need review by a qualified person.
- Brand name **SHUJORA** needs your confirmation and a name-clearance check.
- Your **portrait** is not included — upload it from your profile after creating the owner account.
- Not yet verified on a live server: real email delivery, live GitHub sync, Safari/Firefox, real devices.

Therefore this is **ready for deployment and a final live check**, not yet "production-proven".
