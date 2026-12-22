import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server.mjs';
import * as sim from '../src/sim.js';
import { NOW } from './helpers.js';

test('sign-in, connecting Jira, and a shared release page', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yardstick-'));
  const server = await createServer({ env: { YARDSTICK_PASSWORD: 'correct horse', YARDSTICK_PUBLIC_URL: 'https://yardstick.example' }, dataDir: dir, log: () => {}, now: () => NOW, fetch: sim.jira({ w: sim.world(NOW) }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (method, p, body, headers = {}) => {
    const res = await fetch(base + p, { method, headers: { 'X-Yardstick': '1', ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data = text; try { data = JSON.parse(text); } catch { /* html */ }
    return { status: res.status, data, headers: res.headers };
  };
  assert.equal((await call('GET', '/api/state')).status, 401);
  assert.equal((await call('POST', '/api/login', { password: 'correct horse' })).status, 200);
  assert.equal((await call('POST', '/api/jira', sim.DEMO, { 'X-Yardstick': '' })).status, 403);
  const c = await call('POST', '/api/jira', sim.DEMO);
  assert.equal(c.status, 200);
  assert.equal(c.data.snapshot.roll.releases[0].name, 'Release 4.2');
  const sh = await call('POST', '/api/releases/10042/share', {});
  assert.match(sh.data.share, /^https:\/\/yardstick\.example\/s\/[\w-]{24,}$/);
  const p = new URL(sh.data.share).pathname;
  const page = await fetch(base + p);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<h1>Release 4\.2<\/h1>/);
  assert.match(html, /78 of 134 points done/);
  assert.match(html, /On track/);
  assert.doesNotMatch(html, /style="/);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  await call('DELETE', '/api/releases/10042/share');
  assert.equal((await fetch(base + p)).status, 404);
  server.store.flush();
  assert.equal(fs.readFileSync(path.join(dir, 'yardstick.json'), 'utf8').includes(sim.DEMO.token), false, 'the token is kept sealed');
  assert.equal((await fetch(`${base}/share.css`)).status, 200);
  server.closeAllConnections(); await new Promise((r) => server.close(r)); fs.rmSync(dir, { recursive: true, force: true });
});
