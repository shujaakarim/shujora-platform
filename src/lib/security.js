'use strict';
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const BCRYPT_COST = 12;

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}
function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}
function timingSafeEqualStr(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// Password policy: 10-128 chars (bcrypt only uses 72 bytes, enforced below), letters and numbers.
function checkPasswordPolicy(pw, { email, name } = {}) {
  if (typeof pw !== 'string') return 'Password is required.';
  if (pw.length < 10) return 'Password must be at least 10 characters.';
  if (Buffer.byteLength(pw, 'utf8') > 72) return 'Password must be at most 72 bytes.';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Password must contain letters and numbers.';
  const lower = pw.toLowerCase();
  if (email && lower.includes(String(email).split('@')[0].toLowerCase()) && String(email).split('@')[0].length >= 4) {
    return 'Password must not contain your email name.';
  }
  if (['password123', 'qwertyuiop1', '1234567890a', 'password1234'].includes(lower)) return 'That password is too common.';
  return null;
}

async function hashPassword(pw) {
  return bcrypt.hash(pw, BCRYPT_COST);
}
async function verifyPassword(pw, hash) {
  if (!hash || typeof pw !== 'string') return false;
  return bcrypt.compare(pw, hash);
}
// Used to equalise timing when the account does not exist.
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing-0', BCRYPT_COST);

function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'item';
}

// Only allow relative in-site redirects (prevents open redirect).
function safeRedirectPath(p, fallback = '/portal') {
  if (typeof p !== 'string') return fallback;
  if (!p.startsWith('/') || p.startsWith('//') || p.startsWith('/\\')) return fallback;
  return p;
}

module.exports = {
  randomToken, sha256, timingSafeEqualStr, checkPasswordPolicy,
  hashPassword, verifyPassword, DUMMY_HASH, slugify, safeRedirectPath,
};
