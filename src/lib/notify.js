'use strict';

// In-platform notification + optional email (respects user's email preference).
function createNotifier(db, mailer, config) {
  async function notify(userId, { type, title, body = '', link = null, email = true }) {
    db.prepare(`INSERT INTO notifications (user_id, type, title, body, link) VALUES (?, ?, ?, ?, ?)`)
      .run(userId, type, title, body, link);
    if (!email) return;
    const u = db.prepare('SELECT email, full_name, email_notifications, status FROM users WHERE id = ?').get(userId);
    if (!u || !u.email_notifications) return;
    const url = link ? `${config.baseUrl}${link}` : config.baseUrl;
    await mailer.send({
      to: u.email,
      subject: `[SHUJORA Labs] ${title}`,
      text: `Hello ${u.full_name},\n\n${body}\n\n${url}\n\nYou can turn off email notifications in your profile settings.`,
    });
  }

  async function notifyAdmins({ type, title, body = '', link = null }) {
    const admins = db.prepare(`SELECT id FROM users WHERE role IN ('owner','research_admin') AND status = 'approved'`).all();
    for (const a of admins) await notify(a.id, { type, title, body, link });
    if (config.adminNotifyEmail && admins.length === 0) {
      await mailer.send({ to: config.adminNotifyEmail, subject: `[SHUJORA Labs] ${title}`, text: body });
    }
  }

  return { notify, notifyAdmins };
}

module.exports = { createNotifier };
