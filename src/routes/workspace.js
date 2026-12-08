'use strict';
const express = require('express');
const { requireApproved } = require('../middleware/auth');
const { validate, intParam } = require('../lib/validate');
const { can } = require('../lib/permissions');
const { audit } = require('../lib/audit');
const { UploadError } = require('../lib/uploads');

const CREDIT_ROLES = ['Conceptualization', 'Methodology', 'Software', 'Validation', 'Formal analysis', 'Investigation',
  'Data curation', 'Writing – original draft', 'Writing – review & editing', 'Visualization', 'Supervision', 'Project administration'];

module.exports = function workspaceRoutes(ctx) {
  const { db, uploads, notifier, csrf } = ctx;
  const r = express.Router();
  r.use(requireApproved);

  // Loads the project and the caller's rights; members only (admins may enter any workspace).
  function load(req, res, next) {
    const p = db.prepare('SELECT * FROM projects WHERE slug = ?').get(String(req.params.slug));
    if (!p) return res.status(404).render('errors/404.njk');
    const m = db.prepare('SELECT project_role FROM project_members WHERE project_id = ? AND user_id = ?').get(p.id, req.user.id);
    const isAdmin = can(req.user, 'projects.manage_any');
    if (!m && !isAdmin) return res.status(403).render('errors/error.njk', { title: 'Private workspace', message: 'Only members of this project can open its workspace.' });
    req.project = p;
    req.isLead = isAdmin || (m && m.project_role === 'lead');
    req.isMember = !!m;
    res.locals.p = p; res.locals.isLead = req.isLead; res.locals.isMember = req.isMember;
    res.locals.tab = req.path.split('/')[2] || 'overview';
    next();
  }
  function leadOnly(req, res, next) {
    if (!req.isLead) return res.status(403).render('errors/error.njk', { title: 'Not permitted', message: 'Only the project lead or an administrator can do this.' });
    next();
  }
  const touch = id => db.prepare(`UPDATE projects SET updated_at = datetime('now') WHERE id = ?`).run(id);
  const members = pid => db.prepare(`SELECT u.id, u.full_name, u.position, u.organization, u.photo_file_id, pm.project_role, pm.joined_at
    FROM project_members pm JOIN users u ON u.id = pm.user_id WHERE pm.project_id = ? ORDER BY pm.project_role = 'lead' DESC, u.full_name`).all(pid);
  async function notifyTeam(p, exceptId, msg) {
    for (const m of members(p.id)) if (m.id !== exceptId) await notifier.notify(m.id, msg);
  }

  // ---------- Overview ----------
  r.get('/:slug', load, (req, res) => {
    const p = req.project;
    res.render('workspace/overview.njk', {
      team: members(p.id),
      milestones: db.prepare('SELECT * FROM milestones WHERE project_id = ? ORDER BY due_date IS NULL, due_date').all(p.id),
      announcements: db.prepare(`SELECT po.*, u.full_name FROM posts po LEFT JOIN users u ON u.id = po.author_id
        WHERE po.project_id = ? AND po.kind = 'announcement' AND po.deleted_at IS NULL ORDER BY po.created_at DESC LIMIT 5`).all(p.id),
      taskCounts: db.prepare(`SELECT status, COUNT(*) c FROM tasks WHERE project_id = ? GROUP BY status`).all(p.id)
        .reduce((a, x) => ({ ...a, [x.status]: x.c }), { todo: 0, in_progress: 0, done: 0 }),
    });
  });
  r.post('/:slug/settings', load, leadOnly, (req, res) => {
    const { values, errors, ok } = validate(req.body, {
      summary: { required: true, max: 400, label: 'Summary' }, description: { max: 8000 }, objectives: { max: 4000 },
      research_questions: { max: 4000 }, methodology: { max: 8000 },
      status: { required: true, type: 'enum', values: ['planning', 'active', 'paused', 'completed'] },
      progress: { required: true, type: 'int', minVal: 0, maxVal: 100, label: 'Progress' },
      accepts_requests: { type: 'bool' },
    });
    if (!ok) { req.flash('error', Object.values(errors)[0]); return res.redirect(`/workspace/${req.project.slug}`); }
    db.prepare(`UPDATE projects SET summary=@summary, description=@description, objectives=@objectives, research_questions=@research_questions,
      methodology=@methodology, status=@status, progress=@progress, accepts_requests=@ar, updated_at=datetime('now') WHERE id=@id`)
      .run({ ...values, ar: values.accepts_requests ? 1 : 0, id: req.project.id });
    audit(db, req, 'project.update', 'project', req.project.id);
    req.flash('success', 'Project details saved.');
    res.redirect(`/workspace/${req.project.slug}`);
  });

  // ---------- Discussion & announcements ----------
  r.get('/:slug/discussion', load, (req, res) => {
    const posts = db.prepare(`SELECT po.*, u.full_name, u.photo_file_id FROM posts po LEFT JOIN users u ON u.id = po.author_id
      WHERE po.project_id = ? ORDER BY po.created_at ASC, po.id ASC`).all(req.project.id);
    const threads = posts.filter(x => !x.parent_id).reverse().map(t => ({ ...t, replies: posts.filter(x => x.parent_id === t.id) }));
    res.render('workspace/discussion.njk', { threads });
  });
  r.post('/:slug/posts', load, async (req, res) => {
    const { values, ok } = validate(req.body, {
      kind: { required: true, type: 'enum', values: ['discussion', 'announcement'] },
      title: { required: true, max: 200, label: 'Title' }, body: { required: true, max: 10000, label: 'Message' },
    });
    if (!ok) { req.flash('error', 'A title and message are required.'); return res.redirect(`/workspace/${req.project.slug}/discussion`); }
    if (values.kind === 'announcement' && !req.isLead) return leadOnly(req, res);
    db.prepare('INSERT INTO posts (project_id, author_id, kind, title, body) VALUES (?, ?, ?, ?, ?)').run(req.project.id, req.user.id, values.kind, values.title, values.body);
    touch(req.project.id);
    await notifyTeam(req.project, req.user.id, { type: values.kind, title: `${values.kind === 'announcement' ? 'Announcement' : 'New discussion'} in ${req.project.title}: ${values.title}`,
      link: `/workspace/${req.project.slug}/discussion`, email: values.kind === 'announcement' });
    res.redirect(`/workspace/${req.project.slug}/discussion`);
  });
  r.post('/:slug/posts/:id/reply', load, async (req, res) => {
    const parent = db.prepare('SELECT * FROM posts WHERE id = ? AND project_id = ? AND parent_id IS NULL AND deleted_at IS NULL').get(intParam(req.params.id), req.project.id);
    const body = String(req.body.body || '').trim();
    if (!parent || !body || body.length > 10000) { req.flash('error', 'Reply could not be posted.'); return res.redirect(`/workspace/${req.project.slug}/discussion`); }
    db.prepare('INSERT INTO posts (project_id, author_id, kind, body, parent_id) VALUES (?, ?, ?, ?, ?)').run(req.project.id, req.user.id, parent.kind, body, parent.id);
    if (parent.author_id && parent.author_id !== req.user.id) {
      await notifier.notify(parent.author_id, { type: 'reply', title: `${req.user.full_name} replied to "${parent.title}"`, link: `/workspace/${req.project.slug}/discussion#post-${parent.id}`, email: false });
    }
    res.redirect(`/workspace/${req.project.slug}/discussion#post-${parent.id}`);
  });
  r.post('/:slug/posts/:id/delete', load, (req, res) => {
    const post = db.prepare('SELECT * FROM posts WHERE id = ? AND project_id = ?').get(intParam(req.params.id), req.project.id);
    if (!post) return res.status(404).render('errors/404.njk');
    if (post.author_id !== req.user.id && !req.isLead && !can(req.user, 'moderation')) return leadOnly(req, res);
    db.prepare(`UPDATE posts SET deleted_at = datetime('now'), deleted_by = ? WHERE id = ?`).run(req.user.id, post.id);
    audit(db, req, 'post.delete', 'post', post.id);
    res.redirect(`/workspace/${req.project.slug}/discussion`);
  });

  // ---------- Tasks & milestones ----------
  r.get('/:slug/tasks', load, (req, res) => {
    res.render('workspace/tasks.njk', {
      tasks: db.prepare(`SELECT t.*, u.full_name AS assignee FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
        WHERE t.project_id = ? ORDER BY t.status = 'done', t.due_date IS NULL, t.due_date, t.id`).all(req.project.id),
      milestones: db.prepare('SELECT * FROM milestones WHERE project_id = ? ORDER BY due_date IS NULL, due_date').all(req.project.id),
      team: members(req.project.id),
    });
  });
  r.post('/:slug/tasks', load, async (req, res) => {
    const { values, ok } = validate(req.body, {
      title: { required: true, max: 200 }, description: { max: 3000 }, due_date: { type: 'date' }, assignee_id: { type: 'int' },
    });
    const team = members(req.project.id);
    if (!ok || (values.assignee_id && !team.some(m => m.id === values.assignee_id))) {
      req.flash('error', 'Task needs a title, a valid date and an assignee from the team.');
      return res.redirect(`/workspace/${req.project.slug}/tasks`);
    }
    if (values.assignee_id && values.assignee_id !== req.user.id && !req.isLead) {
      req.flash('error', 'Only the project lead can assign tasks to other members.');
      return res.redirect(`/workspace/${req.project.slug}/tasks`);
    }
    db.prepare(`INSERT INTO tasks (project_id, title, description, assignee_id, due_date, created_by) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(req.project.id, values.title, values.description, values.assignee_id || null, values.due_date || null, req.user.id);
    touch(req.project.id);
    if (values.assignee_id && values.assignee_id !== req.user.id) {
      await notifier.notify(values.assignee_id, { type: 'task', title: `New task in ${req.project.title}: ${values.title}`, link: `/workspace/${req.project.slug}/tasks` });
    }
    res.redirect(`/workspace/${req.project.slug}/tasks`);
  });
  r.post('/:slug/tasks/:id/status', load, (req, res) => {
    const t = db.prepare('SELECT * FROM tasks WHERE id = ? AND project_id = ?').get(intParam(req.params.id), req.project.id);
    const status = String(req.body.status || '');
    if (!t || !['todo', 'in_progress', 'done'].includes(status)) return res.status(400).render('errors/error.njk', { title: 'Invalid request', message: 'Unknown task or status.' });
    if (t.assignee_id !== req.user.id && t.created_by !== req.user.id && !req.isLead) return leadOnly(req, res);
    db.prepare(`UPDATE tasks SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(status, t.id);
    touch(req.project.id);
    res.redirect(`/workspace/${req.project.slug}/tasks`);
  });
  r.post('/:slug/tasks/:id/delete', load, leadOnly, (req, res) => {
    db.prepare('DELETE FROM tasks WHERE id = ? AND project_id = ?').run(intParam(req.params.id), req.project.id);
    audit(db, req, 'task.delete', 'project', req.project.id);
    res.redirect(`/workspace/${req.project.slug}/tasks`);
  });
  r.post('/:slug/milestones', load, leadOnly, (req, res) => {
    const { values, ok } = validate(req.body, { title: { required: true, max: 200 }, description: { max: 2000 }, due_date: { type: 'date' } });
    if (!ok) { req.flash('error', 'Milestone needs a title and a valid date.'); return res.redirect(`/workspace/${req.project.slug}/tasks`); }
    db.prepare('INSERT INTO milestones (project_id, title, description, due_date) VALUES (?, ?, ?, ?)').run(req.project.id, values.title, values.description, values.due_date || null);
    touch(req.project.id);
    res.redirect(`/workspace/${req.project.slug}/tasks`);
  });
  r.post('/:slug/milestones/:id/toggle', load, leadOnly, (req, res) => {
    db.prepare(`UPDATE milestones SET status = CASE status WHEN 'planned' THEN 'achieved' ELSE 'planned' END WHERE id = ? AND project_id = ?`)
      .run(intParam(req.params.id), req.project.id);
    res.redirect(`/workspace/${req.project.slug}/tasks`);
  });

  // ---------- Documents with version history ----------
  csrf.allowMultipart(/^\/workspace\/[^/]+\/documents(\/\d+\/versions)?$/);
  r.get('/:slug/documents', load, (req, res) => {
    const docs = db.prepare(`SELECT d.*, u.full_name AS creator FROM documents d LEFT JOIN users u ON u.id = d.created_by
      WHERE d.project_id = ? AND d.deleted_at IS NULL ORDER BY d.updated_at DESC`).all(req.project.id);
    const versions = db.prepare(`SELECT v.*, f.original_name, f.size, u.full_name AS uploader FROM document_versions v
      JOIN files f ON f.id = v.file_id LEFT JOIN users u ON u.id = v.uploaded_by
      WHERE v.document_id IN (SELECT id FROM documents WHERE project_id = ?) ORDER BY v.version DESC`).all(req.project.id);
    res.render('workspace/documents.njk', { docs: docs.map(d => ({ ...d, versions: versions.filter(v => v.document_id === d.id) })) });
  });
  r.post('/:slug/documents', load, uploads.parser(['file']), csrf.verifyAfterUpload, async (req, res) => {
    const { values, ok } = validate(req.body, { title: { required: true, max: 200 }, description: { max: 2000 },
      kind: { required: true, type: 'enum', values: ['document', 'manuscript', 'resource'] } });
    if (!ok || !req.files || !req.files.file) { req.flash('error', 'A title and a file are required.'); return res.redirect(`/workspace/${req.project.slug}/documents`); }
    let fileId;
    try { fileId = uploads.store(req.files.file[0], values.kind, req.user.id); } catch (e) {
      if (e instanceof UploadError) { req.flash('error', e.message); return res.redirect(`/workspace/${req.project.slug}/documents`); }
      throw e;
    }
    db.transaction(() => {
      const d = db.prepare(`INSERT INTO documents (project_id, title, description, access, created_by) VALUES (?, ?, ?, 'project', ?)`)
        .run(req.project.id, values.title, values.description, req.user.id);
      const v = db.prepare(`INSERT INTO document_versions (document_id, version, file_id, change_note, uploaded_by) VALUES (?, 1, ?, 'Initial version', ?)`)
        .run(d.lastInsertRowid, fileId, req.user.id);
      db.prepare('UPDATE documents SET current_version_id = ? WHERE id = ?').run(v.lastInsertRowid, d.lastInsertRowid);
    })();
    touch(req.project.id);
    audit(db, req, 'document.upload', 'project', req.project.id, { title: values.title });
    await notifyTeam(req.project, req.user.id, { type: 'document', title: `New document in ${req.project.title}: ${values.title}`, link: `/workspace/${req.project.slug}/documents`, email: false });
    req.flash('success', 'Document uploaded.');
    res.redirect(`/workspace/${req.project.slug}/documents`);
  });
  r.post('/:slug/documents/:id/versions', load, uploads.parser(['file']), csrf.verifyAfterUpload, (req, res) => {
    const d = db.prepare('SELECT * FROM documents WHERE id = ? AND project_id = ? AND deleted_at IS NULL').get(intParam(req.params.id), req.project.id);
    if (!d || !req.files || !req.files.file) { req.flash('error', 'Choose a file for the new version.'); return res.redirect(`/workspace/${req.project.slug}/documents`); }
    const firstFile = db.prepare(`SELECT f.kind FROM document_versions v JOIN files f ON f.id = v.file_id WHERE v.document_id = ? ORDER BY v.version LIMIT 1`).get(d.id);
    let fileId;
    try { fileId = uploads.store(req.files.file[0], firstFile ? firstFile.kind : 'document', req.user.id); } catch (e) {
      if (e instanceof UploadError) { req.flash('error', e.message); return res.redirect(`/workspace/${req.project.slug}/documents`); }
      throw e;
    }
    const note = String(req.body.change_note || '').trim().slice(0, 500) || null;
    db.transaction(() => {
      const next = db.prepare('SELECT COALESCE(MAX(version), 0) + 1 n FROM document_versions WHERE document_id = ?').get(d.id).n;
      const v = db.prepare('INSERT INTO document_versions (document_id, version, file_id, change_note, uploaded_by) VALUES (?, ?, ?, ?, ?)').run(d.id, next, fileId, note, req.user.id);
      db.prepare(`UPDATE documents SET current_version_id = ?, updated_at = datetime('now') WHERE id = ?`).run(v.lastInsertRowid, d.id);
    })();
    audit(db, req, 'document.new_version', 'document', d.id);
    req.flash('success', 'New version uploaded.');
    res.redirect(`/workspace/${req.project.slug}/documents`);
  });
  r.get('/:slug/documents/:id/versions/:vid', load, (req, res) => {
    const f = db.prepare(`SELECT f.* FROM document_versions v JOIN documents d ON d.id = v.document_id JOIN files f ON f.id = v.file_id
      WHERE v.id = ? AND d.id = ? AND d.project_id = ? AND d.deleted_at IS NULL`).get(intParam(req.params.vid), intParam(req.params.id), req.project.id);
    if (!f) return res.status(404).render('errors/404.njk');
    uploads.sendFile(res, f);
  });
  r.post('/:slug/documents/:id/delete', load, leadOnly, (req, res) => {
    db.prepare(`UPDATE documents SET deleted_at = datetime('now') WHERE id = ? AND project_id = ?`).run(intParam(req.params.id), req.project.id);
    audit(db, req, 'document.delete', 'document', intParam(req.params.id));
    req.flash('success', 'Document removed from the workspace. An administrator can still recover the files.');
    res.redirect(`/workspace/${req.project.slug}/documents`);
  });

  // ---------- Team ----------
  r.get('/:slug/team', load, (req, res) => {
    res.render('workspace/team.njk', {
      team: members(req.project.id),
      requests: req.isLead ? db.prepare(`SELECT r.*, u.full_name, u.organization, u.position FROM project_requests r JOIN users u ON u.id = r.user_id
        WHERE r.project_id = ? AND r.status = 'pending' ORDER BY r.created_at`).all(req.project.id) : [],
    });
  });
  r.post('/:slug/team/add', load, leadOnly, async (req, res) => {
    const email = String(req.body.email || '').trim().toLowerCase();
    const u = db.prepare(`SELECT id, full_name FROM users WHERE email = ? AND status = 'approved'`).get(email);
    if (!u) { req.flash('error', 'No approved member with that email address.'); return res.redirect(`/workspace/${req.project.slug}/team`); }
    db.prepare(`INSERT OR IGNORE INTO project_members (project_id, user_id, project_role, added_by) VALUES (?, ?, 'member', ?)`).run(req.project.id, u.id, req.user.id);
    audit(db, req, 'project.member_add', 'project', req.project.id, { user_id: u.id });
    await notifier.notify(u.id, { type: 'project_invitation', title: `You were added to ${req.project.title}`, link: `/workspace/${req.project.slug}` });
    req.flash('success', `${u.full_name} added to the team.`);
    res.redirect(`/workspace/${req.project.slug}/team`);
  });
  r.post('/:slug/team/:userId/remove', load, leadOnly, (req, res) => {
    const uid = intParam(req.params.userId);
    const m = db.prepare('SELECT project_role FROM project_members WHERE project_id = ? AND user_id = ?').get(req.project.id, uid);
    if (!m) return res.redirect(`/workspace/${req.project.slug}/team`);
    if (m.project_role === 'lead' && !can(req.user, 'projects.manage_any')) { req.flash('error', 'Only an administrator can remove a project lead.'); return res.redirect(`/workspace/${req.project.slug}/team`); }
    db.prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?').run(req.project.id, uid);
    if (req.project.lead_user_id === uid) db.prepare('UPDATE projects SET lead_user_id = NULL WHERE id = ?').run(req.project.id);
    audit(db, req, 'project.member_remove', 'project', req.project.id, { user_id: uid });
    req.flash('success', 'Member removed.');
    res.redirect(`/workspace/${req.project.slug}/team`);
  });
  r.post('/:slug/requests/:id', load, leadOnly, async (req, res) => {
    const rq = db.prepare(`SELECT * FROM project_requests WHERE id = ? AND project_id = ? AND status = 'pending'`).get(intParam(req.params.id), req.project.id);
    const decision = req.body.decision === 'accept' ? 'accepted' : req.body.decision === 'reject' ? 'rejected' : null;
    if (!rq || !decision) return res.redirect(`/workspace/${req.project.slug}/team`);
    db.transaction(() => {
      db.prepare(`UPDATE project_requests SET status = ?, decided_by = ?, decided_at = datetime('now') WHERE id = ?`).run(decision, req.user.id, rq.id);
      if (decision === 'accepted') db.prepare(`INSERT OR IGNORE INTO project_members (project_id, user_id, project_role, added_by) VALUES (?, ?, 'member', ?)`).run(req.project.id, rq.user_id, req.user.id);
    })();
    audit(db, req, `project.request_${decision}`, 'project', req.project.id, { user_id: rq.user_id });
    await notifier.notify(rq.user_id, { type: 'join_decision', title: `Your request to join ${req.project.title} was ${decision}`, link: decision === 'accepted' ? `/workspace/${req.project.slug}` : '/portal/applications' });
    res.redirect(`/workspace/${req.project.slug}/team`);
  });

  // ---------- Authorship proposals & documented review ----------
  r.get('/:slug/authorship', load, (req, res) => {
    const claims = db.prepare(`SELECT c.*, u.full_name FROM authorship_claims c JOIN users u ON u.id = c.user_id
      WHERE c.project_id = ? ORDER BY c.created_at DESC`).all(req.project.id);
    const reviews = db.prepare(`SELECT r.*, u.full_name AS reviewer FROM authorship_reviews r LEFT JOIN users u ON u.id = r.reviewer_id
      WHERE r.claim_id IN (SELECT id FROM authorship_claims WHERE project_id = ?) ORDER BY r.created_at`).all(req.project.id);
    res.render('workspace/authorship.njk', { claims: claims.map(c => ({ ...c, reviews: reviews.filter(x => x.claim_id === c.id) })), CREDIT_ROLES });
  });
  r.post('/:slug/authorship', load, async (req, res) => {
    if (!req.isMember) { req.flash('error', 'Only project members can propose authorship.'); return res.redirect(`/workspace/${req.project.slug}/authorship`); }
    const roles = [].concat(req.body.credit_roles || []).filter(x => CREDIT_ROLES.includes(x));
    const { values, ok } = validate(req.body, { output_title: { required: true, max: 300 }, contribution_statement: { required: true, min: 50, max: 4000 } });
    if (!ok || !roles.length) { req.flash('error', 'Name the output, select at least one contribution role and describe your contribution (50+ characters).'); return res.redirect(`/workspace/${req.project.slug}/authorship`); }
    db.prepare(`INSERT INTO authorship_claims (project_id, user_id, output_title, contribution_statement, credit_roles) VALUES (?, ?, ?, ?, ?)`)
      .run(req.project.id, req.user.id, values.output_title, values.contribution_statement, JSON.stringify(roles));
    audit(db, req, 'authorship.propose', 'project', req.project.id);
    const leads = db.prepare(`SELECT user_id FROM project_members WHERE project_id = ? AND project_role = 'lead' AND user_id != ?`).all(req.project.id, req.user.id);
    for (const l of leads) await notifier.notify(l.user_id, { type: 'authorship', title: `Authorship proposal in ${req.project.title}`, link: `/workspace/${req.project.slug}/authorship` });
    if (!leads.length) await notifier.notifyAdmins({ type: 'authorship', title: `Authorship proposal in ${req.project.title}`, link: `/workspace/${req.project.slug}/authorship` });
    req.flash('success', 'Proposal submitted for review. Authorship is confirmed only after review.');
    res.redirect(`/workspace/${req.project.slug}/authorship`);
  });
  r.post('/:slug/authorship/:id/review', load, leadOnly, async (req, res) => {
    const c = db.prepare(`SELECT * FROM authorship_claims WHERE id = ? AND project_id = ?`).get(intParam(req.params.id), req.project.id);
    const { values, ok } = validate(req.body, { decision: { required: true, type: 'enum', values: ['approved', 'rejected', 'needs_revision'] }, note: { required: true, min: 10, max: 2000, label: 'Review note' } });
    if (!c || !ok) { req.flash('error', 'Choose a decision and write a review note (10+ characters) to document it.'); return res.redirect(`/workspace/${req.project.slug}/authorship`); }
    if (c.user_id === req.user.id) { req.flash('error', 'You cannot review your own authorship claim.'); return res.redirect(`/workspace/${req.project.slug}/authorship`); }
    if (!['proposed', 'needs_revision'].includes(c.status)) { req.flash('error', 'This claim has already been decided.'); return res.redirect(`/workspace/${req.project.slug}/authorship`); }
    db.transaction(() => {
      db.prepare('INSERT INTO authorship_reviews (claim_id, reviewer_id, decision, note) VALUES (?, ?, ?, ?)').run(c.id, req.user.id, values.decision, values.note);
      db.prepare(`UPDATE authorship_claims SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(values.decision, c.id);
    })();
    audit(db, req, 'authorship.review', 'authorship_claim', c.id, { decision: values.decision });
    await notifier.notify(c.user_id, { type: 'authorship_decision', title: `Authorship claim ${values.decision.replace('_', ' ')}: ${c.output_title}`, body: values.note, link: `/workspace/${req.project.slug}/authorship` });
    res.redirect(`/workspace/${req.project.slug}/authorship`);
  });
  r.post('/:slug/authorship/:id/withdraw', load, (req, res) => {
    db.prepare(`UPDATE authorship_claims SET status = 'withdrawn', updated_at = datetime('now') WHERE id = ? AND project_id = ? AND user_id = ? AND status IN ('proposed','needs_revision')`)
      .run(intParam(req.params.id), req.project.id, req.user.id);
    res.redirect(`/workspace/${req.project.slug}/authorship`);
  });

  return r;
};
