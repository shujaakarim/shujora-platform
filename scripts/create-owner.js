#!/usr/bin/env node
'use strict';
// Creates (or resets the password of) the single Owner / Super Administrator account.
// Ownership can only be granted here, from the server's command line — never from the web UI.
//
//   node scripts/create-owner.js --email you@example.com --name "Shujaat Karim"
// The password is read from the OWNER_PASSWORD env var or prompted for interactively.
const readline = require('readline');
const { buildConfig } = require('../src/config');
const { openDatabase } = require('../src/db');
const { seed } = require('../src/db/seed');
const { hashPassword, checkPasswordPolicy } = require('../src/lib/security');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}
function ask(q, hidden) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = () => {};
    process.stdout.write(q);
    rl.question('', a => { rl.close(); process.stdout.write('\n'); resolve(a); });
  });
}

(async () => {
  const email = (arg('email') || '').trim().toLowerCase();
  const name = (arg('name') || 'Shujaat Karim').trim();
  if (!email) { console.error('Usage: node scripts/create-owner.js --email <email> [--name "Full Name"]'); process.exit(1); }
  const password = process.env.OWNER_PASSWORD || await ask('Owner password: ', true);
  const err = checkPasswordPolicy(password, { email });
  if (err) { console.error(err); process.exit(1); }

  const config = buildConfig();
  const db = openDatabase(config.dbPath);
  seed(db);
  const hash = await hashPassword(password);
  const existingOwner = db.prepare('SELECT * FROM users WHERE is_owner = 1').get();
  const byEmail = db.prepare('SELECT * FROM users WHERE email = ?').get(email);

  if (existingOwner && existingOwner.email !== email) {
    console.error(`An owner already exists (${existingOwner.email}). Transfer is deliberately not automated.`);
    process.exit(1);
  }
  if (byEmail) {
    db.prepare(`UPDATE users SET password_hash = ?, role = 'owner', status = 'approved', is_owner = 1, failed_login_count = 0, locked_until = NULL,
      email_verified_at = COALESCE(email_verified_at, datetime('now')), approved_at = COALESCE(approved_at, datetime('now')) WHERE id = ?`).run(hash, byEmail.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(byEmail.id);
    console.log(`Owner account updated: ${email}`);
  } else {
    db.prepare(`INSERT INTO users (email, password_hash, full_name, role, status, is_owner, email_verified_at, approved_at, country, organization, position)
      VALUES (?, ?, ?, 'owner', 'approved', 1, datetime('now'), datetime('now'), 'Pakistan', 'FUUAST Islamabad', 'Founder, SHUJORA Labs')`).run(email, hash, name);
    console.log(`Owner account created: ${email}`);
  }
  db.prepare(`INSERT INTO audit_log (action, target_type, details) VALUES ('owner.bootstrap', 'user', ?)`).run(JSON.stringify({ email }));
  db.close();
})();
