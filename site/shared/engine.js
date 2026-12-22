// Made from src/ by scripts/build.mjs. Don't edit this copy; run "npm run build".
(function () {
'use strict';
var mods = {};
mods["crypto"] = (function () {
// Random ids, hashes, and sealing the Meta access tokens, with WebCrypto, so the same
// code runs in Node and in the browser demo.
const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

const ABC = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** A random id such as acc_k3j9x2m1q8w4. */
function newId(prefix, n = 12) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  return prefix + Array.from(a, (b) => ABC[b % 36]).join('');
}
/** A long random secret, as URL-safe base64. */
function newSecret(n = 32) {
  const a = new Uint8Array(n);
  globalThis.crypto.getRandomValues(a);
  let s = '';
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(text) { return hex(await subtle().digest('SHA-256', enc.encode(String(text)))); }

async function hmacHex(secret, text) {
  const key = await subtle().importKey('raw', enc.encode(String(secret)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await subtle().sign('HMAC', key, enc.encode(String(text))));
}

const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Seals and opens account secrets (the Jira API token) with AES-256-GCM. */
async function sealer(secret) {
  const raw = await subtle().digest('SHA-256', enc.encode(`yardstick-tokens:${secret}`));
  const key = await subtle().importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    async seal(obj) {
      const iv = new Uint8Array(12);
      globalThis.crypto.getRandomValues(iv);
      const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
      return `v1.${b64(iv)}.${b64(new Uint8Array(ct))}`;
    },
    async open(sealed) {
      const [v, iv, ct] = String(sealed ?? '').split('.');
      if (v !== 'v1') throw new Error('This token is in a format Yardstick doesn\'t know.');
      try {
        const pt = await subtle().decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(ct));
        return JSON.parse(new TextDecoder().decode(pt));
      } catch { throw new Error('Yardstick couldn\'t open a saved token. Was YARDSTICK_SECRET changed?'); }
    },
  };
}

return { newId, newSecret, sha256Hex, hmacHex, sealer };
})();
mods["http"] = (function () {
// JSON over HTTP for the ad and analytics platforms: waits and tries again when a platform
// says to slow down, and turns errors into plain words.

class SourceError extends Error {
  constructor(message, { status = 502, code = 'SOURCE', retryable = false } = {}) { super(message); this.status = status; this.code = code; this.retryable = retryable; }
}

async function request(f, url, { method = 'GET', headers = {}, body, label = 'The platform', tries = 3, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), explain = () => '' } = {}) {
  for (let i = 0; ; i++) {
    let res;
    try { res = await f(url, { method, headers, body }); } catch (e) {
      if (i < tries - 1) { await sleep(1000 * (i + 1)); continue; }
      throw new SourceError(`Couldn't reach ${label}: ${e.message}`, { code: 'NETWORK', retryable: true });
    }
    if ((res.status === 429 || res.status === 503) && i < tries - 1) {
      await sleep(Math.min(Number(res.headers.get('retry-after')) || 2 ** i * 2, 60) * 1000);
      continue;
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (res.ok) return data;
    const err = Array.isArray(data) ? data[0]?.error : data?.error;
    const msg = (typeof err === 'string' ? err : err?.message) ?? data?.error_description ?? '';
    const own = explain(res.status, data, msg);
    if (own) throw new SourceError(own, { status: res.status === 401 ? 401 : 502, code: res.status === 401 ? 'AUTH' : 'SOURCE' });
    if (res.status === 401) throw new SourceError(`${label} didn't accept the sign-in. Connect it again under Connections.`, { status: 401, code: 'AUTH' });
    throw new SourceError(`${label} said: ${res.status}${msg ? ` ${msg}` : ''}`, { retryable: res.status >= 500 });
  }
}

return { SourceError, request };
})();
mods["store"] = (function () {
// The Jira connection, settings, the latest snapshot, shared links and logs, kept in one
// JSON file (or in memory, for the demo).
class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const DEFAULT_SETTINGS = { unit: 'points', projects: [], every: 15, writeBack: { left: null, done: null } };

class Store {
  constructor({ now = () => Date.now(), persist = null } = {}) {
    this.now = now;
    this.persist = persist;
    const saved = persist?.load() ?? null;
    this.data = { version: 1, settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), jira: null, snapshot: null, shares: [], logs: [], ...(saved ?? {}) };
    this.data.settings = { ...JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), ...this.data.settings };
  }
  save() { this.persist?.save(this.data); }
  iso() { return new Date(this.now()).toISOString(); }
  get settings() { return this.data.settings; }
  log(level, text) {
    this.data.logs.unshift({ at: this.iso(), level, text: String(text).slice(0, 500) });
    if (this.data.logs.length > 300) this.data.logs.length = 300;
    this.save();
  }
}

/** Keeps the store in yardstick.json in a folder. Writes are gathered for a second. */
async function fileStore(dir, opts = {}) {
  const fs = await import('node:fs');
  const path = await import('node:path');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'yardstick.json');
  let timer = null, latest = null;
  const flush = () => { if (!latest) return; const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(latest), { mode: 0o600 }); fs.renameSync(tmp, file); latest = null; clearTimeout(timer); timer = null; };
  const store = new Store({ ...opts, persist: {
    load: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    save: (d) => { latest = d; if (!timer) { timer = setTimeout(flush, 1000); timer.unref?.(); } },
  } });
  store.flush = flush;
  return store;
}

return { InputError, DEFAULT_SETTINGS, Store, fileStore };
})();
mods["jira"] = (function () {
// Jira Cloud's REST API: finds your estimate fields, and reads issues, releases and sprints.
// Yardstick signs in with an Atlassian account's email and an API token, so it sees what
// that account sees.
const { request, SourceError } = mods["http"];

const label = 'Jira';

function cleanSite(s) {
  let u;
  try { u = new URL(/^https?:\/\//.test(String(s ?? '').trim()) ? String(s).trim() : `https://${String(s ?? '').trim()}`); } catch { throw new Error('Write your Jira address, such as yourteam.atlassian.net.'); }
  if (!/\.(atlassian\.net|jira\.com|jira-dev\.com)$/i.test(u.hostname)) throw new Error('Yardstick works with Jira Cloud, at an address like yourteam.atlassian.net.');
  return `https://${u.hostname.toLowerCase()}`;
}

const explain = (status, data) => {
  const msgs = [...(data?.errorMessages ?? []), ...Object.values(data?.errors ?? {})];
  if (status === 401) return 'Jira didn\'t accept the email and API token. Make a new token at id.atlassian.com, under Security, then API tokens.';
  if (status === 403) return `Jira says this account isn't allowed to do that${msgs[0] ? `: ${msgs[0]}` : ''}.`;
  if (status === 400 && msgs.length) return `Jira said: ${msgs.join(' ')}`;
  return '';
};

function client({ site, email, token, fetch: f }) {
  const auth = `Basic ${btoa(`${email}:${token}`)}`;
  const call = (method, path, body) => request(f, `${site}${path}`, { method, headers: { Authorization: auth, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, label, explain });
  return {
    myself: () => call('GET', '/rest/api/3/myself'),
    fields: () => call('GET', '/rest/api/3/field'),
    async projects() {
      const out = [];
      for (let at = 0, page = 0; page < 20; page++) { const d = await call('GET', `/rest/api/3/project/search?startAt=${at}&maxResults=50`); out.push(...(d.values ?? [])); if (d.isLast !== false || !(d.values ?? []).length) break; at += d.values.length; }
      return out.map((p) => ({ id: p.id, key: p.key, name: p.name }));
    },
    versions: (key) => call('GET', `/rest/api/3/project/${encodeURIComponent(key)}/versions`),
    /** Every issue that matches, through the enhanced search. */
    async search(jql, fields, max = 5000) {
      const out = [];
      let next;
      for (let page = 0; page < 100 && out.length < max; page++) {
        const d = await call('POST', '/rest/api/3/search/jql', { jql, fields, maxResults: 100, ...(next ? { nextPageToken: next } : {}) });
        out.push(...(d.issues ?? []));
        next = d.nextPageToken;
        if (!next || d.isLast) break;
      }
      return out;
    },
    setFields: (key, fields) => call('PUT', `/rest/api/3/issue/${encodeURIComponent(key)}?notifyUsers=false`, { fields }),
  };
}

/** Finds the story point, sprint and number fields among a site's fields. */
function findFields(all) {
  const byName = (names) => all.find((f) => names.includes(String(f.name).toLowerCase()) && f.schema?.type === 'number');
  const points = byName(['story point estimate', 'story points', 'story point']) ?? all.find((f) => f.schema?.custom === 'com.pyxis.greenhopper.jira:jsw-story-points');
  const sprint = all.find((f) => f.schema?.custom === 'com.pyxis.greenhopper.jira:gh-sprint');
  const numbers = all.filter((f) => f.custom && f.schema?.type === 'number' && f.id !== points?.id).map((f) => ({ id: f.id, name: f.name }));
  return { points: points ? { id: points.id, name: points.name } : null, sprint: sprint ? { id: sprint.id, name: sprint.name } : null, numbers };
}

return { label, cleanSite, client, findFields };
})();
mods["rollup"] = (function () {
// Adding up estimates: on epics, releases, sprints and board columns, by estimate as well as
// by ticket count, and whether a release is on track for its date.
//
// Only standard issues (stories, tasks, bugs) are added up. Epics are the totals of their
// issues, and sub-tasks are left out, so nothing is counted twice.

const CAT = { new: 'todo', indeterminate: 'doing', done: 'done' };
const DAY = 86400e3;

/** Turns a Jira issue into the few things Yardstick needs. */
function normalize(raw, f) {
  const x = raw.fields ?? {};
  const level = x.issuetype?.hierarchyLevel ?? (x.issuetype?.subtask ? -1 : /^epic$/i.test(x.issuetype?.name ?? '') ? 1 : 0);
  const parentLevel = x.parent?.fields?.issuetype?.hierarchyLevel ?? (/^epic$/i.test(x.parent?.fields?.issuetype?.name ?? '') ? 1 : 0);
  return {
    key: raw.key, summary: x.summary ?? '', type: x.issuetype?.name ?? '', level,
    status: x.status?.name ?? '', cat: CAT[x.status?.statusCategory?.key] ?? 'todo',
    points: f.points && typeof x[f.points] === 'number' ? x[f.points] : null,
    hours: typeof x.timeoriginalestimate === 'number' ? x.timeoriginalestimate / 3600 : null,
    spent: typeof x.timespent === 'number' ? x.timespent / 3600 : 0,
    epic: x.parent && parentLevel === 1 ? x.parent.key : null,
    versions: (x.fixVersions ?? []).map((v) => String(v.id)),
    sprints: (f.sprint && Array.isArray(x[f.sprint]) ? x[f.sprint] : []).map((s) => ({ id: String(s.id), name: s.name, state: s.state, startDate: s.startDate ?? null, endDate: s.endDate ?? null })),
    resolved: x.resolutiondate ? Date.parse(x.resolutiondate) : null,
    project: x.project?.key ?? raw.key.split('-')[0],
  };
}

const est = (i, unit) => (unit === 'hours' ? i.hours : i.points);

/** Adds up a list of issues. */
function sum(issues, unit = 'points') {
  const t = { total: 0, done: 0, doing: 0, todo: 0, count: 0, countDone: 0, unestimated: 0, spent: 0 };
  for (const i of issues.filter((x) => x.level === 0)) {
    const e = est(i, unit);
    t.count++; if (i.cat === 'done') t.countDone++;
    t.spent += i.spent;
    if (e === null || e === undefined) { t.unestimated++; continue; }
    t.total += e; t[i.cat] += e;
  }
  for (const k of ['total', 'done', 'doing', 'todo', 'spent']) t[k] = Math.round(t[k] * 10) / 10;
  t.left = Math.round((t.total - t.done) * 10) / 10;
  t.pct = t.total > 0 ? t.done / t.total : null;
  t.pctCount = t.count > 0 ? t.countDone / t.count : null;
  return t;
}

/** How fast estimates get done: per day, over the last 14 days. */
function pace(issues, unit, now) {
  const recent = issues.filter((i) => i.level === 0 && i.cat === 'done' && i.resolved && i.resolved > now - 14 * DAY);
  return recent.reduce((s, i) => s + (est(i, unit) ?? 0), 0) / 14;
}

/**
 * Whether a release (or sprint) is on track. Compares done-so-far with where it should be
 * by today, going in a straight line from its start to its date.
 */
function track(t, { start, end, released = false }, perDay, now) {
  if (released) return { state: 'released' };
  if (!end) return { state: 'no_date', finish: perDay > 0 && t.left > 0 ? now + (t.left / perDay) * DAY : null };
  const s = start ?? null;
  if (s && now < s) return { state: 'not_started', needed: 0, finish: null };
  const expected = s && end > s ? Math.min(1, Math.max(0, (now - s) / (end - s))) : null;
  const needed = expected === null ? null : Math.round(expected * t.total * 10) / 10;
  const finish = t.left <= 0 ? now : perDay > 0 ? now + (t.left / perDay) * DAY : null;
  let state;
  if (t.total === 0) state = 'empty';
  else if (t.left <= 0) state = 'done';
  else if (now > end) state = 'late';
  else if (finish !== null) state = finish <= end ? 'on_track' : finish <= end + 7 * DAY ? 'at_risk' : 'behind';
  else if (needed !== null) state = t.done >= needed - t.total * 0.1 ? 'on_track' : 'behind';
  else state = 'unknown';
  return { state, needed, finish };
}

const date = (s) => (s ? Date.parse(`${s}T23:59:59Z`) : null);

/** Every roll-up the dashboard shows, from issues and releases. */
function rollups(issues, versions, { unit = 'points', now = Date.now() } = {}) {
  const perDay = pace(issues, unit, now);
  const epics = issues.filter((i) => i.level === 1).map((e) => {
    const kids = issues.filter((i) => i.epic === e.key);
    return { key: e.key, summary: e.summary, status: e.status, cat: e.cat, ...sum(kids, unit), issues: kids.map((k) => k.key) };
  }).sort((a, b) => b.left - a.left);
  const releases = versions.filter((v) => !v.archived).map((v) => {
    const its = issues.filter((i) => i.versions.includes(String(v.id)));
    const t = sum(its, unit);
    const epicKeys = [...new Set(its.map((i) => i.epic).filter(Boolean))];
    const vPace = pace(its, unit, now);
    return { id: String(v.id), name: v.name, project: v.projectKey ?? null, releaseDate: v.releaseDate ?? null, startDate: v.startDate ?? null, released: Boolean(v.released), ...t, track: track(t, { start: date(v.startDate), end: date(v.releaseDate), released: v.released }, vPace || perDay, now), epics: epicKeys.map((k) => ({ key: k, summary: issues.find((i) => i.key === k)?.summary ?? k, ...sum(its.filter((i) => i.epic === k), unit) })) };
  }).sort((a, b) => (a.released - b.released) || String(a.releaseDate ?? '9').localeCompare(String(b.releaseDate ?? '9')));
  const sprintMap = new Map();
  for (const i of issues) for (const s of i.sprints) if (!sprintMap.has(s.id)) sprintMap.set(s.id, s);
  const sprints = [...sprintMap.values()].filter((s) => s.state !== 'closed').map((s) => {
    const its = issues.filter((i) => i.sprints.some((x) => x.id === s.id));
    const t = sum(its, unit);
    return { id: s.id, name: s.name, state: s.state, startDate: s.startDate, endDate: s.endDate, ...t, track: s.state === 'active' ? track(t, { start: Date.parse(s.startDate), end: Date.parse(s.endDate) }, 0, now) : null };
  });
  const columns = new Map();
  for (const i of issues.filter((x) => x.level === 0)) {
    if (!columns.has(i.status)) columns.set(i.status, { status: i.status, cat: i.cat, issues: [] });
    columns.get(i.status).issues.push(i);
  }
  const order = { todo: 0, doing: 1, done: 2 };
  const board = [...columns.values()].sort((a, b) => order[a.cat] - order[b.cat]).map((c) => ({ status: c.status, cat: c.cat, ...sum(c.issues, unit), top: c.issues.filter((i) => est(i, unit) !== null).sort((a, b) => est(b, unit) - est(a, unit)).slice(0, 5).map((i) => ({ key: i.key, est: est(i, unit) })) }));
  return { unit, perDay: Math.round(perDay * 10) / 10, total: sum(issues, unit), epics, releases, sprints, board };
}

return { normalize, sum, pace, track, rollups };
})();
mods["page"] = (function () {
// The read-only page for a shared release: its totals and epics, for people without Jira.
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const STATE = { on_track: 'On track', at_risk: 'At risk', behind: 'Behind', late: 'Past its date', done: 'Done', released: 'Released', not_started: 'Not started', no_date: 'No date set', empty: 'Nothing estimated yet', unknown: 'Not enough to tell' };
const fmtDate = (s) => (s ? new Date(`${s}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');
const n = (v) => (Math.round(v * 10) / 10).toLocaleString('en-US');

function releaseHtml(r, unit) {
  const u = unit === 'hours' ? 'hours' : 'points';
  const pct = r.total ? Math.round((r.done / r.total) * 100) : 0;
  const need = r.track?.needed && r.total ? Math.min(100, (r.track.needed / r.total) * 100) : null;
  const finish = r.track?.finish ? new Date(r.track.finish).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : null;
  return `<section class="rel">
<div class="rel-head"><div><h1>${esc(r.name)}</h1><p class="sub">${r.releaseDate ? `Target ${esc(fmtDate(r.releaseDate))}` : 'No target date'}</p></div><span class="state ${esc(r.track?.state ?? '')}">${esc(STATE[r.track?.state] ?? '')}</span></div>
<p class="big"><b>${pct}%</b> <span>${n(r.done)} of ${n(r.total)} ${u} done</span></p>
<div class="bar" role="img" aria-label="${pct}% done"><span class="fill w${Math.round(pct / 2) * 2}"></span>${need !== null ? `<span class="mark l${Math.round(need / 2) * 2}" title="Where it should be by today"></span>` : ''}</div>
<p class="sub">${need !== null ? `Should be about ${n(r.track.needed)} ${u} by today. ` : ''}${finish && r.track.state !== 'done' ? `At the recent pace, done around ${esc(finish)}.` : ''}</p>
<ul class="split"><li><b>${n(r.done)}</b> done</li><li><b>${n(r.doing)}</b> in progress</li><li><b>${n(r.todo)}</b> to do</li>${r.unestimated ? `<li><b>${r.unestimated}</b> not estimated</li>` : ''}</ul>
${r.epics.length ? `<h2>Epics</h2><ul class="epics">${r.epics.map((e) => `<li><span class="name">${esc(e.summary)}</span><span class="nums">${n(e.done)} / ${n(e.total)}</span><span class="bar thin"><span class="fill w${Math.round((e.total ? e.done / e.total : 0) * 50) * 2}"></span></span></li>`).join('')}</ul>` : ''}
</section>`;
}

function sharedPage(sh, now = Date.now()) {
  const body = sh ? `${releaseHtml(sh.release, sh.unit)}<p class="foot">Totals from Jira, as of ${esc(new Date(sh.at).toUTCString().replace(' GMT', ' UTC'))}. Shared with Yardstick.</p>` : '<section class="rel"><h1>This link isn\'t on</h1><p>The link may be wrong, or whoever shared it turned it off.</p></section>';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${sh ? esc(sh.release.name) : 'Not found'}: Yardstick</title><link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/share.css"></head><body class="shared"><main>${body}</main></body></html>`;
}

return { STATE, releaseHtml, sharedPage };
})();
mods["core"] = (function () {
// Yardstick: the Jira connection, syncing issues, the roll-ups, writing totals back onto
// epics if you want them in Jira itself, shared release links, and the dashboard's routes
// (shared by the server and the in-browser demo).
const { newSecret, sealer } = mods["crypto"];
const { InputError } = mods["store"];
const jira = mods["jira"];
const { normalize, rollups } = mods["rollup"];

const clean = (s, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

class Yardstick {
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
async function dashboard(y, method, path, body = {}) {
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

return { Yardstick, dashboard };
})();
mods["sim"] = (function () {
// A pretend Jira Cloud site, for the demo and the tests. It answers the same requests as
// Jira's REST API, with a made-up shop team's project. Dates are set around today.

const DAY = 86400e3;
const iso = (t) => new Date(t).toISOString().replace('Z', '+0000');
const ymd = (t) => new Date(t).toISOString().slice(0, 10);

/** The made-up project. [key, summary, points, status, epic, version, sprint, resolved days ago] */
function world(now = Date.now()) {
  const E = (key, summary, version) => ({ key, summary, type: 'Epic', level: 1, status: 'In Progress', points: null, epic: null, version });
  const I = (key, summary, points, status, epic, version, sprint, ago) => ({ key, summary, type: /bug/i.test(summary) ? 'Bug' : 'Story', level: 0, status, points, epic, version, sprint, ago });
  const issues = [
    E('SHOP-200', 'Checkout redesign', 'v42'), E('SHOP-110', 'Saved payment methods', 'v42'), E('SHOP-60', 'Order history export', 'v42'), E('SHOP-300', 'Gift cards', 'v43'),
    I('SHOP-201', 'One-page checkout layout', 5, 'Done', 'SHOP-200', 'v42', null, 9), I('SHOP-203', 'Address autocomplete', 8, 'Done', 'SHOP-200', 'v42', null, 6),
    I('SHOP-205', 'Shipping options step', 3, 'Done', 'SHOP-200', 'v42', 's31', 18), I('SHOP-206', 'Payment step rebuild', 13, 'Done', 'SHOP-200', 'v42', null, 4),
    I('SHOP-214', 'Order summary sidebar', 5, 'Done', 'SHOP-200', 'v42', 's31', 2), I('SHOP-202', 'Guest checkout', 8, 'In Progress', 'SHOP-200', 'v42', null),
    I('SHOP-211', 'Promo code field', 3, 'To Do', 'SHOP-200', 'v42', 's31'), I('SHOP-212', 'Checkout error states', 3, 'To Do', 'SHOP-200', 'v42', null),
    I('SHOP-215', 'Bug: total flickers on mobile', null, 'To Do', 'SHOP-200', 'v42', null),
    I('SHOP-111', 'Card vault integration', 5, 'Done', 'SHOP-110', 'v42', null, 22), I('SHOP-112', 'Save card at checkout', 8, 'Done', 'SHOP-110', 'v42', null, 20),
    I('SHOP-113', 'Manage cards page', 5, 'Done', 'SHOP-110', 'v42', null, 5), I('SHOP-115', 'Default card setting', 8, 'In Review', 'SHOP-110', 'v42', null),
    I('SHOP-118', 'Expired card reminders', 8, 'To Do', 'SHOP-110', 'v42', 's32'), I('SHOP-121', 'Wallet payments', 13, 'To Do', 'SHOP-110', 'v42', 's32'),
    I('SHOP-122', 'Card removal audit log', 5, 'To Do', 'SHOP-110', 'v42', null),
    I('SHOP-70', 'Export orders to CSV', 8, 'Done', 'SHOP-60', 'v42', null, 11), I('SHOP-71', 'Date range filter', 5, 'Done', 'SHOP-60', 'v42', 's31', 3),
    I('SHOP-72', 'Export by email', 8, 'Done', 'SHOP-60', 'v42', 's31', 1), I('SHOP-73', 'Export history list', 5, 'Done', 'SHOP-60', 'v42', null, 24),
    I('SHOP-77', 'Large export queue', 6, 'In Progress', 'SHOP-60', 'v42', 's31'), I('SHOP-79', 'Export copy review', 2, 'To Do', 'SHOP-60', 'v42', null),
    I('SHOP-301', 'Gift card balance page', 3, 'Done', 'SHOP-300', 'v43', null, 7), I('SHOP-302', 'Gift card email design', 3, 'Done', 'SHOP-300', 'v43', null, 8),
    ...[['Buy a gift card', 13], ['Redeem at checkout', 13], ['Gift card fraud checks', 8], ['Partial redemption', 8], ['Gift card admin', 8], ['Bulk gift cards', 13], ['Gift card reports', 8], ['Gift card expiry', 8], ['Gift card terms page', 5], ['Gift card receipts', 3], ['Gift card refunds', 3]].map(([s, p], n) => I(`SHOP-${303 + n}`, s, p, 'To Do', 'SHOP-300', 'v43', null)),
  ];
  const versions = [
    { id: '10042', name: 'Release 4.2', key: 'v42', startDate: ymd(now - 30 * DAY), releaseDate: ymd(now + 16 * DAY), released: false, archived: false },
    { id: '10043', name: 'Release 4.3', key: 'v43', startDate: ymd(now + 17 * DAY), releaseDate: ymd(now + 60 * DAY), released: false, archived: false },
    { id: '10041', name: 'Release 4.1', key: 'v41', startDate: ymd(now - 70 * DAY), releaseDate: ymd(now - 31 * DAY), released: true, archived: false },
  ];
  const sprints = {
    s31: { id: 31, name: 'Shop sprint 31', state: 'active', startDate: iso(now - 7 * DAY), endDate: iso(now + 7 * DAY) },
    s32: { id: 32, name: 'Shop sprint 32', state: 'future', startDate: null, endDate: null },
  };
  return { now, issues, versions, sprints, epicFields: {} };
}

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const DEMO = { site: 'https://northwind-shop.atlassian.net', email: 'lead@northwind.example', token: 'ATATT3xFfGF0-demo-token-1234567890' };
const CAT = { 'To Do': ['new', 'To Do'], 'In Progress': ['indeterminate', 'In Progress'], 'In Review': ['indeterminate', 'In Progress'], Done: ['done', 'Done'] };

/** A fetch that answers like Jira Cloud. puts records every field Yardstick writes. */
function jira({ w = world(), puts = [], calls = [] } = {}) {
  async function fakeFetch(url, opts = {}) {
    const u = new URL(url);
    const method = opts.method ?? 'GET';
    calls.push({ host: u.host, path: u.pathname, method });
    if (u.origin !== DEMO.site) return json({ errorMessages: ['Site not found'] }, 404);
    if (opts.headers?.Authorization !== `Basic ${btoa(`${DEMO.email}:${DEMO.token}`)}`) return json({ errorMessages: ['Client must be authenticated to access this resource.'] }, 401);
    const p = u.pathname;
    if (p === '/rest/api/3/myself') return json({ accountId: '5b10a2844c20165700ede21g', displayName: 'Robin Park', emailAddress: DEMO.email });
    if (p === '/rest/api/3/field') return json([
      { id: 'summary', name: 'Summary', custom: false, schema: { type: 'string' } },
      { id: 'customfield_10016', name: 'Story point estimate', custom: true, schema: { type: 'number', custom: 'com.pyxis.greenhopper.jira:jsw-story-points' } },
      { id: 'customfield_10020', name: 'Sprint', custom: true, schema: { type: 'array', custom: 'com.pyxis.greenhopper.jira:gh-sprint' } },
      { id: 'customfield_10061', name: 'Points left', custom: true, schema: { type: 'number', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:float' } },
      { id: 'customfield_10062', name: 'Points done', custom: true, schema: { type: 'number', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:float' } },
    ]);
    if (p === '/rest/api/3/project/search') return json({ startAt: 0, maxResults: 50, total: 2, isLast: true, values: [{ id: '10000', key: 'SHOP', name: 'Shop' }, { id: '10001', key: 'OPS', name: 'Operations' }] });
    if (p === '/rest/api/3/project/SHOP/versions') return json(w.versions.map(({ key, ...v }) => v));
    if (p === '/rest/api/3/project/OPS/versions') return json([]);
    if (p === '/rest/api/3/search/jql' && method === 'POST') {
      const b = JSON.parse(opts.body);
      if (!/project in \("SHOP"/.test(b.jql)) return json({ issues: [], isLast: true });
      const start = b.nextPageToken ? Number(b.nextPageToken) : 0;
      const all = w.issues.map((i) => toJira(i, w));
      const page = all.slice(start, start + Math.min(b.maxResults, 20));
      const more = start + page.length < all.length;
      return json({ issues: page, ...(more ? { nextPageToken: String(start + page.length) } : {}), isLast: !more });
    }
    const m = p.match(/^\/rest\/api\/3\/issue\/([A-Z]+-\d+)$/);
    if (m && method === 'PUT') {
      const issue = w.issues.find((i) => i.key === m[1]);
      if (!issue) return json({ errorMessages: ['Issue does not exist or you do not have permission to see it.'] }, 404);
      const b = JSON.parse(opts.body);
      w.epicFields[m[1]] = { ...(w.epicFields[m[1]] ?? {}), ...b.fields };
      puts.push({ key: m[1], fields: b.fields });
      return new Response(null, { status: 204 });
    }
    return json({ errorMessages: ['Not found'] }, 404);
  }
  fakeFetch.world = w;
  return fakeFetch;
}

function toJira(i, w) {
  const [catKey] = CAT[i.status];
  const v = w.versions.find((x) => x.key === i.version);
  const epic = i.epic ? w.issues.find((x) => x.key === i.epic) : null;
  return { id: String(10000 + Number(i.key.split('-')[1])), key: i.key, fields: {
    summary: i.summary, project: { key: 'SHOP' },
    issuetype: { name: i.type, hierarchyLevel: i.level, subtask: false },
    status: { name: i.status, statusCategory: { key: catKey } },
    parent: epic ? { key: epic.key, fields: { summary: epic.summary, issuetype: { name: 'Epic', hierarchyLevel: 1 } } } : undefined,
    fixVersions: v ? [{ id: v.id, name: v.name }] : [],
    resolutiondate: i.status === 'Done' && i.ago !== undefined ? iso(w.now - i.ago * 86400e3) : null,
    timeoriginalestimate: i.points ? i.points * 4 * 3600 : null,
    timespent: i.status === 'Done' && i.points ? i.points * 4.5 * 3600 : null,
    customfield_10016: i.points,
    customfield_10020: i.sprint ? [w.sprints[i.sprint]] : null,
  } };
}

/** Sets up the demo: connects to the pretend site and syncs. */
async function demoSetup(y) {
  await y.connect(DEMO);
  y.saveSettings({ projects: ['SHOP'] });
  await y.sync({ by: 'schedule' });
  y.share('10042');
}

return { world, DEMO, jira, demoSetup };
})();
window.YardstickEngine = mods;
})();
