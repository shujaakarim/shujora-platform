'use strict';
const express = require('express');
const { validate } = require('../lib/validate');
const {
  randomToken, sha256, checkPasswordPolicy, hashPassword, verifyPassword, DUMMY_HASH, safeRedirectPath,
} = require('../lib/security');
const { audit } = require('../lib/audit');
const { createLimiters } = require('../lib/limits');
const { UploadError } = require('../lib/uploads');

const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;

const PROFILE_SCHEMA = {
  full_name: { required: true, max: 120, label: 'Full name' },
  country: { required: true, max: 80, label: 'Country' },
  organization: { required: true, max: 160, label: 'University or organisation' },
  position: { required: true, max: 120, label: 'Academic or professional role' },
  research_interests: { required: true, max: 600, label: 'Research interests' },
  skills: { required: true, max: 600, label: 'Technical skills' },
  bio: { required: true, min: 30, max: 2000, label: 'Biography' },
  linkedin_url: { type: 'url', max: 300, label: 'LinkedIn URL' },
  portfolio_url: { type: 'url', max: 300, label: 'Portfolio URL' },
};

module.exports = function authRoutes(ctx) {
  const { db, mailer, notifier, uploads, sessions, csrf, config } = ctx;
  const r = express.Router();
  const limit = createLimiters(config);

  function issueToken(userId, type, hours) {
    db.prepare(`UPDATE tokens SET used_at = datetime('now') WHERE user_id = ? AND type = ? AND used_at IS NULL`).run(userId, type);
    const token = randomToken(32);
    db.prepare(`INSERT INTO tokens (user_id, type, token_hash, expires_at) VALUES (?, ?, ?, ?)`)
      .run(userId, type, sha256(token), new Date(Date.now() + hours * 3600 * 1000).toISOString());
    return token;
  }
  function consumeToken(token, type) {
    if (typeof token !== 'string' || token.length > 100) return { error: 'invalid' };
    const row = db.prepare('SELECT * FROM tokens WHERE token_hash = ? AND type = ?').get(sha256(token), type);
    if (!row || row.used_at) return { error: 'invalid' };
    if (new Date(row.expires_at) < new Date()) return { error: 'expired' };
    return { row };
  }
  async function sendVerification(user) {
    const token = issueToken(user.id, 'verify_email', 48);
    await mailer.send({
      to: user.email, subject: 'Verify your email for SHUJORA Labs',
      text: `Hello ${user.full_name},\n\nPlease confirm your email address by opening this link (valid for 48 hours):\n${config.baseUrl}/verify-email?token=${token}\n\nAfter verification, an administrator will review your application.\n\nIf you did not register, ignore this email.`,
    });
  }

  // ---------- Register ----------
  csrf.allowMultipart(/^\/register$/);
  r.get('/register', (req, res) => {
    if (req.user) return res.redirect('/portal');
    res.render('auth/register.njk', { values: {}, errors: {}, closed: res.locals.site.registration_open !== '1' });
  });
  r.post('/register', limit.register, uploads.parser(['photo', 'cv']), csrf.verifyAfterUpload, async (req, res, next) => {
    try {
      if (res.locals.site.registration_open !== '1') return res.status(403).render('auth/register.njk', { values: {}, errors: {}, closed: true });
      if (req.body.website) return res.redirect('/register/done');
      const { values, errors } = validate(req.body, {
        email: { required: true, type: 'email' },
        ...PROFILE_SCHEMA,
        reason_for_joining: { required: true, min: 20, max: 1500, label: 'Reason for joining' },
        accept_terms: { type: 'bool' },
      });
      const pwErr = checkPasswordPolicy(req.body.password, { email: values.email });
      if (pwErr) errors.password = pwErr;
      else if (req.body.password !== req.body.password_confirm) errors.password_confirm = 'Passwords do not match.';
      if (!values.accept_terms) errors.accept_terms = 'You must accept the terms and community guidelines.';
      if (!req.files || !req.files.photo) errors.photo = 'A profile photograph is required.';

      const render400 = () => res.status(400).render('auth/register.njk', { values, errors, closed: false });
      if (Object.keys(errors).length) return render400();

      const existing = db.prepare('SELECT id, status FROM users WHERE email = ?').get(values.email);
      if (existing) {
        // Do not reveal whether the address is registered; tell the existing owner by email instead.
        await mailer.send({ to: values.email, subject: 'SHUJORA Labs registration attempt',
          text: `Someone tried to register with this email address, which already has an account.\nIf this was you, sign in or reset your password at ${config.baseUrl}/forgot-password.` });
        return res.redirect('/register/done');
      }

      let photoId = null; let cvId = null;
      try {
        photoId = uploads.store(req.files.photo[0], 'photo', null);
        if (req.files.cv) cvId = uploads.store(req.files.cv[0], 'cv', null);
      } catch (e) {
        if (photoId) uploads.remove(photoId);
        if (e instanceof UploadError) { errors[photoId ? 'cv' : 'photo'] = e.message; return render400(); }
        throw e;
      }
      const hash = await hashPassword(req.body.password);
      const info = db.prepare(`INSERT INTO users (email, password_hash, full_name, country, organization, position, research_interests,
          skills, bio, linkedin_url, portfolio_url, reason_for_joining, photo_file_id, cv_file_id, role, status)
        VALUES (@email, @hash, @full_name, @country, @organization, @position, @research_interests, @skills, @bio,
          @linkedin_url, @portfolio_url, @reason_for_joining, @photoId, @cvId, 'member', 'pending_verification')`)
        .run({ ...values, hash, photoId, cvId, linkedin_url: values.linkedin_url || null, portfolio_url: values.portfolio_url || null });
      const userId = info.lastInsertRowid;
      db.prepare('UPDATE files SET owner_user_id = ? WHERE id IN (?, ?)').run(userId, photoId, cvId);
      audit(db, req, 'user.register', 'user', userId);
      await sendVerification({ id: userId, email: values.email, full_name: values.full_name });
      res.redirect('/register/done');
    } catch (e) { next(e); }
  });
  r.get('/register/done', (req, res) => res.render('auth/message.njk', {
    title: 'Check your email',
    message: 'If the details were valid, we have sent a verification link to your email address. After you verify, an administrator will review your application.',
  }));

  // ---------- Email verification ----------
  r.get('/verify-email', async (req, res) => {
    const { row, error } = consumeToken(req.query.token, 'verify_email');
    if (error) {
      return res.status(400).render('auth/message.njk', {
        title: error === 'expired' ? 'Link expired' : 'Invalid link',
        message: error === 'expired' ? 'This verification link has expired. Request a new one below.' : 'This verification link is invalid or has already been used.',
        resend: true,
      });
    }
    db.prepare(`UPDATE tokens SET used_at = datetime('now') WHERE id = ?`).run(row.id);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id);
    if (user.status === 'pending_verification') {
      // Verification never grants access by itself: the account moves to admin review.
      db.prepare(`UPDATE users SET status = 'pending_approval', email_verified_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`).run(user.id);
      audit(db, null, 'user.email_verified', 'user', user.id);
      await notifier.notifyAdmins({ type: 'member_pending', title: `New membership application: ${user.full_name}`,
        body: `${user.full_name} (${user.organization}, ${user.country}) verified their email and is awaiting review.`, link: `/admin/members/${user.id}` });
    }
    res.render('auth/message.njk', { title: 'Email verified', message: 'Thank you. Your application is now waiting for administrator review. We will email you when a decision is made.', login: true });
  });
  r.post('/verify-email/resend', limit.forgot, async (req, res) => {
    const { values, ok } = validate(req.body, { email: { required: true, type: 'email' } });
    if (ok) {
      const user = db.prepare(`SELECT id, email, full_name FROM users WHERE email = ? AND status = 'pending_verification'`).get(values.email);
      if (user) await sendVerification(user);
    }
    res.render('auth/message.njk', { title: 'Check your email', message: 'If an unverified account exists for that address, a new verification link has been sent.' });
  });

  // ---------- Login / logout ----------
  r.get('/login', (req, res) => {
    if (req.user) return res.redirect('/portal');
    res.render('auth/login.njk', { next: safeRedirectPath(req.query.next, ''), values: {} });
  });
  r.post('/login', limit.login, async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase().slice(0, 254);
    const password = String(req.body.password || '');
    const nextPath = safeRedirectPath(req.body.next, '/portal');
    const fail = (msg, status = 401, extra = {}) => res.status(status).render('auth/login.njk', { error: msg, next: req.body.next, values: { email }, ...extra });

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (user && user.locked_until && new Date(user.locked_until) > new Date()) {
      await verifyPassword(password, DUMMY_HASH);
      return fail(`Too many failed attempts. This account is locked for ${LOCK_MINUTES} minutes.`, 429);
    }
    const valid = await verifyPassword(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !valid) {
      if (user) {
        const count = user.failed_login_count + 1;
        const lock = count >= LOCK_AFTER ? new Date(Date.now() + LOCK_MINUTES * 60000).toISOString() : null;
        db.prepare('UPDATE users SET failed_login_count = ?, locked_until = ? WHERE id = ?').run(lock ? 0 : count, lock, user.id);
        if (lock) audit(db, req, 'user.locked', 'user', user.id);
      }
      return fail('Incorrect email or password.');
    }
    db.prepare(`UPDATE users SET failed_login_count = 0, locked_until = NULL WHERE id = ?`).run(user.id);
    if (user.status === 'pending_verification') return fail('Please verify your email address first. You can request a new link below.', 403, { resend: true });
    if (user.status === 'rejected') return fail('Your membership application was not approved.', 403);
    if (user.status === 'suspended') return fail('This account is suspended. Contact the platform owner if you think this is a mistake.', 403);
    if (user.status === 'deactivated') return fail('This account has been deactivated. Contact the platform owner to reactivate it.', 403);

    // Rotate: drop any existing session for this browser before creating a new one.
    sessions.destroy(req, res);
    sessions.create(req, res, user.id);
    db.prepare(`UPDATE users SET last_login_at = datetime('now') WHERE id = ?`).run(user.id);
    req.user = user;
    audit(db, req, 'user.login', 'user', user.id);
    res.redirect(user.status === 'approved' ? nextPath : '/portal/status');
  });
  r.post('/logout', (req, res) => {
    sessions.destroy(req, res);
    res.redirect('/');
  });

  // ---------- Password reset ----------
  r.get('/forgot-password', (req, res) => res.render('auth/forgot.njk', {}));
  r.post('/forgot-password', limit.forgot, async (req, res) => {
    const { values, ok } = validate(req.body, { email: { required: true, type: 'email' } });
    if (ok) {
      const user = db.prepare(`SELECT id, email, full_name, status FROM users WHERE email = ?`).get(values.email);
      if (user && !['rejected', 'suspended'].includes(user.status)) {
        const token = issueToken(user.id, 'reset_password', 1);
        await mailer.send({ to: user.email, subject: 'Reset your SHUJORA Labs password',
          text: `Hello ${user.full_name},\n\nOpen this link within 1 hour to choose a new password:\n${config.baseUrl}/reset-password?token=${token}\n\nIf you did not request this, you can ignore this email.` });
        audit(db, null, 'user.password_reset_requested', 'user', user.id);
      }
    }
    res.render('auth/message.njk', { title: 'Check your email', message: 'If an account exists for that address, we have sent a password reset link. It expires in 1 hour.' });
  });
  r.get('/reset-password', (req, res) => {
    const { error } = consumeToken(req.query.token, 'reset_password');
    if (error) return res.status(400).render('auth/message.njk', { title: 'Link not valid', message: error === 'expired' ? 'This reset link has expired. Please request a new one.' : 'This reset link is invalid or has already been used.', forgot: true });
    res.render('auth/reset.njk', { token: req.query.token, errors: {} });
  });
  r.post('/reset-password', limit.forgot, async (req, res) => {
    const { row, error } = consumeToken(req.body.token, 'reset_password');
    if (error) return res.status(400).render('auth/message.njk', { title: 'Link not valid', message: 'This reset link is invalid or has expired.', forgot: true });
    const user = db.prepare('SELECT id, email FROM users WHERE id = ?').get(row.user_id);
    const errors = {};
    const pwErr = checkPasswordPolicy(req.body.password, { email: user.email });
    if (pwErr) errors.password = pwErr;
    else if (req.body.password !== req.body.password_confirm) errors.password_confirm = 'Passwords do not match.';
    if (Object.keys(errors).length) return res.status(400).render('auth/reset.njk', { token: req.body.token, errors });
    const hash = await hashPassword(req.body.password);
    db.transaction(() => {
      db.prepare(`UPDATE users SET password_hash = ?, failed_login_count = 0, locked_until = NULL, updated_at = datetime('now') WHERE id = ?`).run(hash, user.id);
      db.prepare(`UPDATE tokens SET used_at = datetime('now') WHERE id = ?`).run(row.id);
    })();
    sessions.destroyAllForUser(user.id); // sign out everywhere
    audit(db, null, 'user.password_reset', 'user', user.id);
    await mailer.send({ to: user.email, subject: 'Your SHUJORA Labs password was changed', text: 'Your password was just changed. If this was not you, contact the platform owner immediately.' });
    req.flash('success', 'Your password has been updated. Please sign in.');
    res.redirect('/login');
  });

  return r;
};

module.exports.PROFILE_SCHEMA = PROFILE_SCHEMA;
