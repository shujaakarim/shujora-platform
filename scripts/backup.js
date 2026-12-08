#!/usr/bin/env node
'use strict';
// Consistent online backup of the SQLite database plus a copy of uploaded files.
//   node scripts/backup.js            -> storage/backups/<timestamp>/
//   node scripts/backup.js --keep 14  -> also deletes all but the newest 14 backups
// Restore: stop the app, copy shujora.db and uploads/ back into STORAGE_DIR, start the app.
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { buildConfig } = require('../src/config');

(async () => {
  const config = buildConfig();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(config.backupDir, stamp);
  fs.mkdirSync(dest, { recursive: true });

  const db = new Database(config.dbPath, { readonly: true });
  await db.backup(path.join(dest, 'shujora.db'));
  db.close();

  if (fs.existsSync(config.uploadDir)) fs.cpSync(config.uploadDir, path.join(dest, 'uploads'), { recursive: true });
  fs.writeFileSync(path.join(dest, 'MANIFEST.json'), JSON.stringify({ created: new Date().toISOString(), db: config.dbPath }, null, 2));
  console.log(`Backup written to ${dest}`);

  const keepIdx = process.argv.indexOf('--keep');
  if (keepIdx > -1) {
    const keep = parseInt(process.argv[keepIdx + 1], 10);
    if (keep > 0) {
      const all = fs.readdirSync(config.backupDir).filter(d => fs.statSync(path.join(config.backupDir, d)).isDirectory()).sort();
      for (const old of all.slice(0, Math.max(0, all.length - keep))) {
        fs.rmSync(path.join(config.backupDir, old), { recursive: true, force: true });
        console.log(`Removed old backup ${old}`);
      }
    }
  }
})().catch(e => { console.error('Backup failed:', e.message); process.exit(1); });
