'use strict';
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');

// If SMTP is configured, mail is sent through it. Otherwise (development/tests)
// each message is written as JSON to storage/mail-outbox so flows can be exercised
// without credentials. Credentials only ever come from environment variables.
function createMailer(config, logger = console) {
  const sent = []; // kept in memory for tests
  let transport = null;
  const mode = config.smtp.host ? 'smtp' : 'outbox';
  if (mode === 'smtp') {
    transport = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.secure,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    });
  } else if (config.env !== 'test') {
    fs.mkdirSync(config.mailOutboxDir, { recursive: true });
  }

  async function send({ to, subject, text }) {
    const msg = { from: config.smtp.from, to, subject, text };
    sent.push(msg);
    try {
      if (mode === 'smtp') {
        await transport.sendMail(msg);
      } else if (config.env !== 'test') {
        const file = path.join(config.mailOutboxDir, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`);
        fs.writeFileSync(file, JSON.stringify({ ...msg, date: new Date().toISOString() }, null, 2));
        logger.log(`[mail:outbox] ${subject} -> ${to}`);
      }
      return true;
    } catch (err) {
      logger.error('[mail] send failed:', err.message);
      return false;
    }
  }

  return { send, sent, mode };
}

module.exports = { createMailer };
