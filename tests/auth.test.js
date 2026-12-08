'use strict';
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const { makeApp, makeUser, login, post, token, lastMailTo, linkIn, PNG, PDF, PASSWORD, request } = require('./helpers');

const REG = {
  full_name: 'Amina Researcher', email: 'amina@example.org', password: 'Strongpass2026', password_confirm: 'Strongpass2026',
  country: 'Pakistan', organization: 'NUST', position: 'MS student', research_interests: 'NLP, RAG', skills: 'Python, PyTorch',
  bio: 'I work on retrieval-augmented generation and evaluation of LLMs.', reason_for_joining: 'To collaborate on reliable AI research.', accept_terms: 'on',
};
async function register(app, fields = REG, files = { photo: PNG }) {
  const agent = request.agent(app);
  const t = await token(agent, '/register');
  let req = agent.post('/register').field('_csrf', t);
  for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
  for (const [k, buf] of Object.entries(files)) req = req.attach(k, buf, k === 'photo' ? 'me.png' : 'cv.pdf');
  return req;
}

describe('registration, verification and approval', () => {
  let ctx; let owner;
  before(async () => {
    ctx = makeApp();
    owner = await makeUser(ctx.db, { email: 'owner@example.org', role: 'owner', isOwner: 1, name: 'Owner' });
  });

  test('registers with photo and CV, sends verification email, stays pending', async () => {
    const res = await register(ctx.app, REG, { photo: PNG, cv: PDF });
    assert.equal(res.status, 302);
    assert.equal(res.headers.location, '/register/done');
    const u = ctx.db.prepare('SELECT * FROM users WHERE email = ?').get(REG.email);
    assert.equal(u.status, 'pending_verification');
    assert.ok(u.photo_file_id && u.cv_file_id);
    assert.notEqual(u.password_hash, REG.password);
    assert.match(u.password_hash, /^\$2[aby]\$12\$/);
    assert.ok(lastMailTo(ctx.mailer, REG.email), 'verification email sent');
  });

  test('unverified account cannot sign in', async () => {
    const agent = request.agent(ctx.app);
    const t = await token(agent, '/login');
    const res = await agent.post('/login').type('form').send({ _csrf: t, email: REG.email, password: REG.password });
    assert.equal(res.status, 403);
    assert.match(res.text, /verify your email/i);
  });

  test('verification moves to pending approval (not approved) and notifies admins', async () => {
    const link = linkIn(lastMailTo(ctx.mailer, REG.email).text, '/verify-email');
    const res = await request(ctx.app).get(link);
    assert.equal(res.status, 200);
    const u = ctx.db.prepare('SELECT status FROM users WHERE email = ?').get(REG.email);
    assert.equal(u.status, 'pending_approval');
    assert.ok(ctx.db.prepare(`SELECT 1 FROM notifications WHERE user_id = ? AND type = 'member_pending'`).get(owner.id));
    const again = await request(ctx.app).get(link);
    assert.equal(again.status, 400, 'token is single-use');
  });

  test('pending member can sign in but only sees status page', async () => {
    const agent = await login(ctx.app, REG.email, REG.password);
    const res = await agent.get('/portal/directory');
    assert.equal(res.status, 302);
    assert.equal(res.headers.location, '/portal/status');
    const opp = await agent.get('/portal/opportunities');
    assert.equal(opp.headers.location, '/portal/status');
  });

  test('owner approves; member gains access and is notified', async () => {
    const admin = await login(ctx.app, 'owner@example.org');
    const u = ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(REG.email);
    const res = await post(admin, `/admin/members/${u.id}/approve`, {}, '/admin');
    assert.equal(res.status, 302);
    assert.equal(ctx.db.prepare('SELECT status FROM users WHERE id = ?').get(u.id).status, 'approved');
    assert.match(lastMailTo(ctx.mailer, REG.email).subject, /approved/i);
    const member = await login(ctx.app, REG.email, REG.password);
    assert.equal((await member.get('/portal/directory')).status, 200);
  });

  test('duplicate registration does not create a second account or reveal existence', async () => {
    const res = await register(ctx.app);
    assert.equal(res.headers.location, '/register/done');
    assert.equal(ctx.db.prepare('SELECT COUNT(*) c FROM users WHERE email = ?').get(REG.email).c, 1);
    const upper = await register(ctx.app, { ...REG, email: 'AMINA@example.org' });
    assert.equal(upper.headers.location, '/register/done');
    assert.equal(ctx.db.prepare(`SELECT COUNT(*) c FROM users WHERE email = 'amina@example.org'`).get().c, 1, 'email uniqueness is case-insensitive');
  });

  test('invalid input is rejected with field errors', async () => {
    const res = await register(ctx.app, { ...REG, email: 'not-an-email', password: 'short', password_confirm: 'short', bio: 'tiny' }, {});
    assert.equal(res.status, 400);
    assert.match(res.text, /valid email/);
    assert.match(res.text, /at least 10 characters/);
    assert.match(res.text, /photograph is required/);
  });

  test('a text file disguised as PNG is rejected', async () => {
    const res = await register(ctx.app, { ...REG, email: 'fake@example.org' }, { photo: Buffer.from('<?php echo 1; ?> not an image') });
    assert.equal(res.status, 400);
    assert.match(res.text, /Unsupported file content/);
    assert.equal(ctx.db.prepare(`SELECT COUNT(*) c FROM users WHERE email = 'fake@example.org'`).get().c, 0);
  });

  test('oversized upload is rejected', async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(4 * 1024 * 1024)]);
    const res = await register(ctx.app, { ...REG, email: 'big@example.org' }, { photo: big });
    assert.equal(res.status, 400);
    assert.match(res.text, /too large/i);
  });

  test('expired verification token is refused', async () => {
    await register(ctx.app, { ...REG, email: 'late@example.org' });
    const link = linkIn(lastMailTo(ctx.mailer, 'late@example.org').text, '/verify-email');
    ctx.db.prepare(`UPDATE tokens SET expires_at = '2000-01-01T00:00:00.000Z' WHERE type = 'verify_email'`).run();
    const res = await request(ctx.app).get(link);
    assert.equal(res.status, 400);
    assert.match(res.text, /expired/i);
  });
});

describe('login, lockout, password reset, suspension', () => {
  let ctx;
  before(async () => {
    ctx = makeApp();
    await makeUser(ctx.db, { email: 'owner@example.org', role: 'owner', isOwner: 1 });
    await makeUser(ctx.db, { email: 'bob@example.org', name: 'Bob' });
    await makeUser(ctx.db, { email: 'carol@example.org', name: 'Carol' });
  });

  test('wrong password gives a generic error; unknown email gives the same error', async () => {
    const a = request.agent(ctx.app);
    const t = await token(a, '/login');
    const r1 = await a.post('/login').type('form').send({ _csrf: t, email: 'bob@example.org', password: 'nope' });
    const r2 = await a.post('/login').type('form').send({ _csrf: t, email: 'nobody@example.org', password: 'nope' });
    assert.equal(r1.status, 401); assert.equal(r2.status, 401);
    assert.match(r1.text, /Incorrect email or password/); assert.match(r2.text, /Incorrect email or password/);
  });

  test('account locks after 5 failed attempts, even with the right password', async () => {
    const a = request.agent(ctx.app);
    const t = await token(a, '/login');
    for (let i = 0; i < 5; i++) await a.post('/login').type('form').send({ _csrf: t, email: 'carol@example.org', password: 'wrong' });
    const res = await a.post('/login').type('form').send({ _csrf: t, email: 'carol@example.org', password: PASSWORD });
    assert.equal(res.status, 429);
    assert.match(res.text, /locked/);
  });

  test('open redirect via next parameter is blocked', async () => {
    const a = request.agent(ctx.app);
    const t = await token(a, '/login');
    const res = await a.post('/login').type('form').send({ _csrf: t, email: 'bob@example.org', password: PASSWORD, next: '//evil.example/steal' });
    assert.equal(res.headers.location, '/portal');
  });

  test('session cookie is httpOnly + SameSite and logout destroys the session', async () => {
    const a = request.agent(ctx.app);
    const t = await token(a, '/login');
    const res = await a.post('/login').type('form').send({ _csrf: t, email: 'bob@example.org', password: PASSWORD });
    const cookie = res.headers['set-cookie'].find(c => c.startsWith('sid='));
    assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Lax/);
    assert.equal((await a.get('/portal')).status, 200);
    await post(a, '/logout', {}, '/portal');
    assert.equal((await a.get('/portal')).status, 302);
  });

  test('password reset: single-use token, signs out other sessions, new password works', async () => {
    const existing = await login(ctx.app, 'bob@example.org');
    const anon = request.agent(ctx.app);
    await post(anon, '/forgot-password', { email: 'bob@example.org' }, '/forgot-password');
    const link = linkIn(lastMailTo(ctx.mailer, 'bob@example.org').text, '/reset-password');
    assert.ok(link);
    const page = await anon.get(link);
    assert.equal(page.status, 200);
    const tok = new URL(link, 'http://x').searchParams.get('token');
    const weak = await post(anon, '/reset-password', { token: tok, password: 'abc', password_confirm: 'abc' }, link);
    assert.equal(weak.status, 400);
    const ok = await post(anon, '/reset-password', { token: tok, password: 'BrandNewPass99', password_confirm: 'BrandNewPass99' }, link);
    assert.equal(ok.status, 302);
    assert.equal((await existing.get('/portal')).status, 302, 'old session revoked');
    await login(ctx.app, 'bob@example.org', 'BrandNewPass99');
    const reuse = await post(anon, '/reset-password', { token: tok, password: 'Another1234x', password_confirm: 'Another1234x' }, '/forgot-password');
    assert.equal(reuse.status, 400, 'token cannot be reused');
  });

  test('forgot-password does not reveal whether an email exists', async () => {
    const anon = request.agent(ctx.app);
    const a = await post(anon, '/forgot-password', { email: 'ghost@example.org' }, '/forgot-password');
    const b = await post(anon, '/forgot-password', { email: 'bob@example.org' }, '/forgot-password');
    assert.equal(a.status, b.status);
    assert.match(a.text, /If an account exists/);
  });

  test('suspension ends active sessions and blocks sign-in; reactivation restores', async () => {
    const dave = await makeUser(ctx.db, { email: 'dave@example.org', name: 'Dave' });
    const daveAgent = await login(ctx.app, 'dave@example.org');
    const owner = await login(ctx.app, 'owner@example.org');
    const noNote = await post(owner, `/admin/members/${dave.id}/suspend`, {}, '/admin');
    assert.equal(ctx.db.prepare('SELECT status FROM users WHERE id = ?').get(dave.id).status, 'approved', 'reason required');
    assert.equal(noNote.status, 302);
    await post(owner, `/admin/members/${dave.id}/suspend`, { note: 'Breach of guidelines' }, '/admin');
    assert.equal(ctx.db.prepare('SELECT status FROM users WHERE id = ?').get(dave.id).status, 'suspended');
    assert.equal((await daveAgent.get('/portal')).status, 302);
    const a = request.agent(ctx.app);
    const t = await token(a, '/login');
    const res = await a.post('/login').type('form').send({ _csrf: t, email: 'dave@example.org', password: PASSWORD });
    assert.equal(res.status, 403);
    await post(owner, `/admin/members/${dave.id}/reactivate`, {}, '/admin');
    await login(ctx.app, 'dave@example.org');
  });

  test('profile edit with new photo; member can deactivate own account', async () => {
    await makeUser(ctx.db, { email: 'erin@example.org', name: 'Erin' });
    const erin = await login(ctx.app, 'erin@example.org');
    const t = await token(erin, '/portal/profile');
    const res = await erin.post('/portal/profile').field('_csrf', t).field('full_name', 'Erin Updated').field('country', 'UK').field('organization', 'Oxford')
      .field('position', 'PhD').field('research_interests', 'XAI').field('skills', 'R').field('bio', 'Updated biography with enough characters.').attach('photo', PNG, 'p.png');
    assert.equal(res.status, 302);
    const u = ctx.db.prepare(`SELECT * FROM users WHERE email = 'erin@example.org'`).get();
    assert.equal(u.full_name, 'Erin Updated'); assert.ok(u.photo_file_id);
    const bad = await post(erin, '/portal/deactivate', { confirm: 'DEACTIVATE', password: 'wrong' }, '/portal/profile');
    assert.equal(bad.status, 302);
    assert.equal(ctx.db.prepare(`SELECT status FROM users WHERE email = 'erin@example.org'`).get().status, 'approved');
    await post(erin, '/portal/deactivate', { confirm: 'DEACTIVATE', password: PASSWORD }, '/portal/profile');
    assert.equal(ctx.db.prepare(`SELECT status FROM users WHERE email = 'erin@example.org'`).get().status, 'deactivated');
  });
});
