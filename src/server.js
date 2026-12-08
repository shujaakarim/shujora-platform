'use strict';
const { createApp } = require('./app');

const { app, config, db, github } = createApp();

const server = app.listen(config.port, () => {
  console.log(`SHUJORA platform listening on ${config.baseUrl} (port ${config.port}, ${config.env})`);
});

// Periodic GitHub refresh (public data only). Failures keep cached data.
const runSync = () => github.sync().then(r => {
  if (!r.ok && !r.skipped) console.warn('[github] sync failed:', r.error);
  else if (r.ok) console.log(`[github] synced ${r.seen} repos; new: ${r.discovered.join(', ') || 'none'}`);
}).catch(e => console.warn('[github] sync error:', e.message));
if (config.github.syncHours > 0 && config.env !== 'test') {
  setTimeout(runSync, 10_000);
  setInterval(runSync, config.github.syncHours * 3600 * 1000).unref();
}

// Housekeeping: expired sessions and old tokens.
setInterval(() => {
  db.prepare(`DELETE FROM sessions WHERE expires_at < ?`).run(new Date().toISOString());
  db.prepare(`DELETE FROM tokens WHERE expires_at < ? AND (used_at IS NOT NULL OR expires_at < datetime('now', '-30 days'))`).run(new Date().toISOString());
}, 3600 * 1000).unref();

function shutdown(sig) {
  console.log(`${sig} received, closing`);
  server.close(() => { db.close(); process.exit(0); });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
