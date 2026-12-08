'use strict';
const express = require('express');
const { requireLogin, requireApproved } = require('../middleware/auth');
const { validate, intParam } = require('../lib/validate');
const { checkPasswordPolicy, hashPassword, verifyPassword } = require('../lib/security');
const { audit } = require('../lib/audit');
const { UploadError } = require('../lib/uploads');
const { PROFILE_SCHEMA } = require('./auth');

module.exports = function portalRoutes(ctx) {
  const { db, uploads, notifier, sessions, csrf } = ctx;
  const r = express.Router();
  r.use(requireLogin);

  const me = req => db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);

  r.get('/', (req, res) => {
    if (req.user.status !== 'approved') return res.redirect('/portal/status');
    const uid = req.user.id;
    res.render('portal/dashboard.njk', {
      projects: db.prepare(`SELECT p.*, pm.project_role FROM project_members pm JOIN projects p ON p.id = pm.project_id
        WHERE pm.user_id = ? ORDER BY p.updated_at DESC`).all(uid),
      tasks: db.prepare(`SELECT t.*, p.title AS project_title, p.slug AS project_slug FROM tasks t JOIN projects p ON p.id = t.project_id
        WHERE t.assignee_id = ? AND t.status != 'done' ORDER BY t.due_date IS NULL, t.due_date LIMIT 8`).all(uid),
      notifications: db.prepare(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 6`).all(uid),
      opps: db.prepare(`SELECT * FROM opportunities WHERE status = 'open' ORDER BY deadline IS NULL, deadline LIMIT 4`).all(),
      applications: db.prepare(`SELECT a.*, o.title, o.slug FROM applications a JOIN opportunities o ON o.id = a.opportunity_id
        WHERE a.user_id = ? ORDER BY a.created_at DESC LIMIT 5`).all(uid),
    });
  });

  r.get('/status', (req, res) => {
    if (req.user.status === 'approved') return res.redirect('/portal');
    res.render('portal/status.njk', { account: me(req) });
  });

  // ---------- Profile ----------
  csrf.allowMultipart(/^\/portal\/profile$/);
  r.get('/profile', (req, res) => res.render('portal/profile.njk', { values: me(req), errors: {} }));
  r.post('/profile', uploads.parser(['photo', 'cv']), csrf.verifyAfterUpload, (req, res) => {
    const current = me(req);
    const { values, errors, ok } = validate(req.body, PROFILE_SCHEMA);
    if (!ok) return res.status(400).render('portal/profile.njk', { values: { ...current, ...values }, errors });
    let photoId = current.photo_file_id; let cvId = current.cv_file_id;
    const newFiles = [];
    try {
      if (req.files && req.files.photo) { photoId = uploads.store(req.files.photo[0], 'photo', current.id); newFiles.push(photoId); }
      if (req.files && req.files.cv) { cvId = uploads.store(req.files.cv[0], 'cv', current.id); newFiles.push(cvId); }
    } catch (e) {
      newFiles.forEach(id => uploads.remove(id));
      if (e instanceof UploadError) return res.status(400).render('portal/profile.njk', { values: { ...current, ...values }, errors: { upload: e.message } });
      throw e;
    }
    db.prepare(`UPDATE users SET full_name=@full_name, country=@country, organization=@organization, position=@position,
      research_interests=@research_interests, skills=@skills, bio=@bio, linkedin_url=@linkedin_url, portfolio_url=@portfolio_url,
      photo_file_id=@photoId, cv_file_id=@cvId, updated_at=datetime('now') WHERE id=@id`)
      .run({ ...values, linkedin_url: values.linkedin_url || null, portfolio_url: values.portfolio_url || null, photoId, cvId, id: current.id });
    if (photoId !== current.photo_file_id && current.photo_file_id) uploads.remove(current.photo_file_id);
    if (cvId !== current.cv_file_id && current.cv_file_id) uploads.remove(current.cv_file_id);
    audit(db, req, 'user.profile_update', 'user', current.id);
    req.flash('success', 'Profile saved.');
    res.redirect('/portal/profile');
  });
  r.post('/profile/remove-cv', (req, res) => {
    const current = me(req);
    if (current.cv_file_id) {
      db.prepare('UPDATE users SET cv_file_id = NULL WHERE id = ?').run(current.id);
      uploads.remove(current.cv_file_id);
    }
    req.flash('success', 'CV removed.');
    res.redirect('/portal/profile');
  });
  r.get('/cv', (req, res, next) => {
    const f = db.prepare('SELECT f.* FROM users u JOIN files f ON f.id = u.cv_file_id WHERE u.id = ?').get(req.user.id);
    if (!f) return next();
    uploads.sendFile(res, f);
  });
  r.post('/preferences', (req, res) => {
    db.prepare('UPDATE users SET email_notifications = ?, directory_visible = ? WHERE id = ?')
      .run(req.body.email_notifications ? 1 : 0, req.body.directory_visible ? 1 : 0, req.user.id);
    req.flash('success', 'Preferences saved.');
    res.redirect('/portal/profile#preferences');
  });
  r.post('/password', async (req, res) => {
    const current = me(req);
    const fail = msg => { req.flash('error', msg); res.redirect('/portal/profile#security'); };
    if (!(await verifyPassword(String(req.body.current_password || ''), current.password_hash))) return fail('Current password is incorrect.');
    const pwErr = checkPasswordPolicy(req.body.password, { email: current.email });
    if (pwErr) return fail(pwErr);
    if (req.body.password !== req.body.password_confirm) return fail('New passwords do not match.');
    db.prepare(`UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`).run(await hashPassword(req.body.password), current.id);
    sessions.destroyAllForUser(current.id);
    sessions.create(req, res, current.id);
    audit(db, req, 'user.password_change', 'user', current.id);
    req.flash('success', 'Password changed. Other sessions have been signed out.');
    res.redirect('/portal/profile#security');
  });
  r.post('/deactivate', async (req, res) => {
    const current = me(req);
    if (current.is_owner) { req.flash('error', 'The owner account cannot be deactivated.'); return res.redirect('/portal/profile#security'); }
    if (!(await verifyPassword(String(req.body.password || ''), current.password_hash)) || req.body.confirm !== 'DEACTIVATE') {
      req.flash('error', 'Type DEACTIVATE and enter your password to confirm.');
      return res.redirect('/portal/profile#security');
    }
    db.prepare(`UPDATE users SET status = 'deactivated', status_reason = 'Deactivated by member', updated_at = datetime('now') WHERE id = ?`).run(current.id);
    audit(db, req, 'user.self_deactivate', 'user', current.id);
    sessions.destroyAllForUser(current.id);
    sessions.destroy(req, res);
    res.render('auth/message.njk', { title: 'Account deactivated', message: 'Your account has been deactivated. Contact the platform owner if you want it restored or deleted.' });
  });

  // ---------- Notifications ----------
  r.get('/notifications', (req, res) => {
    res.render('portal/notifications.njk', {
      items: db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 200').all(req.user.id),
    });
  });
  r.post('/notifications/read-all', (req, res) => {
    db.prepare(`UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL`).run(req.user.id);
    res.redirect('/portal/notifications');
  });
  r.post('/notifications/:id/open', (req, res) => {
    const n = db.prepare('SELECT * FROM notifications WHERE id = ? AND user_id = ?').get(intParam(req.params.id), req.user.id);
    if (!n) return res.redirect('/portal/notifications');
    db.prepare(`UPDATE notifications SET read_at = COALESCE(read_at, datetime('now')) WHERE id = ?`).run(n.id);
    res.redirect(n.link && n.link.startsWith('/') && !n.link.startsWith('//') ? n.link : '/portal/notifications');
  });

  // Everything below requires an approved account.
  r.use(requireApproved);

  // ---------- Directory ----------
  r.get('/directory', (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 80);
    const like = `%${q.replace(/[%_\\]/g, m => '\\' + m)}%`;
    const members = db.prepare(`SELECT id, full_name, country, organization, position, research_interests, skills, role, photo_file_id
      FROM users WHERE status = 'approved' AND (directory_visible = 1 OR id = ?)
      AND (? = '' OR full_name LIKE ? ESCAPE '\\' OR research_interests LIKE ? ESCAPE '\\' OR skills LIKE ? ESCAPE '\\' OR organization LIKE ? ESCAPE '\\' OR country LIKE ? ESCAPE '\\')
      ORDER BY is_owner DESC, full_name LIMIT 200`).all(req.user.id, q, like, like, like, like, like);
    res.render('portal/directory.njk', { members, q });
  });
  r.get('/members/:id', (req, res, next) => {
    const m = db.prepare(`SELECT id, full_name, country, organization, position, research_interests, skills, bio, linkedin_url, portfolio_url,
      role, photo_file_id, created_at FROM users WHERE id = ? AND status = 'approved' AND (directory_visible = 1 OR id = ?)`).get(intParam(req.params.id), req.user.id);
    if (!m) return next();
    const projects = db.prepare(`SELECT p.title, p.slug, p.visibility, pm.project_role FROM project_members pm JOIN projects p ON p.id = pm.project_id
      WHERE pm.user_id = ? AND (p.visibility = 'public' OR p.id IN (SELECT project_id FROM project_members WHERE user_id = ?))`).all(m.id, req.user.id);
    res.render('portal/member.njk', { m, projects });
  });

  // ---------- Opportunities & applications ----------
  r.get('/opportunities', (req, res) => {
    res.render('portal/opportunities.njk', {
      opps: db.prepare(`SELECT o.*, p.title AS project_title,
          (SELECT status FROM applications a WHERE a.opportunity_id = o.id AND a.user_id = ?) AS my_status
        FROM opportunities o LEFT JOIN projects p ON p.id = o.project_id WHERE o.status = 'open' ORDER BY o.deadline IS NULL, o.deadline`).all(req.user.id),
    });
  });
  r.get('/opportunities/:id/apply', (req, res, next) => {
    const o = db.prepare(`SELECT * FROM opportunities WHERE id = ? AND status = 'open'`).get(intParam(req.params.id));
    if (!o) return next();
    res.render('portal/apply.njk', { o, values: {}, errors: {} });
  });
  r.post('/opportunities/:id/apply', async (req, res, next) => {
    const o = db.prepare(`SELECT * FROM opportunities WHERE id = ?`).get(intParam(req.params.id));
    if (!o) return next();
    if (o.status !== 'open' || (o.deadline && o.deadline < new Date().toISOString().slice(0, 10))) {
      req.flash('error', 'This opportunity is no longer accepting applications.');
      return res.redirect('/portal/opportunities');
    }
    const { values, errors, ok } = validate(req.body, {
      motivation: { required: true, min: 50, max: 3000, label: 'Motivation' },
      relevant_experience: { max: 3000, label: 'Relevant experience' },
      availability: { max: 300, label: 'Availability' },
    });
    if (!ok) return res.status(400).render('portal/apply.njk', { o, values, errors });
    const existing = db.prepare('SELECT id, status FROM applications WHERE opportunity_id = ? AND user_id = ?').get(o.id, req.user.id);
    if (existing && existing.status !== 'withdrawn') {
      req.flash('error', 'You have already applied to this opportunity.');
      return res.redirect('/portal/applications');
    }
    if (existing) {
      db.prepare(`UPDATE applications SET motivation=?, relevant_experience=?, availability=?, status='submitted', decision_note=NULL,
        decided_by=NULL, decided_at=NULL, created_at=datetime('now') WHERE id=?`).run(values.motivation, values.relevant_experience, values.availability, existing.id);
    } else {
      db.prepare(`INSERT INTO applications (opportunity_id, user_id, motivation, relevant_experience, availability) VALUES (?, ?, ?, ?, ?)`)
        .run(o.id, req.user.id, values.motivation, values.relevant_experience, values.availability);
    }
    audit(db, req, 'application.submit', 'opportunity', o.id);
    await notifier.notifyAdmins({ type: 'application', title: `New application: ${o.title}`, body: `${req.user.full_name} applied.`, link: `/admin/opportunities/${o.id}` });
    req.flash('success', 'Application submitted. You will be notified of the decision.');
    res.redirect('/portal/applications');
  });
  r.get('/applications', (req, res) => {
    res.render('portal/applications.njk', {
      apps: db.prepare(`SELECT a.*, o.title, o.slug FROM applications a JOIN opportunities o ON o.id = a.opportunity_id
        WHERE a.user_id = ? ORDER BY a.created_at DESC`).all(req.user.id),
      requests: db.prepare(`SELECT r.*, p.title, p.slug FROM project_requests r JOIN projects p ON p.id = r.project_id
        WHERE r.user_id = ? ORDER BY r.created_at DESC`).all(req.user.id),
    });
  });
  r.post('/applications/:id/withdraw', (req, res) => {
    const info = db.prepare(`UPDATE applications SET status = 'withdrawn' WHERE id = ? AND user_id = ? AND status = 'submitted'`)
      .run(intParam(req.params.id), req.user.id);
    req.flash(info.changes ? 'success' : 'error', info.changes ? 'Application withdrawn.' : 'That application cannot be withdrawn.');
    res.redirect('/portal/applications');
  });

  // ---------- Projects ----------
  r.get('/projects', (req, res) => {
    res.render('portal/projects.njk', {
      mine: db.prepare(`SELECT p.*, pm.project_role FROM project_members pm JOIN projects p ON p.id = pm.project_id WHERE pm.user_id = ? ORDER BY p.updated_at DESC`).all(req.user.id),
      open: db.prepare(`SELECT p.*, (SELECT status FROM project_requests r WHERE r.project_id = p.id AND r.user_id = ? ORDER BY id DESC LIMIT 1) AS req_status
        FROM projects p WHERE p.accepts_requests = 1 AND p.status IN ('planning','active')
        AND p.id NOT IN (SELECT project_id FROM project_members WHERE user_id = ?) ORDER BY p.updated_at DESC`).all(req.user.id, req.user.id),
    });
  });
  r.post('/projects/:id/request', async (req, res, next) => {
    const p = db.prepare(`SELECT * FROM projects WHERE id = ? AND accepts_requests = 1`).get(intParam(req.params.id));
    if (!p) return next();
    const message = String(req.body.message || '').trim();
    if (message.length < 20 || message.length > 2000) { req.flash('error', 'Please write 20–2000 characters about what you would contribute.'); return res.redirect('/portal/projects'); }
    if (db.prepare('SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?').get(p.id, req.user.id)) return res.redirect(`/workspace/${p.slug}`);
    try {
      db.prepare('INSERT INTO project_requests (project_id, user_id, message) VALUES (?, ?, ?)').run(p.id, req.user.id, message);
    } catch (e) {
      if (String(e.code).startsWith('SQLITE_CONSTRAINT')) { req.flash('error', 'You already have a pending request for this project.'); return res.redirect('/portal/projects'); }
      throw e;
    }
    const leads = db.prepare(`SELECT user_id FROM project_members WHERE project_id = ? AND project_role = 'lead'`).all(p.id);
    for (const l of leads) await notifier.notify(l.user_id, { type: 'join_request', title: `Join request for ${p.title}`, body: `${req.user.full_name}: ${message}`, link: `/workspace/${p.slug}/team` });
    if (!leads.length) await notifier.notifyAdmins({ type: 'join_request', title: `Join request for ${p.title}`, body: `${req.user.full_name}: ${message}`, link: `/admin/projects/${p.id}` });
    audit(db, req, 'project.join_request', 'project', p.id);
    req.flash('success', 'Request sent to the project leadership.');
    res.redirect('/portal/applications');
  });

  // ---------- Publication submissions (reviewed before appearing publicly) ----------
  r.get('/publications', (req, res) => {
    res.render('portal/publications.njk', {
      mine: db.prepare('SELECT * FROM publications WHERE submitted_by = ? ORDER BY created_at DESC').all(req.user.id),
      values: {}, errors: {},
      projects: db.prepare(`SELECT p.id, p.title FROM project_members pm JOIN projects p ON p.id = pm.project_id WHERE pm.user_id = ?`).all(req.user.id),
    });
  });
  r.post('/publications', async (req, res) => {
    const { values, errors, ok } = validate(req.body, {
      title: { required: true, max: 300, label: 'Title' },
      authors: { required: true, max: 600, label: 'Authors' },
      venue: { max: 200, label: 'Venue' },
      year: { type: 'int', minVal: 1990, maxVal: 2100, label: 'Year' },
      status: { required: true, type: 'enum', values: ['published', 'under_review', 'submitted', 'preprint', 'in_progress'], label: 'Status' },
      doi: { max: 200 }, url: { type: 'url', max: 400, label: 'URL' }, abstract: { max: 4000 },
      project_id: { type: 'int' },
    });
    if (values.project_id && !db.prepare('SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?').get(values.project_id, req.user.id)) {
      errors.project_id = 'You can only link projects you belong to.';
    }
    if (!ok || errors.project_id) {
      return res.status(400).render('portal/publications.njk', {
        mine: db.prepare('SELECT * FROM publications WHERE submitted_by = ? ORDER BY created_at DESC').all(req.user.id), values, errors,
        projects: db.prepare(`SELECT p.id, p.title FROM project_members pm JOIN projects p ON p.id = pm.project_id WHERE pm.user_id = ?`).all(req.user.id),
      });
    }
    const info = db.prepare(`INSERT INTO publications (title, authors, venue, year, status, doi, url, abstract, project_id, review_status, is_public, submitted_by)
      VALUES (@title, @authors, @venue, @year, @status, @doi, @url, @abstract, @project_id, 'pending', 0, @uid)`)
      .run({ ...values, url: values.url || null, project_id: values.project_id || null, uid: req.user.id });
    audit(db, req, 'publication.submit', 'publication', info.lastInsertRowid);
    await notifier.notifyAdmins({ type: 'publication', title: `Publication submitted for review: ${values.title}`, link: `/admin/publications/${info.lastInsertRowid}` });
    req.flash('success', 'Submitted for review. It will not appear publicly until an administrator verifies it.');
    res.redirect('/portal/publications');
  });

  // ---------- Reports (moderation) ----------
  r.post('/report', async (req, res) => {
    const { values, ok } = validate(req.body, {
      target_type: { required: true, type: 'enum', values: ['post', 'user'] },
      target_id: { required: true, type: 'int' },
      reason: { required: true, min: 10, max: 1000 },
      back: { max: 300 },
    });
    if (ok) {
      db.prepare('INSERT INTO reports (reporter_id, target_type, target_id, reason) VALUES (?, ?, ?, ?)').run(req.user.id, values.target_type, values.target_id, values.reason);
      await notifier.notifyAdmins({ type: 'report', title: 'New content report', body: values.reason, link: '/admin/moderation' });
      req.flash('success', 'Thank you. The report has been sent to the moderators.');
    } else req.flash('error', 'Please describe the problem (at least 10 characters).');
    const back = values.back && values.back.startsWith('/') && !values.back.startsWith('//') ? values.back : '/portal';
    res.redirect(back);
  });

  return r;
};
