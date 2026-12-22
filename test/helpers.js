import { Store } from '../src/store.js';
import { Yardstick } from '../src/core.js';
import * as sim from '../src/sim.js';

export const NOW = Date.parse('2026-12-16T15:00:00Z');

export async function demo(opts = {}) {
  const puts = [], calls = [];
  const clock = { t: opts.now ?? NOW };
  const w = sim.world(NOW);
  const f = sim.jira({ w, puts, calls });
  const y = await Yardstick.create({ store: new Store({ now: () => clock.t }), now: () => clock.t, secret: 'test', fetch: opts.fetch ?? f, publicUrl: 'https://yardstick.example' });
  if (!opts.empty) await sim.demoSetup(y);
  return { y, w, puts, calls, clock, f };
}
