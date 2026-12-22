// Adding up estimates: on epics, releases, sprints and board columns, by estimate as well as
// by ticket count, and whether a release is on track for its date.
//
// Only standard issues (stories, tasks, bugs) are added up. Epics are the totals of their
// issues, and sub-tasks are left out, so nothing is counted twice.

const CAT = { new: 'todo', indeterminate: 'doing', done: 'done' };
const DAY = 86400e3;

/** Turns a Jira issue into the few things Yardstick needs. */
export function normalize(raw, f) {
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
export function sum(issues, unit = 'points') {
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
export function pace(issues, unit, now) {
  const recent = issues.filter((i) => i.level === 0 && i.cat === 'done' && i.resolved && i.resolved > now - 14 * DAY);
  return recent.reduce((s, i) => s + (est(i, unit) ?? 0), 0) / 14;
}

/**
 * Whether a release (or sprint) is on track. Compares done-so-far with where it should be
 * by today, going in a straight line from its start to its date.
 */
export function track(t, { start, end, released = false }, perDay, now) {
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
export function rollups(issues, versions, { unit = 'points', now = Date.now() } = {}) {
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
