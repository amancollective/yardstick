/* Yardstick's dashboard: releases, epics, the sprint and board, and settings. On GitHub
   Pages (or with #demo) it runs a demo: the same code, with a pretend Jira site. */
(function () {
  'use strict';
  var E = window.YardstickEngine;
  if (location.hash.indexOf('#demo') === 0) { try { sessionStorage.setItem('yardstick-demo', '1'); } catch (e) { /* private mode */ } history.replaceState(null, '', location.pathname + '#/'); }
  var DEMO = location.hostname.endsWith('github.io') || location.protocol === 'file:' || (function () { try { return sessionStorage.getItem('yardstick-demo') === '1'; } catch (e) { return false; } })();
  var S = null, D = null;
  var ui = { busy: false };
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') n.textContent = v; else if (k === 'class') n.className = v; else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v; else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = Boolean(v); else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
    return n;
  }
  function toast(t) { var x = $('toast'); x.textContent = t; x.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { x.hidden = true; }, 6500); }
  function field(label, input, hint) { return el('label', {}, [label, hint ? el('span', { class: 'hint', text: hint }) : null, input]); }
  function ago(iso) { if (!iso) return 'never'; var s = Math.round((Date.now() - Date.parse(iso)) / 1000); if (s < 60) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago'; return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); }
  function n(v) { return (Math.round(v * 10) / 10).toLocaleString('en-US'); }
  function unit() { return S.snapshot && S.snapshot.roll.unit === 'hours' ? 'hours' : 'points'; }
  function mini(done, total) { var p = total ? Math.round((done / total) * 50) * 2 : 0; return el('div', { class: 'mini', role: 'img', 'aria-label': p + '% done' }, [el('span', { class: 'w' + p })]); }

  async function call(method, path, body) {
    var r;
    if (DEMO) {
      r = await E.core.dashboard(D, method, path, body || {});
      if (!r) r = { status: 404, data: { error: 'Not found.' } };
      r = JSON.parse(JSON.stringify(r));
    } else {
      var res = await fetch(path, { method: method, credentials: 'same-origin', headers: Object.assign({ 'X-Yardstick': '1' }, body !== undefined ? { 'Content-Type': 'application/json' } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
      var data = {};
      try { data = await res.json(); } catch (e) { /* not JSON */ }
      if (res.status === 401 && !data.settings) { showLogin(); throw new Error(data.error || 'Please sign in.'); }
      r = { status: res.status, data: data };
    }
    if (r.data.settings) S = r.data;
    if (r.status >= 400) throw new Error(r.data.error || 'Something went wrong. Try again.');
    return r.data;
  }
  async function act(method, path, body, done) {
    if (ui.busy) return null;
    ui.busy = true;
    try { var r = await call(method, path, body); var msg = typeof done === 'function' ? done(r) : done || r.message; if (msg) toast(msg); return r; } catch (e) { toast(e.message); return null; } finally { ui.busy = false; render(); }
  }
  async function demoSetup() {
    D = await E.core.Yardstick.create({ store: new E.store.Store(), secret: 'demo-secret', fetch: E.sim.jira(), publicUrl: 'https://yardstick.northwind.example' });
    await E.sim.demoSetup(D);
    S = D.state();
  }

  function render() {
    if (!S) return;
    $('shell').hidden = false;
    $('demo-bar').hidden = !DEMO;
    var v = (location.hash.replace(/^#\/?/, '').split('?')[0] || (S.jira ? 'releases' : 'settings')).split('/');
    document.querySelectorAll('[data-nav]').forEach(function (a) { a.classList.toggle('on', a.getAttribute('data-nav') === v[0]); });
    var main = $('main');
    main.textContent = '';
    main.appendChild(!S.jira || v[0] === 'settings' ? settingsPage() : v[0] === 'epics' ? epicsPage() : v[0] === 'sprint' ? sprintPage() : v[0] === 'logs' ? logsPage() : releasesPage());
  }
  function head(title) {
    var snap = S.snapshot;
    return el('div', { class: 'head' }, [el('h1', { text: title }), S.jira ? el('div', { class: 'synced' }, [snap ? 'Synced ' + ago(snap.at) + ' from ' + snap.projects.join(', ') : 'Not synced yet', el('button', { class: 'btn small', type: 'button', text: 'Sync now', onclick: function () { act('POST', '/api/sync', {}); } })]) : null]);
  }

  function releasesPage() {
    var roll = S.snapshot && S.snapshot.roll;
    var open = roll ? roll.releases.filter(function (r) { return !r.released; }) : [];
    var done = roll ? roll.releases.filter(function (r) { return r.released; }) : [];
    return el('div', {}, [
      head('Releases'),
      roll ? el('p', { class: 'meta', text: 'Done work by estimate, not ticket count: ' + Math.round((roll.total.pct || 0) * 100) + '% of ' + unit() + ' done across these projects, against ' + Math.round((roll.total.pctCount || 0) * 100) + '% of tickets. The yellow mark is where a release should be by today.' }) : null,
      el('div', { class: 'rels' }, open.length ? open.map(function (r) {
        var card = el('div', {});
        card.innerHTML = E.page.releaseHtml(r, unit()); // Built by Yardstick's own code, which escapes every value.
        var sh = S.shares.filter(function (x) { return x.release === r.id; })[0];
        return el('div', { class: 'rel-wrap' }, [card, el('div', { class: 'rel-acts' }, sh ? [el('span', { class: 'meta' }, ['Shared at ', el('code', { text: sh.link })]), el('button', { class: 'btn small', type: 'button', text: 'Stop sharing', onclick: function () { act('DELETE', '/api/releases/' + r.id + '/share'); } })] : [el('button', { class: 'btn small', type: 'button', text: 'Share with people outside Jira', onclick: function () { act('POST', '/api/releases/' + r.id + '/share', {}); } })])]);
      }) : [el('div', { class: 'card' }, [el('p', { class: 'meta', text: 'No open releases in these projects. Add a release (a fix version) in Jira, and put issues in it.' })])]),
      done.length ? el('p', { class: 'meta', text: 'Released: ' + done.map(function (r) { return r.name; }).join(', ') + '.' }) : null,
    ]);
  }

  function epicsPage() {
    var roll = S.snapshot && S.snapshot.roll;
    var u = unit();
    return el('div', {}, [head('Epics'), el('div', { class: 'card table-wrap' }, [roll && roll.epics.length ? el('table', {}, [
      el('thead', {}, [el('tr', {}, ['Epic', '', 'Done', 'Left', 'Tickets', 'Not estimated'].map(function (h, i) { return el('th', { class: i > 1 ? 'num' : '', text: h }); }))]),
      el('tbody', {}, roll.epics.map(function (e) { return el('tr', {}, [el('td', {}, [el('span', { class: 'key', text: e.key }), ' ', e.summary]), el('td', {}, [mini(e.done, e.total)]), el('td', { class: 'num', text: n(e.done) + ' / ' + n(e.total) + ' ' + u }), el('td', { class: 'num', text: n(e.left) }), el('td', { class: 'num', text: e.countDone + ' of ' + e.count }), el('td', { class: 'num ' + (e.unestimated ? 'over' : ''), text: String(e.unestimated) })]); })),
    ]) : el('p', { class: 'meta', text: 'No epics yet.' })]), S.settings.writeBack.left || S.settings.writeBack.done ? el('p', { class: 'meta', text: 'Yardstick also writes these totals onto each epic in Jira, in the fields you picked.' }) : el('p', { class: 'meta' }, ['Want the totals on the epics in Jira too? Pick fields under ', el('a', { href: '#/settings', text: 'Jira and settings' }), '.'])]);
  }

  function sprintPage() {
    var roll = S.snapshot && S.snapshot.roll;
    var u = unit();
    if (!roll) return el('div', {}, [head('Sprint and board')]);
    var kids = [head('Sprint and board')];
    roll.sprints.forEach(function (s) {
      kids.push(el('div', { class: 'card' }, [el('div', { class: 'row' }, [el('h2', { text: s.name }), el('span', { class: 'state ' + (s.track ? s.track.state : ''), text: s.state === 'active' ? E.page.STATE[s.track.state] || 'Active' : 'Next' })]), el('p', {}, [el('b', { text: n(s.done) + ' of ' + n(s.total) + ' ' + u }), ' done' + (s.endDate ? ', ends ' + new Date(s.endDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '') + '.' + (s.track && s.track.needed !== null ? ' About ' + n(s.track.needed) + ' should be done by today.' : '')]), mini(s.done, s.total)]));
    });
    kids.push(el('h2', { text: 'Board totals' }));
    kids.push(el('div', { class: 'cols' }, roll.board.map(function (c) { return el('div', { class: 'col' }, [el('h3', {}, [el('span', { text: c.status }), el('span', { class: 'meta', text: c.count + ' tickets' })]), el('div', { class: 'tot', text: n(c.total) + ' ' + (u === 'hours' ? 'h' : 'pts') }), el('ul', {}, c.top.map(function (i) { return el('li', {}, [el('span', { class: 'key', text: i.key }), ' · ' + n(i.est)]); }))]); })));
    return el('div', {}, kids);
  }

  function settingsPage() {
    var j = S.jira;
    var kids = [el('div', { class: 'head' }, [el('h1', { text: 'Jira and settings' })])];
    if (!j) {
      var site = el('input', { id: 'site', placeholder: 'yourteam.atlassian.net' }), email = el('input', { id: 'email', type: 'email', placeholder: 'you@yourteam.com', autocomplete: 'off' }), token = el('input', { id: 'token', type: 'password', autocomplete: 'off', placeholder: 'API token' });
      kids.push(el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/jira', { site: site.value, email: email.value, token: token.value }, function (r) { location.hash = '#/releases'; return r.message; }); } }, [
        el('h2', { text: 'Connect Jira Cloud' }),
        el('p', { class: 'meta', text: 'Make an API token at id.atlassian.com, under Security, then API tokens. Yardstick sees what that account can see in Jira, and keeps the token encrypted.' }),
        field('Jira address', site), field('Email', email), field('API token', token),
        el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Connect' })]),
      ]));
      return el('div', {}, kids);
    }
    var s = S.settings;
    var unitSel = el('select', {}, [el('option', { value: 'points', selected: s.unit === 'points', disabled: !j.fields.points, text: j.fields.points ? 'Story points ("' + j.fields.points.name + '")' : 'Story points (no field found)' }), el('option', { value: 'hours', selected: s.unit === 'hours', text: 'Hours (original estimate)' })]);
    var boxes = j.projects.map(function (p) { return { key: p.key, box: el('input', { type: 'checkbox', checked: s.projects.indexOf(p.key) >= 0 }), name: p.name }; });
    var every = el('input', { value: String(s.every), class: 'w90', inputmode: 'numeric' });
    var opt = function (cur) { return [el('option', { value: '', text: 'Don\'t write it' })].concat(j.fields.numbers.map(function (f) { return el('option', { value: f.id, selected: cur === f.id, text: f.name }); })); };
    var left = el('select', {}, opt(s.writeBack.left)), donef = el('select', {}, opt(s.writeBack.done));
    kids.push(el('div', { class: 'card' }, [el('div', { class: 'row' }, [el('div', {}, [el('h2', { text: 'Connected to ' + j.site.replace('https://', '') }), el('p', { class: 'meta', text: 'As ' + j.name + ' (' + j.email + ').' })]), el('button', { class: 'btn danger', type: 'button', text: 'Disconnect', onclick: function () { act('DELETE', '/api/jira'); } })])]));
    kids.push(el('form', { class: 'card stack', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/settings', { unit: unitSel.value, projects: boxes.filter(function (b) { return b.box.checked; }).map(function (b) { return b.key; }), every: every.value, writeBack: { left: left.value || null, done: donef.value || null } }); } }, [
      field('Add up', unitSel),
      el('fieldset', {}, [el('legend', { text: 'Projects' })].concat(boxes.map(function (b) { return el('label', { class: 'check' }, [b.box, b.name + ' (' + b.key + ')']); }))),
      field('Sync every (minutes)', every),
      el('fieldset', {}, [el('legend', { text: 'Totals on each epic in Jira (optional)' }), el('p', { class: 'meta', text: 'Pick number fields, and Yardstick fills them in on each epic when the totals change, so people see them in Jira. Add the fields to your epic screen first. Yardstick writes nothing to Jira unless you pick one.' }), el('div', { class: 'two-col' }, [field('Left', left), field('Done', donef)])]),
      el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Save and sync' })]),
    ]));
    return el('div', {}, kids);
  }

  function logsPage() {
    return el('div', {}, [head('Logs'), el('div', { class: 'card table-wrap' }, [S.logs.length ? el('table', {}, [el('tbody', {}, S.logs.map(function (l) { return el('tr', {}, [el('td', { class: 'meta', text: ago(l.at) }), el('td', {}, [el('span', { class: 'badge ' + (l.level === 'ok' ? 'ok' : l.level === 'error' ? 'bad' : 'wait'), text: l.level })]), el('td', { text: l.text })]); }))]) : el('p', { class: 'meta', text: 'Nothing yet.' })])]);
  }

  function showLogin() { $('shell').hidden = true; $('login').hidden = false; $('login-password').focus(); }
  $('login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Yardstick': '1' }, body: JSON.stringify({ password: $('login-password').value }) });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) { $('login-error').textContent = data.error || 'That didn\'t work.'; return; }
    $('login').hidden = true;
    start();
  });
  window.addEventListener('hashchange', function () { render(); $('main').focus(); });
  async function start() { try { if (DEMO) await demoSetup(); else await call('GET', '/api/state'); render(); } catch (e) { if (!$('login').hidden) return; toast(e.message); } }
  start();
})();
