'use strict';
const express = require('express');
const { requirePerm } = require('../middleware/auth');
const { validate, intParam } = require('../lib/validate');
const { can, canManageUser, ROLES } = require('../lib/permissions');
const { audit } = require('../lib/audit');
const { slugify, randomToken, sha256 } = require('../lib/security');
const { UploadError } = require('../lib/uploads');

module.exports = function adminRoutes(ctx) {
  const { db, notifier, mailer, uploads, sessions, github, csrf, config } = ctx;
  const r = express.Router();
  r.use(requirePerm('admin.access'));
  r.use((req, res, next) => { res.locals.section = req.path.split('/')[1] || 'dashboard'; next(); });

  const back = (req, res, fallback, type, msg) => { if (msg) req.flash(type, msg); res.redirect(fallback); };
  const uniqueSlug = (table, base, exceptId = 0) => {
    let s = slugify(base); let i = 2;
    while (db.prepare(`SELECT 1 FROM ${table} WHERE slug = ? AND id != ?`).get(s, exceptId)) s = `${slugify(base)}-${i++}`;
    return s;
  };
  const approvedUsers = () => db.prepare(`SELECT id, full_name, email FROM users WHERE status = 'approved' ORDER BY full_name`).all();

  // ---------- Dashboard ----------
  r.get('/', (req, res) => {
    const count = sql => db.prepare(sql).get().c;
    res.render('admin/dashboard.njk', {
      stats: {
        pending: count(`SELECT COUNT(*) c FROM users WHERE status = 'pending_approval'`),
        members: count(`SELECT COUNT(*) c FROM users WHERE status = 'approved'`),
        projects: count(`SELECT COUNT(*) c FROM projects`),
        openOpps: count(`SELECT COUNT(*) c FROM opportunities WHERE status = 'open'`),
        applications: count(`SELECT COUNT(*) c FROM applications WHERE status = 'submitted'`),
        accessRequests: count(`SELECT COUNT(*) c FROM access_requests WHERE status = 'pending'`),
        messages: count(`SELECT COUNT(*) c FROM contact_messages WHERE status = 'new'`),
        reports: count(`SELECT COUNT(*) c FROM reports WHERE status = 'open'`),
        pubsPending: count(`SELECT COUNT(*) c FROM publications WHERE review_status = 'pending'`),
      },
      pending: db.prepare(`SELECT id, full_name, organization, country, created_at FROM users WHERE status = 'pending_approval' ORDER BY created_at LIMIT 8`).all(),
      recent: can(req.user, 'audit.view') ? db.prepare(`SELECT a.*, u.full_name FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.id DESC LIMIT 10`).all() : [],
      gh: github.status(),
    });
  });

  // ---------- Members ----------
  r.get('/members', requirePerm('members.review'), (req, res) => {
    const status = String(req.query.status || '');
    const q = String(req.query.q || '').trim().slice(0, 80);
    const like = `%${q.replace(/[%_\\]/g, m => '\\' + m)}%`;
    const rows = db.prepare(`SELECT id, full_name, email, organization, country, role, status, is_owner, created_at, last_login_at FROM users
      WHERE (? = '' OR status = ?) AND (? = '' OR full_name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' OR organization LIKE ? ESCAPE '\\')
      ORDER BY status = 'pending_approval' DESC, created_at DESC LIMIT 500`).all(status, status, q, like, like, like);
    const counts = db.prepare('SELECT status, COUNT(*) c FROM users GROUP BY status').all().reduce((a, x) => ({ ...a, [x.status]: x.c }), {});
    res.render('admin/members.njk', { rows, status, q, counts });
  });
  r.get('/members/:id', requirePerm('members.review'), (req, res, next) => {
    const m = db.prepare('SELECT * FROM users WHERE id = ?').get(intParam(req.params.id));
    if (!m) return next();
    delete m.password_hash;
    res.render('admin/member.njk', {
      m, ROLES, canManage: canManageUser(req.user, m), canAssignRole: can(req.user, 'roles.assign') && canManageUser(req.user, m),
      canDelete: can(req.user, 'members.delete') && canManageUser(req.user, m),
      projects: db.prepare(`SELECT p.title, p.slug, pm.project_role FROM project_members pm JOIN projects p ON p.id = pm.project_id WHERE pm.user_id = ?`).all(m.id),
      history: db.prepare(`SELECT a.*, u.full_name FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id WHERE a.target_type = 'user' AND a.target_id = ? ORDER BY a.id DESC LIMIT 30`).all(m.id),
    });
  });
  r.get('/members/:id/cv', requirePerm('members.review'), (req, res, next) => {
    const f = db.prepare('SELECT f.* FROM users u JOIN files f ON f.id = u.cv_file_id WHERE u.id = ?').get(intParam(req.params.id));
    if (!f) return next();
    audit(db, req, 'user.cv_viewed', 'user', intParam(req.params.id));
    uploads.sendFile(res, f);
  });

  const STATUS_ACTIONS = {
    approve: { from: ['pending_approval', 'rejected'], to: 'approved', perm: 'members.review', notice: 'Your membership has been approved', body: 'Welcome to SHUJORA Labs. You can now sign in to the member portal.' },
    reject: { from: ['pending_approval'], to: 'rejected', perm: 'members.review', notice: 'Your membership application was not approved', needsNote: true },
    suspend: { from: ['approved'], to: 'suspended', perm: 'members.suspend', notice: 'Your account has been suspended', needsNote: true },
    reactivate: { from: ['suspended', 'deactivated'], to: 'approved', perm: 'members.suspend', notice: 'Your account has been reactivated', body: 'You can sign in again.' },
  };
  r.post('/members/:id/:action(approve|reject|suspend|reactivate)', async (req, res, next) => {
    const spec = STATUS_ACTIONS[req.params.action];
    if (!can(req.user, spec.perm)) return requirePerm(spec.perm)(req, res, next);
    const m = db.prepare('SELECT * FROM users WHERE id = ?').get(intParam(req.params.id));
    if (!m) return next();
    const url = `/admin/members/${m.id}`;
    if (!canManageUser(req.user, m)) return back(req, res, url, 'error', 'You cannot change the status of this account.');
    if (!spec.from.includes(m.status)) return back(req, res, url, 'error', `Cannot ${req.params.action} an account that is ${m.status.replace(/_/g, ' ')}.`);
    const note = String(req.body.note || '').trim().slice(0, 1000);
    if (spec.needsNote && note.length < 5) return back(req, res, url, 'error', 'Please give a short reason (it is recorded and sent to the member).');
    if (req.params.action === 'approve') {
      db.prepare(`UPDATE users SET status = 'approved', status_reason = NULL, approved_at = datetime('now'), approved_by = ?, updated_at = datetime('now') WHERE id = ?`)
        .run(req.user.id, m.id);
    } else {
      db.prepare(`UPDATE users SET status = ?, status_reason = ?, updated_at = datetime('now') WHERE id = ?`).run(spec.to, note || null, m.id);
    }
    if (['suspended', 'rejected'].includes(spec.to)) sessions.destroyAllForUser(m.id);
    audit(db, req, `user.${req.params.action}`, 'user', m.id, note ? { note } : null);
    await notifier.notify(m.id, { type: 'account_status', title: spec.notice, body: note || spec.body || '', link: spec.to === 'approved' ? '/portal' : null });
    back(req, res, url, 'success', `Account ${spec.to.replace(/_/g, ' ')}.`);
  });
  r.post('/members/:id/role', requirePerm('roles.assign'), (req, res, next) => {
    const m = db.prepare('SELECT * FROM users WHERE id = ?').get(intParam(req.params.id));
    if (!m) return next();
    const role = String(req.body.role || '');
    const url = `/admin/members/${m.id}`;
    if (!canManageUser(req.user, m)) return back(req, res, url, 'error', 'This account\'s role cannot be changed.');
    if (!ROLES.includes(role) || role === 'owner') return back(req, res, url, 'error', 'Invalid role. Ownership cannot be assigned from the dashboard.');
    db.prepare(`UPDATE users SET role = ?, updated_at = datetime('now') WHERE id = ?`).run(role, m.id);
    audit(db, req, 'user.role_change', 'user', m.id, { from: m.role, to: role });
    notifier.notify(m.id, { type: 'role', title: `Your role is now: ${role.replace(/_/g, ' ')}`, email: false });
    back(req, res, url, 'success', 'Role updated.');
  });
  r.post('/members/:id/delete', requirePerm('members.delete'), (req, res, next) => {
    const m = db.prepare('SELECT * FROM users WHERE id = ?').get(intParam(req.params.id));
    if (!m) return next();
    const url = `/admin/members/${m.id}`;
    if (!canManageUser(req.user, m)) return back(req, res, url, 'error', 'This account cannot be deleted.');
    if (String(req.body.confirm_email || '').trim().toLowerCase() !== m.email.toLowerCase()) return back(req, res, url, 'error', 'Type the member\'s email address exactly to confirm deletion.');
    const fileIds = [m.photo_file_id, m.cv_file_id].filter(Boolean);
    db.transaction(() => {
      db.prepare('DELETE FROM users WHERE id = ?').run(m.id);
    })();
    fileIds.forEach(id => uploads.remove(id));
    audit(db, req, 'user.delete', 'user', m.id, { email: m.email, name: m.full_name });
    back(req, res, '/admin/members', 'success', `Account for ${m.full_name} permanently deleted.`);
  });

  // ---------- Opportunities & applications ----------
  const OPP_SCHEMA = {
    title: { required: true, max: 200 }, description: { required: true, max: 6000 }, research_problem: { max: 4000 },
    domain: { max: 120 }, required_skills: { max: 1000 }, responsibilities: { max: 3000 }, expected_contributions: { max: 3000 },
    positions: { required: true, type: 'int', minVal: 1, maxVal: 100, label: 'Available positions' }, deadline: { type: 'date', label: 'Deadline' },
    status: { required: true, type: 'enum', values: ['draft', 'open', 'closed', 'filled'] }, project_id: { type: 'int' },
  };
  r.get('/opportunities', requirePerm('opportunities.manage'), (req, res) => {
    res.render('admin/opportunities.njk', {
      rows: db.prepare(`SELECT o.*, (SELECT COUNT(*) FROM applications a WHERE a.opportunity_id = o.id AND a.status = 'submitted') AS pending
        FROM opportunities o ORDER BY o.created_at DESC`).all(),
    });
  });
  r.get('/opportunities/new', requirePerm('opportunities.manage'), (req, res) => {
    res.render('admin/opportunity-form.njk', { o: { status: 'draft', positions: 1 }, errors: {}, projects: db.prepare('SELECT id, title FROM projects ORDER BY title').all() });
  });
  r.post('/opportunities/new', requirePerm('opportunities.manage'), (req, res) => {
    const { values, errors, ok } = validate(req.body, OPP_SCHEMA);
    if (!ok) return res.status(400).render('admin/opportunity-form.njk', { o: values, errors, projects: db.prepare('SELECT id, title FROM projects ORDER BY title').all() });
    const info = db.prepare(`INSERT INTO opportunities (slug, title, description, research_problem, domain, required_skills, responsibilities,
      expected_contributions, positions, deadline, status, project_id, created_by) VALUES (@slug, @title, @description, @research_problem, @domain,
      @required_skills, @responsibilities, @expected_contributions, @positions, @deadline, @status, @project_id, @by)`)
      .run({ ...values, slug: uniqueSlug('opportunities', values.title), deadline: values.deadline || null, project_id: values.project_id || null, by: req.user.id });
    audit(db, req, 'opportunity.create', 'opportunity', info.lastInsertRowid);
    back(req, res, `/admin/opportunities/${info.lastInsertRowid}`, 'success', 'Opportunity created.');
  });
  r.get('/opportunities/:id', requirePerm('opportunities.manage'), (req, res, next) => {
    const o = db.prepare('SELECT * FROM opportunities WHERE id = ?').get(intParam(req.params.id));
    if (!o) return next();
    res.render('admin/opportunity-form.njk', {
      o, errors: {}, projects: db.prepare('SELECT id, title FROM projects ORDER BY title').all(),
      apps: db.prepare(`SELECT a.*, u.full_name, u.email, u.organization, u.position FROM applications a JOIN users u ON u.id = a.user_id
        WHERE a.opportunity_id = ? ORDER BY a.status = 'submitted' DESC, a.created_at`).all(o.id),
    });
  });
  r.post('/opportunities/:id', requirePerm('opportunities.manage'), (req, res, next) => {
    const o = db.prepare('SELECT * FROM opportunities WHERE id = ?').get(intParam(req.params.id));
    if (!o) return next();
    const { values, errors, ok } = validate(req.body, OPP_SCHEMA);
    if (!ok) return res.status(400).render('admin/opportunity-form.njk', { o: { ...o, ...values }, errors, projects: db.prepare('SELECT id, title FROM projects ORDER BY title').all(), apps: [] });
    db.prepare(`UPDATE opportunities SET title=@title, description=@description, research_problem=@research_problem, domain=@domain,
      required_skills=@required_skills, responsibilities=@responsibilities, expected_contributions=@expected_contributions, positions=@positions,
      deadline=@deadline, status=@status, project_id=@project_id, updated_at=datetime('now') WHERE id=@id`)
      .run({ ...values, deadline: values.deadline || null, project_id: values.project_id || null, id: o.id });
    audit(db, req, 'opportunity.update', 'opportunity', o.id);
    back(req, res, `/admin/opportunities/${o.id}`, 'success', 'Opportunity saved.');
  });
  r.post('/opportunities/:id/delete', requirePerm('opportunities.manage'), (req, res) => {
    db.prepare('DELETE FROM opportunities WHERE id = ?').run(intParam(req.params.id));
    audit(db, req, 'opportunity.delete', 'opportunity', intParam(req.params.id));
    back(req, res, '/admin/opportunities', 'success', 'Opportunity deleted.');
  });
  r.post('/applications/:id/decide', requirePerm('applications.review'), async (req, res, next) => {
    const a = db.prepare(`SELECT a.*, o.title, o.project_id, o.id AS opp_id FROM applications a JOIN opportunities o ON o.id = a.opportunity_id WHERE a.id = ?`).get(intParam(req.params.id));
    if (!a) return next();
    const decision = req.body.decision === 'accept' ? 'accepted' : req.body.decision === 'reject' ? 'rejected' : null;
    const url = `/admin/opportunities/${a.opp_id}`;
    if (!decision || a.status !== 'submitted') return back(req, res, url, 'error', 'This application cannot be decided.');
    const note = String(req.body.note || '').trim().slice(0, 1000) || null;
    db.transaction(() => {
      db.prepare(`UPDATE applications SET status = ?, decision_note = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ?`).run(decision, note, req.user.id, a.id);
      if (decision === 'accepted' && a.project_id) {
        db.prepare(`INSERT OR IGNORE INTO project_members (project_id, user_id, project_role, added_by) VALUES (?, ?, 'member', ?)`).run(a.project_id, a.user_id, req.user.id);
      }
    })();
    audit(db, req, `application.${decision}`, 'application', a.id);
    const proj = a.project_id ? db.prepare('SELECT slug FROM projects WHERE id = ?').get(a.project_id) : null;
    await notifier.notify(a.user_id, { type: 'application_decision', title: `Application ${decision}: ${a.title}`, body: note || '', link: decision === 'accepted' && proj ? `/workspace/${proj.slug}` : '/portal/applications' });
    back(req, res, url, 'success', `Application ${decision}.`);
  });

  // ---------- Projects ----------
  const PROJECT_SCHEMA = {
    title: { required: true, max: 200 }, summary: { required: true, max: 400 }, description: { max: 8000 }, objectives: { max: 4000 },
    research_questions: { max: 4000 }, methodology: { max: 8000 },
    visibility: { required: true, type: 'enum', values: ['public', 'private'] },
    status: { required: true, type: 'enum', values: ['planning', 'active', 'paused', 'completed'] },
    progress: { required: true, type: 'int', minVal: 0, maxVal: 100 }, lead_user_id: { type: 'int' }, accepts_requests: { type: 'bool' },
  };
  function setLead(projectId, leadId, actorId) {
    db.prepare(`UPDATE project_members SET project_role = 'member' WHERE project_id = ? AND project_role = 'lead' AND user_id != ?`).run(projectId, leadId || 0);
    if (leadId) {
      db.prepare(`INSERT INTO project_members (project_id, user_id, project_role, added_by) VALUES (?, ?, 'lead', ?)
        ON CONFLICT(project_id, user_id) DO UPDATE SET project_role = 'lead'`).run(projectId, leadId, actorId);
    }
  }
  r.get('/projects', requirePerm('projects.manage_any'), (req, res) => {
    res.render('admin/projects.njk', {
      rows: db.prepare(`SELECT p.*, u.full_name AS lead_name, (SELECT COUNT(*) FROM project_members m WHERE m.project_id = p.id) AS team_size,
        (SELECT COUNT(*) FROM project_requests r WHERE r.project_id = p.id AND r.status = 'pending') AS pending
        FROM projects p LEFT JOIN users u ON u.id = p.lead_user_id ORDER BY p.updated_at DESC`).all(),
    });
  });
  r.get('/projects/new', requirePerm('projects.create'), (req, res) => {
    res.render('admin/project-form.njk', { pr: { visibility: 'private', status: 'planning', progress: 0 }, errors: {}, users: approvedUsers() });
  });
  r.post('/projects/new', requirePerm('projects.create'), async (req, res) => {
    const { values, errors, ok } = validate(req.body, PROJECT_SCHEMA);
    if (values.lead_user_id && !db.prepare(`SELECT 1 FROM users WHERE id = ? AND status = 'approved'`).get(values.lead_user_id)) errors.lead_user_id = 'Lead must be an approved member.';
    if (!ok || errors.lead_user_id) return res.status(400).render('admin/project-form.njk', { pr: values, errors, users: approvedUsers() });
    const id = db.transaction(() => {
      const info = db.prepare(`INSERT INTO projects (slug, title, summary, description, objectives, research_questions, methodology, visibility, status,
        progress, accepts_requests, lead_user_id, created_by) VALUES (@slug, @title, @summary, @description, @objectives, @research_questions,
        @methodology, @visibility, @status, @progress, @ar, @lead, @by)`)
        .run({ ...values, slug: uniqueSlug('projects', values.title), ar: values.accepts_requests ? 1 : 0, lead: values.lead_user_id || null, by: req.user.id });
      setLead(info.lastInsertRowid, values.lead_user_id, req.user.id);
      return info.lastInsertRowid;
    })();
    audit(db, req, 'project.create', 'project', id);
    if (values.lead_user_id && values.lead_user_id !== req.user.id) {
      const p = db.prepare('SELECT slug FROM projects WHERE id = ?').get(id);
      await notifier.notify(values.lead_user_id, { type: 'project_lead', title: `You are now project lead of ${values.title}`, link: `/workspace/${p.slug}` });
    }
    back(req, res, `/admin/projects/${id}`, 'success', 'Project created.');
  });
  r.get('/projects/:id', requirePerm('projects.manage_any'), (req, res, next) => {
    const pr = db.prepare('SELECT * FROM projects WHERE id = ?').get(intParam(req.params.id));
    if (!pr) return next();
    res.render('admin/project-form.njk', { pr, errors: {}, users: approvedUsers(),
      team: db.prepare(`SELECT u.id, u.full_name, pm.project_role FROM project_members pm JOIN users u ON u.id = pm.user_id WHERE pm.project_id = ?`).all(pr.id) });
  });
  r.post('/projects/:id', requirePerm('projects.manage_any'), async (req, res, next) => {
    const pr = db.prepare('SELECT * FROM projects WHERE id = ?').get(intParam(req.params.id));
    if (!pr) return next();
    const { values, errors, ok } = validate(req.body, PROJECT_SCHEMA);
    if (values.lead_user_id && !db.prepare(`SELECT 1 FROM users WHERE id = ? AND status = 'approved'`).get(values.lead_user_id)) errors.lead_user_id = 'Lead must be an approved member.';
    if (!ok || errors.lead_user_id) return res.status(400).render('admin/project-form.njk', { pr: { ...pr, ...values }, errors, users: approvedUsers(), team: [] });
    db.transaction(() => {
      db.prepare(`UPDATE projects SET title=@title, summary=@summary, description=@description, objectives=@objectives, research_questions=@research_questions,
        methodology=@methodology, visibility=@visibility, status=@status, progress=@progress, accepts_requests=@ar, lead_user_id=@lead, updated_at=datetime('now') WHERE id=@id`)
        .run({ ...values, ar: values.accepts_requests ? 1 : 0, lead: values.lead_user_id || null, id: pr.id });
      setLead(pr.id, values.lead_user_id, req.user.id);
    })();
    audit(db, req, 'project.update', 'project', pr.id, values.lead_user_id !== pr.lead_user_id ? { lead: values.lead_user_id } : null);
    if (values.lead_user_id && values.lead_user_id !== pr.lead_user_id) {
      await notifier.notify(values.lead_user_id, { type: 'project_lead', title: `You are now project lead of ${values.title}`, link: `/workspace/${pr.slug}` });
    }
    back(req, res, `/admin/projects/${pr.id}`, 'success', 'Project saved.');
  });
  r.post('/projects/:id/delete', requirePerm('projects.manage_any'), (req, res, next) => {
    const pr = db.prepare('SELECT * FROM projects WHERE id = ?').get(intParam(req.params.id));
    if (!pr) return next();
    if (String(req.body.confirm || '') !== pr.slug) return back(req, res, `/admin/projects/${pr.id}`, 'error', `Type the project slug (${pr.slug}) to confirm deletion.`);
    db.prepare('DELETE FROM projects WHERE id = ?').run(pr.id);
    audit(db, req, 'project.delete', 'project', pr.id, { title: pr.title });
    back(req, res, '/admin/projects', 'success', 'Project deleted.');
  });

  // ---------- Publications ----------
  const PUB_SCHEMA = {
    title: { required: true, max: 300 }, authors: { required: true, max: 600 }, venue: { max: 200 },
    year: { type: 'int', minVal: 1990, maxVal: 2100 }, status: { required: true, type: 'enum', values: ['published', 'under_review', 'submitted', 'preprint', 'in_progress'] },
    doi: { max: 200 }, url: { type: 'url', max: 400 }, abstract: { max: 4000 }, is_public: { type: 'bool' }, sort_order: { type: 'int', default: 0 },
  };
  r.get('/publications', requirePerm('publications.manage'), (req, res) => {
    res.render('admin/publications.njk', { rows: db.prepare(`SELECT p.*, u.full_name AS submitter FROM publications p LEFT JOIN users u ON u.id = p.submitted_by
      ORDER BY p.review_status = 'pending' DESC, p.sort_order, p.year DESC`).all() });
  });
  r.get('/publications/new', requirePerm('publications.manage'), (req, res) => res.render('admin/publication-form.njk', { pub: { status: 'in_progress' }, errors: {} }));
  r.post('/publications/new', requirePerm('publications.manage'), (req, res) => {
    const { values, errors, ok } = validate(req.body, PUB_SCHEMA);
    if (!ok) return res.status(400).render('admin/publication-form.njk', { pub: values, errors });
    const info = db.prepare(`INSERT INTO publications (title, authors, venue, year, status, doi, url, abstract, is_public, sort_order, review_status, submitted_by)
      VALUES (@title, @authors, @venue, @year, @status, @doi, @url, @abstract, @pub, @sort_order, 'approved', @by)`)
      .run({ ...values, url: values.url || null, pub: values.is_public ? 1 : 0, sort_order: values.sort_order || 0, by: req.user.id });
    audit(db, req, 'publication.create', 'publication', info.lastInsertRowid);
    back(req, res, '/admin/publications', 'success', 'Publication added.');
  });
  r.get('/publications/:id', requirePerm('publications.manage'), (req, res, next) => {
    const pub = db.prepare(`SELECT p.*, u.full_name AS submitter FROM publications p LEFT JOIN users u ON u.id = p.submitted_by WHERE p.id = ?`).get(intParam(req.params.id));
    if (!pub) return next();
    res.render('admin/publication-form.njk', { pub, errors: {} });
  });
  r.post('/publications/:id', requirePerm('publications.manage'), (req, res, next) => {
    const pub = db.prepare('SELECT * FROM publications WHERE id = ?').get(intParam(req.params.id));
    if (!pub) return next();
    const { values, errors, ok } = validate(req.body, PUB_SCHEMA);
    if (!ok) return res.status(400).render('admin/publication-form.njk', { pub: { ...pub, ...values }, errors });
    if (values.is_public && pub.review_status !== 'approved') return back(req, res, `/admin/publications/${pub.id}`, 'error', 'Approve the submission before making it public.');
    db.prepare(`UPDATE publications SET title=@title, authors=@authors, venue=@venue, year=@year, status=@status, doi=@doi, url=@url, abstract=@abstract,
      is_public=@pub, sort_order=@sort_order, updated_at=datetime('now') WHERE id=@id`)
      .run({ ...values, url: values.url || null, pub: values.is_public ? 1 : 0, sort_order: values.sort_order || 0, id: pub.id });
    audit(db, req, 'publication.update', 'publication', pub.id);
    back(req, res, `/admin/publications/${pub.id}`, 'success', 'Publication saved.');
  });
  r.post('/publications/:id/review', requirePerm('publications.manage'), async (req, res, next) => {
    const pub = db.prepare('SELECT * FROM publications WHERE id = ?').get(intParam(req.params.id));
    if (!pub) return next();
    const decision = req.body.decision === 'approve' ? 'approved' : req.body.decision === 'reject' ? 'rejected' : null;
    if (!decision) return back(req, res, `/admin/publications/${pub.id}`, 'error', 'Choose a decision.');
    const note = String(req.body.note || '').trim().slice(0, 1000) || null;
    db.prepare(`UPDATE publications SET review_status = ?, review_note = ?, is_public = CASE WHEN ? = 'approved' THEN is_public ELSE 0 END WHERE id = ?`).run(decision, note, decision, pub.id);
    audit(db, req, `publication.${decision}`, 'publication', pub.id);
    if (pub.submitted_by) await notifier.notify(pub.submitted_by, { type: 'publication_review', title: `Publication ${decision}: ${pub.title}`, body: note || '', link: '/portal/publications' });
    back(req, res, `/admin/publications/${pub.id}`, 'success', `Submission ${decision}.`);
  });
  r.post('/publications/:id/delete', requirePerm('publications.manage'), (req, res) => {
    db.prepare('DELETE FROM publications WHERE id = ?').run(intParam(req.params.id));
    audit(db, req, 'publication.delete', 'publication', intParam(req.params.id));
    back(req, res, '/admin/publications', 'success', 'Publication deleted.');
  });

  // ---------- Documents & access requests ----------
  csrf.allowMultipart(/^\/admin\/documents$/);
  r.get('/documents', requirePerm('documents.manage'), (req, res) => {
    res.render('admin/documents.njk', {
      docs: db.prepare(`SELECT d.*, p.title AS project_title, (SELECT COUNT(*) FROM document_versions v WHERE v.document_id = d.id) AS versions,
        (SELECT f.original_name FROM document_versions v JOIN files f ON f.id = v.file_id WHERE v.id = d.current_version_id) AS file_name
        FROM documents d LEFT JOIN projects p ON p.id = d.project_id WHERE d.deleted_at IS NULL ORDER BY d.updated_at DESC`).all(),
    });
  });
  r.post('/documents', requirePerm('documents.manage'), uploads.parser(['file']), csrf.verifyAfterUpload, (req, res) => {
    const { values, ok } = validate(req.body, { title: { required: true, max: 200 }, description: { max: 2000 },
      access: { required: true, type: 'enum', values: ['public', 'restricted'] }, license_note: { max: 1000 } });
    if (!ok || !req.files || !req.files.file) return back(req, res, '/admin/documents', 'error', 'Title, access level and file are required.');
    let fileId;
    try { fileId = uploads.store(req.files.file[0], 'document', req.user.id); } catch (e) {
      if (e instanceof UploadError) return back(req, res, '/admin/documents', 'error', e.message);
      throw e;
    }
    db.transaction(() => {
      const d = db.prepare('INSERT INTO documents (title, description, access, license_note, created_by) VALUES (?, ?, ?, ?, ?)').run(values.title, values.description, values.access, values.license_note || null, req.user.id);
      const v = db.prepare(`INSERT INTO document_versions (document_id, version, file_id, change_note, uploaded_by) VALUES (?, 1, ?, 'Initial version', ?)`).run(d.lastInsertRowid, fileId, req.user.id);
      db.prepare('UPDATE documents SET current_version_id = ? WHERE id = ?').run(v.lastInsertRowid, d.lastInsertRowid);
      audit(db, req, 'document.create', 'document', d.lastInsertRowid, { access: values.access });
    })();
    back(req, res, '/admin/documents', 'success', 'Document added.');
  });
  r.post('/documents/:id/access', requirePerm('documents.manage'), (req, res) => {
    const access = String(req.body.access || '');
    if (!['public', 'restricted', 'project'].includes(access)) return back(req, res, '/admin/documents', 'error', 'Invalid access level.');
    if (access !== 'project' && req.body.rights_confirmed !== 'on') {
      return back(req, res, '/admin/documents', 'error', 'Confirm that co-authors, licence and publisher terms allow sharing before opening access.');
    }
    const lic = String(req.body.license_note || '').trim().slice(0, 1000) || null;
    db.prepare(`UPDATE documents SET access = ?, license_note = ?, updated_at = datetime('now') WHERE id = ?`).run(access, lic, intParam(req.params.id));
    audit(db, req, 'document.access_change', 'document', intParam(req.params.id), { access });
    back(req, res, '/admin/documents', 'success', 'Access level updated.');
  });
  r.get('/documents/:id/download', requirePerm('documents.manage'), (req, res, next) => {
    const f = db.prepare(`SELECT f.* FROM documents d JOIN document_versions v ON v.id = d.current_version_id JOIN files f ON f.id = v.file_id WHERE d.id = ?`).get(intParam(req.params.id));
    if (!f) return next();
    uploads.sendFile(res, f);
  });
  r.post('/documents/:id/delete', requirePerm('documents.manage'), (req, res) => {
    const id = intParam(req.params.id);
    const files = db.prepare('SELECT file_id FROM document_versions WHERE document_id = ?').all(id);
    db.prepare(`UPDATE documents SET deleted_at = datetime('now') WHERE id = ?`).run(id);
    db.prepare(`UPDATE access_requests SET status = 'revoked' WHERE document_id = ? AND status = 'approved'`).run(id);
    if (req.body.purge === 'on') files.forEach(f => uploads.remove(f.file_id));
    audit(db, req, 'document.delete', 'document', id, { purged: req.body.purge === 'on' });
    back(req, res, '/admin/documents', 'success', 'Document deleted.');
  });
  r.get('/access-requests', requirePerm('access.review'), (req, res) => {
    res.render('admin/access-requests.njk', {
      rows: db.prepare(`SELECT a.*, d.title AS doc_title FROM access_requests a JOIN documents d ON d.id = a.document_id
        ORDER BY a.status = 'pending' DESC, a.created_at DESC LIMIT 300`).all(),
      now: new Date().toISOString(),
    });
  });
  r.post('/access-requests/:id/decide', requirePerm('access.review'), async (req, res, next) => {
    const a = db.prepare(`SELECT a.*, d.title FROM access_requests a JOIN documents d ON d.id = a.document_id WHERE a.id = ?`).get(intParam(req.params.id));
    if (!a) return next();
    if (a.status !== 'pending') return back(req, res, '/admin/access-requests', 'error', 'Already decided.');
    const note = String(req.body.note || '').trim().slice(0, 1000) || null;
    if (req.body.decision === 'approve') {
      const days = Math.min(Math.max(parseInt(req.body.days, 10) || 14, 1), 365);
      const maxDl = Math.min(Math.max(parseInt(req.body.max_downloads, 10) || 5, 1), 100);
      const token = randomToken(32);
      const expires = new Date(Date.now() + days * 86400000).toISOString();
      db.prepare(`UPDATE access_requests SET status = 'approved', token_hash = ?, expires_at = ?, max_downloads = ?, decision_note = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ?`)
        .run(sha256(token), expires, maxDl, note, req.user.id, a.id);
      await mailer.send({ to: a.requester_email, subject: `Access approved: ${a.title}`,
        text: `Hello ${a.requester_name},\n\nYour request to access "${a.title}" was approved.\nDownload link (valid ${days} days, up to ${maxDl} downloads):\n${config.baseUrl}/access/${token}\n\n${note ? `Note: ${note}\n\n` : ''}Please respect the licence and do not redistribute.` });
      if (a.user_id) notifier.notify(a.user_id, { type: 'access_decision', title: `Access approved: ${a.title}`, body: 'Check your email for the download link.', email: false });
      audit(db, req, 'access.approve', 'access_request', a.id, { days, maxDl });
      return back(req, res, '/admin/access-requests', 'success', 'Approved. A time-limited link was emailed to the requester.');
    }
    db.prepare(`UPDATE access_requests SET status = 'rejected', decision_note = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ?`).run(note, req.user.id, a.id);
    await mailer.send({ to: a.requester_email, subject: `Access request: ${a.title}`, text: `Hello ${a.requester_name},\n\nWe are unable to share "${a.title}" at this time.${note ? `\n\n${note}` : ''}` });
    if (a.user_id) notifier.notify(a.user_id, { type: 'access_decision', title: `Access request declined: ${a.title}`, email: false });
    audit(db, req, 'access.reject', 'access_request', a.id);
    back(req, res, '/admin/access-requests', 'success', 'Request rejected and the requester informed.');
  });
  r.post('/access-requests/:id/revoke', requirePerm('access.review'), (req, res) => {
    db.prepare(`UPDATE access_requests SET status = 'revoked', decided_by = ?, decided_at = datetime('now') WHERE id = ? AND status = 'approved'`).run(req.user.id, intParam(req.params.id));
    audit(db, req, 'access.revoke', 'access_request', intParam(req.params.id));
    back(req, res, '/admin/access-requests', 'success', 'Access revoked. The link no longer works.');
  });
  r.post('/access-requests/:id/expire', requirePerm('access.review'), (req, res) => {
    db.prepare(`UPDATE access_requests SET expires_at = ? WHERE id = ? AND status = 'approved'`).run(new Date().toISOString(), intParam(req.params.id));
    audit(db, req, 'access.expire', 'access_request', intParam(req.params.id));
    back(req, res, '/admin/access-requests', 'success', 'Link expired now.');
  });

  // ---------- Messages ----------
  r.get('/messages', requirePerm('messages.view'), (req, res) => {
    const status = ['new', 'read', 'archived'].includes(req.query.status) ? req.query.status : '';
    res.render('admin/messages.njk', { rows: db.prepare(`SELECT * FROM contact_messages WHERE (? = '' OR status = ?) ORDER BY created_at DESC LIMIT 300`).all(status, status), status });
  });
  r.get('/messages/:id', requirePerm('messages.view'), (req, res, next) => {
    const m = db.prepare('SELECT * FROM contact_messages WHERE id = ?').get(intParam(req.params.id));
    if (!m) return next();
    if (m.status === 'new') db.prepare(`UPDATE contact_messages SET status = 'read' WHERE id = ?`).run(m.id);
    res.render('admin/message.njk', { m });
  });
  r.post('/messages/:id/archive', requirePerm('messages.view'), (req, res) => {
    db.prepare(`UPDATE contact_messages SET status = 'archived' WHERE id = ?`).run(intParam(req.params.id));
    back(req, res, '/admin/messages', 'success', 'Message archived.');
  });

  // ---------- Moderation ----------
  r.get('/moderation', requirePerm('moderation'), (req, res) => {
    const reports = db.prepare(`SELECT r.*, u.full_name AS reporter FROM reports r LEFT JOIN users u ON u.id = r.reporter_id ORDER BY r.status = 'open' DESC, r.created_at DESC LIMIT 200`).all()
      .map(x => ({ ...x, post: x.target_type === 'post' ? db.prepare(`SELECT po.*, p.slug, p.title AS project_title, u.full_name FROM posts po JOIN projects p ON p.id = po.project_id LEFT JOIN users u ON u.id = po.author_id WHERE po.id = ?`).get(x.target_id) : null,
        target_user: x.target_type === 'user' ? db.prepare('SELECT id, full_name FROM users WHERE id = ?').get(x.target_id) : null }));
    const posts = db.prepare(`SELECT po.*, p.slug, p.title AS project_title, u.full_name FROM posts po JOIN projects p ON p.id = po.project_id LEFT JOIN users u ON u.id = po.author_id
      ORDER BY po.created_at DESC LIMIT 30`).all();
    res.render('admin/moderation.njk', { reports, posts });
  });
  r.post('/reports/:id/:action(resolve|dismiss)', requirePerm('moderation'), (req, res) => {
    db.prepare(`UPDATE reports SET status = ?, resolved_by = ? WHERE id = ?`).run(req.params.action === 'resolve' ? 'resolved' : 'dismissed', req.user.id, intParam(req.params.id));
    audit(db, req, `report.${req.params.action}`, 'report', intParam(req.params.id));
    back(req, res, '/admin/moderation', 'success', 'Report updated.');
  });
  r.post('/posts/:id/delete', requirePerm('moderation'), (req, res) => {
    db.prepare(`UPDATE posts SET deleted_at = datetime('now'), deleted_by = ? WHERE id = ?`).run(req.user.id, intParam(req.params.id));
    audit(db, req, 'post.moderate_delete', 'post', intParam(req.params.id));
    back(req, res, '/admin/moderation', 'success', 'Post removed.');
  });

  // ---------- Audit log ----------
  r.get('/audit', requirePerm('audit.view'), (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const action = String(req.query.action || '').slice(0, 60);
    const rows = db.prepare(`SELECT a.*, u.full_name FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
      WHERE (? = '' OR a.action LIKE ?) ORDER BY a.id DESC LIMIT 100 OFFSET ?`).all(action, `${action}%`, (page - 1) * 100);
    res.render('admin/audit.njk', { rows, page, action });
  });

  // ---------- GitHub ----------
  r.get('/github', requirePerm('github.manage'), (req, res) => {
    res.render('admin/github.njk', { repos: db.prepare('SELECT * FROM github_repos ORDER BY featured DESC, sort_order, pushed_at DESC').all(), status: github.status() });
  });
  r.post('/github/sync', requirePerm('github.manage'), async (req, res) => {
    const result = await github.sync({ force: true });
    audit(db, req, 'github.sync', null, null, result);
    if (result.ok) back(req, res, '/admin/github', 'success', `Synced ${result.seen} public repositories${result.notModified ? ' (no changes)' : ''}. New: ${result.discovered.length ? result.discovered.join(', ') : 'none'}. New repositories stay hidden until you feature them.`);
    else back(req, res, '/admin/github', 'error', `Sync failed: ${result.error || result.reason}. Cached data is still shown.`);
  });
  r.post('/github/:id', requirePerm('github.manage'), (req, res) => {
    db.prepare('UPDATE github_repos SET featured = ?, hidden = ?, sort_order = ? WHERE id = ?')
      .run(req.body.featured ? 1 : 0, req.body.hidden ? 1 : 0, parseInt(req.body.sort_order, 10) || 0, intParam(req.params.id));
    audit(db, req, 'github.repo_update', 'github_repo', intParam(req.params.id));
    back(req, res, '/admin/github', 'success', 'Repository display settings saved.');
  });

  // ---------- Portfolio projects ----------
  const PF_FIELDS = ['title', 'tagline', 'category', 'period', 'context', 'problem', 'contribution', 'implementation', 'languages', 'libraries', 'dataset', 'status', 'repo_name', 'demo_url', 'limitations'];
  r.get('/portfolio', requirePerm('content.manage'), (req, res) => {
    res.render('admin/portfolio.njk', { rows: db.prepare('SELECT * FROM portfolio_projects ORDER BY sort_order, title').all() });
  });
  r.get('/portfolio/:id', requirePerm('content.manage'), (req, res, next) => {
    const pf = req.params.id === 'new' ? { status: 'In progress', published: 0, pipeline_json: '[]', features_json: '[]', screenshots_json: '[]' }
      : db.prepare('SELECT * FROM portfolio_projects WHERE id = ?').get(intParam(req.params.id));
    if (!pf) return next();
    res.render('admin/portfolio-form.njk', { pf, errors: {}, repos: db.prepare('SELECT name FROM github_repos ORDER BY name').all() });
  });
  r.post('/portfolio/:id', requirePerm('content.manage'), (req, res, next) => {
    const isNew = req.params.id === 'new';
    const existing = isNew ? null : db.prepare('SELECT * FROM portfolio_projects WHERE id = ?').get(intParam(req.params.id));
    if (!isNew && !existing) return next();
    const schema = Object.fromEntries(PF_FIELDS.map(f => [f, { max: 6000 }]));
    Object.assign(schema, { title: { required: true, max: 200 }, tagline: { required: true, max: 300 }, status: { required: true, max: 80 },
      demo_url: { type: 'url', max: 400 }, sort_order: { type: 'int', default: 0 }, published: { type: 'bool' }, featured: { type: 'bool' } });
    const { values, errors, ok } = validate(req.body, schema);
    const toList = s => String(s || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    let shots = [];
    try { shots = JSON.parse(req.body.screenshots_json || '[]'); if (!Array.isArray(shots)) throw new Error(); } catch { errors.screenshots_json = 'Screenshots must be a JSON array of {"src","alt"}.'; }
    if (!ok || errors.screenshots_json) return res.status(400).render('admin/portfolio-form.njk', { pf: { ...existing, ...values, ...req.body }, errors, repos: db.prepare('SELECT name FROM github_repos ORDER BY name').all() });
    const row = { ...Object.fromEntries(PF_FIELDS.map(f => [f, values[f] || null])), title: values.title, tagline: values.tagline, status: values.status,
      pipeline_json: JSON.stringify(toList(req.body.pipeline)), features_json: JSON.stringify(toList(req.body.features)),
      // Screenshots must be files shipped under public/img (rendered as /static/img/...).
      screenshots_json: JSON.stringify(shots.filter(s => s && typeof s.src === 'string' && /^\/img\/[\w\-/.]+$/.test(s.src) && !s.src.includes('..'))
        .map(s => ({ src: s.src, alt: String(s.alt || '').slice(0, 200) }))),
      sort_order: values.sort_order || 0, published: values.published ? 1 : 0, featured: values.featured ? 1 : 0 };
    let id;
    if (isNew) {
      id = db.prepare(`INSERT INTO portfolio_projects (slug, ${Object.keys(row).join(', ')}) VALUES (@slug, ${Object.keys(row).map(k => '@' + k).join(', ')})`)
        .run({ ...row, slug: uniqueSlug('portfolio_projects', values.title) }).lastInsertRowid;
    } else {
      id = existing.id;
      db.prepare(`UPDATE portfolio_projects SET ${Object.keys(row).map(k => `${k} = @${k}`).join(', ')}, updated_at = datetime('now') WHERE id = @id`).run({ ...row, id });
    }
    audit(db, req, 'portfolio.save', 'portfolio_project', id);
    back(req, res, `/admin/portfolio/${id}`, 'success', 'Project page saved.');
  });

  // ---------- Content: pages, settings, profile data ----------
  r.get('/content', requirePerm('content.manage'), (req, res) => {
    res.render('admin/content.njk', {
      pages: db.prepare('SELECT slug, title, updated_at, is_draft_notice FROM pages ORDER BY slug').all(),
      settings: Object.fromEntries(db.prepare(`SELECT key, value FROM settings WHERE key LIKE 'site.%'`).all().map(x => [x.key.slice(5), x.value])),
      profileJson: JSON.stringify(JSON.parse(db.prepare(`SELECT value FROM settings WHERE key = 'profile.json'`).get().value), null, 2),
    });
  });
  r.get('/content/pages/:slug', requirePerm('content.manage'), (req, res, next) => {
    const pg = db.prepare('SELECT * FROM pages WHERE slug = ?').get(String(req.params.slug));
    if (!pg) return next();
    res.render('admin/page-form.njk', { pg });
  });
  r.post('/content/pages/:slug', requirePerm('content.manage'), (req, res, next) => {
    const pg = db.prepare('SELECT * FROM pages WHERE slug = ?').get(String(req.params.slug));
    if (!pg) return next();
    const { values, ok } = validate(req.body, { title: { required: true, max: 200 }, body_md: { required: true, max: 60000 } });
    if (!ok) return back(req, res, `/admin/content/pages/${pg.slug}`, 'error', 'Title and body are required.');
    db.prepare(`UPDATE pages SET title = ?, body_md = ?, updated_by = ?, updated_at = datetime('now') WHERE slug = ?`).run(values.title, values.body_md, req.user.id, pg.slug);
    audit(db, req, 'content.page_update', 'page', null, { slug: pg.slug });
    back(req, res, `/admin/content/pages/${pg.slug}`, 'success', 'Page saved.');
  });
  r.post('/content/settings', requirePerm('settings.manage'), (req, res) => {
    const allowed = ['org_name', 'lab_name', 'tagline', 'brand_notice', 'contact_email'];
    const up = db.prepare(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
    for (const k of allowed) if (typeof req.body[k] === 'string') up.run(`site.${k}`, req.body[k].trim().slice(0, 500));
    up.run('site.registration_open', req.body.registration_open ? '1' : '0');
    audit(db, req, 'settings.update');
    back(req, res, '/admin/content', 'success', 'Settings saved.');
  });
  r.post('/content/profile', requirePerm('content.manage'), (req, res) => {
    let parsed;
    try {
      parsed = JSON.parse(String(req.body.profile_json || ''));
      for (const k of ['name', 'experience', 'education', 'certifications', 'skills']) if (!(k in parsed)) throw new Error(`Missing "${k}"`);
    } catch (e) { return back(req, res, '/admin/content#profile', 'error', `Profile data not saved: ${e.message}`); }
    db.prepare(`UPDATE settings SET value = ? WHERE key = 'profile.json'`).run(JSON.stringify(parsed));
    audit(db, req, 'content.profile_update');
    back(req, res, '/admin/content#profile', 'success', 'Profile data saved.');
  });

  // ---------- Notifications broadcast ----------
  r.get('/notifications', requirePerm('notifications.broadcast'), (req, res) => {
    res.render('admin/notifications.njk', { projects: db.prepare('SELECT id, title FROM projects ORDER BY title').all() });
  });
  r.post('/notifications', requirePerm('notifications.broadcast'), async (req, res) => {
    const { values, ok } = validate(req.body, { title: { required: true, max: 200 }, body: { required: true, max: 4000 }, audience: { required: true, max: 20 }, email: { type: 'bool' } });
    if (!ok) return back(req, res, '/admin/notifications', 'error', 'Title, message and audience are required.');
    const pid = intParam(values.audience);
    const recipients = values.audience === 'all'
      ? db.prepare(`SELECT id FROM users WHERE status = 'approved'`).all()
      : pid ? db.prepare(`SELECT pm.user_id AS id FROM project_members pm JOIN users u ON u.id = pm.user_id WHERE pm.project_id = ? AND u.status = 'approved'`).all(pid) : [];
    for (const u of recipients) await notifier.notify(u.id, { type: 'announcement', title: values.title, body: values.body, link: '/portal/notifications', email: values.email });
    audit(db, req, 'notifications.broadcast', null, null, { audience: values.audience, count: recipients.length });
    back(req, res, '/admin/notifications', 'success', `Sent to ${recipients.length} member(s).`);
  });

  return r;
};
