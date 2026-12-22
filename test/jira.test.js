import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demo, NOW } from './helpers.js';
import { dashboard } from '../src/core.js';
import * as sim from '../src/sim.js';

test('connects, syncs and adds up the release, epics and sprint', async () => {
  const { y, calls } = await demo();
  const s = y.state();
  assert.equal(s.jira.name, 'Robin Park');
  assert.equal(s.jira.fields.points.name, 'Story point estimate');
  const r = s.snapshot.roll.releases.find((x) => x.name === 'Release 4.2');
  assert.deepEqual([r.done, r.total, r.left, r.doing, r.todo], [78, 134, 56, 22, 34]);
  assert.equal(r.track.state, 'on_track');
  assert.deepEqual(r.epics.map((e) => [e.summary, e.done, e.total]), [['Checkout redesign', 34, 48], ['Saved payment methods', 18, 52], ['Order history export', 26, 34]]);
  assert.equal(s.snapshot.roll.releases.find((x) => x.name === 'Release 4.3').track.state, 'not_started');
  const sp = s.snapshot.roll.sprints.find((x) => x.state === 'active');
  assert.deepEqual([sp.name, sp.done, sp.total], ['Shop sprint 31', 21, 30]);
  assert.equal(s.snapshot.roll.epics.find((e) => e.key === 'SHOP-200').unestimated, 1);
  assert.equal(calls.filter((c) => c.path === '/rest/api/3/search/jql').length, 2, 'two pages of issues');
  assert.equal(JSON.stringify(s).includes(sim.DEMO.token), false, 'the token stays sealed');
});

test('hours instead of points, and only the projects picked', async () => {
  const { y } = await demo();
  y.saveSettings({ unit: 'hours' });
  await y.sync();
  const r = y.state().snapshot.roll.releases.find((x) => x.name === 'Release 4.2');
  assert.equal(r.total, 536);
  assert.throws(() => y.saveSettings({ projects: ['NOPE'] }), /can't see a project with the key NOPE/);
  y.saveSettings({ projects: 'ops' });
  await y.sync();
  assert.equal(y.state().snapshot.issues.length, 0);
});

test('writes epic totals back into Jira only when asked, and only when they change', async () => {
  const { y, puts, w } = await demo();
  assert.equal(puts.length, 0);
  assert.throws(() => y.saveSettings({ writeBack: { left: 'customfield_404' } }), /number field/);
  y.saveSettings({ writeBack: { left: 'customfield_10061', done: 'customfield_10062' } });
  await y.sync();
  assert.equal(puts.length, 4);
  assert.deepEqual(w.epicFields['SHOP-200'], { customfield_10061: 14, customfield_10062: 34 });
  await y.sync();
  assert.equal(puts.length, 4, 'nothing changed, so nothing written');
  w.issues.find((i) => i.key === 'SHOP-202').status = 'Done';
  await y.sync();
  assert.equal(puts.length, 5);
  assert.deepEqual(w.epicFields['SHOP-200'], { customfield_10061: 6, customfield_10062: 42 });
});

test('shared links show one release, and can be turned off', async () => {
  const { y } = await demo();
  const r = y.state().shares[0];
  const key = r.link.split('/s/')[1];
  assert.equal(y.shared(key).release.name, 'Release 4.2');
  assert.equal(y.shared('nope'), null);
  y.unshare('10042');
  assert.equal(y.shared(key), null);
});

test('a wrong token, and the schedule', async () => {
  const { y, clock } = await demo({ empty: true });
  await assert.rejects(y.connect({ ...sim.DEMO, token: 'ATATT-wrong-token-0000000' }), /didn't accept the email and API token/);
  await assert.rejects(y.connect({ ...sim.DEMO, site: 'jira.example.com' }), /Jira Cloud/);
  assert.equal(await y.tick(), false, 'not connected');
  await sim.demoSetup(y);
  assert.equal(await y.tick(), false, 'just synced');
  clock.t = NOW + 16 * 60e3;
  assert.equal(await y.tick(), true);
  const st = await dashboard(y, 'POST', '/api/sync', {});
  assert.match(st.data.message, /Up to date: 39 issues/);
  assert.equal((await dashboard(y, 'POST', '/api/settings', { every: 2 })).data.error, 'Sync every 5 minutes at least, and once a day at most.');
});
