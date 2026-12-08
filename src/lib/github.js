'use strict';

// Public GitHub integration. No token is required; an optional server-side token
// (GITHUB_TOKEN) only raises the rate limit and is never sent to the browser.
//
// - Pagination via the Link header
// - Conditional requests (ETag / If-None-Match) so unchanged data costs no quota
// - Rate-limit awareness (X-RateLimit-Remaining / Reset): sync is skipped until reset
// - Failures never wipe cached data; the last error is recorded for the admin
// - Newly discovered repositories are stored but NOT shown publicly until featured

function createGithubService(db, config, fetchImpl = globalThis.fetch) {
  const setting = {
    get: k => (db.prepare('SELECT value FROM settings WHERE key = ?').get(k) || {}).value,
    set: (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v == null ? null : String(v)),
  };

  function headers(etag) {
    const h = {
      'Accept': 'application/vnd.github+json',
      'User-Agent': 'shujora-platform',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (config.github.token) h.Authorization = `Bearer ${config.github.token}`;
    if (etag) h['If-None-Match'] = etag;
    return h;
  }

  function nextLink(link) {
    if (!link) return null;
    const m = link.split(',').map(s => s.trim()).find(s => /rel="next"/.test(s));
    return m ? m.slice(m.indexOf('<') + 1, m.indexOf('>')) : null;
  }

  function recordRate(res) {
    const remaining = res.headers.get('x-ratelimit-remaining');
    const reset = res.headers.get('x-ratelimit-reset');
    if (remaining !== null) setting.set('github.rate_remaining', remaining);
    if (reset !== null) setting.set('github.rate_reset', reset);
  }

  async function request(url, etagKey) {
    const etag = etagKey ? setting.get(etagKey) : null;
    const res = await fetchImpl(url, { headers: headers(etag), signal: AbortSignal.timeout(15000) });
    recordRate(res);
    if (res.status === 304) return { notModified: true };
    if (res.status === 403 || res.status === 429) {
      const err = new Error(res.headers.get('x-ratelimit-remaining') === '0' ? 'GitHub rate limit reached' : `GitHub refused the request (${res.status})`);
      err.rateLimited = true;
      throw err;
    }
    if (!res.ok) throw new Error(`GitHub API error ${res.status}`);
    const body = await res.json();
    if (etagKey && res.headers.get('etag')) setting.set(etagKey, res.headers.get('etag'));
    return { body, link: res.headers.get('link') };
  }

  function upsertRepo(r) {
    const existing = db.prepare('SELECT id FROM github_repos WHERE name = ? COLLATE NOCASE').get(r.name);
    const vals = {
      gh_id: r.id, name: r.name, full_name: r.full_name, description: r.description,
      html_url: r.html_url, homepage: r.homepage || null, language: r.language,
      topics_json: JSON.stringify(r.topics || []), stars: r.stargazers_count, forks: r.forks_count,
      is_fork: r.fork ? 1 : 0, archived: r.archived ? 1 : 0, pushed_at: r.pushed_at,
    };
    if (existing) {
      db.prepare(`UPDATE github_repos SET gh_id=@gh_id, name=@name, full_name=@full_name, description=@description,
        html_url=@html_url, homepage=@homepage, language=@language, topics_json=@topics_json, stars=@stars,
        forks=@forks, is_fork=@is_fork, archived=@archived, pushed_at=@pushed_at, source='api',
        last_synced_at=datetime('now') WHERE id=@id`).run({ ...vals, id: existing.id });
      return { id: existing.id, isNew: false };
    }
    const info = db.prepare(`INSERT INTO github_repos (gh_id, name, full_name, description, html_url, homepage, language,
        topics_json, stars, forks, is_fork, archived, pushed_at, featured, hidden, source, last_synced_at)
      VALUES (@gh_id, @name, @full_name, @description, @html_url, @homepage, @language, @topics_json, @stars, @forks,
        @is_fork, @archived, @pushed_at, 0, 0, 'api', datetime('now'))`).run(vals);
    return { id: info.lastInsertRowid, isNew: true };
  }

  async function syncLanguages(repoName, id) {
    const url = `${config.github.apiBase}/repos/${encodeURIComponent(config.github.username)}/${encodeURIComponent(repoName)}/languages`;
    const r = await request(url, `github.etag.lang.${repoName}`);
    if (r.notModified) return;
    db.prepare('UPDATE github_repos SET languages_json = ? WHERE id = ?').run(JSON.stringify(r.body || {}), id);
  }

  let running = null;
  async function sync({ force = false } = {}) {
    if (running) return running;
    running = (async () => {
      const reset = Number(setting.get('github.rate_reset') || 0);
      const remaining = Number(setting.get('github.rate_remaining') ?? 1);
      if (!force && remaining === 0 && reset * 1000 > Date.now()) {
        return { ok: false, skipped: true, reason: `Rate limited until ${new Date(reset * 1000).toISOString()}` };
      }
      const owner = encodeURIComponent(config.github.username);
      let url = `${config.github.apiBase}/users/${owner}/repos?type=owner&sort=updated&per_page=100`;
      let page = 0; const discovered = []; let seen = 0; let notModified = false;
      try {
        while (url && page < 10) {
          const r = await request(url, page === 0 ? 'github.etag.repos' : null);
          if (r.notModified) { notModified = true; break; }
          for (const repo of r.body) {
            if (repo.private) continue; // public only, by design
            if (repo.owner && repo.owner.login && repo.owner.login.toLowerCase() !== config.github.username.toLowerCase()) continue;
            seen++;
            const { id, isNew } = upsertRepo(repo);
            if (isNew) discovered.push(repo.name);
            if (!repo.fork) { try { await syncLanguages(repo.name, id); } catch (_) { /* non-fatal */ } }
          }
          url = nextLink(r.link);
          page++;
        }
        setting.set('github.last_sync', new Date().toISOString());
        setting.set('github.last_error', '');
        return { ok: true, seen, discovered, notModified };
      } catch (err) {
        setting.set('github.last_error', `${new Date().toISOString()}: ${err.message}`);
        return { ok: false, error: err.message, rateLimited: !!err.rateLimited };
      }
    })();
    try { return await running; } finally { running = null; }
  }

  function status() {
    return {
      lastSync: setting.get('github.last_sync') || null,
      lastError: setting.get('github.last_error') || null,
      rateRemaining: setting.get('github.rate_remaining') || null,
      rateReset: setting.get('github.rate_reset') ? new Date(Number(setting.get('github.rate_reset')) * 1000).toISOString() : null,
    };
  }

  function featured() {
    return db.prepare(`SELECT * FROM github_repos WHERE featured = 1 AND hidden = 0 ORDER BY sort_order, pushed_at DESC`).all()
      .map(r => ({ ...r, languages: r.languages_json ? JSON.parse(r.languages_json) : null }));
  }

  return { sync, status, featured };
}

module.exports = { createGithubService };
