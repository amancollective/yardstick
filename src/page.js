// The read-only page for a shared release: its totals and epics, for people without Jira.
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const STATE = { on_track: 'On track', at_risk: 'At risk', behind: 'Behind', late: 'Past its date', done: 'Done', released: 'Released', not_started: 'Not started', no_date: 'No date set', empty: 'Nothing estimated yet', unknown: 'Not enough to tell' };
const fmtDate = (s) => (s ? new Date(`${s}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '');
const n = (v) => (Math.round(v * 10) / 10).toLocaleString('en-US');

export function releaseHtml(r, unit) {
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

export function sharedPage(sh, now = Date.now()) {
  const body = sh ? `${releaseHtml(sh.release, sh.unit)}<p class="foot">Totals from Jira, as of ${esc(new Date(sh.at).toUTCString().replace(' GMT', ' UTC'))}. Shared with Yardstick.</p>` : '<section class="rel"><h1>This link isn\'t on</h1><p>The link may be wrong, or whoever shared it turned it off.</p></section>';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${sh ? esc(sh.release.name) : 'Not found'}: Yardstick</title><link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/share.css"></head><body class="shared"><main>${body}</main></body></html>`;
}
