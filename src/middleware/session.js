'use strict';
const crypto = require('crypto');
const { randomToken, sha256, timingSafeEqualStr } = require('../lib/security');

const SESSION_COOKIE = 'sid';
const CSRF_COOKIE = 'csrf_seed';

function cookieOpts(config, extra = {}) {
  return { httpOnly: true, sameSite: 'lax', secure: config.isProd, path: '/', ...extra };
}

// DB-backed sessions: the cookie holds a random token, the DB stores only its hash.
function createSessionManager(db, config) {
  const ttlMs = config.sessionDays * 24 * 3600 * 1000;

  function create(req, res, userId) {
    const token = randomToken(32);
    const expires = new Date(Date.now() + ttlMs).toISOString();
    db.prepare(`INSERT INTO sessions (id_hash, user_id, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?)`)
      .run(sha256(token), userId, expires, req.ip, String(req.get('user-agent') || '').slice(0, 200));
    res.cookie(SESSION_COOKIE, token, cookieOpts(config, { maxAge: ttlMs }));
    // New CSRF seed on login (prevents fixation of the CSRF token).
    res.cookie(CSRF_COOKIE, randomToken(24), cookieOpts(config));
    req.csrfSeedRotated = true;
  }

  function destroy(req, res) {
    const token = req.cookies[SESSION_COOKIE];
    if (token) db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(sha256(token));
    res.clearCookie(SESSION_COOKIE, cookieOpts(config));
  }

  function destroyAllForUser(userId) {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }

  function middleware(req, res, next) {
    req.user = null;
    const token = req.cookies[SESSION_COOKIE];
    if (token && typeof token === 'string' && token.length < 100) {
      const row = db.prepare(`SELECT s.id_hash, s.expires_at, s.last_seen_at, u.*
        FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?`).get(sha256(token));
      if (row && new Date(row.expires_at) > new Date()) {
        // Only active-ish accounts keep sessions; suspended/rejected/deactivated are logged out.
        if (['approved', 'pending_approval'].includes(row.status)) {
          const { id_hash, expires_at, last_seen_at, password_hash, ...user } = row;
          req.user = user;
          if (Date.now() - new Date(String(last_seen_at).replace(' ', 'T') + 'Z').getTime() > 5 * 60 * 1000) {
            db.prepare(`UPDATE sessions SET last_seen_at = datetime('now') WHERE id_hash = ?`).run(id_hash);
          }
        } else {
          db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(row.id_hash);
          res.clearCookie(SESSION_COOKIE, cookieOpts(config));
        }
      } else if (row) {
        db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(row.id_hash);
        res.clearCookie(SESSION_COOKIE, cookieOpts(config));
      }
    }
    next();
  }

  return { create, destroy, destroyAllForUser, middleware };
}

// CSRF: synchroniser token derived from an httpOnly per-browser seed cookie and the
// app secret (HMAC). Every state-changing request must echo the token.
function createCsrf(config) {
  const uploadPaths = []; // multipart routes that verify after multer has parsed the body

  function tokenFor(seed) {
    return crypto.createHmac('sha256', config.secret).update(`csrf:${seed}`).digest('base64url');
  }

  function issue(req, res, next) {
    let seed = req.cookies[CSRF_COOKIE];
    if (!seed || typeof seed !== 'string' || seed.length > 64) {
      seed = randomToken(24);
      res.cookie(CSRF_COOKIE, seed, cookieOpts(config));
    }
    req.csrfSeed = seed;
    res.locals.csrfToken = tokenFor(seed);
    next();
  }

  function check(req) {
    const supplied = (req.body && req.body._csrf) || req.get('x-csrf-token');
    return typeof supplied === 'string' && timingSafeEqualStr(supplied, tokenFor(req.csrfSeed));
  }

  function forbidden(res) {
    return res.status(403).render('errors/error.njk', {
      title: 'Session expired', message: 'Your form session expired or the request could not be verified. Please go back, reload the page and try again.',
    });
  }

  function protect(req, res, next) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (req.is('multipart/form-data')) {
      // Only allowlisted upload routes may receive multipart; they verify after parsing.
      if (uploadPaths.some(re => re.test(req.path))) return next();
      return forbidden(res);
    }
    if (!check(req)) return forbidden(res);
    next();
  }

  function verifyAfterUpload(req, res, next) {
    if (!check(req)) return forbidden(res);
    next();
  }

  function allowMultipart(re) { uploadPaths.push(re); }

  return { issue, protect, verifyAfterUpload, allowMultipart, tokenFor };
}

module.exports = { createSessionManager, createCsrf, SESSION_COOKIE, CSRF_COOKIE };
