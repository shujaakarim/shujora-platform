'use strict';
const path = require('path');
const express = require('express');
const nunjucks = require('nunjucks');
const helmet = require('helmet');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const morgan = require('morgan');

const { buildConfig } = require('./config');
const { openDatabase } = require('./db');
const { seed } = require('./db/seed');
const { createMailer } = require('./lib/mailer');
const { createNotifier } = require('./lib/notify');
const { createUploads } = require('./lib/uploads');
const { createGithubService } = require('./lib/github');
const { createSessionManager, createCsrf } = require('./middleware/session');
const { can, ROLE_LABELS, STATUS_LABELS } = require('./lib/permissions');
const { renderMarkdown } = require('./lib/markdown');

function createApp(overrides = {}, deps = {}) {
  const config = buildConfig(overrides);
  const db = deps.db || openDatabase(config.dbPath);
  seed(db);
  const mailer = deps.mailer || createMailer(config);
  const notifier = createNotifier(db, mailer, config);
  const uploads = createUploads(db, config);
  const github = createGithubService(db, config, deps.fetch || globalThis.fetch);
  const sessions = createSessionManager(db, config);
  const csrf = createCsrf(config);

  const app = express();
  app.locals.ctx = { config, db, mailer, notifier, uploads, github, sessions, csrf };
  if (config.trustProxy) app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // ---------- Views ----------
  const env = nunjucks.configure(path.join(config.root, 'views'), {
    autoescape: true, express: app, noCache: !config.isProd, throwOnUndefined: false,
  });
  app.set('view engine', 'njk');
  env.addFilter('md', s => new nunjucks.runtime.SafeString(renderMarkdown(s)));
  env.addFilter('fromjson', s => { try { return s ? JSON.parse(s) : null; } catch { return null; } });
  env.addFilter('date', (s, style = 'medium') => {
    if (!s) return '';
    const d = new Date(/T|Z/.test(s) ? s : String(s).replace(' ', 'T') + 'Z');
    if (Number.isNaN(d.getTime())) return s;
    const opts = style === 'long' ? { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' } : { dateStyle: 'medium', timeZone: 'UTC' };
    return new Intl.DateTimeFormat('en-GB', opts).format(d);
  });
  env.addFilter('role', r => ROLE_LABELS[r] || r);
  env.addFilter('statuslabel', s => STATUS_LABELS[s] || String(s || '').replace(/_/g, ' '));
  env.addFilter('humanize', s => String(s || '').replace(/_/g, ' '));
  env.addFilter('initials', n => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join(''));
  env.addFilter('lines', s => String(s || '').split(/\r?\n|,\s*/).map(x => x.trim()).filter(Boolean));
  env.addFilter('host', u => { try { return new URL(u).host.replace(/^www\./, ''); } catch { return u; } });
  env.addFilter('val', (obj, k) => (obj && obj[k] != null ? obj[k] : ''));
  env.addFilter('plain', s => String(s || '').replace(/[#*_>`\[\]]/g, '').replace(/\s+/g, ' ').trim());
  env.addFilter('opts', (arr, v, l) => (arr || []).map(x => [x[v], x[l]]));
  env.addFilter('str', v => (v == null ? '' : String(v)));
  env.addGlobal('year', new Date().getFullYear());

  // ---------- Security headers ----------
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", 'https://fonts.googleapis.com'],
        'font-src': ["'self'", 'https://fonts.gstatic.com'],
        'img-src': ["'self'", 'data:', 'https://avatars.githubusercontent.com'],
        'connect-src': ["'self'"],
        'form-action': ["'self'"],
        'frame-ancestors': ["'none'"],
        'object-src': ["'none'"],
        'base-uri': ["'self'"],
        'upgrade-insecure-requests': config.isProd ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hsts: config.isProd ? { maxAge: 31536000, includeSubDomains: true } : false,
  }));
  app.use((req, res, next) => { res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()'); next(); });
  app.use(compression());
  if (config.logRequests) app.use(morgan(config.isProd ? 'combined' : 'dev'));

  // ---------- Static ----------
  const staticOpts = { maxAge: config.isProd ? '7d' : 0, index: false };
  app.use('/static', express.static(path.join(config.root, 'public'), staticOpts));
  app.use('/static/vendor/gsap', express.static(path.join(config.root, 'node_modules/gsap/dist'), staticOpts));
  app.get('/favicon.ico', (req, res) => res.redirect(301, '/static/img/favicon.svg'));

  // ---------- Base template locals (no database access, so error pages always render) ----------
  app.use(cookieParser(config.secret));
  app.use((req, res, next) => {
    res.locals.site = { lab_name: 'SHUJORA Labs', tagline: '', brand_notice: '' };
    res.locals.user = null;
    res.locals.path = req.path;
    res.locals.baseUrl = config.baseUrl;
    res.locals.can = () => false;
    res.locals.unread = 0;
    const flash = req.signedCookies.flash;
    if (flash) {
      try { res.locals.flash = JSON.parse(flash); } catch { /* ignore */ }
      res.clearCookie('flash');
    }
    req.flash = (type, message) => {
      res.cookie('flash', JSON.stringify({ type, message }), { signed: true, httpOnly: true, sameSite: 'lax', secure: config.isProd, maxAge: 60000 });
    };
    next();
  });

  // Health check before anything that needs the database.
  app.get('/healthz', (req, res) => {
    try { db.prepare('SELECT 1').get(); res.json({ ok: true }); } catch { res.status(503).json({ ok: false }); }
  });

  // ---------- Parsing, session, CSRF ----------
  app.use(express.urlencoded({ extended: false, limit: '200kb', parameterLimit: 200 }));
  app.use(express.json({ limit: '100kb' }));
  app.use((req, res, next) => { try { sessions.middleware(req, res, next); } catch (e) { next(e); } });
  app.use(csrf.issue);
  app.use(csrf.protect);

  // ---------- Template locals that need the database ----------
  const settingStmt = db.prepare('SELECT key, value FROM settings WHERE key LIKE ?');
  const unreadStmt = db.prepare('SELECT COUNT(*) c FROM notifications WHERE user_id = ? AND read_at IS NULL');
  app.use((req, res, next) => {
    try {
      const settings = {};
      for (const r of settingStmt.all('site.%')) settings[r.key.slice(5)] = r.value;
      res.locals.site = settings;
      res.locals.user = req.user;
      res.locals.can = perm => can(req.user, perm);
      res.locals.unread = req.user ? unreadStmt.get(req.user.id).c : 0;
      next();
    } catch (e) { next(e); }
  });

  // ---------- Routes ----------
  app.use(require('./routes/public')(app.locals.ctx));
  app.use(require('./routes/auth')(app.locals.ctx));
  app.use('/portal', require('./routes/portal')(app.locals.ctx));
  app.use('/workspace', require('./routes/workspace')(app.locals.ctx));
  app.use('/admin', require('./routes/admin')(app.locals.ctx));

  // ---------- Errors ----------
  app.use((req, res) => res.status(404).render('errors/404.njk'));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    let status = err.status || err.statusCode || 500;
    let message = 'Something went wrong on our side. The error has been logged.';
    if (err.code === 'LIMIT_FILE_SIZE') { status = 400; message = 'The uploaded file is too large.'; }
    else if (err.code && String(err.code).startsWith('LIMIT_')) { status = 400; message = 'The upload could not be accepted.'; }
    else if (err.expose || status < 500) message = err.message;
    if (status >= 500) console.error('[error]', req.method, req.originalUrl, err);
    if (res.headersSent) return;
    res.status(status).render('errors/error.njk', { title: status >= 500 ? 'Server error' : 'Request problem', message });
  });

  return { app, config, db, mailer, github };
}

module.exports = { createApp };
