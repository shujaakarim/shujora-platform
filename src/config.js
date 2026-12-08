'use strict';
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');

// Load .env if present (Node 22 built-in; no extra dependency).
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function' && !process.env.SHUJORA_SKIP_DOTENV) {
  process.loadEnvFile(envFile);
}

function bool(v, d = false) {
  if (v === undefined || v === '') return d;
  return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
}
function int(v, d) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : d;
}

function buildConfig(overrides = {}) {
  const env = process.env.NODE_ENV || 'development';
  const storageDir = overrides.storageDir || process.env.STORAGE_DIR || path.join(ROOT, 'storage');
  const cfg = {
    env,
    isProd: env === 'production',
    root: ROOT,
    port: int(process.env.PORT, 3000),
    baseUrl: (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, ''),
    trustProxy: bool(process.env.TRUST_PROXY, false),
    secret: process.env.APP_SECRET || '',
    storageDir,
    dbPath: process.env.DATABASE_PATH || path.join(storageDir, 'shujora.db'),
    uploadDir: path.join(storageDir, 'uploads'),
    mailOutboxDir: path.join(storageDir, 'mail-outbox'),
    backupDir: process.env.BACKUP_DIR || path.join(storageDir, 'backups'),
    maxUploadMb: {
      photo: int(process.env.MAX_PHOTO_MB, 3),
      cv: int(process.env.MAX_CV_MB, 5),
      document: int(process.env.MAX_DOCUMENT_MB, 25),
    },
    smtp: {
      host: process.env.SMTP_HOST || '',
      port: int(process.env.SMTP_PORT, 587),
      secure: bool(process.env.SMTP_SECURE, false),
      user: process.env.SMTP_USER || '',
      pass: process.env.SMTP_PASS || '',
      from: process.env.MAIL_FROM || 'SHUJORA Labs <no-reply@localhost>',
    },
    adminNotifyEmail: process.env.ADMIN_NOTIFY_EMAIL || '',
    github: {
      username: process.env.GITHUB_USERNAME || 'shujaakarim',
      token: process.env.GITHUB_TOKEN || '', // optional, server-side only, raises rate limit
      syncHours: int(process.env.GITHUB_SYNC_HOURS, 12),
      apiBase: process.env.GITHUB_API_BASE || 'https://api.github.com',
    },
    clamscanPath: process.env.CLAMSCAN_PATH || '',
    sessionDays: int(process.env.SESSION_DAYS, 14),
    logRequests: bool(process.env.LOG_REQUESTS, env !== 'test'),
    ...overrides,
  };
  if (!cfg.secret) {
    if (cfg.isProd) throw new Error('APP_SECRET must be set in production (at least 32 random characters).');
    cfg.secret = 'dev-only-insecure-secret-change-me-0123456789';
  }
  if (cfg.isProd && cfg.secret.length < 32) throw new Error('APP_SECRET must be at least 32 characters.');
  return cfg;
}

module.exports = { buildConfig, ROOT };
