'use strict';
const { can } = require('../lib/permissions');

function requireLogin(req, res, next) {
  if (!req.user) {
    const back = encodeURIComponent(req.originalUrl);
    return res.redirect(`/login?next=${back}`);
  }
  next();
}

// Logged in AND approved by an administrator.
function requireApproved(req, res, next) {
  if (!req.user) return requireLogin(req, res, next);
  if (req.user.status !== 'approved') return res.redirect('/portal/status');
  next();
}

function requirePerm(perm) {
  return (req, res, next) => {
    if (!req.user) return requireLogin(req, res, next);
    if (!can(req.user, perm)) {
      return res.status(403).render('errors/error.njk', { title: 'Not permitted', message: 'You do not have permission to perform this action.' });
    }
    next();
  };
}

module.exports = { requireLogin, requireApproved, requirePerm };
