# Phase 8 — Installation & deployment

## 1. Run it locally (Windows, macOS or Linux)
Requirements: **Node.js 22 or newer** (22 LTS recommended). No compiler is needed: the SQLite driver ships prebuilt binaries and `.npmrc` disables install scripts.

```bash
cd shujora-platform
npm install
cp .env.example .env            # Windows: copy .env.example .env
# For local use set in .env:  NODE_ENV=development  BASE_URL=http://localhost:3000  TRUST_PROXY=0
npm run create-owner -- --email shujaatkarim.hunzai@gmail.com --name "Shujaat Karim"
npm start                        # http://localhost:3000
npm test                         # 60 automated tests
```
In development, emails (verification, reset, decisions) are written as JSON files to `storage/mail-outbox/` — open them to click the links.

The database is created and migrated automatically on first start (`storage/shujora.db`). Seeded content: your verified profile, 7 project pages, 7 GitHub repositories, research pages, the preprint, and legal drafts.

## 2. Production on a VPS (recommended: Ubuntu 22.04/24.04, 1 GB RAM is enough)

```bash
# as a non-root user
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs
git clone <your repo> /srv/shujora && cd /srv/shujora   # or upload the zip
npm ci --omit=dev
cp .env.example .env && nano .env      # set APP_SECRET, BASE_URL, SMTP_*, TRUST_PROXY=1
npm run create-owner -- --email shujaatkarim.hunzai@gmail.com
```

**systemd service** `/etc/systemd/system/shujora.service`:
```ini
[Unit]
Description=SHUJORA platform
After=network.target
[Service]
WorkingDirectory=/srv/shujora
ExecStart=/usr/bin/node src/server.js
Restart=always
User=shujora
Environment=NODE_ENV=production
[Install]
WantedBy=multi-user.target
```
`sudo systemctl enable --now shujora`

**Reverse proxy with HTTPS (Caddy, automatic certificates)** `/etc/caddy/Caddyfile`:
```
yourdomain.com {
  reverse_proxy 127.0.0.1:3000
  request_body { max_size 30MB }
}
```
(Nginx works too: proxy to port 3000, set `client_max_body_size 30m;`, forward `X-Forwarded-For` / `X-Forwarded-Proto`.)

## 3. Docker
```bash
docker build -t shujora .
docker run -d --name shujora -p 3000:3000 --env-file .env -v shujora-data:/data shujora
docker exec -it shujora node scripts/create-owner.js --email you@example.com
```

## 4. PaaS (Render, Railway, Fly.io)
Works if the platform provides a **persistent disk** mounted at `STORAGE_DIR` (SQLite and uploads must survive restarts). Free tiers without persistent disks are **not** suitable — data would be lost on redeploy.

## 5. Email (SMTP)
Any SMTP provider works (Brevo, Mailgun, Amazon SES, Zoho, Google Workspace with an app password). Set `SMTP_HOST`, `SMTP_PORT` (587 STARTTLS or 465 with `SMTP_SECURE=1`), `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`. Add SPF and DKIM records for your domain so mail is not marked as spam.

## 6. Backups and recovery
```bash
npm run backup        # consistent online SQLite backup + uploads copy, keeps newest 14
```
Schedule daily with cron: `15 2 * * * cd /srv/shujora && /usr/bin/npm run backup >> storage/backup.log 2>&1`
Copy `storage/backups/` off the server (e.g. `rclone` to Google Drive/S3) — a backup on the same disk does not protect against disk loss.

**Restore:** stop the service → copy `shujora.db` and the `uploads/` folder from a backup into `STORAGE_DIR` → start the service. Test a restore once before going live.

## 7. Go-live checklist
- [ ] `APP_SECRET` set (32+ random chars), `NODE_ENV=production`, `BASE_URL` = https URL, `TRUST_PROXY=1` behind a proxy
- [ ] HTTPS working; HTTP redirects to HTTPS
- [ ] SMTP tested (register a test account and receive the verification email)
- [ ] Owner account created; sign in; upload your portrait in *Profile*
- [ ] Review *Admin → Site content*: ACRC page, legal drafts (have them reviewed), brand notice
- [ ] Fix the preprint author list in *Admin → Publications*
- [ ] *Admin → GitHub → Refresh*; feature any new repositories you want shown
- [ ] Daily backups scheduled and copied off-server; one restore tested
- [ ] Optional: install ClamAV and set `CLAMSCAN_PATH`
- [ ] Take the old portfolio site offline or redirect it
- [ ] Submit `https://yourdomain/sitemap.xml` in Google Search Console
