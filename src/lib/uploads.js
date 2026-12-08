'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const multer = require('multer');

// Content sniffing: we never trust the client's extension or Content-Type.
const SIGNATURES = {
  jpg:  { mime: 'image/jpeg', test: b => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  png:  { mime: 'image/png', test: b => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  webp: { mime: 'image/webp', test: b => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
  pdf:  { mime: 'application/pdf', test: b => b.length > 5 && b.toString('ascii', 0, 5) === '%PDF-' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', test: b => isZip(b) && zipHas(b, 'word/') },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', test: b => isZip(b) && zipHas(b, 'ppt/') },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', test: b => isZip(b) && zipHas(b, 'xl/') },
  txt:  { mime: 'text/plain; charset=utf-8', test: b => isPlainText(b) },
};
function isZip(b) { return b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04; }
function zipHas(b, prefix) {
  // Scan local file headers for an entry name starting with prefix.
  const sig = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  let i = 0;
  while ((i = b.indexOf(sig, i)) !== -1 && i + 30 < b.length) {
    const nameLen = b.readUInt16LE(i + 26);
    const name = b.toString('utf8', i + 30, i + 30 + nameLen);
    if (name.startsWith(prefix)) return true;
    i += 4;
  }
  return false;
}
function isPlainText(b) {
  if (b.length === 0) return false;
  if (b.includes(0)) return false;
  const s = b.toString('utf8');
  return !s.includes('�');
}

const KIND_RULES = {
  photo:      { types: ['jpg', 'png', 'webp'], maxKey: 'photo' },
  cv:         { types: ['pdf', 'docx'], maxKey: 'cv' },
  document:   { types: ['pdf', 'docx', 'pptx', 'xlsx', 'txt'], maxKey: 'document' },
  manuscript: { types: ['pdf', 'docx', 'txt'], maxKey: 'document' },
  resource:   { types: ['pdf', 'docx', 'pptx', 'xlsx', 'txt'], maxKey: 'document' },
};

function detectType(buffer, allowed) {
  for (const ext of allowed) {
    if (SIGNATURES[ext].test(buffer)) return { ext, mime: SIGNATURES[ext].mime };
  }
  return null;
}

class UploadError extends Error {
  constructor(message) { super(message); this.status = 400; this.expose = true; }
}

function createUploads(db, config) {
  fs.mkdirSync(config.uploadDir, { recursive: true });
  const maxBytes = Math.max(...Object.values(config.maxUploadMb)) * 1024 * 1024;

  // Memory storage: files are validated before anything touches disk.
  function parser(fields) {
    return multer({
      storage: multer.memoryStorage(),
      limits: { fileSize: maxBytes, files: fields.length, fields: 60, fieldSize: 64 * 1024 },
    }).fields(fields.map(name => ({ name, maxCount: 1 })));
  }

  function virusScan(buffer) {
    if (!config.clamscanPath) return { scanned: false };
    const tmp = path.join(config.uploadDir, `.scan-${crypto.randomBytes(8).toString('hex')}`);
    fs.writeFileSync(tmp, buffer, { mode: 0o600 });
    try {
      const r = spawnSync(config.clamscanPath, ['--no-summary', tmp], { timeout: 60000 });
      if (r.status === 1) throw new UploadError('The file was rejected by the malware scanner.');
      if (r.status !== 0) throw new UploadError('The file could not be scanned. Please try again later.');
      return { scanned: true };
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  // Validate and persist one uploaded file. Returns the files row id.
  function store(file, kind, ownerUserId) {
    const rule = KIND_RULES[kind];
    if (!rule) throw new Error(`Unknown upload kind ${kind}`);
    if (!file || !file.buffer || file.size === 0) throw new UploadError('The uploaded file is empty.');
    const limit = config.maxUploadMb[rule.maxKey] * 1024 * 1024;
    if (file.size > limit) throw new UploadError(`File is too large. Maximum is ${config.maxUploadMb[rule.maxKey]} MB.`);
    const detected = detectType(file.buffer, rule.types);
    if (!detected) {
      throw new UploadError(`Unsupported file content. Allowed: ${rule.types.map(t => t.toUpperCase()).join(', ')}.`);
    }
    virusScan(file.buffer);
    const stored = `${crypto.randomBytes(16).toString('hex')}.${detected.ext}`;
    const dir = path.join(config.uploadDir, kind);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, stored), file.buffer, { mode: 0o640 });
    const original = String(file.originalname || `upload.${detected.ext}`)
      .replace(/[^\w.\- ()]+/g, '_').slice(0, 150);
    const sha = crypto.createHash('sha256').update(file.buffer).digest('hex');
    const info = db.prepare(`INSERT INTO files (owner_user_id, kind, original_name, stored_name, mime, size, sha256)
                             VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(ownerUserId || null, kind, original, stored, detected.mime, file.size, sha);
    return info.lastInsertRowid;
  }

  function filePath(fileRow) {
    // stored_name is generated by us; still guard against traversal.
    const p = path.join(config.uploadDir, fileRow.kind, path.basename(fileRow.stored_name));
    return p;
  }

  function sendFile(res, fileRow, { inline = false } = {}) {
    const p = filePath(fileRow);
    if (!fs.existsSync(p) || fileRow.deleted_at) return res.status(404).render('errors/404.njk');
    const ext = path.extname(fileRow.stored_name);
    const base = path.basename(fileRow.original_name, path.extname(fileRow.original_name)).replace(/[^\w.\- ]+/g, '_') || 'file';
    res.setHeader('Content-Type', fileRow.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${base}${ext}"`);
    return fs.createReadStream(p).pipe(res);
  }

  // Soft delete row; remove bytes from disk.
  function remove(fileId) {
    const row = db.prepare('SELECT * FROM files WHERE id = ?').get(fileId);
    if (!row || row.deleted_at) return;
    db.prepare(`UPDATE files SET deleted_at = datetime('now') WHERE id = ?`).run(fileId);
    fs.rmSync(filePath(row), { force: true });
  }

  return { parser, store, sendFile, remove, filePath, UploadError };
}

module.exports = { createUploads, UploadError, detectType, KIND_RULES };
