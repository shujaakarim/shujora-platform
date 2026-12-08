'use strict';
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const { makeApp, makeUser, login, post, token, PDF, request } = require('./helpers');

describe('projects, opportunities, workspaces, authorship, publications', () => {
  let ctx; let owner; let lead; let alice; let outsider; let projectId; let slug;
  before(async () => {
    ctx = makeApp();
    owner = await makeUser(ctx.db, { email: 'owner@example.org', role: 'owner', isOwner: 1, name: 'Owner' });
    lead = await makeUser(ctx.db, { email: 'lead@example.org', name: 'Lena Lead' });
    alice = await makeUser(ctx.db, { email: 'alice@example.org', name: 'Alice' });
    outsider = await makeUser(ctx.db, { email: 'out@example.org', name: 'Outsider' });
  });

  test('admin creates a project and assigns a leader (leader notified)', async () => {
    const o = await login(ctx.app, 'owner@example.org');
    const bad = await post(o, '/admin/projects/new', { title: '', summary: '', visibility: 'private', status: 'planning', progress: '200' }, '/admin');
    assert.equal(bad.status, 400);
    const res = await post(o, '/admin/projects/new', { title: 'Noisy RAG Benchmark', summary: 'Building a benchmark of noisy retrieval contexts.', visibility: 'private', status: 'active', progress: '10', lead_user_id: String(lead.id), accepts_requests: 'on' }, '/admin');
    assert.equal(res.status, 302);
    const p = ctx.db.prepare(`SELECT * FROM projects WHERE title = 'Noisy RAG Benchmark'`).get();
    projectId = p.id; slug = p.slug;
    assert.equal(p.lead_user_id, lead.id);
    assert.equal(ctx.db.prepare('SELECT project_role FROM project_members WHERE project_id = ? AND user_id = ?').get(p.id, lead.id).project_role, 'lead');
    assert.ok(ctx.db.prepare(`SELECT 1 FROM notifications WHERE user_id = ? AND type = 'project_lead'`).get(lead.id));
  });

  test('private workspace is closed to non-members', async () => {
    const a = await login(ctx.app, 'out@example.org');
    assert.equal((await a.get(`/workspace/${slug}`)).status, 403);
    assert.equal((await a.get(`/workspace/${slug}/documents`)).status, 403);
    assert.equal((await request(ctx.app).get(`/workspace/${slug}`)).status, 302, 'anonymous redirected to login');
  });

  test('join request → lead accepts → member gains workspace access', async () => {
    const a = await login(ctx.app, 'alice@example.org');
    const short = await post(a, `/portal/projects/${projectId}/request`, { message: 'hi' }, '/portal');
    assert.equal(short.status, 302);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM project_requests').get().c, 0);
    await post(a, `/portal/projects/${projectId}/request`, { message: 'I can help build noisy contexts and evaluation scripts.' }, '/portal');
    await post(a, `/portal/projects/${projectId}/request`, { message: 'Duplicate request that should be refused here.' }, '/portal');
    assert.equal(ctx.db.prepare(`SELECT COUNT(*) c FROM project_requests WHERE status = 'pending'`).get().c, 1, 'no duplicate pending requests');
    const rq = ctx.db.prepare('SELECT id FROM project_requests').get();
    const l = await login(ctx.app, 'lead@example.org');
    await post(l, `/workspace/${slug}/requests/${rq.id}`, { decision: 'accept' }, `/workspace/${slug}`);
    assert.ok(ctx.db.prepare('SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?').get(projectId, alice.id));
    assert.equal((await a.get(`/workspace/${slug}`)).status, 200);
  });

  test('opportunity: draft is hidden, open accepts one application, acceptance adds to project', async () => {
    const o = await login(ctx.app, 'owner@example.org');
    await post(o, '/admin/opportunities/new', { title: 'Evaluation volunteer', description: 'Help evaluate RAG outputs.', positions: '2', status: 'draft', project_id: String(projectId), deadline: '2099-01-01' }, '/admin');
    const opp = ctx.db.prepare(`SELECT * FROM opportunities WHERE title = 'Evaluation volunteer'`).get();
    assert.equal((await request(ctx.app).get(`/opportunities/${opp.slug}`)).status, 404, 'draft hidden');
    await post(o, `/admin/opportunities/${opp.id}`, { title: opp.title, description: opp.description, positions: '2', status: 'open', project_id: String(projectId), deadline: '2099-01-01' }, '/admin');
    assert.equal((await request(ctx.app).get(`/opportunities/${opp.slug}`)).status, 200);
    const out = await login(ctx.app, 'out@example.org');
    const tooShort = await post(out, `/portal/opportunities/${opp.id}/apply`, { motivation: 'short' }, '/portal');
    assert.equal(tooShort.status, 400);
    await post(out, `/portal/opportunities/${opp.id}/apply`, { motivation: 'I have annotated QA datasets before and want to contribute to careful evaluation.' }, '/portal');
    await post(out, `/portal/opportunities/${opp.id}/apply`, { motivation: 'Second attempt at the same opportunity which must not be stored twice.' }, '/portal');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM applications WHERE user_id = ?').get(outsider.id).c, 1);
    const app = ctx.db.prepare('SELECT id FROM applications WHERE user_id = ?').get(outsider.id);
    await post(o, `/admin/applications/${app.id}/decide`, { decision: 'accept', note: 'Welcome aboard' }, '/admin');
    assert.equal(ctx.db.prepare('SELECT status FROM applications WHERE id = ?').get(app.id).status, 'accepted');
    assert.ok(ctx.db.prepare('SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?').get(projectId, outsider.id));
    assert.ok(ctx.db.prepare(`SELECT 1 FROM notifications WHERE user_id = ? AND type = 'application_decision'`).get(outsider.id));
    const again = await post(o, `/admin/applications/${app.id}/decide`, { decision: 'reject' }, '/admin');
    assert.equal(again.status, 302);
    assert.equal(ctx.db.prepare('SELECT status FROM applications WHERE id = ?').get(app.id).status, 'accepted', 'decision is final');
  });

  test('closed or past-deadline opportunities refuse applications', async () => {
    ctx.db.prepare(`INSERT INTO opportunities (slug, title, description, status, deadline) VALUES ('old', 'Old', 'Old one', 'open', '2000-01-01')`).run();
    const id = ctx.db.prepare(`SELECT id FROM opportunities WHERE slug = 'old'`).get().id;
    const a = await login(ctx.app, 'alice@example.org');
    await post(a, `/portal/opportunities/${id}/apply`, { motivation: 'A sufficiently long motivation statement for this test case.' }, '/portal');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM applications WHERE opportunity_id = ?').get(id).c, 0);
  });

  test('tasks: members create; only leads assign to others or delete', async () => {
    const a = await login(ctx.app, 'alice@example.org');
    await post(a, `/workspace/${slug}/tasks`, { title: 'Write loader', due_date: '2026-12-01', assignee_id: String(lead.id) }, `/workspace/${slug}`);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM tasks').get().c, 0, 'member cannot assign to others');
    await post(a, `/workspace/${slug}/tasks`, { title: 'Write loader', due_date: '2026-12-01', assignee_id: String(alice.id) }, `/workspace/${slug}`);
    const t = ctx.db.prepare('SELECT * FROM tasks').get();
    await post(a, `/workspace/${slug}/tasks/${t.id}/status`, { status: 'done' }, `/workspace/${slug}`);
    assert.equal(ctx.db.prepare('SELECT status FROM tasks WHERE id = ?').get(t.id).status, 'done');
    assert.equal((await post(a, `/workspace/${slug}/tasks/${t.id}/delete`, {}, `/workspace/${slug}`)).status, 403);
    const l = await login(ctx.app, 'lead@example.org');
    await post(l, `/workspace/${slug}/milestones`, { title: 'Dataset frozen', due_date: '2026-12-15' }, `/workspace/${slug}`);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM milestones').get().c, 1);
    assert.equal((await post(a, `/workspace/${slug}/milestones`, { title: 'Nope' }, `/workspace/${slug}`)).status, 403);
  });

  test('discussion: members post, only leads announce; reports reach moderators', async () => {
    const a = await login(ctx.app, 'alice@example.org');
    assert.equal((await post(a, `/workspace/${slug}/posts`, { kind: 'announcement', title: 'Big news', body: 'x' }, `/workspace/${slug}`)).status, 403);
    await post(a, `/workspace/${slug}/posts`, { kind: 'discussion', title: 'Noise taxonomy', body: 'Which noise types should we include?' }, `/workspace/${slug}`);
    const p = ctx.db.prepare('SELECT * FROM posts').get();
    const l = await login(ctx.app, 'lead@example.org');
    await post(l, `/workspace/${slug}/posts/${p.id}/reply`, { body: 'Start with irrelevant and counterfactual.' }, `/workspace/${slug}`);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM posts WHERE parent_id = ?').get(p.id).c, 1);
    await post(l, `/portal/report`, { target_type: 'post', target_id: String(p.id), reason: 'Testing the report workflow.', back: `/workspace/${slug}/discussion` }, '/portal');
    assert.equal(ctx.db.prepare(`SELECT COUNT(*) c FROM reports WHERE status = 'open'`).get().c, 1);
    const o = await login(ctx.app, 'owner@example.org');
    await post(o, `/admin/posts/${p.id}/delete`, {}, '/admin');
    assert.ok(ctx.db.prepare('SELECT deleted_at FROM posts WHERE id = ?').get(p.id).deleted_at);
  });

  test('documents: upload, new version, team-only download', async () => {
    const a = await login(ctx.app, 'alice@example.org');
    let t = await token(a, `/workspace/${slug}/documents`);
    const up = await a.post(`/workspace/${slug}/documents`).field('_csrf', t).field('title', 'Protocol').field('kind', 'manuscript').attach('file', PDF, 'protocol.pdf');
    assert.equal(up.status, 302);
    const d = ctx.db.prepare('SELECT * FROM documents WHERE title = ?').get('Protocol');
    t = await token(a, `/workspace/${slug}/documents`);
    await a.post(`/workspace/${slug}/documents/${d.id}/versions`).field('_csrf', t).field('change_note', 'Fixed typos').attach('file', PDF, 'protocol-v2.pdf');
    const vs = ctx.db.prepare('SELECT * FROM document_versions WHERE document_id = ? ORDER BY version').all(d.id);
    assert.deepEqual(vs.map(v => v.version), [1, 2]);
    assert.equal(ctx.db.prepare('SELECT current_version_id FROM documents WHERE id = ?').get(d.id).current_version_id, vs[1].id);
    const dl = await a.get(`/workspace/${slug}/documents/${d.id}/versions/${vs[0].id}`);
    assert.equal(dl.status, 200);
    assert.equal(dl.headers['content-type'], 'application/pdf');
    const stranger = await makeUser(ctx.db, { email: 'stranger@example.org' });
    const s = await login(ctx.app, stranger.email);
    assert.equal((await s.get(`/workspace/${slug}/documents/${d.id}/versions/${vs[0].id}`)).status, 403);
    t = await token(a, `/workspace/${slug}/documents`);
    const bad = await a.post(`/workspace/${slug}/documents`).field('_csrf', t).field('title', 'Exe').field('kind', 'document').attach('file', Buffer.from('MZ\x90\x00binary'), 'tool.pdf');
    assert.equal(bad.status, 302);
    assert.equal(ctx.db.prepare(`SELECT COUNT(*) c FROM documents WHERE title = 'Exe'`).get().c, 0, 'executable disguised as PDF rejected');
  });

  test('authorship: proposal required, no self-review, decision documented', async () => {
    const a = await login(ctx.app, 'alice@example.org');
    await post(a, `/workspace/${slug}/authorship`, { output_title: 'Benchmark paper', contribution_statement: 'too short', credit_roles: 'Software' }, `/workspace/${slug}`);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM authorship_claims').get().c, 0);
    await post(a, `/workspace/${slug}/authorship`, { output_title: 'Benchmark paper', contribution_statement: 'Implemented the context construction pipeline and wrote the evaluation section draft.', credit_roles: ['Software', 'Writing – original draft'] }, `/workspace/${slug}`);
    const c = ctx.db.prepare('SELECT * FROM authorship_claims').get();
    assert.equal(c.status, 'proposed');
    assert.deepEqual(JSON.parse(c.credit_roles), ['Software', 'Writing – original draft']);
    assert.equal((await post(a, `/workspace/${slug}/authorship/${c.id}/review`, { decision: 'approved', note: 'I approve myself' }, `/workspace/${slug}`)).status, 403);
    const l = await login(ctx.app, 'lead@example.org');
    await post(l, `/workspace/${slug}/authorship/${c.id}/review`, { decision: 'approved' }, `/workspace/${slug}`);
    assert.equal(ctx.db.prepare('SELECT status FROM authorship_claims WHERE id = ?').get(c.id).status, 'proposed', 'note required');
    await post(l, `/workspace/${slug}/authorship/${c.id}/review`, { decision: 'approved', note: 'Contribution verified against commits.' }, `/workspace/${slug}`);
    assert.equal(ctx.db.prepare('SELECT status FROM authorship_claims WHERE id = ?').get(c.id).status, 'approved');
    const r = ctx.db.prepare('SELECT * FROM authorship_reviews WHERE claim_id = ?').get(c.id);
    assert.equal(r.reviewer_id, lead.id); assert.match(r.note, /verified/);
  });

  test('publication submissions stay private until approved; status shown honestly', async () => {
    const a = await login(ctx.app, 'alice@example.org');
    await post(a, '/portal/publications', { title: 'Noisy RAG Benchmark Paper', authors: 'Alice, Lena Lead', status: 'under_review', year: '2026' }, '/portal');
    const pub = ctx.db.prepare(`SELECT * FROM publications WHERE title = 'Noisy RAG Benchmark Paper'`).get();
    assert.equal(pub.review_status, 'pending'); assert.equal(pub.is_public, 0);
    assert.doesNotMatch((await request(ctx.app).get('/publications')).text, /Noisy RAG Benchmark Paper/);
    const o = await login(ctx.app, 'owner@example.org');
    await post(o, `/admin/publications/${pub.id}/review`, { decision: 'approve', note: 'Checked submission email.' }, '/admin');
    await post(o, `/admin/publications/${pub.id}`, { title: pub.title, authors: pub.authors, status: 'under_review', year: '2026', is_public: 'on' }, '/admin');
    const html = (await request(ctx.app).get('/publications')).text;
    assert.match(html, /Noisy RAG Benchmark Paper/);
    assert.match(html, /badge-under_review/);
  });

  test('broadcast announcement reaches project members only', async () => {
    const o = await login(ctx.app, 'owner@example.org');
    await post(o, '/admin/notifications', { audience: String(projectId), title: 'Team meeting', body: 'Friday 5pm' }, '/admin');
    const recipients = ctx.db.prepare(`SELECT user_id FROM notifications WHERE title = 'Team meeting'`).all().map(r => r.user_id).sort();
    const members = ctx.db.prepare('SELECT user_id FROM project_members WHERE project_id = ?').all(projectId).map(r => r.user_id).sort();
    assert.deepEqual(recipients, members);
  });

  test('every portal, workspace and admin page renders for the owner', async () => {
    const o = await login(ctx.app, 'owner@example.org');
    const pages = ['/portal', '/portal/profile', '/portal/notifications', '/portal/directory', `/portal/members/${alice.id}`, '/portal/opportunities',
      '/portal/applications', '/portal/projects', '/portal/publications', `/workspace/${slug}`, `/workspace/${slug}/discussion`, `/workspace/${slug}/tasks`,
      `/workspace/${slug}/documents`, `/workspace/${slug}/team`, `/workspace/${slug}/authorship`, '/admin', '/admin/members', `/admin/members/${alice.id}`,
      '/admin/opportunities', '/admin/opportunities/new', '/admin/projects', `/admin/projects/${projectId}`, '/admin/projects/new', '/admin/publications',
      '/admin/publications/new', '/admin/documents', '/admin/access-requests', '/admin/messages', '/admin/moderation', '/admin/audit', '/admin/github',
      '/admin/portfolio', '/admin/portfolio/1', '/admin/portfolio/new', '/admin/content', '/admin/content/pages/acrc', '/admin/notifications'];
    for (const p of pages) {
      const res = await o.get(p);
      assert.equal(res.status, 200, `${p} -> ${res.status}`);
    }
  });
});
