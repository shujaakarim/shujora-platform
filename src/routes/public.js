'use strict';
const express = require('express');
const { validate, intParam } = require('../lib/validate');
const { randomToken, sha256 } = require('../lib/security');
const { audit } = require('../lib/audit');
const { createLimiters } = require('../lib/limits');

const RESEARCH_AREAS = [
  { slug: 'ai-reliability', page: 'research-reliability', code: 'R1' },
  { slug: 'rag', page: 'research-rag', code: 'R2' },
  { slug: 'trustworthy-ai', page: 'research-trustworthy', code: 'R3' },
  { slug: 'nlp', page: 'research-nlp', code: 'R4' },
  { slug: 'machine-learning', page: 'research-ml', code: 'R5' },
];

module.exports = function publicRoutes(ctx) {
  const { db, notifier, uploads, config } = ctx;
  const r = express.Router();
  const limit = createLimiters(config);

  const page = slug => db.prepare('SELECT * FROM pages WHERE slug = ?').get(slug);
  const profile = () => JSON.parse(db.prepare(`SELECT value FROM settings WHERE key = 'profile.json'`).get().value);
  const portfolio = (where = '1=1') => db.prepare(`SELECT * FROM portfolio_projects WHERE published = 1 AND ${where} ORDER BY sort_order, title`).all();
  const ownerPhoto = () => {
    const o = db.prepare(`SELECT id, photo_file_id FROM users WHERE is_owner = 1 AND status = 'approved'`).get();
    return o && o.photo_file_id ? `/media/photo/${o.id}` : null;
  };
  const publicPubs = () => db.prepare(`SELECT * FROM publications WHERE is_public = 1 AND review_status = 'approved'
    ORDER BY CASE status WHEN 'published' THEN 1 WHEN 'under_review' THEN 2 WHEN 'submitted' THEN 3 WHEN 'preprint' THEN 4 ELSE 5 END, sort_order, year DESC`).all();

  r.get('/', (req, res) => {
    res.render('public/home.njk', {
      profile: profile(),
      featured: portfolio('featured = 1'),
      repos: ctx.github.featured().slice(0, 6),
      pubs: publicPubs().slice(0, 3),
      areas: RESEARCH_AREAS.map(a => ({ ...a, page: page(a.page) })),
      openOpps: db.prepare(`SELECT COUNT(*) c FROM opportunities WHERE status = 'open'`).get().c,
      publicCode: portfolio('repo_name IS NOT NULL').length,
      pubTotal: publicPubs().length,
      ownerPhoto: ownerPhoto(),
    });
  });

  r.get('/about', (req, res) => res.render('public/about.njk', {
    profile: profile(), bio: page('about-bio'), philosophy: page('research-philosophy'),
  }));
  r.get('/experience', (req, res) => res.render('public/experience.njk', { profile: profile() }));

  r.get('/research', (req, res) => res.render('public/research.njk', {
    areas: RESEARCH_AREAS.map(a => ({ ...a, page: page(a.page) })), acrc: page('acrc'),
  }));
  r.get('/research/acrc', (req, res) => res.render('public/acrc.njk', { page: page('acrc'), pubs: publicPubs().filter(p => /ACRC|Context Reliance/i.test(p.title)) }));
  r.get('/research/:slug', (req, res, next) => {
    const area = RESEARCH_AREAS.find(a => a.slug === req.params.slug);
    if (!area) return next();
    res.render('public/research-area.njk', { area, page: page(area.page), others: RESEARCH_AREAS.filter(a => a !== area).map(a => ({ ...a, page: page(a.page) })) });
  });

  r.get('/projects', (req, res) => {
    const repoNames = new Set(portfolio().map(p => p.repo_name).filter(Boolean));
    const extraRepos = ctx.github.featured().filter(rp => !repoNames.has(rp.name));
    res.render('public/projects.njk', { projects: portfolio(), extraRepos });
  });
  r.get('/projects/:slug', (req, res, next) => {
    const p = db.prepare('SELECT * FROM portfolio_projects WHERE slug = ? AND published = 1').get(req.params.slug);
    if (!p) return next();
    const repo = p.repo_name ? db.prepare('SELECT * FROM github_repos WHERE name = ? COLLATE NOCASE').get(p.repo_name) : null;
    const all = portfolio();
    const i = all.findIndex(x => x.id === p.id);
    res.render('public/project.njk', { p, repo, next: all[(i + 1) % all.length], prev: all[(i - 1 + all.length) % all.length] });
  });

  r.get('/publications', (req, res) => res.render('public/publications.njk', { pubs: publicPubs() }));

  r.get('/collaborate', (req, res) => res.render('public/collaborate.njk', {
    page: page('collaborate'),
    opps: db.prepare(`SELECT * FROM opportunities WHERE status = 'open' ORDER BY deadline IS NULL, deadline`).all(),
    projects: db.prepare(`SELECT slug, title, summary, status FROM projects WHERE visibility = 'public' ORDER BY updated_at DESC`).all(),
  }));
  r.get('/opportunities/:slug', (req, res, next) => {
    const o = db.prepare(`SELECT o.*, p.title AS project_title FROM opportunities o LEFT JOIN projects p ON p.id = o.project_id
      WHERE o.slug = ? AND o.status != 'draft'`).get(req.params.slug);
    if (!o) return next();
    const applied = req.user ? db.prepare('SELECT status FROM applications WHERE opportunity_id = ? AND user_id = ?').get(o.id, req.user.id) : null;
    res.render('public/opportunity.njk', { o, applied });
  });

  for (const slug of ['privacy', 'terms', 'guidelines']) {
    r.get(`/${slug}`, (req, res) => res.render('public/page.njk', { page: page(slug) }));
  }

  // ---------- Contact ----------
  r.get('/contact', (req, res) => res.render('public/contact.njk', { profile: profile(), values: { kind: req.query.kind || 'general' }, errors: {} }));
  r.post('/contact', limit.contact, async (req, res) => {
    // Honeypot: real users never fill the hidden "website" field.
    if (req.body.website) return res.redirect('/contact?sent=1');
    const { values, errors, ok } = validate(req.body, {
      name: { required: true, max: 120, label: 'Name' },
      email: { required: true, type: 'email' },
      kind: { required: true, type: 'enum', values: ['general', 'collaboration', 'research', 'opportunity'], label: 'Enquiry type' },
      subject: { required: true, max: 160, label: 'Subject' },
      message: { required: true, min: 10, max: 5000, label: 'Message' },
    });
    if (!ok) return res.status(400).render('public/contact.njk', { profile: profile(), values, errors });
    const info = db.prepare(`INSERT INTO contact_messages (name, email, subject, kind, message, ip) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(values.name, values.email, values.subject, values.kind, values.message, req.ip);
    await notifier.notifyAdmins({
      type: 'contact', title: `New ${values.kind} enquiry: ${values.subject}`,
      body: `From ${values.name} <${values.email}>\n\n${values.message}`, link: `/admin/messages/${info.lastInsertRowid}`,
    });
    req.flash('success', 'Thank you. Your message has been received and will be answered by email.');
    res.redirect('/contact');
  });

  // ---------- Restricted document access requests ----------
  r.get('/documents', (req, res) => {
    const docs = db.prepare(`SELECT d.id, d.title, d.description, d.access, d.license_note, d.updated_at
      FROM documents d WHERE d.deleted_at IS NULL AND d.access IN ('public','restricted') AND d.current_version_id IS NOT NULL
      ORDER BY d.updated_at DESC`).all();
    res.render('public/documents.njk', { docs });
  });
  r.get('/documents/:id/download', (req, res, next) => {
    const id = intParam(req.params.id);
    const d = id && db.prepare(`SELECT d.*, f.* , d.id AS doc_id FROM documents d JOIN document_versions v ON v.id = d.current_version_id
      JOIN files f ON f.id = v.file_id WHERE d.id = ? AND d.access = 'public' AND d.deleted_at IS NULL`).get(id);
    if (!d) return next();
    return uploads.sendFile(res, d);
  });
  r.get('/documents/:id/request', (req, res, next) => {
    const id = intParam(req.params.id);
    const doc = id && db.prepare(`SELECT id, title, description, license_note FROM documents WHERE id = ? AND access = 'restricted' AND deleted_at IS NULL`).get(id);
    if (!doc) return next();
    res.render('public/access-request.njk', { doc, values: { name: req.user?.full_name || '', email: req.user?.email || '' }, errors: {} });
  });
  r.post('/documents/:id/request', limit.access, async (req, res, next) => {
    const id = intParam(req.params.id);
    const doc = id && db.prepare(`SELECT id, title, description, license_note FROM documents WHERE id = ? AND access = 'restricted' AND deleted_at IS NULL`).get(id);
    if (!doc) return next();
    if (req.body.website) return res.redirect('/documents');
    const { values, errors, ok } = validate(req.body, {
      name: { required: true, max: 120, label: 'Name' },
      email: { required: true, type: 'email' },
      reason: { required: true, min: 20, max: 2000, label: 'Reason for access' },
    });
    if (!ok) return res.status(400).render('public/access-request.njk', { doc, values, errors });
    const dup = db.prepare(`SELECT id FROM access_requests WHERE document_id = ? AND requester_email = ? AND status = 'pending'`).get(doc.id, values.email);
    if (!dup) {
      const info = db.prepare(`INSERT INTO access_requests (document_id, requester_name, requester_email, user_id, reason, ip) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(doc.id, values.name, values.email, req.user ? req.user.id : null, values.reason, req.ip);
      await notifier.notifyAdmins({ type: 'access_request', title: `Access request: ${doc.title}`, body: `${values.name} <${values.email}>: ${values.reason}`, link: `/admin/access-requests#r${info.lastInsertRowid}` });
    }
    req.flash('success', 'Your request has been submitted. You will receive an email once it has been reviewed.');
    res.redirect('/documents');
  });
  // Time-limited, count-limited download link issued on approval.
  r.get('/access/:token', (req, res) => {
    const token = String(req.params.token || '');
    const ar = token.length < 100 && db.prepare(`SELECT a.*, d.current_version_id FROM access_requests a JOIN documents d ON d.id = a.document_id
      WHERE a.token_hash = ? AND d.deleted_at IS NULL`).get(sha256(token));
    const deny = msg => res.status(403).render('errors/error.njk', { title: 'Access unavailable', message: msg });
    if (!ar || ar.status !== 'approved') return deny('This access link is not valid or has been revoked.');
    if (ar.expires_at && new Date(ar.expires_at) < new Date()) return deny('This access link has expired. You can submit a new request.');
    if (ar.download_count >= ar.max_downloads) return deny('This access link has reached its download limit.');
    const f = db.prepare(`SELECT f.* FROM document_versions v JOIN files f ON f.id = v.file_id WHERE v.id = ?`).get(ar.current_version_id);
    if (!f) return deny('The document is not currently available.');
    db.prepare('UPDATE access_requests SET download_count = download_count + 1 WHERE id = ?').run(ar.id);
    audit(db, req, 'document.access_download', 'access_request', ar.id);
    return uploads.sendFile(res, f);
  });

  // ---------- Member media (access controlled) ----------
  r.get('/media/photo/:userId', (req, res, next) => {
    const uid = intParam(req.params.userId);
    const u = uid && db.prepare(`SELECT u.id, u.is_owner, u.status, u.directory_visible, f.* FROM users u JOIN files f ON f.id = u.photo_file_id WHERE u.id = ?`).get(uid);
    if (!u) return next();
    const viewerOk = req.user && (req.user.id === uid || (req.user.status === 'approved' && u.status === 'approved' && u.directory_visible) || ['owner', 'research_admin'].includes(req.user.role));
    if (!viewerOk && !(u.is_owner && u.status === 'approved')) return res.status(404).render('errors/404.njk');
    return uploads.sendFile(res, u, { inline: true });
  });

  // ---------- SEO ----------
  r.get('/robots.txt', (req, res) => {
    res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /portal\nDisallow: /workspace\nDisallow: /access/\nDisallow: /media/\n\nSitemap: ${config.baseUrl}/sitemap.xml\n`);
  });
  r.get('/sitemap.xml', (req, res) => {
    const urls = ['/', '/about', '/experience', '/research', '/research/acrc', '/projects', '/publications', '/collaborate', '/contact', '/documents', '/privacy', '/terms', '/guidelines']
      .concat(RESEARCH_AREAS.map(a => `/research/${a.slug}`))
      .concat(portfolio().map(p => `/projects/${p.slug}`))
      .concat(db.prepare(`SELECT slug FROM opportunities WHERE status = 'open'`).all().map(o => `/opportunities/${o.slug}`));
    const body = urls.map(u => `  <url><loc>${config.baseUrl}${u}</loc></url>`).join('\n');
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`);
  });

  return r;
};

module.exports.RESEARCH_AREAS = RESEARCH_AREAS;
