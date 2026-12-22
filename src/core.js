// Yardstick: the Jira connection, syncing issues, the roll-ups, writing totals back onto
// epics if you want them in Jira itself, shared release links, and the dashboard's routes
// (shared by the server and the in-browser demo).
import { newSecret, sealer } from './crypto.js';
import { InputError } from './store.js';
import * as jira from './jira.js';
import { normalize, rollups } from './rollup.js';

const clean = (s, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export class Yardstick {
  constructor({ store, fetch: f = globalThis.fetch, now = () => Date.now(), log = () => {}, publicUrl = '' }) {
    Object.assign(this, { store, fetch: f, now, logger: log, publicUrl: publicUrl.replace(/\/$/, '') });
    this.syncing = null;
  }
  static async create(opts) { const y = new Yardstick(opts); y.box = await sealer(opts.secret); return y; }
  get settings() { return this.store.settings; }
  log(level, text) { this.store.log(level, text); this.logger(level, text); }

  async api() {
    const j = this.store.data.jira;
    if (!j) throw new InputError('Connect Jira first.', 409);
    const { token } = await this.box.open(j.sealed);
    return jira.client({ site: j.site, email: j.email, token, fetch: this.fetch });
  }

  /** Checks the email and token, finds the estimate fields and lists the projects. */
  async connect({ site, email, token }) {
    try { site = jira.cleanSite(site); } catch (e) { throw new InputError(e.message); }
    email = clean(email);
    token = String(token ?? '').trim();
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new InputError('Write the email address of the Atlassian account the token belongs to.');
    if (token.length < 16) throw new InputError('Paste an API token from id.atlassian.com, under Security, then API tokens.');
    const c = jira.client({ site, email, token, fetch: this.fetch });
    const me = await c.myself().catch((e) => { throw new InputError(e.message, e.status === 401 ? 401 : 502); });
    const fields = jira.findFields(await c.fields());
    const projects = await c.projects();
    this.store.data.jira = { site, email, name: me.displayName ?? email, sealed: await this.box.seal({ token }), fields, projects, connectedAt: this.store.iso() };
    if (!this.settings.projects.length) this.settings.projects = projects.slice(0, 5).map((p) => p.key);
    if (!fields.points && this.settings.unit === 'points') this.settings.unit = 'hours';
    this.store.save();
    this.log('ok', `connected to ${site} as ${me.displayName ?? email}${fields.points ? `; estimates in "${fields.points.name}"` : '; no story point field found, so hours'}`);
    return this.store.data.jira;
  }
  disconnect() { this.store.data.jira = null; this.store.data.snapshot = null; this.store.save(); this.log('ok', 'disconnected from Jira'); }

  saveSettings(b) {
    const s = this.settings, j = this.store.data.jira;
    if (b.unit !== undefined) {
      if (!['points', 'hours'].includes(b.unit)) throw new InputError('Pick story points or hours.');
      if (b.unit === 'points' && j && !j.fields.points) throw new InputError('This Jira site has no story point field Yardstick can find.');
      s.unit = b.unit;
    }
    if (b.projects !== undefined) {
      const keys = (Array.isArray(b.projects) ? b.projects : String(b.projects).split(/[\s,]+/)).map((k) => String(k).trim().toUpperCase()).filter(Boolean);
      if (!keys.length) throw new InputError('Pick at least one project.');
      if (keys.length > 20) throw new InputError('Pick 20 projects at most.');
      const known = new Set((j?.projects ?? []).map((p) => p.key));
      const bad = keys.find((k) => j && !known.has(k));
      if (bad) throw new InputError(`This Jira account can't see a project with the key ${bad}.`);
      s.projects = [...new Set(keys)];
    }
    if (b.every !== undefined) { const n = Number(b.every); if (!(n >= 5 && n <= 1440)) throw new InputError('Sync every 5 minutes at least, and once a day at most.'); s.every = n; }
    if (b.writeBack !== undefined) {
      const ids = new Set((j?.fields.numbers ?? []).map((f) => f.id));
      const pick = (v) => { if (!v) return null; if (!ids.has(v)) throw new InputError('Pick a number field from your Jira site.'); return v; };
      s.writeBack = { left: pick(b.writeBack.left), done: pick(b.writeBack.done) };
      if (s.writeBack.left && s.writeBack.left === s.writeBack.done) throw new InputError('Pick two different fields.');
    }
    this.store.save();
  }

  /** Reads the projects' issues and releases, and works out every roll-up. */
  async sync({ by = 'you' } = {}) {
    if (this.syncing) return this.syncing;
    this.syncing = (async () => {
      const c = await this.api();
      const j = this.store.data.jira, s = this.settings;
      try {
        j.fields = jira.findFields(await c.fields());
        const keys = s.projects.length ? s.projects : j.projects.slice(0, 5).map((p) => p.key);
        const versions = (await Promise.all(keys.map(async (k) => (await c.versions(k)).map((v) => ({ ...v, projectKey: k }))))).flat();
        const fields = ['summary', 'status', 'issuetype', 'parent', 'fixVersions', 'resolutiondate', 'timeoriginalestimate', 'timespent', 'project', j.fields.points?.id, j.fields.sprint?.id].filter(Boolean);
        const jql = `project in (${keys.map((k) => `"${k}"`).join(', ')}) AND (resolution is EMPTY OR resolved >= -180d OR issuetype in (Epic)) ORDER BY key ASC`;
        const raw = await c.search(jql, fields);
        const issues = raw.map((r) => normalize(r, { points: j.fields.points?.id, sprint: j.fields.sprint?.id }));
        const roll = rollups(issues, versions, { unit: s.unit, now: this.now() });
        this.store.data.snapshot = { at: this.store.iso(), by, projects: keys, issues: issues.map((i) => ({ key: i.key, summary: i.summary, status: i.status, cat: i.cat, level: i.level, points: i.points, hours: i.hours, epic: i.epic })), roll, truncated: raw.length >= 5000 };
        this.store.save();
        this.log('ok', `synced ${issues.length} issues and ${versions.length} releases from ${keys.join(', ')}`);
        if (s.writeBack.left || s.writeBack.done) await this.writeBack(c, roll, issues);
        return this.store.data.snapshot;
      } catch (e) { this.log('error', `couldn't sync: ${e.message}`); throw new InputError(e.message, e.status === 401 ? 401 : 502); }
    })().finally(() => { this.syncing = null; });
    return this.syncing;
  }

  /** Puts each epic's totals into the number fields you picked, so they show in Jira too. */
  async writeBack(c, roll, issues) {
    const wb = this.settings.writeBack;
    const last = this.store.data.written ?? {};
    let n = 0, failed = 0;
    for (const e of roll.epics) {
      const want = {};
      if (wb.left) want[wb.left] = e.left;
      if (wb.done) want[wb.done] = e.done;
      const sig = JSON.stringify(want);
      if (last[e.key] === sig) continue;
      try { await c.setFields(e.key, want); last[e.key] = sig; n++; } catch (err) { failed++; if (failed === 1) this.log('error', `couldn't write totals on ${e.key}: ${err.message}`); }
    }
    this.store.data.written = last;
    this.store.save();
    if (n) this.log('ok', `wrote totals on ${n} epics in Jira`);
  }

  /** A read-only link to one release, for people without Jira. */
  share(releaseId) {
    const r = this.store.data.snapshot?.roll.releases.find((x) => x.id === String(releaseId));
    if (!r) throw new InputError('Sync first, then share a release.', 404);
    let sh = this.store.data.shares.find((x) => x.release === r.id);
    if (!sh) { sh = { key: newSecret(24), release: r.id, name: r.name, createdAt: this.store.iso() }; this.store.data.shares.push(sh); this.store.save(); this.log('ok', `made a shared link for ${r.name}`); }
    return { ...sh, link: `${this.publicUrl}/s/${sh.key}` };
  }
  unshare(releaseId) { const before = this.store.data.shares.length; this.store.data.shares = this.store.data.shares.filter((x) => x.release !== String(releaseId)); this.store.save(); if (before !== this.store.data.shares.length) this.log('ok', 'turned off a shared link'); }
  shared(key) {
    const sh = this.store.data.shares.find((x) => x.key === key);
    const r = sh && this.store.data.snapshot?.roll.releases.find((x) => x.id === sh.release);
    return r ? { release: r, unit: this.store.data.snapshot.roll.unit, at: this.store.data.snapshot.at } : null;
  }

  async tick() {
    if (!this.store.data.jira) return false;
    const at = this.store.data.snapshot ? Date.parse(this.store.data.snapshot.at) : 0;
    if (this.now() - at < this.settings.every * 60e3) return false;
    try { await this.sync({ by: 'schedule' }); return true; } catch { return false; }
  }

  state() {
    const j = this.store.data.jira;
    return {
      settings: this.settings, publicUrl: this.publicUrl || null,
      jira: j ? { site: j.site, email: j.email, name: j.name, fields: j.fields, projects: j.projects, connectedAt: j.connectedAt } : null,
      snapshot: this.store.data.snapshot,
      shares: this.store.data.shares.map((s) => ({ release: s.release, name: s.name, link: `${this.publicUrl}/s/${s.key}`, createdAt: s.createdAt })),
      logs: this.store.data.logs.slice(0, 150),
    };
  }
}

/** The dashboard's routes. Returns { status, data } or null. */
export async function dashboard(y, method, path, body = {}) {
  let m;
  const ok = (data, status = 200) => ({ status, data });
  const st = (extra = {}) => ok({ ...y.state(), ...extra });
  try {
    if (path === '/api/state' && method === 'GET') return st();
    if (path === '/api/jira' && method === 'POST') { await y.connect(body); await y.sync(); return st({ message: 'Connected. Here are your totals.' }); }
    if (path === '/api/jira' && method === 'DELETE') { y.disconnect(); return st({ message: 'Disconnected.' }); }
    if (path === '/api/settings' && method === 'POST') { y.saveSettings(body); if (y.store.data.jira) await y.sync(); return st({ message: 'Saved.' }); }
    if (path === '/api/sync' && method === 'POST') { const s = await y.sync(); return st({ message: `Up to date: ${s.issues.length} issues.` }); }
    if ((m = path.match(/^\/api\/releases\/(\d+)\/share$/))) {
      if (method === 'POST') { const s = y.share(m[1]); return st({ share: s.link, message: 'Anyone with the link can see this release\'s totals, read-only.' }); }
      if (method === 'DELETE') { y.unshare(m[1]); return st({ message: 'The link is off.' }); }
    }
    return null;
  } catch (e) {
    // A 401 from Jira isn't a sign-in problem with Yardstick's own dashboard.
    if (e instanceof InputError) return { status: e.status === 401 ? 400 : e.status ?? 400, data: { error: e.message } };
    throw e;
  }
}
