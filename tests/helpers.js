'use strict';
process.env.SHUJORA_SKIP_DOTENV = '1';
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../src/app');
const { openDatabase } = require('../src/db');
const { hashPassword } = require('../src/lib/security');

// Tiny valid PNG (1x1) and minimal PDF for upload tests.
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
  '1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PASSWORD = 'Research2026pass';

function makeApp(extra = {}, deps = {}) {
  const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'shujora-test-'));
  const db = openDatabase(':memory:');
  const built = createApp({ env: 'test', storageDir, uploadDir: path.join(storageDir, 'uploads'), dbPath: ':memory:', logRequests: false, rateLimitScale: 50, baseUrl: 'http://test.local', github: { username: 'shujaakarim', token: '', syncHours: 0, apiBase: 'https://api.github.com' }, ...extra }, { db, ...deps });
  return { ...built, storageDir };
}

let hashCache;
async function makeUser(db, { email, name = 'Test User', role = 'member', status = 'approved', isOwner = 0 } = {}) {
  hashCache = hashCache || await hashPassword(PASSWORD);
  const info = db.prepare(`INSERT INTO users (email, password_hash, full_name, country, organization, position, research_interests, skills, bio,
      reason_for_joining, role, status, is_owner, email_verified_at)
    VALUES (?, ?, ?, 'Pakistan', 'FUUAST', 'Student', 'NLP, RAG', 'Python', 'A biography that is long enough for validation.', 'To collaborate', ?, ?, ?, datetime('now'))`)
    .run(email, hashCache, name, role, status, isOwner);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
}

function csrfFrom(html) {
  const m = /name="_csrf" value="([^"]+)"/.exec(html);
  if (!m) throw new Error('No CSRF token on page');
  return m[1];
}
async function token(agent, url = '/contact') {
  const res = await agent.get(url);
  return csrfFrom(res.text);
}
async function login(app, email, password = PASSWORD) {
  const agent = request.agent(app);
  const t = await token(agent, '/login');
  const res = await agent.post('/login').type('form').send({ _csrf: t, email, password });
  if (res.status !== 302) throw new Error(`Login failed for ${email}: ${res.status}`);
  return agent;
}
async function post(agent, url, data = {}, from = '/contact') {
  const t = await token(agent, from);
  return agent.post(url).type('form').send({ _csrf: t, ...data });
}
function lastMailTo(mailer, to) {
  return [...mailer.sent].reverse().find(m => m.to === to);
}
function linkIn(text, pathPrefix) {
  const m = new RegExp(`http://test\\.local(${pathPrefix}[^\\s]+)`).exec(text);
  return m ? m[1] : null;
}

module.exports = { makeApp, makeUser, login, post, token, csrfFrom, lastMailTo, linkIn, PNG, PDF, PASSWORD, request };
