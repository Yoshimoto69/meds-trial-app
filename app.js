/* Meds: screens and storage. Everything is kept in this browser's own storage on this device.
   This file makes no network requests. */
(function () {
  'use strict';
  var L = window.MedsLogic;
  var KEY = 'meds.v1';
  var VERSION = '1.7.3';

  // What a fresh install starts with. Real medicines come from Settings or a setup link.
  var STARTER = { paraLimitMg: 4000, opioidGapH: null, meds: [{ id: 'example', name: 'Example medicine', doses: [1] }] };

  var BOWELS = [
    ['', 'Not recorded'], ['none', 'None'],
    ['1', 'Type 1: hard lumps'], ['2', 'Type 2: lumpy'], ['3', 'Type 3: cracked'], ['4', 'Type 4: smooth'],
    ['5', 'Type 5: soft blobs'], ['6', 'Type 6: mushy'], ['7', 'Type 7: watery']
  ];

  var S = { config: null, entries: [], undo: [], theme: 'auto', lastBackup: null, prefs: null, fixes: [] };
  var view = 'now';
  var logLimit = 200;
  var storageOk = true;
  var memStore = null;

  /* ---------- storage ---------- */

  function readStore() {
    try { return window.localStorage.getItem(KEY); } catch (e) { storageOk = false; return memStore; }
  }
  function writeStore(text) {
    try { window.localStorage.setItem(KEY, text); return true; } catch (e) { storageOk = false; memStore = text; return false; }
  }

  function load() {
    var raw = readStore();
    if (raw) {
      try {
        var o = JSON.parse(raw);
        S.config = L.normaliseConfig(o.config);
        S.entries = (o.entries || []).map(L.normaliseEntry);
        S.undo = Array.isArray(o.undo) ? o.undo : [];
        S.theme = o.theme === 'light' || o.theme === 'dark' ? o.theme : 'auto';
        S.prefs = normalisePrefs(o.prefs);
        S.fixes = L.normaliseFixes(o.fixes);
        S.lastBackup = o.lastBackup || null;
        return;
      } catch (e) {
        try { window.localStorage.setItem(KEY + '.unreadable', raw); } catch (e2) { /* keep going */ }
      }
    }
    S.config = L.normaliseConfig(STARTER);
    S.entries = [];
    S.prefs = normalisePrefs(null);
    S.fixes = [];
  }

  // Reminder and alarm choices for this phone. Reminders are off until switched on in Settings.
  function normalisePrefs(p) {
    p = p || {};
    return {
      remind: !!p.remind, lead: L.num(p.lead) || 30, beep: p.beep !== false, wake: !!p.wake,
      // The stop screen for a dose that breaks a gap or a limit: on unless switched off.
      alarm: p.alarm !== false, alarmSound: p.alarmSound !== false, code: String(p.code || '').replace(/\D/g, '').slice(0, 8),
      // Sent with each photo of a handwritten sheet, to help read the person's writing.
      readNotes: String(p.readNotes || '').slice(0, 1000)
    };
  }

  function save() {
    var ok = writeStore(JSON.stringify({ v: 1, config: S.config, entries: S.entries, undo: S.undo, theme: S.theme, lastBackup: S.lastBackup, prefs: S.prefs, fixes: S.fixes }));
    if (!ok && storageOk === false && !save.warned) {
      save.warned = true;
      toast('This browser is not saving data. Open Meds in Chrome.');
    }
  }

  function nowMinute() { return Math.floor(Date.now() / L.MIN) * L.MIN; }

  /* ---------- small DOM helpers ---------- */

  function el(tag, props) {
    var node = document.createElement(tag), i, k;
    props = props || {};
    for (k in props) {
      var v = props[k];
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
      else if (k === 'value') node.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'readOnly') node[k] = !!v;
      else node.setAttribute(k, v === true ? '' : v);
    }
    for (i = 2; i < arguments.length; i++) append(node, arguments[i]);
    return node;
  }
  function append(node, kid) {
    if (kid === null || kid === undefined || kid === false) return;
    if (Array.isArray(kid)) kid.forEach(function (x) { append(node, x); });
    else node.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
  }
  function $(id) { return document.getElementById(id); }
  function notSet() { return el('span', { class: 'notset', text: 'not set' }); }
  function btn(label, cls, onclick, sub) {
    return el('button', { type: 'button', class: 'btn' + (cls ? ' ' + cls : ''), onclick: onclick }, label, sub ? el('small', { text: sub }) : null);
  }
  function field(label, hint, input) {
    return el('label', { class: 'field' }, label, hint ? el('span', { class: 'hint', text: hint }) : null, input);
  }

  /* ---------- toast ---------- */

  var toastTimer = null;
  function toast(text, actionLabel, action, secondLabel, secondAction) {
    var t = $('toast');
    t.textContent = '';
    t.appendChild(el('span', { text: text }));
    if (secondLabel) t.appendChild(el('button', { type: 'button', onclick: function () { hideToast(); secondAction(); } }, secondLabel));
    if (actionLabel) t.appendChild(el('button', { type: 'button', onclick: function () { hideToast(); action(); } }, actionLabel));
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, actionLabel ? 10000 : 5000);
  }
  function hideToast() { $('toast').hidden = true; }

  /* ---------- sheet (dialog) ---------- */

  var sheetOpen = false, skipPop = false, onSheetGone = null;
  // Work tied to the sheet on screen (a photo being read) is told when that sheet closes or is replaced.
  function sheetGone() { var f = onSheetGone; onSheetGone = null; if (f) f(); }
  function openSheet(title, body, buttons) {
    var s = $('sheet');
    sheetGone();
    hideToast();                    // a message left on screen must not sit over the sheet's buttons
    s.textContent = '';
    var box = el('div', { class: 'sheetbox', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sheet-title' },
      el('h2', { id: 'sheet-title', text: title, tabindex: '-1' }), body, buttons ? el('div', { class: 'btnrow' }, buttons) : null);
    s.appendChild(box);
    s.hidden = false;
    if (!sheetOpen) {
      sheetOpen = true;
      try { history.pushState({ sheet: 1 }, ''); } catch (e) { /* not available here */ }
    }
    box.scrollTop = 0;
    box.querySelector('h2').focus();
  }
  function closeSheet() {
    if (!sheetOpen) return;
    sheetGone();
    sheetOpen = false;
    $('sheet').hidden = true;
    $('sheet').textContent = '';
    try {
      if (history.state && history.state.sheet) { skipPop = true; history.back(); }
    } catch (e) { /* not available here */ }
  }
  window.addEventListener('popstate', function () {
    if (skipPop) { skipPop = false; return; }
    if (sheetOpen) { sheetGone(); sheetOpen = false; $('sheet').hidden = true; $('sheet').textContent = ''; }
  });
  $('sheet').addEventListener('click', function (e) { if (e.target === $('sheet')) closeSheet(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && sheetOpen) closeSheet(); });

  /* ---------- undo ---------- */

  function pushUndo(u) {
    S.undo.push(u);
    while (S.undo.length > 30) S.undo.shift();
  }
  function undo() {
    var u = S.undo.pop();
    if (!u) { toast('Nothing to undo.'); return; }
    if (u.op === 'add') S.entries = S.entries.filter(function (e) { return e.id !== u.id; });
    else if (u.op === 'edit') S.entries = S.entries.map(function (e) { return e.id === u.before.id ? u.before : e; });
    else if (u.op === 'delete') S.entries.push(u.before);
    else if (u.op === 'replace') { S.config = L.normaliseConfig(u.config); S.entries = u.entries.map(L.normaliseEntry); }
    save();
    render();
    toast('Undone: ' + u.label);
  }

  /* ---------- logging ---------- */

  function doseLabel(med, qty) { return L.medLabel(med) + ', ' + L.fmtQty(qty, med.unit); }

  function addEntry(entry, label) {
    S.entries.push(entry);
    pushUndo({ op: 'add', id: entry.id, label: label });
    save();
    render();
    toast('Logged ' + label + ' at ' + L.fmtWhen(entry.t, Date.now()) + '.', 'Undo', undo, 'Change time', function () { editEntry(entry); });
    if (navigator.storage && navigator.storage.persist) { try { navigator.storage.persist(); } catch (e) { /* optional */ } }
  }

  // Logs a dose at time t, after showing any warning that applies at that time.
  function logDoses(items, t) {
    var many = items.length > 1, warnings = [];
    L.checkTogether(S.config, S.entries, items.map(function (it) { return { medId: it.med.id, qty: it.qty }; }), t)
      .forEach(function (r, i) {
        r.warnings.forEach(function (w) {
          warnings.push(many ? Object.assign({}, w, { text: L.medLabel(items[i].med) + ': ' + w.text }) : w);
        });
      });
    function go(note) {
      var doses = {};
      items.forEach(function (it) { doses[it.med.id] = it.qty; });
      addEntry(L.normaliseEntry({ t: t, doses: doses, note: note || '' }), many ? items.length + ' medicines' : doseLabel(items[0].med, items[0].qty));
    }
    if (!warnings.length) { closeSheet(); go(); return; }
    var breach = warnings.some(function (w) { return w.code !== 'caution'; });
    if (breach && S.prefs.alarm) { stopSheet(items, t, warnings, go); return; }
    openSheet('Check before logging',
      [doseLines(items, ' at ' + L.fmtWhen(t, Date.now())), warnList(warnings),
        el('p', { class: 'muted small', text: 'You can still log ' + (many ? 'them' : 'it') + '. The log will mark ' + (many ? 'these doses' : 'this dose') + '.' })],
      [btn("Don't log", 'plain', closeSheet), btn('Log anyway', 'warn', function () { closeSheet(); go(); })]);
  }
  function logDose(med, qty, t) { logDoses([{ med: med, qty: qty }], t); }

  // The dose, or the list of doses, as the heading of a sheet.
  function doseLines(items, tail) {
    if (items.length === 1) return el('p', { class: 'big', text: doseLabel(items[0].med, items[0].qty) + (tail || '') });
    return el('div', { class: 'doselines' }, items.map(function (it) { return el('p', { class: 'big', text: doseLabel(it.med, it.qty) }); }),
      tail ? el('p', { class: 'big', text: tail.trim() }) : null);
  }

  var OVERRIDE_REASONS = ['I was advised to take it', 'I have already taken it', 'I am correcting the log'];

  /* A dose that is too soon or over a limit gets a red, flashing stop screen with an alarm.
     It can still be logged, but only after typing a code: the one shown, or your own from Settings. */
  function stopSheet(items, t, warnings, go) {
    var own = S.prefs.code, code = own || String(1000 + Math.floor(Math.random() * 9000));
    var input = el('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '8', 'aria-label': 'Code' });
    var reason = el('select', { 'aria-label': 'Reason' }, el('option', { value: '', text: 'Choose a reason' }),
      OVERRIDE_REASONS.map(function (r) { return el('option', { value: r, text: r }); }));
    var agree = el('input', { type: 'checkbox' });
    var wrong = el('p', { class: 'flag', role: 'alert' });
    wrong.hidden = true;
    function ready() { return input.value.trim() === code && reason.value && agree.checked; }
    function finish() {
      if (!ready()) {
        wrong.textContent = input.value.trim() !== code ? 'That is not the code.' : 'Choose a reason and tick the box first.';
        wrong.hidden = false;
        return;
      }
      closeSheet();
      go('Logged past a warning: ' + reason.value);
    }
    var logBtn = btn('Log anyway', 'danger', finish);
    logBtn.disabled = true;
    function refresh() { wrong.hidden = true; logBtn.disabled = !ready(); }
    input.addEventListener('input', refresh);
    reason.addEventListener('change', refresh);
    agree.addEventListener('change', refresh);
    openSheet('Stop. Not yet.',
      [el('div', { class: 'stopbar', text: 'STOP' }),
        doseLines(items, ' at ' + L.fmtWhen(t, Date.now())), warnList(warnings),
        el('h3', { class: 'sub', text: items.length > 1 ? 'To log them anyway' : 'To log it anyway' }),
        field('1. Why?', null, reason),
        el('label', { class: 'check' }, agree, '2. I understand this breaks the rule shown above'),
        el('p', { class: 'small codeline' }, own ? '3. Enter your code.'
          : ['3. Type this code: ', el('strong', { class: 'code', 'data-code': code, text: code })]),
        input, wrong,
        el('p', { class: 'muted small', text: 'The reason is written in the note for this row of the log.' })],
      [btn("Don't log", '', closeSheet), logBtn]);
    $('sheet').firstChild.classList.add('stop');
    if (S.prefs.alarmSound) siren();
    try { if (navigator.vibrate) navigator.vibrate([400, 150, 400, 150, 400]); } catch (e) { /* optional */ }
  }

  // Every "Took" button asks when: now, or an earlier time.
  function takeDose(med, qty) { askWhen([{ med: med, qty: qty }]); }

  function askWhen(items) {
    var now = nowMinute(), many = items.length > 1, it = many ? 'them' : 'it';
    var plain = items.map(function (x) { return { medId: x.med.id, qty: x.qty }; });
    var warnNow = L.checkTogether(S.config, S.entries, plain, now).some(function (r) { return r.warnings.length; });
    var when = el('input', { type: 'datetime-local', value: toLocalInput(now), max: toLocalInput(now) });
    function ago(mins) {
      return btn(L.fmtDur(mins * L.MIN), 'plain small', function () { logDoses(items, nowMinute() - mins * L.MIN); }, L.fmtTime(now - mins * L.MIN));
    }
    var problem = el('p', { class: 'flag', role: 'alert' });
    problem.hidden = true;
    function refuse(text) { problem.textContent = text; problem.hidden = false; }
    function atPicked() {
      var t = new Date(when.value).getTime();
      if (!isFinite(t)) { refuse('Set the date and time first.'); return; }
      if (t > Date.now()) { refuse('That time has not happened yet. Pick now or earlier.'); return; }
      logDoses(items, Math.floor(t / L.MIN) * L.MIN);
    }
    openSheet('When did you take ' + it + '?',
      [doseLines(items),
        btn('Took ' + it + ' now', (warnNow ? 'warn ' : '') + 'wide', function () { logDoses(items, nowMinute()); }, L.fmtTime(now) + (warnNow ? ' · check first' : '')),
        el('h3', { class: 'sub', text: 'Took ' + it + ' earlier: how long ago?' }),
        el('div', { class: 'btnrow chips' }, ago(15), ago(30), ago(60), ago(120)),
        field('Or pick the time', null, when),
        problem,
        btn('Log at this time', 'plain wide', atPicked)],
      [btn('Cancel', 'plain', closeSheet)]);
  }

  /* Several medicines due at once: choose the dose of each (or skip it), then log them as one row.
     A dose is preselected only when the medicine has a single dose button or a usual dose set. */
  function takeTogether(meds) {
    var picks = {}, rows = [];
    var next = btn('Next: when?', 'wide', function () {
      var items = meds.filter(function (m) { return picks[m.id]; }).map(function (m) { return { med: m, qty: picks[m.id] }; });
      if (items.length) askWhen(items);
    });
    var hint = el('p', { class: 'muted small' });
    function refresh() {
      var open = meds.filter(function (m) { return picks[m.id] === undefined; });
      var chosen = meds.filter(function (m) { return picks[m.id]; });
      next.disabled = open.length > 0 || !chosen.length;
      hint.textContent = open.length ? 'Choose a dose or Skip for: ' + open.map(function (m) { return m.name; }).join(', ') + '.'
        : chosen.length ? '' : 'Everything is skipped.';
    }
    meds.forEach(function (m) {
      if (m.doses.length === 1) picks[m.id] = m.doses[0];
      else if (m.usual !== null) picks[m.id] = m.usual;
      var chips = [];
      function chip(label, value) {
        var b = el('button', { type: 'button', class: 'pick', onclick: function () {
          picks[m.id] = value;
          chips.forEach(function (c) { c.b.setAttribute('aria-pressed', String(c.value === value)); });
          refresh();
        } }, label);
        b.setAttribute('aria-pressed', String(picks[m.id] === value));
        chips.push({ b: b, value: value });
        return b;
      }
      rows.push(el('div', { class: 'pickrow', 'data-pick': m.id },
        el('div', { class: 'pickname', text: L.medLabel(m) }),
        el('div', { class: 'picks', role: 'group', 'aria-label': m.name + ' dose' },
          m.doses.map(function (q) { return chip(L.fmtNum(q), q); }), chip('Skip', 0))));
    });
    openSheet('Took all of these?', [rows, hint, next], [btn('Cancel', 'plain', closeSheet)]);
    refresh();
  }

  function warnList(warnings) {
    return el('ul', { class: 'warnlist' }, warnings.map(function (w) { return el('li', { text: w.text }); }));
  }

  /* ---------- Now screen ---------- */

  function nextText(med, now) {
    var r = L.earliestNext(S.config, S.entries, med.id, now);
    if (!r.known) return [notSet(), el('small', { text: 'No minimum gap or 24-hour limit set.' })];
    if (r.ready) return ['now'];
    if (r.never) return [el('span', { class: 'warnmark', text: 'never within the limit' }), el('small', { text: 'The smallest dose is larger than the 24-hour limit.' })];
    var from = r.fromId ? L.findMed(S.config, r.fromId) : null, why = '';
    if (r.reason === 'own') why = L.fmtNum(r.gapH) + ' h minimum gap';
    else if (r.reason === 'para') why = L.fmtNum(r.gapH) + ' h gap after ' + from.name + ' (paracetamol)';
    else if (r.reason === 'opioid') why = L.fmtNum(r.gapH) + ' h gap after ' + from.name;
    else if (r.reason === 'max') why = '24-hour limit of ' + L.fmtNum(r.max);
    else if (r.reason === 'para-limit') why = 'paracetamol 24-hour limit';
    return [L.fmtWhen(r.t, now), el('small', { text: 'in ' + L.fmtDur(r.t - now) + ' · ' + why })];
  }

  function medCard(med, now, slot, allSlots) {
    var doses = L.dosesBefore(S.entries, now);
    var last = L.lastDose(doses, med.id);
    var tot = L.total24(doses, med.id, now);
    // The latest dose in the last 24 hours of a different product that also holds paracetamol.
    var otherPara = !med.paraMg ? null : doses.filter(function (d) {
      var m = L.findMed(S.config, d.medId);
      return m && m.paraMg && m.id !== med.id && d.t > now - L.DAY;
    }).pop() || null;
    var chipText = med.times.length ? med.times.map(function (hm) { return L.fmtTime(slotMs(now, hm)); }).join(', ') : 'as needed';
    var card = el('section', { class: 'card' + (slot ? ' due' : ''), 'data-med': med.id },
      el('div', { class: 'cardhead' }, el('h3', { text: L.medLabel(med) }), el('span', { class: 'chip', text: chipText })));

    if (slot) {
      var late = now - slot.eff, moved = slot.eff > slot.t ? ' (moved from ' + L.fmtTime(slot.t) + ')' : '';
      card.appendChild(el('p', { class: 'dueline' + (slot.state === 'overdue' ? ' over' : '') },
        slot.state === 'overdue' ? 'Overdue: was due ' + L.fmtWhen(slot.eff, now) + moved + ' (' + L.fmtDur(late) + ' ago)'
          : late > 0 ? 'Due now: ' + L.fmtTime(slot.eff) + moved + ' (' + L.fmtDur(late) + ' ago)'
            : 'Due ' + L.fmtTime(slot.eff) + moved + (late < 0 ? ' (in ' + L.fmtDur(-late) + ')' : '')));
    } else if (med.times.length) {
      var today = allSlots.filter(function (s) { return s.medId === med.id && s.state === 'taken' && s.t > now - 12 * L.H; }).pop();
      var up = allSlots.filter(function (s) { return s.medId === med.id && s.state === 'upcoming'; })[0];
      // A set time is the timetable. When the gap and limits in Settings allow a dose before it, say so first.
      var en = L.earliestNext(S.config, S.entries, med.id, now);
      var early = !!up && en.known && !en.never && (en.ready ? now : en.t) < up.eff;
      var bits = [];
      if (today) bits.push('Taken ' + L.fmtWhen(today.dose.t, now) + '.');
      if (up) bits.push((early ? 'Timetable: ' : 'Next due ') + L.fmtWhen(up.eff, now) + (up.eff > up.t ? ' (moved from ' + L.fmtTime(up.t) + ')' : '') + '.');
      if (early) card.appendChild(el('p', { class: 'dueline early', text: 'Earliest by your rules: ' + (en.ready ? 'now' : L.fmtWhen(en.t, now) + ' (in ' + L.fmtDur(en.t - now) + ')') }));
      if (bits.length) card.appendChild(el('p', { class: 'muted', text: bits.join(' ') }));
    }
    if (med.caution) card.appendChild(el('p', { class: 'flag', text: med.caution }));
    if (otherPara) {
      // The other paracetamol product is a separate card, but its doses count here too: say so on this card.
      var om = L.findMed(S.config, otherPara.medId);
      card.appendChild(el('p', { class: 'flag info', 'data-fact': 'other-para', text: 'Paracetamol also taken as ' + L.medLabel(om) + ': ' + L.fmtQty(otherPara.qty, om.unit) +
        ' at ' + L.fmtWhen(otherPara.t, now) + ' (' + L.fmtDur(now - otherPara.t) + ' ago). It counts towards the gap and the shared limit on this card.' }));
    }
    L.activeNotes(S.config, S.entries, med.id, now).forEach(function (a) {
      card.appendChild(el('p', { class: 'flag info', text: L.medLabel(a.med) + ' still active: taken ' + L.fmtWhen(a.takenT, now) + ' (until ' + L.fmtWhen(a.until, now) + ')' }));
    });

    card.appendChild(el('dl', { class: 'facts' },
      el('dt', { text: 'Earliest next' }), el('dd', { class: 'next' }, nextText(med, now)),
      el('dt', { text: 'Last dose' }), el('dd', null, last
        ? [L.fmtWhen(last.t, now), el('small', { text: L.fmtQty(last.qty, med.unit) + ' · ' + L.fmtDur(now - last.t) + ' ago' })]
        : el('span', { class: 'notset', text: 'none logged' })),
      el('dt', { text: 'Last 24 h' }), el('dd', null, L.fmtQty(tot, med.unit), el('small', null, 'Limit: ', med.maxPer24 === null ? notSet() : L.fmtNum(med.maxPer24)),
        med.paraMg ? el('small', { text: 'All paracetamol: ' + L.fmtNum(L.paraTotal24(S.config, doses, now)) + (S.config.paraLimitMg === null ? ' mg' : ' of ' + L.fmtNum(S.config.paraLimitMg) + ' mg') }) : null),
      el('dt', { text: 'Min gap' }), el('dd', null, med.minGapH === null ? notSet() : L.fmtNum(med.minGapH) + ' h',
        // A gap also runs from the last dose of any other paracetamol product: say which, and how long.
        L.gapRules(S.config, med).filter(function (r) { return r.kind === 'para' && !r.from.archived; }).map(function (r) {
          return el('small', { text: L.fmtNum(r.gapH) + ' h after ' + r.from.name });
        }))));

    var row = el('div', { class: 'btnrow' });
    med.doses.forEach(function (q) {
      var warn = L.check(S.config, S.entries, med.id, q, nowMinute()).length > 0;
      var label = med.doses.length === 1 ? 'Took it' : 'Took ' + L.fmtNum(q);
      var sub = (med.doses.length === 1 ? L.fmtQty(q, med.unit) : '') + (warn ? (med.doses.length === 1 ? ' · ' : '') + 'check first' : '');
      row.appendChild(btn(label, warn ? 'warn' : '', function () { takeDose(med, q); }, sub));
    });
    card.appendChild(row);
    return card;
  }

  function slotMs(now, hm) {
    var d = new Date(now), p = hm.split(':');
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), +p[0], +p[1]).getTime();
  }

  function paraCard(now) {
    var meds = S.config.meds.filter(function (m) { return m.paraMg && !m.archived; });
    if (!meds.length) return null;
    var mg = L.paraTotal24(S.config, L.dosesBefore(S.entries, now), now), lim = S.config.paraLimitMg;
    var card = el('section', { class: 'card', 'data-card': 'para' },
      el('div', { class: 'cardhead' }, el('h3', { text: 'Paracetamol, all brands' }), el('span', { class: 'chip', text: 'last 24 h' })));
    if (lim === null) {
      card.appendChild(el('p', { class: 'big' }, L.fmtNum(mg) + ' mg'));
      card.appendChild(el('p', { class: 'muted' }, 'Limit: ', notSet()));
    } else {
      var bar = el('div', { class: 'bar' + (mg > lim ? ' over' : '') }, el('i'));
      bar.firstChild.style.width = Math.min(100, (mg / lim) * 100) + '%';
      card.appendChild(el('p', { class: 'big', text: L.fmtNum(mg) + ' of ' + L.fmtNum(lim) + ' mg' }));
      card.appendChild(bar);
      card.appendChild(el('p', { class: 'muted small', text: mg > lim ? 'Over by ' + L.fmtNum(mg - lim) + ' mg.' : L.fmtNum(lim - mg) + ' mg left. Counts ' + meds.map(function (m) { return m.name; }).join(' + ') + '.' }));
    }
    return card;
  }

  function renderNow(main) {
    var now = Date.now();
    var meds = S.config.meds.filter(function (m) { return !m.archived; });
    var allSlots = L.slots(S.config, S.entries, now);
    var due = allSlots.filter(function (s) { return s.state === 'due' || s.state === 'overdue'; });
    var dueByMed = {};
    due.forEach(function (s) { dueByMed[s.medId] = s; });   // latest slot per medicine

    if (!storageOk) main.appendChild(el('p', { class: 'flag', text: 'This browser is not saving data. Anything you log here will be lost. Open Meds in Chrome.' }));
    photoCards(now).forEach(function (c) { main.appendChild(c); });
    if (meds.length === 1 && meds[0].id === 'example' && !S.entries.length) {
      main.appendChild(el('section', { class: 'card quiet' }, el('p', null, el('strong', { text: 'Welcome. ' }), 'Add your medicines in Settings, or open your setup link.')));
    }

    if (meds.some(function (m) { return m.times.length; })) {
      main.appendChild(el('h2', { text: 'Due now' }));
      if (Object.keys(dueByMed).length) {
        var dueMeds = meds.filter(function (m) { return dueByMed[m.id]; });
        if (dueMeds.length > 1) {
          main.appendChild(el('section', { class: 'card together', 'data-card': 'together' },
            el('p', null, el('strong', { text: dueMeds.length + ' due together' })),
            el('p', { class: 'muted', text: dueMeds.map(function (m) { return L.medLabel(m); }).join(' · ') }),
            btn('Took all of these', 'wide', function () { takeTogether(dueMeds); })));
        }
        dueMeds.forEach(function (m) { main.appendChild(medCard(m, now, dueByMed[m.id], allSlots)); });
      } else {
        var up = allSlots.filter(function (s) { return s.state === 'upcoming'; })[0];
        var upMed = up ? L.findMed(S.config, up.medId) : null;
        main.appendChild(el('section', { class: 'card quiet', 'data-card': 'nothing-due' },
          el('p', null, el('strong', { text: 'Nothing due right now.' })),
          upMed ? el('p', { text: 'Next on the timetable: ' + L.medLabel(upMed) + ', ' + L.fmtWhen(up.eff, now) + '.' }) : null));
      }
    }

    var rest = meds.filter(function (m) { return !dueByMed[m.id]; });
    if (rest.length) main.appendChild(el('h2', { text: 'Medicines' }));
    var para = paraCard(now), paraPlaced = false;
    rest.forEach(function (m) {
      if (m.paraMg && para && !paraPlaced) { main.appendChild(para); paraPlaced = true; }
      main.appendChild(medCard(m, now, null, allSlots));
    });
    if (para && !paraPlaced) main.appendChild(para);

    main.appendChild(btn('Add bowels, pain or a note', 'plain wide', function () { editEntry(null); }));
    main.appendChild(btn('Read a photo of my sheet', 'plain wide', photoStart));
  }

  /* ---------- entry sheet (add or edit a log row) ---------- */

  function toLocalInput(t) {
    var d = new Date(t), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  // The fields of one log row. Used to add or edit a row in the log, and to change a row read from a photo.
  function entryFields(draft) {
    var when = el('input', { type: 'datetime-local', value: toLocalInput(draft.t) });
    var meds = S.config.meds.filter(function (m) { return !m.archived || draft.doses[m.id]; });
    var steppers = meds.map(function (m) {
      var step = Math.min.apply(null, m.doses) < 1 ? 0.5 : 1;
      var out = el('output', { text: L.fmtNum(draft.doses[m.id] || 0) });
      function bump(d) {
        var v = Math.max(0, (draft.doses[m.id] || 0) + d);
        if (v) draft.doses[m.id] = v; else delete draft.doses[m.id];
        out.textContent = L.fmtNum(v);
      }
      return el('div', { class: 'stepper' }, el('span', { class: 'name', text: L.medLabel(m) }),
        el('span', { class: 'ctl' },
          el('button', { type: 'button', class: 'iconbtn', 'aria-label': 'One less ' + m.name, onclick: function () { bump(-step); } }, '−'),
          out,
          el('button', { type: 'button', class: 'iconbtn', 'aria-label': 'One more ' + m.name, onclick: function () { bump(step); } }, '+')));
    });
    var bowels = el('select', null, BOWELS.map(function (b) {
      return el('option', { value: b[0], selected: String(draft.bowels === null ? '' : draft.bowels) === b[0] }, b[1]);
    }));
    var painOpts = [el('option', { value: '', selected: draft.pain === null }, 'Not recorded')];
    for (var i = 0; i <= 10; i++) painOpts.push(el('option', { value: String(i), selected: draft.pain === i }, i + (i === 0 ? ' (none)' : i === 10 ? ' (worst)' : '')));
    var pain = el('select', null, painOpts);
    var note = el('textarea', { value: draft.note || '', rows: '3' });
    return {
      body: [field('When', null, when),
        meds.length ? el('div', { class: 'field' }, 'Medicines taken', steppers) : null,
        field('Bowels', 'Bristol stool type', bowels), field('Pain', '0 to 10', pain), field('Notes', null, note)],
      collect: function (id) {
        var t = new Date(when.value).getTime();
        if (!isFinite(t)) { toast('Set the date and time.'); return null; }
        return L.normaliseEntry({ id: id, t: t, doses: draft.doses, bowels: bowels.value, pain: pain.value, note: note.value.trim() });
      }
    };
  }
  function emptyEntry(e) { return !Object.keys(e.doses).length && e.bowels === null && e.pain === null && !e.note; }

  function editEntry(existing) {
    var draft = existing ? JSON.parse(JSON.stringify(existing)) : { id: null, t: nowMinute(), doses: {}, bowels: null, pain: null, note: '' };
    var form = entryFields(draft);
    function collect() { return form.collect(existing ? existing.id : null); }
    function commit(entry) {
      closeSheet();
      if (existing) {
        S.entries = S.entries.map(function (e) { return e.id === existing.id ? entry : e; });
        pushUndo({ op: 'edit', before: existing, label: 'edit to ' + L.fmtTime(existing.t) + ' entry' });
        save(); render();
        toast('Saved.', 'Undo', undo);
      } else {
        addEntry(entry, L.entryText(S.config, entry) || 'entry');
      }
    }
    function onSave() {
      var entry = collect();
      if (!entry) return;
      if (emptyEntry(entry)) { toast('Nothing to save yet.'); return; }
      var changed = !existing || existing.t !== entry.t || JSON.stringify(existing.doses) !== JSON.stringify(entry.doses);
      var others = S.entries.filter(function (e) { return !existing || e.id !== existing.id; }).concat(entry);
      var warnings = changed ? L.entryWarnings(S.config, others, entry) : [];
      if (changed) {
        Object.keys(entry.doses).forEach(function (id) {
          var m = L.findMed(S.config, id);
          if (m && m.caution && !(existing && existing.doses[id])) warnings.push({ code: 'caution', text: m.name + ': ' + m.caution });
        });
      }
      if (!warnings.length) { commit(entry); return; }
      openSheet('Check before saving',
        [el('p', { class: 'big', text: L.fmtWhen(entry.t, Date.now()) }), warnList(warnings), el('p', { class: 'muted small', text: 'You can still save it.' })],
        [btn("Don't save", 'plain', closeSheet), btn('Save anyway', 'warn', function () { commit(entry); })]);
    }
    function onDelete() {
      closeSheet();
      S.entries = S.entries.filter(function (e) { return e.id !== existing.id; });
      pushUndo({ op: 'delete', before: existing, label: 'delete of ' + L.fmtTime(existing.t) + ' entry' });
      save(); render();
      toast('Entry deleted.', 'Undo', undo);
    }

    openSheet(existing ? 'Edit entry' : 'Add entry',
      form.body,
      [btn('Cancel', 'plain', closeSheet), existing ? btn('Delete', 'danger', onDelete) : null, btn('Save', '', onSave)]);
  }

  /* ---------- Log screen ---------- */

  function totalsCard(now) {
    var doses = L.dosesBefore(S.entries, now), items = [];
    S.config.meds.forEach(function (m) {
      var tot = L.total24(doses, m.id, now);
      if (m.archived && !tot) return;
      items.push(el('li', null, el('span', { text: L.medLabel(m) }),
        el('b', null, L.fmtNum(tot) + ' of ', m.maxPer24 === null ? notSet() : L.fmtNum(m.maxPer24))));
    });
    if (S.config.meds.some(function (m) { return m.paraMg; })) {
      items.push(el('li', null, el('span', { text: 'Paracetamol, all brands' }),
        el('b', null, L.fmtNum(L.paraTotal24(S.config, doses, now)) + ' of ', S.config.paraLimitMg === null ? notSet() : L.fmtNum(S.config.paraLimitMg) + ' mg')));
    }
    return el('section', { class: 'card', 'data-card': 'totals' }, el('h3', { text: 'Last 24 hours' }),
      el('p', { class: 'muted small', text: 'Rolling total up to ' + L.fmtTime(now) + '.' }), el('ul', { class: 'totals' }, items));
  }

  // The column headings of the log stay on screen while the page scrolls, like frozen panes in a spreadsheet.
  // The table scrolls sideways inside its own box, so a heading row inside that box cannot stay put when the page
  // scrolls. A copy of the row sits on top of the real one, stays under the app's header, and follows the table sideways.
  var logX = 0, logWatch = null;
  function freezeHead(head, wrap) {
    var inner = head.firstChild, copy = inner.firstChild, table = wrap.firstChild;
    function fit() {
      if (!head.isConnected) return;
      var from = table.tHead.rows[0], to = copy.tHead.rows[0], i, w;
      document.documentElement.style.setProperty('--toph', Math.floor(document.querySelector('.top').getBoundingClientRect().height) + 'px');
      copy.style.width = table.getBoundingClientRect().width + 'px';
      for (i = 0; i < from.cells.length; i++) {
        w = from.cells[i].getBoundingClientRect().width + 'px';
        to.cells[i].style.width = w; to.cells[i].style.minWidth = w; to.cells[i].style.maxWidth = w;
      }
      to.style.height = from.getBoundingClientRect().height + 'px';
      head.style.marginBottom = -head.getBoundingClientRect().height + 'px';
      inner.scrollLeft = wrap.scrollLeft;
    }
    wrap.addEventListener('scroll', function () {
      logX = wrap.scrollLeft;
      if (inner.scrollLeft !== wrap.scrollLeft) inner.scrollLeft = wrap.scrollLeft;
    }, { passive: true });
    inner.addEventListener('scroll', function () {
      if (wrap.scrollLeft !== inner.scrollLeft) wrap.scrollLeft = inner.scrollLeft;
    }, { passive: true });
    if (logWatch) logWatch.disconnect();
    logWatch = null;
    if (window.ResizeObserver) {
      logWatch = new ResizeObserver(fit);
      logWatch.observe(table);
      logWatch.observe(document.querySelector('.top'));
    }
    wrap.scrollLeft = logX;                 // the screen is redrawn as time passes: keep the sideways position
    fit();
  }

  function renderLog(main) {
    var now = Date.now();
    main.appendChild(totalsCard(now));
    main.appendChild(el('div', { class: 'btnrow' },
      btn('Add entry', 'small', function () { editEntry(null); }),
      btn('Undo', 'plain small', undo),
      btn('Copy last 3 days', 'plain small', copyLast3),
      btn('Read a photo', 'plain small', photoStart)));
    main.appendChild(el('h2', { text: 'Log' }));

    // Newest first; rows logged in the same minute keep the latest tap on top.
    var rows = S.entries.map(function (e, i) { return [e, i]; })
      .sort(function (a, b) { return b[0].t - a[0].t || b[1] - a[1]; })
      .map(function (x) { return x[0]; });
    if (!rows.length) {
      main.appendChild(el('div', { class: 'card empty', text: 'Nothing logged yet. Doses you log on the Now screen appear here.' }));
      return;
    }
    var used = {};
    rows.forEach(function (e) { Object.keys(e.doses).forEach(function (id) { used[id] = true; }); });
    var cols = S.config.meds.filter(function (m) { return !m.archived || used[m.id]; });
    var ncols = cols.length + 4;
    var thead = el('thead', null, el('tr', null, el('th', { class: 'when', scope: 'col', text: 'Time' }),
      cols.map(function (m) { return el('th', { scope: 'col' }, m.name, m.strength ? el('div', { class: 'strength', text: m.strength }) : null); }),
      el('th', { scope: 'col', text: 'Bowels' }), el('th', { scope: 'col', text: 'Pain' }), el('th', { class: 'notes', scope: 'col', text: 'Notes' })));
    var tbody = el('tbody'), lastDay = null;
    rows.slice(0, logLimit).forEach(function (e) {
      var day = L.dayStart(e.t);
      if (day !== lastDay) {
        lastDay = day;
        tbody.appendChild(el('tr', { class: 'day' }, el('th', { colspan: String(ncols), scope: 'colgroup' }, el('span', { text: L.fmtDay(e.t, true) + (day === L.dayStart(now) ? ' (today)' : '') }))));
      }
      var warns = L.entryWarnings(S.config, S.entries, e);
      var open = function () { editEntry(e); };
      tbody.appendChild(el('tr', { class: 'row', 'data-entry': e.id, onclick: open },
        el('td', { class: 'when' },
          el('button', { type: 'button', class: 'rowbtn', 'aria-label': 'Edit entry at ' + L.fmtTime(e.t), onclick: function (ev) { ev.stopPropagation(); open(); } }, L.fmtTime(e.t)),
          warns.length ? el('div', { class: 'warnmark small', title: warns.map(function (w) { return w.text; }).join(' '), text: warnWord(warns) }) : null),
        cols.map(function (m) { return el('td', { class: 'q', text: e.doses[m.id] ? L.fmtNum(e.doses[m.id]) : '' }); }),
        el('td', { text: e.bowels === null ? '' : e.bowels === 'none' ? 'none' : 'type ' + e.bowels }),
        el('td', { text: e.pain === null ? '' : String(e.pain) }),
        el('td', { class: 'notes', text: e.note || '' })));
    });
    var wrap = el('div', { class: 'logwrap' }, el('table', { class: 'log' }, thead, tbody));
    var head = el('div', { class: 'loghead', 'aria-hidden': 'true' },
      el('div', { class: 'logheadin' }, el('table', { class: 'log' }, thead.cloneNode(true))));
    main.appendChild(el('div', { class: 'logbox' }, head, wrap));
    freezeHead(head, wrap);
    main.appendChild(el('p', { class: 'muted small', text: 'Tap a row to edit or delete it. Swipe sideways to see every column.' }));
    if (rows.length > logLimit) main.appendChild(btn('Show older entries', 'plain wide', function () { logLimit += 200; render(); }));
  }

  function warnWord(warns) {
    var soon = warns.some(function (w) { return w.code === 'too-soon' || w.code === 'opioid-gap'; });
    var over = warns.some(function (w) { return w.code === 'over-max' || w.code === 'over-para'; });
    return soon && over ? 'too soon, over limit' : soon ? 'too soon' : 'over limit';
  }

  /* ---------- copy, backup, restore ---------- */

  function copyLast3() {
    var text = L.buildCopyText(S.config, S.entries, Date.now(), 3);
    var box = el('textarea', { class: 'copybox', readOnly: true, value: text, 'aria-label': 'Last 3 days as text' });
    var status = el('p', { class: 'muted', text: 'Copying…' });
    openSheet('Last 3 days', [status, box], [btn('Close', 'plain', closeSheet), btn('Copy again', '', doCopy)]);
    function fallback() {
      box.focus(); box.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      status.textContent = ok ? 'Copied. Paste it into a message or email.' : 'Could not copy automatically. Press and hold the text below, then choose Copy.';
    }
    function doCopy() {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { status.textContent = 'Copied. Paste it into a message or email.'; }, fallback);
      } else fallback();
    }
    doCopy();
  }

  function backup() {
    var now = Date.now(), d = new Date(now), p = function (n) { return (n < 10 ? '0' : '') + n; };
    var name = 'meds-backup-' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '.json';
    var url = URL.createObjectURL(new Blob([L.makeBackup(S.config, S.entries, now, S.fixes)], { type: 'application/json' }));
    var a = el('a', { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
    S.lastBackup = now;
    save();
    render();
    toast('Backup saved to your Downloads as ' + name + '.');
  }

  function restoreFrom(file) {
    var reader = new FileReader();
    reader.onerror = function () { toast('Could not read that file.'); };
    reader.onload = function () {
      var data;
      try { data = L.parseBackup(String(reader.result)); } catch (e) { toast('That is not a Meds backup file.'); return; }
      openSheet('Restore this backup?',
        [el('p', { text: file.name }),
          el('p', { class: 'big', text: data.entries.length + ' log entries, ' + data.config.meds.filter(function (m) { return !m.archived; }).length + ' medicines' }),
          el('p', { class: 'flag', text: 'This replaces the ' + S.entries.length + ' log entries and all settings on this phone now. Undo is available straight afterwards.' })],
        [btn('Cancel', 'plain', closeSheet), btn('Restore', 'warn', function () {
          closeSheet();
          if (data.fixes.length && !S.fixes.length) S.fixes = data.fixes;
          replaceAll(data.config, data.entries, 'restore from backup');
          toast('Backup restored.', 'Undo', undo);
        })]);
    };
    reader.readAsText(file);
  }

  function replaceAll(config, entries, label) {
    pushUndo({ op: 'replace', config: S.config, entries: S.entries, label: label });
    S.config = config;
    S.entries = entries;
    save();
    render();
  }

  /* ---------- Settings screen ---------- */

  function medSummary(m) {
    var d = m.doses.map(L.fmtNum).join(' or ') + ' ' + m.unit + (m.doses[m.doses.length - 1] === 1 && m.doses.length === 1 ? '' : 's');
    var bits = [d, m.times.length ? 'at ' + m.times.map(function (hm) { return L.fmtTime(slotMs(Date.now(), hm)); }).join(', ') : 'as needed',
      'min gap ' + (m.minGapH === null ? 'not set' : L.fmtNum(m.minGapH) + ' h'),
      '24 h limit ' + (m.maxPer24 === null ? 'not set' : L.fmtNum(m.maxPer24))];
    if (m.paraMg) bits.push(L.fmtNum(m.paraMg) + ' mg paracetamol each');
    if (m.opioid) bits.push('opioid');
    if (m.activeH !== null) bits.push('active ' + L.fmtNum(m.activeH) + ' h');
    if (m.caution) bits.push('note: ' + m.caution);
    return bits.join(' · ');
  }

  function numInput(value, step) {
    return el('input', { type: 'number', inputmode: 'decimal', min: '0', step: step || 'any', value: value === null ? '' : String(value), placeholder: 'not set' });
  }

  /* ---------- reading a photo of a handwritten sheet ----------
     The only part of the app that talks to a server. It is off until the person saves their own key, and the
     rows that come back are shown for checking: nothing is added to the log without a tick. A photo taken with
     no connection is kept on the phone and read later, and a row the person changes is kept as a correction. */

  var AI_KEY = KEY + '.aikey';       // kept apart from the saved state, so it never reaches a backup or a setup link
  var PHOTO_SENT = 'Reading a photo sends it to Anthropic\'s AI service, with your medicine names, strengths and dose sizes, the notes above and your saved corrections. ' +
    'Your log is not sent. A photo is kept on this phone only until it has been read. The service bills your key for each photo.';
  var PHOTO_MAX = 2576;              // longest side the service reads at full detail
  var SIMILAR_WINDOW = 20 * L.MIN;   // a row this close to a logged one, with the same medicines, is treated as the same event
  var PHOTO_WAITING_MAX = 8;         // photos kept unread at once
  var PHOTO_TRIES = 6;               // after this many failed tries a photo waits for the person to ask again

  function aiKey() { try { return window.localStorage.getItem(AI_KEY) || ''; } catch (e) { return ''; } }
  function setAiKey(v) {
    try {
      if (v) window.localStorage.setItem(AI_KEY, v); else window.localStorage.removeItem(AI_KEY);
      return true;
    } catch (e) { return false; }
  }

  var readerLoading = null;
  function loadReader() {
    if (window.MedsAI) return Promise.resolve(window.MedsAI);
    if (!readerLoading) {
      readerLoading = new Promise(function (resolve, reject) {
        var tag = document.createElement('script');
        tag.src = 'ai/reader.js';
        tag.onload = function () { if (window.MedsAI) resolve(window.MedsAI); else reject(new Error('reader')); };
        tag.onerror = function () { readerLoading = null; tag.remove(); reject(new Error('reader')); };
        document.head.appendChild(tag);
      });
    }
    return readerLoading;
  }

  // The photo the right way up, no larger than the service reads, as JPEG.
  function preparePhoto(file) {
    if (!window.createImageBitmap) return Promise.reject(new Error('photo'));
    return createImageBitmap(file, { imageOrientation: 'from-image' })
      .catch(function () { return createImageBitmap(file); })
      .then(function (bmp) {
        var scale = Math.min(1, PHOTO_MAX / Math.max(bmp.width, bmp.height));
        var c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(bmp.width * scale));
        c.height = Math.max(1, Math.round(bmp.height * scale));
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        if (bmp.close) bmp.close();
        var url = c.toDataURL('image/jpeg', 0.9);
        return url.slice(url.indexOf(',') + 1);
      }, function () { throw new Error('photo'); });
  }
  // When the photo was taken, as far as the file says: a photo chosen from the gallery may be days old,
  // and the dates on the sheet are worked out from it.
  function photoTime(file) {
    var now = Date.now(), t = Number(file && file.lastModified);
    return t > now - 60 * L.DAY && t <= now ? t : now;
  }

  /* ---------- photos waiting to be read ----------
     Each photo is kept on this phone, in the browser's own database, from when it is taken until its rows
     have been dealt with. One record: { id, t (when taken), data (JPEG, until read), state, tries, last, err, out }.
     state: 'wait' to be read; 'stuck' could not be read and waits for the person; 'read' rows ready to check. */

  var Q = [], qReady = false, qBusy = null, qDb = null, qChain = Promise.resolve();
  function qOpen() {
    if (!qDb) {
      qDb = new Promise(function (resolve, reject) {
        var r;
        try { r = window.indexedDB.open('meds-photos', 1); } catch (e) { reject(e); return; }
        r.onupgradeneeded = function () { r.result.createObjectStore('photos', { keyPath: 'id' }); };
        r.onsuccess = function () { resolve(r.result); };
        r.onerror = function () { reject(r.error); };
      });
    }
    return qDb;
  }
  function qTx(mode, work) {
    return qOpen().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('photos', mode), req = work(tx.objectStore('photos'));
        tx.oncomplete = function () { resolve(req ? req.result : undefined); };
        tx.onerror = tx.onabort = function () { reject(tx.error); };
      });
    });
  }
  function qLoad() {
    return qTx('readonly', function (store) { return store.getAll(); }).then(function (all) {
      var held = Q.filter(function (r) { return r.temp; });      // photos this phone would not store
      Q = (all || []).concat(held).sort(function (a, b) { return a.t - b.t; });
    }, function () { /* no database here: photos are held only while Meds is open */ }).then(function () { qReady = true; });
  }
  function qPut(rec) {
    if (Q.every(function (r) { return r.id !== rec.id; })) Q.push(rec);
    else Q = Q.map(function (r) { return r.id === rec.id ? rec : r; });
    Q.sort(function (a, b) { return a.t - b.t; });
    var copy = {};
    Object.keys(rec).forEach(function (k) { if (k !== 'temp') copy[k] = rec[k]; });
    return qTx('readwrite', function (store) { store.put(copy); }).then(function () { rec.temp = false; }, function () { rec.temp = true; });
  }
  function qDel(id) {
    Q = Q.filter(function (r) { return r.id !== id; });
    return qTx('readwrite', function (store) { store.delete(id); }).catch(function () { /* nothing stored to remove */ });
  }
  function showQueue() { if (!sheetOpen && view === 'now') render(); }

  function failText(e) {
    return e && e.kind ? e.message
      : e && e.message === 'photo' ? 'That photo could not be opened. Try taking it again.'
        : e && e.message === 'reader' ? 'The photo reader could not be loaded.'
          : 'The reading came back in a form Meds could not use.';
  }

  // Reads one photo. Resolves with the record once it has been stored as read, waiting again or stuck.
  // Reads run one at a time. A read that is cancelled leaves the record as it was.
  function readRec(rec, signal) {
    var run = qChain.then(function () {
      if (signal && signal.aborted) return rec;
      qBusy = rec.id;
      showQueue();
      var prompt = L.readPrompt(S.config, rec.t, S.prefs.readNotes, S.fixes);
      return loadReader().then(function (ai) {
        return ai.read({ apiKey: aiKey(), image: rec.data, mediaType: 'image/jpeg', system: prompt.system, text: prompt.text,
          schema: L.readSchema(S.config), signal: signal });
      }).then(function (res) {
        L.rowsFromRead(res.output, S.config, Date.now());      // throws when the answer cannot be used
        rec.state = 'read'; rec.out = res.output; rec.data = null; rec.err = null;
        return qPut(rec);
      }).catch(function (e) {
        if (e && e.kind === 'cancelled') return null;
        var kind = e && e.kind ? e.kind : e && e.message === 'reader' ? 'offline' : 'output';
        var later = kind === 'offline' || kind === 'busy' || kind === 'service';
        rec.tries = (rec.tries || 0) + 1;
        rec.last = Date.now();
        rec.err = { kind: kind, text: failText(e) };
        rec.state = later && rec.tries < PHOTO_TRIES ? 'wait' : 'stuck';
        return qPut(rec);
      }).then(function () { qBusy = null; return rec; });
    });
    qChain = run.catch(function () { qBusy = null; });
    return run;
  }

  // With a connection and Meds on screen, read the oldest photo that is waiting. Nothing opens by itself:
  // the Now screen shows that the rows are ready to check.
  function pump() {
    if (!qReady || qBusy || document.hidden || navigator.onLine === false || !aiKey()) return;
    function go() {
      return qLoad().then(function () {
        var now = Date.now();
        var rec = Q.filter(function (r) {
          return r.state === 'wait' && r.data && now - (r.last || 0) >= Math.min(30, Math.pow(2, r.tries || 0) - 1) * L.MIN;
        })[0];
        if (!rec || qBusy) return null;
        return readRec(rec).then(function (r) {
          showQueue();
          if (r.state === 'read' && !sheetOpen) toast('A photo has been read. Check its rows.', 'Check', function () { reviewRec(r); });
        });
      });
    }
    // If Meds is open twice, only one of them reads.
    if (navigator.locks && navigator.locks.request) {
      navigator.locks.request('meds-photo-read', { ifAvailable: true }, function (lock) { return lock ? go() : null; }).catch(function () { /* try again later */ });
    } else go();
  }

  function deletePhoto(rec) {
    var read = rec.state === 'read';
    openSheet(read ? 'Delete this reading?' : 'Delete this photo?',
      [el('p', { text: read ? 'Its rows have not been added to your log.' : 'It has not been read. Nothing from it is in your log.' })],
      [btn('Keep it', 'plain', closeSheet), btn('Delete', 'danger', function () {
        closeSheet();
        qDel(rec.id).then(render);
        toast(read ? 'Reading deleted.' : 'Photo deleted.');
      })]);
  }

  // The Now screen says what is waiting: a photo still to read, one that could not be read, or rows to check.
  function photoCards(now) {
    return Q.map(function (rec) {
      var when = 'Photo from ' + L.fmtWhen(rec.t, now), busy = qBusy === rec.id, lines, buttons;
      if (rec.state === 'read') {
        var n = 0;
        try { n = L.rowsFromRead(rec.out, S.config, now).rows.length; } catch (e) { n = 0; }
        lines = [el('p', null, el('strong', { text: when + ' has been read.' })),
          el('p', { class: 'muted', text: 'Nothing from it is in your log until you have checked the rows.' })];
        buttons = [btn(n === 1 ? 'Check 1 row' : 'Check ' + n + ' rows', 'small', function () { reviewRec(rec); }), btn('Delete', 'plain small', function () { deletePhoto(rec); })];
      } else if (rec.state === 'stuck') {
        lines = [el('p', null, el('strong', { text: when + ' was not read.' })),
          el('p', { class: 'flag', text: (rec.err && rec.err.text) || 'It could not be read.' })];
        buttons = [btn('Try again', 'small', function () { readInFront(rec); }), btn('Delete', 'plain small', function () { deletePhoto(rec); })];
      } else {
        var offline = navigator.onLine === false;
        lines = [el('p', null, el('strong', { text: when + (busy ? ' is being read.' : ' is waiting to be read.') })),
          el('p', { class: 'muted', text: busy ? 'This can take up to a minute.'
            : !aiKey() ? 'Photo reading is off. Add a key in Settings to read it.'
              : offline ? 'There is no connection. It will be read when you are back in range and Meds is open.'
                : (rec.err && rec.err.text ? rec.err.text + ' ' : '') + 'It will be tried again while Meds is open.' }),
          rec.temp ? el('p', { class: 'flag', text: 'This phone would not store the photo, so it is kept only while Meds stays open.' }) : null];
        buttons = [busy || offline || !aiKey() ? null : btn('Read now', 'small', function () { readInFront(rec); }),
          busy ? null : btn('Delete', 'plain small', function () { deletePhoto(rec); })];
      }
      return el('section', { class: 'card quiet', 'data-card': 'photo-' + rec.state, 'data-photo': rec.id }, lines, el('div', { class: 'btnrow' }, buttons));
    });
  }

  function photoStart() {
    if (!aiKey()) {
      openSheet('Photo reading is off',
        [el('p', { text: 'To read a photo of your handwritten sheet, Meds needs a key for the AI service that does the reading. Add one in Settings, under Photo reading.' })],
        [btn('Not now', 'plain', closeSheet), btn('Open Settings', '', function () { closeSheet(); setView('settings'); })]);
      return;
    }
    if (Q.filter(function (r) { return r.state !== 'read'; }).length >= PHOTO_WAITING_MAX) {
      openSheet('Too many photos waiting',
        [el('p', { text: PHOTO_WAITING_MAX + ' photos are already waiting to be read. Read or delete some of them on the Now screen first.' })],
        [btn('Close', 'plain', closeSheet)]);
      return;
    }
    function chooser(camera) {
      var input = el('input', { type: 'file', accept: 'image/*', capture: camera ? 'environment' : null, hidden: true });
      input.addEventListener('change', function () { if (input.files[0]) photoPicked(input.files[0]); });
      return input;
    }
    var cam = chooser(true), pick = chooser(false);
    openSheet('Read a photo of your sheet',
      [el('p', { text: 'Photograph the whole sheet square on, in good light, with the dates in view.' }),
        navigator.onLine === false ? el('p', { class: 'flag info', text: 'There is no connection. Take the photo now and Meds keeps it on this phone, then reads it when you are back in range.' }) : null,
        btn('Take a photo', 'wide', function () { cam.click(); }),
        btn('Choose a photo', 'plain wide', function () { pick.click(); }),
        cam, pick,
        el('p', { class: 'muted small', text: PHOTO_SENT.replace('the notes above', 'your handwriting notes') })],
      [btn('Cancel', 'plain', closeSheet)]);
  }

  // The sheet shown while a photo is read with the person waiting. cancelled() runs if they close it first.
  function readingSheet(data, cancelled) {
    var status = el('p', { class: 'big', role: 'status', text: data ? 'Reading the handwriting…' : 'Getting the photo ready…' });
    var holder = el('div', { class: 'photoprev' });
    var ui = {
      over: false, ctrl: window.AbortController ? new AbortController() : null,
      show: function (jpeg) { holder.appendChild(el('img', { src: 'data:image/jpeg;base64,' + jpeg, alt: 'The photo of your sheet' })); },
      say: function (text) { status.textContent = text; }
    };
    openSheet('Reading your sheet',
      [holder, status, el('p', { class: 'muted small', text: 'This can take up to a minute. Keep Meds open on the screen.' })],
      [btn('Cancel', 'plain', closeSheet)]);
    if (data) ui.show(data);
    onSheetGone = function () {
      if (ui.over) return;
      ui.over = true;
      if (ui.ctrl) ui.ctrl.abort();
      cancelled();
    };
    return ui;
  }

  // A photo just taken or chosen: keep it, then read it straight away if there is a connection.
  function photoPicked(file) {
    var rec = null;
    var ui = readingSheet(null, function () { if (rec) qDel(rec.id).then(showQueue); });
    preparePhoto(file).then(function (jpeg) {
      if (ui.over) return null;
      var now = Date.now();
      rec = { id: 'p' + now.toString(36) + Math.random().toString(36).slice(2, 7), t: photoTime(file), added: now, data: jpeg, state: 'wait', tries: 0, last: 0, err: null, out: null };
      ui.show(jpeg);
      return qPut(rec).then(function () {
        if (ui.over) { qDel(rec.id); return null; }
        if (navigator.onLine === false) { ui.over = true; keptSheet(rec, 'There is no connection.'); return null; }
        ui.say('Reading the handwriting…');
        return readRec(rec, ui.ctrl ? ui.ctrl.signal : undefined);
      });
    }).then(function (r) {
      if (!r) return;
      if (ui.over) { qDel(r.id).then(showQueue); return; }      // cancelled while the answer was on its way
      ui.over = true;
      afterRead(r);
    }).catch(function (e) {
      if (ui.over) return;
      ui.over = true;
      photoFailed(null, e);
    });
  }

  // "Read now" or "Try again" on a photo that is already kept. Cancelling leaves the photo where it was.
  function readInFront(rec) {
    if (qBusy) { toast('A photo is being read. Try again in a moment.'); return; }
    if (!aiKey()) { photoStart(); return; }
    if (navigator.onLine === false) { keptSheet(rec, 'There is no connection.'); return; }
    var ui = readingSheet(rec.data, showQueue);
    readRec(rec, ui.ctrl ? ui.ctrl.signal : undefined).then(function (r) {
      if (ui.over) { showQueue(); return; }
      ui.over = true;
      afterRead(r);
    });
  }

  function afterRead(rec) {
    if (rec.state === 'read') reviewRec(rec);
    else if (rec.state === 'wait') keptSheet(rec, rec.err && rec.err.text);
    else photoFailed(rec);
  }

  function keptSheet(rec, why) {
    openSheet('Kept to read later',
      [why ? el('p', { class: 'flag info', role: 'status', text: why }) : null,
        el('p', { text: rec.temp ? 'This phone would not store the photo, so it is kept only while Meds stays open. With a connection, Meds reads it and shows the rows for you to check.'
          : 'The photo is kept on this phone. When there is a connection and Meds is open, it is read and the rows are shown for you to check.' }),
        el('p', { class: 'muted small', text: 'Nothing was added to your log.' })],
      [btn('Delete photo', 'danger', function () { closeSheet(); qDel(rec.id).then(render); toast('Photo deleted.'); }), btn('OK', '', closeSheet)]);
    showKept();
  }
  // Behind the sheet, bring the Now screen to where the kept photo is listed, at the top.
  function showKept() {
    if (view !== 'now') { view = 'now'; }
    render();
    window.scrollTo(0, 0);
  }

  // rec: a kept photo that could not be read. With no rec, the photo never got as far as being kept.
  function photoFailed(rec, e) {
    var key = rec && rec.err && rec.err.kind === 'key';
    openSheet('The photo was not read',
      [el('p', { class: 'flag', role: 'alert', text: rec ? rec.err.text : failText(e) }),
        el('p', { class: 'muted small', text: 'Nothing was added to your log.' + (rec ? ' The photo is still on this phone.' : '') })],
      rec ? [btn('Delete photo', 'danger', function () { closeSheet(); qDel(rec.id).then(render); toast('Photo deleted.'); }),
        key ? btn('Open Settings', '', function () { closeSheet(); setView('settings'); }) : btn('Try again', '', function () { readInFront(rec); })]
        : [btn('Close', 'plain', closeSheet), btn('Try again', '', photoStart)]);
    if (rec) showKept(); else render();
  }

  /* ---------- checking the rows read from a photo ---------- */

  function reviewRec(rec) {
    var res;
    try { res = L.rowsFromRead(rec.out, S.config, Date.now()); } catch (e) {
      rec.state = 'stuck'; rec.err = { kind: 'output', text: failText(null) };
      qPut(rec).then(function () { photoFailed(rec); });
      return;
    }
    res.rows.forEach(function (row) { row.on = !row.future && !row.unsure && !L.similarEntry(S.entries, row.entry, SIMILAR_WINDOW); });
    reviewRows({ rec: rec, rows: res.rows, skipped: res.skipped, comment: res.comment });
  }

  // The rows read from the photo, for the person to check. Only ticked rows are added.
  // A row they change here is remembered as a correction, to read their writing better next time.
  function reviewRows(st) {
    var now = Date.now();
    function done() { qDel(st.rec.id).then(showQueue); }
    var extras = [
      st.comment ? el('p', { class: 'flag info', text: 'About the photo: ' + st.comment }) : null,
      st.skipped.length ? el('p', { class: 'flag', text: 'Left out because they could not be used: ' + st.skipped.join('; ') + '.' }) : null
    ];
    if (!st.rows.length) {
      done();
      openSheet('No rows were read', [el('p', { text: 'Nothing on this photo could be read as a row of your sheet.' }), extras,
        el('p', { class: 'muted small', text: 'Nothing was added to your log.' })],
      [btn('Close', 'plain', closeSheet), btn('Try another photo', '', photoStart)]);
      return;
    }
    var add = btn('', 'wide', function () {
      var picked = st.rows.filter(function (row) { return row.on && !row.future; });
      var learnt = [];
      picked.forEach(function (row) { if (row.fixed) learnt = learnt.concat(L.corrections(row.read, row.entry)); });
      var r = L.mergeEntries(S.entries, picked.map(function (row) { return row.entry; }));
      if (learnt.length) S.fixes = L.addFixes(S.fixes, learnt, Date.now());
      closeSheet();
      done();
      replaceAll(S.config, r.entries, 'adding ' + r.added + ' rows from a photo');
      setView('log');
      toast('Added ' + r.added + (r.added === 1 ? ' row' : ' rows') + ' from the photo' + (r.skipped ? ', skipped ' + r.skipped + ' already there' : '') + '.' +
        (learnt.length ? ' Your ' + (learnt.length === 1 ? 'change is' : 'changes are') + ' saved to read your writing better next time.' : ''), 'Undo', undo);
    });
    function refresh() {
      var n = st.rows.filter(function (row) { return row.on && !row.future; }).length;
      add.textContent = n ? 'Add ' + n + (n === 1 ? ' ticked row' : ' ticked rows') + ' to my log' : 'No rows ticked';
      add.disabled = !n;
    }
    var nodes = st.rows.map(function (row, i) {
      var e = row.entry, twin = L.similarEntry(S.entries, e, SIMILAR_WINDOW), flags = [];
      if (row.future) flags.push(el('p', { class: 'flag', text: 'This time has not happened yet, so it cannot be added. If the row is real, change it to the right time.' }));
      if (row.fixed) flags.push(el('p', { class: 'flag info', text: 'You changed this row.' }));
      else if (row.unsure) flags.push(el('p', { class: 'flag', text: 'Check: ' + row.unsure }));
      if (row.unmatched.length && e.note.indexOf('Not matched to a medicine') >= 0) flags.push(el('p', { class: 'flag', text: 'No medicine in Settings matches ' + row.unmatched.join(', ') + '. It is kept in the note only and does not count towards totals.' }));
      if (twin) {
        flags.push(el('p', { class: 'flag info', text: 'Looks like a row already in your log: ' + L.fmtWhen(twin.t, now) + ', ' + (L.entryText(S.config, twin) || 'nothing recorded') + '.' }));
      }
      var box = el('input', { type: 'checkbox', checked: row.on && !row.future, disabled: row.future, onchange: function () { row.on = box.checked; refresh(); } });
      return el('div', { class: 'readrow' + (flags.length ? ' held' : ''), 'data-row': String(e.t) },
        el('label', { class: 'check' }, box, el('span', null, el('strong', { text: L.fmtDay(e.t) + ', ' + L.fmtTime(e.t) }),
          el('span', { class: 'rowtext', text: L.entryText(S.config, e) || '(nothing recorded)' }))),
        flags,
        el('button', { type: 'button', class: 'linkbtn', onclick: function () { changeRow(st, i); } }, 'Change this row'));
    });
    var held = st.rows.filter(function (row) { return !row.on || row.future; }).length;
    openSheet('Check these ' + st.rows.length + (st.rows.length === 1 ? ' row' : ' rows'),
      [el('p', { text: 'Check each row against your sheet. Only ticked rows are added. If a row was read wrongly, change it here: Meds remembers what it got wrong.' }),
        held ? el('p', { class: 'muted small', text: held + (held === 1 ? ' row is' : ' rows are') + ' not ticked: each says why. Tick one only if it is right and not already in your log.' }) : null,
        extras,
        el('div', { class: 'readrows' }, nodes),
        add],
      [btn('Add nothing', 'plain', function () { closeSheet(); done(); toast('Nothing was added.'); })]);
    refresh();
  }

  function changeRow(st, i) {
    var row = st.rows[i], form = entryFields(JSON.parse(JSON.stringify(row.entry)));
    openSheet('Change this row',
      [el('p', { class: 'muted small', text: 'Set it to what your sheet says.' }), form.body],
      [btn('Back', 'plain', function () { reviewRows(st); }), btn('Save change', '', function () {
        var e = form.collect(row.entry.id);
        if (!e) return;
        if (emptyEntry(e)) { toast('This row has nothing in it. Untick it instead.'); return; }
        row.entry = e;
        row.fixed = true;
        row.future = e.t > Date.now();
        row.on = !row.future;
        reviewRows(st);
      })]);
  }

  // The saved corrections, in words, with a way to forget any of them.
  function showFixes() {
    if (!S.fixes.length) { closeSheet(); render(); return; }
    openSheet('Corrections saved on this phone',
      [el('p', { class: 'muted small', text: 'Each one is something Meds read wrongly from a photo and you put right. They are sent with later photos.' }),
        el('div', { class: 'readrows' }, S.fixes.map(function (f, i) {
          return el('div', { class: 'readrow fixrow' }, el('p', { text: L.fixText(S.config, f, false) }),
            el('button', { type: 'button', class: 'linkbtn', onclick: function () { S.fixes.splice(i, 1); save(); showFixes(); } }, 'Forget this'));
        }))],
      [btn('Forget all', 'danger', function () { S.fixes = []; save(); closeSheet(); render(); toast('Corrections forgotten.'); }),
        btn('Close', '', function () { closeSheet(); render(); })]);
  }

  function renderSettings(main) {
    var meds = S.config.meds.filter(function (m) { return !m.archived; });
    main.appendChild(el('h2', { text: 'Medicines' }));
    meds.forEach(function (m, i) {
      main.appendChild(el('section', { class: 'card', 'data-med': m.id }, el('div', { class: 'medrow' },
        el('div', { class: 'grow' }, el('h3', { text: L.medLabel(m) }), el('p', { class: 'muted small', text: medSummary(m) })),
        el('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Move ' + m.name + ' up', disabled: i === 0, onclick: function () { moveMed(m.id, -1); } }, '↑'),
        el('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Move ' + m.name + ' down', disabled: i === meds.length - 1, onclick: function () { moveMed(m.id, 1); } }, '↓')),
      el('div', { class: 'btnrow' }, btn('Edit', 'plain small', function () { editMed(m); }))));
    });
    main.appendChild(btn('Add a medicine', 'wide', function () { editMed(null); }));

    main.appendChild(el('h2', { text: 'Shared rules' }));
    var para = numInput(S.config.paraLimitMg), gap = numInput(S.config.opioidGapH);
    function saveRules() {
      S.config.paraLimitMg = L.num(para.value);
      S.config.opioidGapH = L.num(gap.value);
      save();
      toast('Saved.');
    }
    para.addEventListener('change', saveRules);
    gap.addEventListener('change', saveRules);
    main.appendChild(el('section', { class: 'card' },
      field('Paracetamol limit in 24 hours (mg)', 'One total across every medicine that contains paracetamol. Blank means not set.', para),
      field('Minimum gap between two different opioids (hours)', 'Applies either way round. Blank means not set.', gap)));

    main.appendChild(el('h2', { text: 'Reminders' }));
    var lead = numInput(S.prefs.lead);
    lead.addEventListener('change', function () { S.prefs.lead = L.num(lead.value) || 30; lead.value = String(S.prefs.lead); save(); checkReminders(); toast('Saved.'); });
    function prefCheck(key, label, after) {
      var box = el('input', { type: 'checkbox', checked: S.prefs[key] });
      box.addEventListener('change', function () { S.prefs[key] = box.checked; save(); if (after) after(); checkReminders(); });
      return el('label', { class: 'check' }, box, label);
    }
    main.appendChild(el('section', { class: 'card', 'data-card': 'reminders' },
      prefCheck('remind', 'Flash and buzz when a dose is coming up', unlockAudio),
      field('How many minutes before', 'It alerts this long before a dose is due or next allowed, and again at the time.', lead),
      prefCheck('beep', 'Beep as well'),
      prefCheck('wake', 'Keep the screen on while Meds is open', applyWake),
      el('div', { class: 'btnrow' }, btn('Test the reminder', 'plain wide', testReminder)),
      el('p', { class: 'muted small', text: 'Reminders only work while Meds is open on the screen. They cannot sound when the app is closed or the phone is locked. Each medicine can be left out in its own settings.' })));

    main.appendChild(el('h2', { text: 'Stop alarm' }));
    var code = el('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '8', value: S.prefs.code, placeholder: 'not set' });
    code.addEventListener('change', function () {
      S.prefs.code = code.value.replace(/\D/g, '').slice(0, 8);
      code.value = S.prefs.code;
      save();
      toast(S.prefs.code ? 'Code saved.' : 'No code of your own: the alarm will show one to type.');
    });
    main.appendChild(el('section', { class: 'card', 'data-card': 'alarm' },
      prefCheck('alarm', 'Red alarm, a reason and a code before logging a dose that is too soon or over a limit'),
      prefCheck('alarmSound', 'Sound the alarm'),
      field('Your own code (numbers, optional)', 'Blank: the alarm shows a 4-digit code to type. With your own code set, it is not shown. It is a speed bump, not a lock: anyone holding the phone can read or change it here.', code),
      el('p', { class: 'muted small', text: 'With the alarm off, the same doses get the plain amber "Check before logging" screen.' })));

    main.appendChild(el('h2', { text: 'Photo reading' }));
    var savedKey = aiKey();
    var keyIn = el('input', { type: 'password', autocomplete: 'off', placeholder: 'sk-ant-…', 'aria-label': 'Key for the AI service' });
    var notes = el('textarea', { rows: '3', value: S.prefs.readNotes, 'aria-label': 'Notes about your handwriting' });
    notes.addEventListener('change', function () { S.prefs.readNotes = notes.value.slice(0, 1000); save(); toast('Saved.'); });
    function saveKey() {
      var v = keyIn.value.trim();
      if (!/^sk-ant-\S{10,}$/.test(v)) { toast('That does not look like an Anthropic key. They start with sk-ant-.'); return; }
      if (!setAiKey(v)) { toast('This browser would not save the key.'); return; }
      render();
      toast('Key saved on this phone.');
      pump();
    }
    main.appendChild(el('section', { class: 'card', 'data-card': 'photo' },
      el('p', { text: 'Photograph your handwritten sheet and Meds reads the rows for you to check. Nothing goes into the log until you have ticked it.' }),
      el('p', { class: savedKey ? 'flag info' : 'muted', 'data-keystate': savedKey ? 'saved' : 'none',
        text: savedKey ? 'On. A key is saved on this phone (ending ' + savedKey.slice(-4) + ').' : 'Off. It needs a key for the AI service that does the reading.' }),
      field(savedKey ? 'Replace the key' : 'Key for the AI service', 'An Anthropic API key. It is kept on this phone only and is left out of backups and setup links.', keyIn),
      el('div', { class: 'btnrow' }, btn('Save key', 'plain', saveKey),
        savedKey ? btn('Remove key', 'danger', function () { setAiKey(''); render(); toast('Key removed. Photo reading is off.'); }) : null),
      field('Notes about your handwriting', 'Anything that helps read it: how you write a digit, your abbreviations, how you lay out the sheet. Sent with each photo.', notes),
      el('p', { 'data-fixes': String(S.fixes.length), text: (S.fixes.length
        ? S.fixes.length + (S.fixes.length === 1 ? ' correction is' : ' corrections are') + ' saved on this phone. '
        : 'No corrections saved yet. ') + 'When you change a row that was read from a photo, Meds keeps what was misread and what it should have been, and sends that with later photos so your writing is read better.' }),
      S.fixes.length ? el('div', { class: 'btnrow' }, btn('Show corrections', 'plain wide', showFixes)) : null,
      savedKey ? el('div', { class: 'btnrow' }, btn('Read a photo now', 'wide', photoStart)) : null,
      el('p', { class: 'muted small', text: PHOTO_SENT })));

    main.appendChild(el('h2', { text: 'Look' }));
    main.appendChild(el('section', { class: 'card' }, el('div', { class: 'seg', role: 'group', 'aria-label': 'Light or dark' },
      [['auto', 'Match phone'], ['light', 'Light'], ['dark', 'Dark']].map(function (o) {
        return el('button', { type: 'button', 'aria-pressed': String(S.theme === o[0]), onclick: function () { S.theme = o[0]; save(); applyTheme(); render(); } }, o[1]);
      }))));

    main.appendChild(el('h2', { text: 'Your data' }));
    var file = el('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: function () { if (file.files[0]) restoreFrom(file.files[0]); file.value = ''; } });
    main.appendChild(el('section', { class: 'card' },
      el('p', { text: 'Your medicines and log are stored on this phone only. Nothing is sent anywhere, except a photo you choose to have read under Photo reading.' }),
      el('p', { class: 'muted small', text: S.lastBackup ? 'Last backup: ' + L.fmtDay(S.lastBackup, true) + ', ' + L.fmtTime(S.lastBackup) + '.' : 'No backup made yet. Clearing Chrome\'s site data or uninstalling the app erases the log, so back up now and then.' }),
      el('div', { class: 'btnrow' }, btn('Copy last 3 days', 'plain wide', copyLast3)),
      el('div', { class: 'btnrow' }, btn('Back up to a file', 'wide', backup)),
      el('div', { class: 'btnrow' }, btn('Restore from a file', 'plain wide', function () { file.click(); }), file),
      el('div', { class: 'btnrow' }, btn('Erase everything', 'danger wide', eraseAll))));
    main.appendChild(el('p', { class: 'muted small', text: 'Meds ' + VERSION + ' · ' + S.entries.length + ' log entries on this phone.' }));
  }

  function moveMed(id, dir) {
    var visible = S.config.meds.filter(function (m) { return !m.archived; });
    var i = visible.map(function (m) { return m.id; }).indexOf(id), j = i + dir;
    if (j < 0 || j >= visible.length) return;
    var a = S.config.meds.indexOf(visible[i]), b = S.config.meds.indexOf(visible[j]);
    S.config.meds[a] = visible[j];
    S.config.meds[b] = visible[i];
    save();
    render();
  }

  function editMed(existing) {
    var m = existing || L.normaliseMed({ name: '' }, S.config.meds.length);
    var name = el('input', { type: 'text', value: existing ? m.name : '', autocomplete: 'off' });
    var strength = el('input', { type: 'text', value: m.strength, placeholder: 'e.g. 500 mg', autocomplete: 'off' });
    var unit = el('input', { type: 'text', value: m.unit, autocomplete: 'off' });
    var doses = el('input', { type: 'text', inputmode: 'decimal', value: m.doses.join(', '), autocomplete: 'off' });
    var usual = numInput(m.usual);
    usual.placeholder = 'choose each time';
    var gap = numInput(m.minGapH), max = numInput(m.maxPer24), para = numInput(m.paraMg), active = numInput(m.activeH);
    var opioid = el('input', { type: 'checkbox', checked: m.opioid });
    var caution = el('input', { type: 'text', value: m.caution, autocomplete: 'off' });
    var remind = el('input', { type: 'checkbox', checked: m.remind });
    var timesBox = el('div');
    function addTime(v) {
      var input = el('input', { type: 'time', value: v || '', 'aria-label': 'Set time' });
      var row = el('div', { class: 'timerow' }, input,
        el('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Remove this time', onclick: function () { row.remove(); } }, '×'));
      timesBox.appendChild(row);
    }
    m.times.forEach(addTime);

    function onSave() {
      if (!name.value.trim()) { toast('Give the medicine a name.'); name.focus(); return; }
      var times = Array.prototype.map.call(timesBox.querySelectorAll('input'), function (i) { return i.value; }).filter(Boolean);
      var next = L.normaliseMed({
        id: m.id, name: name.value, strength: strength.value, unit: unit.value, doses: doses.value, usual: usual.value, times: times,
        minGapH: gap.value, maxPer24: max.value, paraMg: para.value, opioid: opioid.checked, activeH: active.value, caution: caution.value, remind: remind.checked
      }, 0);
      if (existing) S.config.meds = S.config.meds.map(function (x) { return x.id === m.id ? next : x; });
      else S.config.meds.push(next);
      save();
      closeSheet();
      render();
      toast('Saved ' + next.name + '.');
    }
    function onDelete() {
      var usedInLog = S.entries.some(function (e) { return e.doses[m.id]; });
      openSheet('Remove ' + m.name + '?',
        [el('p', { text: usedInLog ? 'It comes off the Now screen. Doses already in the log stay there and still count towards totals.' : 'It has no doses in the log, so it is removed completely.' })],
        [btn('Keep it', 'plain', closeSheet), btn('Remove', 'danger', function () {
          if (usedInLog) S.config.meds = S.config.meds.map(function (x) { return x.id === m.id ? Object.assign({}, x, { archived: true, times: [] }) : x; });
          else S.config.meds = S.config.meds.filter(function (x) { return x.id !== m.id; });
          save(); closeSheet(); render();
          toast('Removed ' + m.name + '.');
        })]);
    }

    openSheet(existing ? 'Edit ' + m.name : 'Add a medicine',
      [field('Name', null, name), field('Strength', 'Shown beside the name.', strength),
        field('Counted in', 'tablet, capsule, mL…', unit),
        field('Dose buttons', 'How many each "Took" button logs, e.g. 1, 2', doses),
        field('Usual dose', 'Already selected in "Took all of these". Must be one of the dose buttons. Blank means choose each time.', usual),
        el('div', { class: 'field' }, 'Set times', el('span', { class: 'hint', text: 'Leave empty for "as needed".' }), timesBox,
          el('div', { class: 'btnrow' }, btn('Add a time', 'plain small', function () { addTime(''); }))),
        field('Minimum gap (hours)', 'Blank means not set.', gap),
        field('Limit in 24 hours (' + m.unit + 's)', 'Blank means not set.', max),
        field('Paracetamol in each one (mg)', 'Counts towards the shared paracetamol limit and gap. Blank if none.', para),
        el('label', { class: 'check' }, opioid, 'This is an opioid'),
        field('Stays active for (hours)', 'Your other opioids wait this long after it, and show "still active". Blank means no wait.', active),
        field('Caution note', 'Shown on the card and before each dose is logged.', caution),
        el('label', { class: 'check' }, remind, 'Include in reminders')],
      [btn('Cancel', 'plain', closeSheet), existing ? btn('Remove', 'danger', onDelete) : null, btn('Save', '', onSave)]);
  }

  function eraseAll() {
    openSheet('Erase everything?',
      [el('p', { class: 'flag', text: 'This deletes all ' + S.entries.length + ' log entries and every medicine on this phone, with any photos waiting to be read and the saved corrections.' }),
        el('p', { text: 'Make a backup first if you might want it back. Undo brings back the log and medicines only.' })],
      [btn('Cancel', 'plain', closeSheet), btn('Erase', 'danger', function () {
        closeSheet();
        S.fixes = [];
        Q.slice().forEach(function (r) { qDel(r.id); });
        replaceAll(L.normaliseConfig(STARTER), [], 'erase everything');
        toast('Everything erased.', 'Undo', undo);
      })]);
  }

  /* ---------- setup link: the list travels after the #, which browsers never send to a server ---------- */

  function clearHash() {
    try { history.replaceState(history.state, '', location.pathname + location.search); }
    catch (e) { try { location.hash = ''; } catch (e2) { /* leave it */ } }
  }

  function checkSetupLink() {
    var m = /^#setup=([A-Za-z0-9_-]+)$/.exec(location.hash || '');
    if (!m) return;
    var cfg;
    try { cfg = L.decodeSetup(m[1]); } catch (e) { clearHash(); toast('That setup link is not valid.'); return; }
    clearHash();
    var list = el('ul', { class: 'totals' }, cfg.meds.map(function (x) {
      return el('li', null, el('span', null, el('strong', { text: L.medLabel(x) }), el('div', { class: 'muted small', text: medSummary(x) })));
    }));
    // On a phone that already has a list, say what would change before anything is replaced.
    var first = S.config.meds.length === 1 && S.config.meds[0].id === 'example' && !S.entries.length;
    var changes = first ? null : L.configChanges(S.config, cfg);
    var diff = !changes ? null : el('div', { 'data-changes': String(changes.length) },
      el('h3', { class: 'sub', text: changes.length ? 'What changes' : 'Nothing changes' }),
      changes.length ? el('ul', { class: 'changes' }, changes.map(function (c) { return el('li', { class: c.kind, text: c.text }); }))
        : el('p', { class: 'small', text: 'This is the same list that is already in Settings.' }),
      el('h3', { class: 'sub', text: 'The whole list' }));
    openSheet('Load this medicine list?',
      [diff, list,
        el('p', { class: 'small' }, 'Paracetamol limit in 24 h: ', cfg.paraLimitMg === null ? notSet() : L.fmtNum(cfg.paraLimitMg) + ' mg'),
        el('p', { class: 'small' }, 'Gap between opioids: ', cfg.opioidGapH === null ? notSet() : L.fmtNum(cfg.opioidGapH) + ' h'),
        el('p', { class: 'muted small', text: 'This replaces the medicines in Settings. Your log is kept.' })],
      [btn('Cancel', 'plain', closeSheet), btn('Load list', '', function () {
        var ids = {};
        cfg.meds.forEach(function (x) { ids[x.id] = true; });
        var keep = S.config.meds.filter(function (x) { return !ids[x.id] && S.entries.some(function (e) { return e.doses[x.id]; }); })
          .map(function (x) { return Object.assign({}, x, { archived: true, times: [] }); });
        var next = L.normaliseConfig({ paraLimitMg: cfg.paraLimitMg, opioidGapH: cfg.opioidGapH, meds: cfg.meds.concat(keep) });
        closeSheet();
        replaceAll(next, S.entries, 'loading the medicine list');
        setView('now');
        toast('Medicine list loaded.');
      })]);
  }

  // A log kept elsewhere (for example a paper sheet) arrives the same way, after the #.
  function checkLogLink() {
    var m = /^#log=([A-Za-z0-9_-]+)$/.exec(location.hash || '');
    if (!m) return;
    var data;
    try { data = L.decodeLog(m[1], S.config); } catch (e) { clearHash(); toast('That log link is not valid.'); return; }
    clearHash();
    var n = data.entries.length;
    var list = el('ul', { class: 'totals' }, data.entries.map(function (e) {
      return el('li', null, el('span', null, el('strong', { text: L.fmtDay(e.t) + ', ' + L.fmtTime(e.t) }),
        el('div', { class: 'small', text: L.entryText(S.config, e) || '(nothing recorded)' })));
    }));
    openSheet('Bring these ' + n + ' entries into your log?',
      [el('p', { class: 'muted small', text: 'Check them against your own record first. You can edit any row afterwards in the Log.' }),
        data.unmatched.length ? el('p', { class: 'flag', text: 'No medicine in Settings matches: ' + data.unmatched.join(', ') + '. Those doses are kept in the row\'s note only and do not count towards totals.' }) : null,
        list,
        el('p', { class: 'small', text: 'Your log has ' + S.entries.length + (S.entries.length === 1 ? ' entry' : ' entries') + ' now.' }),
        btn('Replace my log with these', 'warn wide', function () {
          closeSheet();
          replaceAll(S.config, data.entries, 'replacing the log');
          setView('now');
          toast('Log replaced with ' + n + ' entries.', 'Undo', undo);
        }),
        btn('Add these to my log', 'plain wide', function () {
          var r = L.mergeEntries(S.entries, data.entries);
          closeSheet();
          replaceAll(S.config, r.entries, 'adding ' + r.added + ' entries');
          setView('now');
          toast('Added ' + r.added + (r.skipped ? ', skipped ' + r.skipped + ' already there' : '') + '.', 'Undo', undo);
        })],
      [btn('Cancel', 'plain', closeSheet)]);
  }

  function checkLinks() { checkSetupLink(); checkLogLink(); }

  /* ---------- reminders: a flash, a beep and a buzz while the app is open ---------- */

  var fired = {}, dismissed = {}, audio = null, wakeLock = null;

  // Browsers only allow sound after a tap, so the first tap anywhere readies it.
  function unlockAudio() {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!audio && AC) audio = new AC();
      if (audio && audio.state === 'suspended') audio.resume();
    } catch (e) { /* no sound on this device */ }
  }
  document.addEventListener('pointerdown', unlockAudio, { passive: true });

  function beep() {
    if (!audio || audio.state !== 'running') return false;
    var t0 = audio.currentTime;
    [0, 0.28, 0.56].forEach(function (dt) {
      var osc = audio.createOscillator(), gain = audio.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, t0 + dt);
      gain.gain.exponentialRampToValueAtTime(0.5, t0 + dt + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dt + 0.22);
      osc.connect(gain);
      gain.connect(audio.destination);
      osc.start(t0 + dt);
      osc.stop(t0 + dt + 0.24);
    });
    return true;
  }
  // Two-tone alarm for the stop screen. Short, so it cannot keep going after the screen is closed.
  function siren() {
    unlockAudio();
    if (!audio || audio.state === 'closed') return;
    var t0 = audio.currentTime + 0.03;
    [0, 1, 2, 3, 4, 5].forEach(function (i) {
      var osc = audio.createOscillator(), gain = audio.createGain(), at = t0 + i * 0.3;
      osc.type = 'square';
      osc.frequency.value = i % 2 ? 620 : 930;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.35, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.27);
      osc.connect(gain);
      gain.connect(audio.destination);
      osc.start(at);
      osc.stop(at + 0.29);
    });
  }
  function buzz() { try { if (navigator.vibrate) navigator.vibrate([250, 120, 250]); } catch (e) { /* optional */ } }

  function reminderLines(items, now) {
    var groups = {}, order = [];
    items.forEach(function (r) {
      var k = r.t + '|' + r.phase + '|' + r.kind;
      if (!groups[k]) { groups[k] = { r: r, names: [] }; order.push(k); }
      var med = L.findMed(S.config, r.medId);
      if (med) groups[k].names.push(L.medLabel(med));
    });
    return order.map(function (k) {
      var r = groups[k].r, lead;
      if (r.phase === 'now') lead = r.kind === 'due' ? 'Due now' : 'Can be taken now';
      else lead = (r.kind === 'due' ? 'Due ' : 'Can be taken from ') + L.fmtWhen(r.t, now) + ' (in ' + L.fmtDur(r.t - now) + ')';
      return lead + ': ' + groups[k].names.join(', ');
    });
  }

  function showAlert(lines, keys, alertNow) {
    var box = $('alert');
    box.textContent = '';
    box.appendChild(el('div', { class: 'alerttext' }, lines.map(function (l) { return el('p', { text: l }); })));
    box.appendChild(el('button', { type: 'button', onclick: function () { keys.forEach(function (k) { dismissed[k] = true; }); box.hidden = true; } }, 'OK'));
    box.hidden = false;
    if (alertNow) {
      box.classList.remove('flash');
      void box.offsetWidth;          // restart the flash
      box.classList.add('flash');
      if (S.prefs.beep) beep();
      buzz();
    }
  }

  function checkReminders() {
    var box = $('alert');
    if (box.getAttribute('data-test')) return;
    if (!S.prefs.remind) { box.hidden = true; return; }
    var now = Date.now();
    var items = L.reminders(S.config, S.entries, now, S.prefs.lead).filter(function (r) { return !dismissed[r.key]; });
    if (!items.length) { box.hidden = true; return; }
    var fresh = items.filter(function (r) { return !fired[r.key]; });
    fresh.forEach(function (r) { fired[r.key] = true; });
    showAlert(reminderLines(items, now), items.map(function (r) { return r.key; }), fresh.length > 0);
  }

  function testReminder() {
    var box = $('alert');
    unlockAudio();
    box.setAttribute('data-test', '1');
    showAlert(['Test reminder: this is how it looks.'], [], true);
    setTimeout(function () { box.removeAttribute('data-test'); checkReminders(); }, 6000);
    toast(S.prefs.beep ? 'If you heard nothing, turn up the media volume.' : 'Beep is switched off.');
  }

  function applyWake() {
    if (!S.prefs.wake) { if (wakeLock) { try { wakeLock.release(); } catch (e) { /* gone already */ } wakeLock = null; } return; }
    if (!navigator.wakeLock || document.hidden) return;
    navigator.wakeLock.request('screen').then(function (l) { wakeLock = l; }, function () { /* phone said no, e.g. battery saver */ });
  }

  /* ---------- frame ---------- */

  function applyTheme() {
    var dark = S.theme === 'dark' || (S.theme === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#14532b' : '#1b7f3b');
  }

  function renderClock() {
    var now = Date.now();
    $('clock').textContent = L.fmtDay(now) + ' · ' + L.fmtTime(now);
  }

  function render() {
    var main = $('main');
    main.textContent = '';
    if (view === 'log') renderLog(main);
    else if (view === 'settings') renderSettings(main);
    else renderNow(main);
    renderClock();
    checkReminders();
    Array.prototype.forEach.call(document.querySelectorAll('.tabs button'), function (b) {
      if (b.getAttribute('data-view') === view) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
  }

  function setView(v) {
    view = v;
    render();
    window.scrollTo(0, 0);
  }

  Array.prototype.forEach.call(document.querySelectorAll('.tabs button'), function (b) {
    b.addEventListener('click', function () { setView(b.getAttribute('data-view')); });
  });

  // Keep "due now" and "earliest next" current while the app sits open.
  setInterval(function () {
    if (document.hidden) return;
    if (view === 'now' && !sheetOpen) render(); else { renderClock(); checkReminders(); }
    pump();
  }, 20000);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) return;
    applyWake();
    if (!sheetOpen && view !== 'settings') render(); else { renderClock(); checkReminders(); }
    pump();
  });
  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (mq.addEventListener) mq.addEventListener('change', applyTheme);
  }

  // Closing a sheet steps back in the browser's history. Keep the page where the app put it rather than
  // where the browser remembers it, so a photo kept for later is in view when its sheet closes.
  try { if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; } catch (e) { /* not available here */ }

  load();
  applyTheme();
  render();
  applyWake();
  // If Meds is open twice (the installed app and a browser tab, say), follow what the other one saved
  // rather than writing an old copy back over it.
  window.addEventListener('storage', function (e) {
    if (e.key !== KEY) return;
    load();
    applyTheme();
    if (!sheetOpen) render();
  });
  checkLinks();
  window.addEventListener('hashchange', checkLinks);
  // Photos kept from earlier: show them, and read any that are waiting once there is a connection.
  qLoad().then(function () { showQueue(); pump(); });
  window.addEventListener('online', function () { showQueue(); pump(); });
  window.addEventListener('offline', showQueue);

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    // When a new version has been fetched, show it straight away instead of on the launch after next.
    var hadWorker = !!navigator.serviceWorker.controller, reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadWorker || reloaded || sheetOpen) return;
      reloaded = true;
      location.reload();
    });
    navigator.serviceWorker.register('sw.js').catch(function () { /* offline use needs this; the app still works online */ });
  }
})();
