import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sum, track, normalize, rollups } from '../src/rollup.js';
import { findFields, cleanSite } from '../src/jira.js';

const i = (key, points, cat, extra = {}) => ({ key, summary: key, level: 0, status: cat, cat, points, hours: points ? points * 4 : null, spent: 0, epic: null, versions: [], sprints: [], resolved: null, ...extra });

test('adds up by estimate and by ticket count, without counting twice', () => {
  const t = sum([i('A-1', 13, 'todo'), i('A-2', 1, 'done'), i('A-3', 1, 'done'), i('A-4', 1, 'done'), i('A-5', null, 'todo'), i('A-6', 50, 'done', { level: 1 }), i('A-7', 3, 'done', { level: -1 })]);
  assert.equal(t.total, 16);
  assert.equal(t.done, 3);
  assert.equal(t.left, 13);
  assert.equal(t.count, 5, 'epics and sub-tasks aren\'t counted');
  assert.equal(t.unestimated, 1);
  assert.equal(Math.round(t.pct * 100), 19, 'by estimate');
  assert.equal(Math.round(t.pctCount * 100), 60, 'by count, which looks better than it is');
  assert.equal(sum([i('A-1', 2, 'done')], 'hours').total, 8);
});

test('on track, at risk, behind, late, not started', () => {
  const D = 86400e3, now = 100 * D;
  const t = { total: 100, done: 50, left: 50 };
  assert.equal(track(t, { start: now - 10 * D, end: now + 10 * D }, 5, now).state, 'on_track', '50 left at 5 a day is 10 days');
  assert.equal(track(t, { start: now - 10 * D, end: now + 8 * D }, 5, now).state, 'at_risk');
  assert.equal(track(t, { start: now - 10 * D, end: now + 2 * D }, 5, now).state, 'behind');
  assert.equal(track(t, { start: now - 10 * D, end: now - D }, 5, now).state, 'late');
  assert.equal(track(t, { start: now + D, end: now + 9 * D }, 5, now).state, 'not_started');
  assert.equal(track(t, { start: now - 10 * D, end: now + 10 * D }, 0, now).state, 'on_track', 'no pace yet: compares with where it should be by today');
  assert.equal(track({ total: 100, done: 20, left: 80 }, { start: now - 10 * D, end: now + 10 * D }, 0, now).needed, 50);
  assert.equal(track(t, { released: true }, 5, now).state, 'released');
});

test('reads Jira\'s fields and issues', () => {
  const f = findFields([{ id: 'customfield_10016', name: 'Story point estimate', custom: true, schema: { type: 'number', custom: 'com.pyxis.greenhopper.jira:jsw-story-points' } }, { id: 'customfield_10020', name: 'Sprint', custom: true, schema: { type: 'array', custom: 'com.pyxis.greenhopper.jira:gh-sprint' } }, { id: 'customfield_1', name: 'Budget', custom: true, schema: { type: 'number' } }]);
  assert.deepEqual([f.points.id, f.sprint.id, f.numbers.map((n) => n.id)], ['customfield_10016', 'customfield_10020', ['customfield_1']]);
  const n = normalize({ key: 'X-2', fields: { summary: 'S', issuetype: { name: 'Story', hierarchyLevel: 0 }, status: { name: 'QA', statusCategory: { key: 'indeterminate' } }, parent: { key: 'X-1', fields: { issuetype: { name: 'Epic', hierarchyLevel: 1 } } }, customfield_10016: 5, timeoriginalestimate: 7200, fixVersions: [{ id: 7 }] } }, { points: 'customfield_10016' });
  assert.deepEqual([n.cat, n.points, n.hours, n.epic, n.versions], ['doing', 5, 2, 'X-1', ['7']]);
  assert.equal(cleanSite('northwind.atlassian.net/jira/software'), 'https://northwind.atlassian.net');
  assert.throws(() => cleanSite('jira.mycompany.com'), /Jira Cloud/);
  const r = rollups([i('X-1', null, 'doing', { level: 1 }), i('X-2', 5, 'done', { epic: 'X-1', versions: ['7'] }), i('X-3', 3, 'todo', { epic: 'X-1', versions: ['7'] })], [{ id: 7, name: 'v1', releaseDate: '2027-01-01' }], { now: Date.parse('2026-12-01') });
  assert.equal(r.epics[0].left, 3);
  assert.equal(r.releases[0].total, 8);
  assert.deepEqual(r.board.map((c) => [c.status, c.total]), [['todo', 3], ['done', 5]]);
});
