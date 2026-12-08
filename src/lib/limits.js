'use strict';
const rateLimit = require('express-rate-limit');

// Rate limiters for abuse-prone endpoints. `scale` lets tests raise limits.
function createLimiters(config) {
  const scale = config.rateLimitScale || 1;
  const make = (windowMin, max, message) => rateLimit({
    windowMs: windowMin * 60 * 1000,
    limit: Math.max(1, Math.round(max * scale)),
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: req => req.method === 'GET',
    handler: (req, res) => res.status(429).render('errors/error.njk', { title: 'Too many requests', message }),
  });
  return {
    login: make(15, 10, 'Too many sign-in attempts. Please wait 15 minutes and try again.'),
    register: make(60, 5, 'Too many registrations from this network. Please try again later.'),
    forgot: make(60, 5, 'Too many password reset requests. Please try again later.'),
    contact: make(60, 5, 'Too many messages sent. Please try again later.'),
    access: make(60, 5, 'Too many access requests. Please try again later.'),
    general: make(15, 120, 'Too many requests. Please slow down.'),
  };
}

module.exports = { createLimiters };
