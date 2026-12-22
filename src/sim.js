// A pretend Jira Cloud site, for the demo and the tests. It answers the same requests as
// Jira's REST API, with a made-up shop team's project. Dates are set around today.

const DAY = 86400e3;
const iso = (t) => new Date(t).toISOString().replace('Z', '+0000');
const ymd = (t) => new Date(t).toISOString().slice(0, 10);

/** The made-up project. [key, summary, points, status, epic, version, sprint, resolved days ago] */
export function world(now = Date.now()) {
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
export const DEMO = { site: 'https://northwind-shop.atlassian.net', email: 'lead@northwind.example', token: 'ATATT3xFfGF0-demo-token-1234567890' };
const CAT = { 'To Do': ['new', 'To Do'], 'In Progress': ['indeterminate', 'In Progress'], 'In Review': ['indeterminate', 'In Progress'], Done: ['done', 'Done'] };

/** A fetch that answers like Jira Cloud. puts records every field Yardstick writes. */
export function jira({ w = world(), puts = [], calls = [] } = {}) {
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
export async function demoSetup(y) {
  await y.connect(DEMO);
  y.saveSettings({ projects: ['SHOP'] });
  await y.sync({ by: 'schedule' });
  y.share('10042');
}
