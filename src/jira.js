// Jira Cloud's REST API: finds your estimate fields, and reads issues, releases and sprints.
// Yardstick signs in with an Atlassian account's email and an API token, so it sees what
// that account sees.
import { request, SourceError } from './http.js';

export const label = 'Jira';

export function cleanSite(s) {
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

export function client({ site, email, token, fetch: f }) {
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
export function findFields(all) {
  const byName = (names) => all.find((f) => names.includes(String(f.name).toLowerCase()) && f.schema?.type === 'number');
  const points = byName(['story point estimate', 'story points', 'story point']) ?? all.find((f) => f.schema?.custom === 'com.pyxis.greenhopper.jira:jsw-story-points');
  const sprint = all.find((f) => f.schema?.custom === 'com.pyxis.greenhopper.jira:gh-sprint');
  const numbers = all.filter((f) => f.custom && f.schema?.type === 'number' && f.id !== points?.id).map((f) => ({ id: f.id, name: f.name }));
  return { points: points ? { id: points.id, name: points.name } : null, sprint: sprint ? { id: sprint.id, name: sprint.name } : null, numbers };
}
