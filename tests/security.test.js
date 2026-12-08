'use strict';
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const { makeApp, makeUser, login, post, token, PNG, request } = require('./helpers');
const { renderMarkdown } = require('../src/lib/markdown');
const { detectType } = require('../src/lib/uploads');
const { can, canManageUser } = require('../src/lib/permissions');

describe('CSRF, headers and input handling', () => {
  let ctx;
  before(async () => { ctx = makeApp(); await makeUser(ctx.db, { email: 'm@example.org' }); });

  test('POST without CSRF token is rejected', async () => {
    const res = await request(ctx.app).post('/contact').type('form').send({ name: 'x', email: 'x@y.org', kind: 'general', subject: 's', message: 'hello there friend' });
    assert.equal(res.status, 403);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM contact_messages').get().c, 0);
  });

  test('a token from another browser does not work', async () => {
    const a = request.agent(ctx.app); const b = request.agent(ctx.app);
    const t = await token(a, '/contact');
    const res = await b.post('/contact').type('form').send({ _csrf: t, name: 'x', email: 'x@y.org', kind: 'general', subject: 's', message: 'hello there friend' });
    assert.equal(res.status, 403);
  });

  test('multipart POST to a non-upload route is rejected (no CSRF bypass)', async () => {
    const agent = await login(ctx.app, 'm@example.org');
    const res = await agent.post('/portal/preferences').field('email_notifications', '');
    assert.equal(res.status, 403);
  });

  test('security headers are set', async () => {
    const res = await request(ctx.app).get('/');
    assert.match(res.headers['content-security-policy'], /script-src 'self'/);
    assert.match(res.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['x-powered-by'], undefined);
  });

  test('user-supplied markdown is sanitised (XSS)', () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\n[click](javascript:alert(1)) <img src=x onerror=alert(1)> **ok**\n\n<a href="javascript:alert(2)">a</a>');
    assert.doesNotMatch(html, /<script|onerror|href="javascript:/i);
    assert.match(html, /<strong>ok<\/strong>/);
  });

  test('escaped output in templates (XSS in contact form echo)', async () => {
    const a = request.agent(ctx.app);
    const t = await token(a, '/contact');
    const res = await a.post('/contact').type('form').send({ _csrf: t, name: '<script>alert(1)</script>', email: 'bad', kind: 'general', subject: 's', message: 'x' });
    assert.equal(res.status, 400);
    assert.doesNotMatch(res.text, /<script>alert\(1\)<\/script>/);
    assert.match(res.text, /&lt;script&gt;/);
  });

  test('SQL injection attempt in search is treated as text', async () => {
    const agent = await login(ctx.app, 'm@example.org');
    const res = await agent.get('/portal/directory').query({ q: "' OR 1=1; DROP TABLE users; --" });
    assert.equal(res.status, 200);
    assert.ok(ctx.db.prepare('SELECT COUNT(*) c FROM users').get().c >= 1, 'users table intact');
  });

  test('honeypot submissions are silently dropped', async () => {
    const a = request.agent(ctx.app);
    const t = await token(a, '/contact');
    await a.post('/contact').type('form').send({ _csrf: t, website: 'spam.biz', name: 'Bot', email: 'b@b.org', kind: 'general', subject: 'Buy', message: 'cheap stuff here' });
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM contact_messages').get().c, 0);
  });

  test('contact form stores the message and notifies admins', async () => {
    const owner = await makeUser(ctx.db, { email: 'own@example.org', role: 'owner', isOwner: 1 });
    const a = request.agent(ctx.app);
    const t = await token(a, '/contact');
    const res = await a.post('/contact').type('form').send({ _csrf: t, name: 'Prof X', email: 'x@uni.edu', kind: 'collaboration', subject: 'Joint work', message: 'Would you like to collaborate on RAG?' });
    assert.equal(res.status, 302);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM contact_messages').get().c, 1);
    assert.ok(ctx.db.prepare(`SELECT 1 FROM notifications WHERE user_id = ? AND type = 'contact'`).get(owner.id));
  });

  test('magic-byte detection ignores extension and declared type', () => {
    assert.equal(detectType(PNG, ['jpg', 'png']).ext, 'png');
    assert.equal(detectType(Buffer.from('%PDF-1.7 ...'), ['jpg', 'png']), null);
    assert.equal(detectType(Buffer.from([0x50, 0x4b, 3, 4, 0, 0]), ['docx']), null, 'random zip is not a docx');
  });
});

describe('role-based authorisation and owner protection', () => {
  let ctx; let owner; let admin; let member; let member2;
  before(async () => {
    ctx = makeApp();
    owner = await makeUser(ctx.db, { email: 'owner@example.org', role: 'owner', isOwner: 1, name: 'Owner' });
    admin = await makeUser(ctx.db, { email: 'admin@example.org', role: 'research_admin', name: 'Admin' });
    member = await makeUser(ctx.db, { email: 'mem@example.org', name: 'Member' });
    member2 = await makeUser(ctx.db, { email: 'mem2@example.org', name: 'Member Two' });
  });

  test('permission matrix', () => {
    assert.equal(can(member, 'admin.access'), false);
    assert.equal(can(admin, 'admin.access'), true);
    assert.equal(can(admin, 'roles.assign'), false);
    assert.equal(can(admin, 'members.delete'), false);
    assert.equal(can(owner, 'audit.view'), true);
    assert.equal(can({ ...admin, status: 'suspended' }, 'admin.access'), false);
    assert.equal(canManageUser(admin, owner), false);
    assert.equal(canManageUser(owner, owner), false);
    assert.equal(canManageUser(admin, { ...member2, role: 'research_admin' }), false);
  });

  test('ordinary member cannot open the admin area', async () => {
    const a = await login(ctx.app, 'mem@example.org');
    assert.equal((await a.get('/admin')).status, 403);
    assert.equal((await a.get('/admin/members')).status, 403);
  });

  test('member cannot promote themselves or approve accounts', async () => {
    const a = await login(ctx.app, 'mem@example.org');
    const r1 = await post(a, `/admin/members/${member.id}/role`, { role: 'research_admin' }, '/portal');
    assert.equal(r1.status, 403);
    const r2 = await post(a, `/admin/members/${member2.id}/suspend`, { note: 'test reason' }, '/portal');
    assert.equal(r2.status, 403);
    assert.equal(ctx.db.prepare('SELECT role FROM users WHERE id = ?').get(member.id).role, 'member');
  });

  test('research admin cannot assign roles, delete, or touch the owner', async () => {
    const a = await login(ctx.app, 'admin@example.org');
    assert.equal((await post(a, `/admin/members/${member.id}/role`, { role: 'collaborator' }, '/admin')).status, 403);
    assert.equal((await post(a, `/admin/members/${member.id}/delete`, { confirm_email: 'mem@example.org' }, '/admin')).status, 403);
    await post(a, `/admin/members/${owner.id}/suspend`, { note: 'take over' }, '/admin');
    assert.equal(ctx.db.prepare('SELECT status FROM users WHERE id = ?').get(owner.id).status, 'approved');
    assert.equal((await a.get('/admin/audit')).status, 403);
  });

  test('owner cannot be demoted or deleted, and ownership cannot be granted from the UI', async () => {
    const o = await login(ctx.app, 'owner@example.org');
    await post(o, `/admin/members/${owner.id}/role`, { role: 'member' }, '/admin');
    await post(o, `/admin/members/${owner.id}/delete`, { confirm_email: 'owner@example.org' }, '/admin');
    assert.equal(ctx.db.prepare('SELECT role FROM users WHERE id = ?').get(owner.id).role, 'owner');
    await post(o, `/admin/members/${member.id}/role`, { role: 'owner' }, '/admin');
    assert.equal(ctx.db.prepare('SELECT role FROM users WHERE id = ?').get(member.id).role, 'member');
    await post(o, `/admin/members/${member.id}/role`, { role: 'collaborator' }, '/admin');
    assert.equal(ctx.db.prepare('SELECT role FROM users WHERE id = ?').get(member.id).role, 'collaborator');
  });

  test('owner deletion requires typed email confirmation; audit log records it', async () => {
    const victim = await makeUser(ctx.db, { email: 'gone@example.org' });
    const o = await login(ctx.app, 'owner@example.org');
    await post(o, `/admin/members/${victim.id}/delete`, { confirm_email: 'wrong@example.org' }, '/admin');
    assert.ok(ctx.db.prepare('SELECT 1 FROM users WHERE id = ?').get(victim.id));
    await post(o, `/admin/members/${victim.id}/delete`, { confirm_email: 'gone@example.org' }, '/admin');
    assert.equal(ctx.db.prepare('SELECT 1 FROM users WHERE id = ?').get(victim.id), undefined);
    assert.ok(ctx.db.prepare(`SELECT 1 FROM audit_log WHERE action = 'user.delete' AND target_id = ?`).get(victim.id));
  });

  test('a second owner cannot exist (database constraint)', () => {
    assert.throws(() => ctx.db.prepare(`UPDATE users SET is_owner = 1 WHERE id = ?`).run(member2.id), /UNIQUE/);
  });

  test('CV files are private: other members are refused (403), admins can download', async () => {
    const a = await login(ctx.app, 'mem2@example.org');
    const t = await token(a, '/portal/profile');
    const { PDF } = require('./helpers');
    await a.post('/portal/profile').field('_csrf', t).field('full_name', 'Member Two').field('country', 'PK').field('organization', 'X')
      .field('position', 'Y').field('research_interests', 'Z').field('skills', 'W').field('bio', 'A long enough biography text here.').attach('cv', PDF, 'cv.pdf');
    assert.equal((await a.get('/portal/cv')).status, 200);
    const other = await login(ctx.app, 'mem@example.org');
    assert.equal((await other.get(`/admin/members/${member2.id}/cv`)).status, 403);
    const adm = await login(ctx.app, 'admin@example.org');
    const dl = await adm.get(`/admin/members/${member2.id}/cv`);
    assert.equal(dl.status, 200);
    assert.match(dl.headers['content-disposition'], /attachment/);
  });

  test('uploads are not reachable through the static folder', async () => {
    const f = ctx.db.prepare('SELECT * FROM files LIMIT 1').get();
    const res = await request(ctx.app).get(`/static/../storage/uploads/${f.kind}/${f.stored_name}`);
    assert.notEqual(res.status, 200);
  });

  test('member photos are only visible to signed-in approved members', async () => {
    const a = await login(ctx.app, 'mem@example.org');
    const t = await token(a, '/portal/profile');
    await a.post('/portal/profile').field('_csrf', t).field('full_name', 'Member').field('country', 'PK').field('organization', 'X')
      .field('position', 'Y').field('research_interests', 'Z').field('skills', 'W').field('bio', 'A long enough biography text here.').attach('photo', PNG, 'p.png');
    assert.equal((await request(ctx.app).get(`/media/photo/${member.id}`)).status, 404);
    assert.equal((await a.get(`/media/photo/${member.id}`)).status, 200);
  });
});

describe('database failure handling', () => {
  test('health check reports 503 and pages fail gracefully when the database is unavailable', async () => {
    const ctx = makeApp();
    ctx.db.close();
    const h = await request(ctx.app).get('/healthz');
    assert.equal(h.status, 503);
    const orig = console.error; console.error = () => {};
    const p = await request(ctx.app).get('/projects');
    console.error = orig;
    assert.equal(p.status, 500);
    assert.match(p.text, /Something went wrong on our side/);
    assert.doesNotMatch(p.text, /SqliteError|at .*\.js/);
  });
});

describe('rate limiting', () => {
  test('contact form is limited to 5 submissions per hour per client', async () => {
    const ctx = makeApp({ rateLimitScale: 1 });
    const a = request.agent(ctx.app);
    const t = await token(a, '/contact');
    const send = () => a.post('/contact').type('form').send({ _csrf: t, name: 'N', email: 'n@x.org', kind: 'general', subject: 'S', message: 'A valid message body.' });
    for (let i = 0; i < 5; i++) assert.equal((await send()).status, 302);
    const blocked = await send();
    assert.equal(blocked.status, 429);
    assert.match(blocked.text, /Too many/);
  });
});
