'use strict';
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const { makeApp, makeUser, login, post, token, lastMailTo, linkIn, PDF, request } = require('./helpers');

describe('restricted document access requests', () => {
  let ctx; let docId;
  before(async () => {
    ctx = makeApp();
    await makeUser(ctx.db, { email: 'owner@example.org', role: 'owner', isOwner: 1 });
    const o = await login(ctx.app, 'owner@example.org');
    const t = await token(o, '/admin/documents');
    const res = await o.post('/admin/documents').field('_csrf', t).field('title', 'Draft manuscript').field('access', 'restricted')
      .field('license_note', 'Share with co-author consent only.').attach('file', PDF, 'draft.pdf');
    assert.equal(res.status, 302);
    docId = ctx.db.prepare(`SELECT id FROM documents WHERE title = 'Draft manuscript'`).get().id;
  });

  test('restricted documents cannot be downloaded directly', async () => {
    assert.equal((await request(ctx.app).get(`/documents/${docId}/download`)).status, 404);
  });

  test('request → approve → time/count-limited link → revoke', async () => {
    const v = request.agent(ctx.app);
    const bad = await post(v, `/documents/${docId}/request`, { name: 'Visitor', email: 'v@uni.edu', reason: 'short' }, `/documents/${docId}/request`);
    assert.equal(bad.status, 400);
    await post(v, `/documents/${docId}/request`, { name: 'Visitor', email: 'v@uni.edu', reason: 'I am reviewing related work for my thesis on noisy RAG.' }, `/documents/${docId}/request`);
    const ar = ctx.db.prepare('SELECT * FROM access_requests').get();
    assert.equal(ar.status, 'pending');
    const o = await login(ctx.app, 'owner@example.org');
    await post(o, `/admin/access-requests/${ar.id}/decide`, { decision: 'approve', days: '7', max_downloads: '2' }, '/admin');
    const link = linkIn(lastMailTo(ctx.mailer, 'v@uni.edu').text, '/access/');
    assert.ok(link);
    assert.equal((await request(ctx.app).get(link)).status, 200);
    assert.equal((await request(ctx.app).get(link)).status, 200);
    assert.equal((await request(ctx.app).get(link)).status, 403, 'download limit enforced');
    ctx.db.prepare('UPDATE access_requests SET download_count = 0 WHERE id = ?').run(ar.id);
    await post(o, `/admin/access-requests/${ar.id}/expire`, {}, '/admin');
    const exp = await request(ctx.app).get(link);
    assert.equal(exp.status, 403); assert.match(exp.text, /expired/);
    ctx.db.prepare(`UPDATE access_requests SET expires_at = '2099-01-01T00:00:00Z' WHERE id = ?`).run(ar.id);
    await post(o, `/admin/access-requests/${ar.id}/revoke`, {}, '/admin');
    assert.equal((await request(ctx.app).get(link)).status, 403);
    assert.equal((await request(ctx.app).get('/access/forged-token')).status, 403);
  });

  test('rejected request emails the requester and grants nothing', async () => {
    const v = request.agent(ctx.app);
    await post(v, `/documents/${docId}/request`, { name: 'Other', email: 'o@x.org', reason: 'I would like to read this manuscript please.' }, `/documents/${docId}/request`);
    const ar = ctx.db.prepare(`SELECT * FROM access_requests WHERE requester_email = 'o@x.org'`).get();
    const o = await login(ctx.app, 'owner@example.org');
    await post(o, `/admin/access-requests/${ar.id}/decide`, { decision: 'reject', note: 'Not yet public.' }, '/admin');
    const row = ctx.db.prepare('SELECT * FROM access_requests WHERE id = ?').get(ar.id);
    assert.equal(row.status, 'rejected'); assert.equal(row.token_hash, null);
    assert.match(lastMailTo(ctx.mailer, 'o@x.org').text, /unable to share/);
  });

  test('opening access requires confirming co-author and licence rights', async () => {
    const o = await login(ctx.app, 'owner@example.org');
    await post(o, `/admin/documents/${docId}/access`, { access: 'public' }, '/admin');
    assert.equal(ctx.db.prepare('SELECT access FROM documents WHERE id = ?').get(docId).access, 'restricted');
    await post(o, `/admin/documents/${docId}/access`, { access: 'public', rights_confirmed: 'on' }, '/admin');
    assert.equal((await request(ctx.app).get(`/documents/${docId}/download`)).status, 200);
  });
});

// ---------------- GitHub integration with a mocked API ----------------
function fakeFetch(routes, calls) {
  return async (url, opts) => {
    calls.push({ url, headers: opts.headers });
    const r = routes(url, opts);
    const headers = new Map(Object.entries({ 'x-ratelimit-remaining': '55', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600), ...(r.headers || {}) }));
    return { status: r.status || 200, ok: (r.status || 200) < 400, headers: { get: k => headers.get(k.toLowerCase()) ?? null }, json: async () => r.body };
  };
}
const repo = (name, extra = {}) => ({ id: name.length * 1000 + name.charCodeAt(0), name, full_name: `shujaakarim/${name}`, description: `${name} desc`, html_url: `https://github.com/shujaakarim/${name}`,
  language: 'Python', stargazers_count: 3, forks_count: 1, fork: false, archived: false, private: false, pushed_at: '2026-04-25T12:00:00Z', owner: { login: 'shujaakarim' }, topics: [], ...extra });

describe('GitHub integration', () => {
  test('paginates, keeps public owned repos only, new repos stay unfeatured', async () => {
    const calls = [];
    const routes = url => {
      if (url.includes('/languages')) return { body: { Python: 1000, HTML: 200 } };
      if (url.includes('page=2')) return { body: [repo('New-Research-Repo'), repo('Secret', { private: true }), repo('forked-lib', { fork: true, owner: { login: 'someone' } })] };
      return { body: [repo('Movie-Review-Sentiment-Analysis')], headers: { link: '<https://api.github.com/user/1/repos?page=2>; rel="next"', etag: 'W/"abc"' } };
    };
    const ctx = makeApp({}, { fetch: fakeFetch(routes, calls) });
    const result = await ctx.github.sync({ force: true });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(result.discovered, ['New-Research-Repo']);
    const rows = ctx.db.prepare('SELECT * FROM github_repos').all();
    assert.ok(!rows.some(r => r.name === 'Secret'), 'private repo never stored');
    assert.ok(!rows.some(r => r.name === 'forked-lib'), 'repos owned by others skipped');
    const fresh = rows.find(r => r.name === 'New-Research-Repo');
    assert.equal(fresh.featured, 0, 'not auto-published');
    const seeded = rows.find(r => r.name === 'Movie-Review-Sentiment-Analysis');
    assert.equal(seeded.featured, 1, 'existing curation preserved'); assert.equal(seeded.stars, 3); assert.equal(seeded.source, 'api');
    assert.deepEqual(JSON.parse(seeded.languages_json), { Python: 1000, HTML: 200 });
    assert.ok(!calls.some(c => c.headers.Authorization), 'no token sent when none configured');
    assert.doesNotMatch((await request(ctx.app).get('/')).text, /New-Research-Repo/);
  });

  test('uses ETag; 304 keeps data; rate limit and API failures keep cached data', async () => {
    const calls = []; let mode = 'ok';
    const routes = (url, opts) => {
      if (mode === '304') return { status: 304 };
      if (mode === 'limit') return { status: 403, headers: { 'x-ratelimit-remaining': '0' } };
      if (mode === 'down') return { status: 502 };
      if (url.includes('/languages')) return { body: {} };
      return { body: [repo('Customer-Segmentation-Using-Clustering')], headers: { etag: 'W/"v1"' } };
    };
    const ctx = makeApp({}, { fetch: fakeFetch(routes, calls) });
    await ctx.github.sync({ force: true });
    mode = '304';
    const r2 = await ctx.github.sync({ force: true });
    assert.equal(r2.ok, true); assert.equal(r2.notModified, true);
    assert.equal(calls.at(-1).headers['If-None-Match'], 'W/"v1"');
    mode = 'limit';
    const r3 = await ctx.github.sync({ force: true });
    assert.equal(r3.ok, false); assert.equal(r3.rateLimited, true);
    const r4 = await ctx.github.sync();
    assert.equal(r4.skipped, true, 'scheduled sync waits for rate-limit reset');
    mode = 'down';
    const r5 = await ctx.github.sync({ force: true });
    assert.equal(r5.ok, false); assert.match(ctx.github.status().lastError, /502/);
    assert.ok(ctx.db.prepare(`SELECT 1 FROM github_repos WHERE name = 'Customer-Segmentation-Using-Clustering'`).get(), 'cached data intact');
    assert.equal((await request(ctx.app).get('/')).status, 200);
  });

  test('network exceptions are contained', async () => {
    const ctx = makeApp({}, { fetch: async () => { throw new Error('getaddrinfo ENOTFOUND'); } });
    const r = await ctx.github.sync({ force: true });
    assert.equal(r.ok, false); assert.match(r.error, /ENOTFOUND/);
  });

  test('optional server-side token is sent only to the API, never rendered', async () => {
    const calls = [];
    const ctx = makeApp({ github: { username: 'shujaakarim', token: 'ghp_secret_test_token', syncHours: 0, apiBase: 'https://api.github.com' } }, { fetch: fakeFetch(() => ({ body: [] }), calls) });
    await ctx.github.sync({ force: true });
    assert.equal(calls[0].headers.Authorization, 'Bearer ghp_secret_test_token');
    await makeUser(ctx.db, { email: 'owner@example.org', role: 'owner', isOwner: 1 });
    const o = await login(ctx.app, 'owner@example.org');
    const html = (await o.get('/admin/github')).text + (await request(ctx.app).get('/')).text;
    assert.doesNotMatch(html, /ghp_secret_test_token/);
  });
});
