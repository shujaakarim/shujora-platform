'use strict';

function audit(db, req, action, targetType = null, targetId = null, details = null) {
  db.prepare(`INSERT INTO audit_log (actor_id, action, target_type, target_id, details, ip)
              VALUES (?, ?, ?, ?, ?, ?)`).run(
    req && req.user ? req.user.id : null,
    action,
    targetType,
    targetId,
    details ? JSON.stringify(details) : null,
    req ? req.ip : null,
  );
}

module.exports = { audit };
