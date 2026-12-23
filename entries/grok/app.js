/* Grok Meds: screens and storage. Log stays in this browser under meds.grok.v1. */
(function () {
  'use strict';
  var L = window.GrokMedsLogic;
  var KEY = 'meds.grok.v1';
  var AI_KEY = KEY + '.aikey';
  var VERSION = '1.1.0';
  var STARTER = { paraLimitMg: null, opioidGapH: null, meds: [] };

  var BOWELS = [
    ['', 'Not recorded'], ['none', 'None'],
    ['1', 'Type 1: hard lumps'], ['2', 'Type 2: lumpy'], ['3', 'Type 3: cracked'], ['4', 'Type 4: smooth'],
    ['5', 'Type 5: soft blobs'], ['6', 'Type 6: mushy'], ['7', 'Type 7: watery']
  ];

  var S = { config: null, entries: [], undo: [], theme: 'auto', lastBackup: null, prefs: null, fixes: [] };
  var view = 'now';
  var storageOk = true;
  var memStore = null;
  var recoverRaw = null;
  var Q = [], qReady = false, qBusy = null;

  function readStore() {
    try { return window.localStorage.getItem(KEY); } catch (e) { storageOk = false; return memStore; }
  }
  function writeStore(text) {
    try { window.localStorage.setItem(KEY, text); return true; } catch (e) { storageOk = false; memStore = text; return false; }
  }

  function normalisePrefs(p) {
    p = p || {};
    return {
      remind: !!p.remind, lead: L.num(p.lead) || 30, beep: p.beep !== false, wake: !!p.wake,
      alarm: p.alarm !== false, alarmSound: p.alarmSound !== false, code: String(p.code || '').replace(/\D/g, '').slice(0, 8)
    };
  }

  function load() {
    recoverRaw = null;
    var raw = readStore();
    if (raw) {
      var parsed = L.tryParseStore(raw);
      if (parsed.ok) {
        S.config = parsed.config;
        S.entries = parsed.entries;
        S.undo = parsed.undo;
        S.theme = parsed.theme;
        S.prefs = normalisePrefs(parsed.prefs);
        S.fixes = parsed.fixes;
        S.lastBackup = parsed.lastBackup;
        return;
      }
      try { window.localStorage.setItem(KEY + '.unreadable', raw); } catch (e2) { /* keep going */ }
      recoverRaw = raw;
    }
    S.config = L.normaliseConfig(STARTER);
    S.entries = [];
    S.prefs = normalisePrefs(null);
    S.fixes = [];
  }

  function save() {
    if (recoverRaw) return;
    writeStore(JSON.stringify({ v: 1, config: S.config, entries: S.entries, undo: S.undo, theme: S.theme, lastBackup: S.lastBackup, prefs: S.prefs, fixes: S.fixes }));
  }

  function nowMinute() { return Math.floor(Date.now() / L.MIN) * L.MIN; }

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

  var toastTimer = null;
  function toast(text, actionLabel, action) {
    var t = $('toast');
    t.textContent = '';
    t.appendChild(el('span', { text: text }));
    if (actionLabel) t.appendChild(el('button', { type: 'button', onclick: function () { hideToast(); action(); } }, actionLabel));
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, actionLabel ? 10000 : 5000);
  }
  function hideToast() { $('toast').hidden = true; }

  var sheetOpen = false;
  function openSheet(title, body, buttons) {
    var s = $('sheet');
    hideToast();
    s.textContent = '';
    var box = el('div', { class: 'sheetbox', role: 'dialog', 'aria-modal': 'true' },
      el('h2', { text: title, tabindex: '-1' }), body, buttons ? el('div', { class: 'btnrow' }, buttons) : null);
    s.appendChild(box);
    s.hidden = false;
    sheetOpen = true;
    box.querySelector('h2').focus();
  }
  function closeSheet() {
    sheetOpen = false;
    $('sheet').hidden = true;
    $('sheet').textContent = '';
    hideToast();
  }
  $('sheet').addEventListener('click', function (e) { if (e.target === $('sheet')) closeSheet(); });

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
    save(); render(); toast('Undone: ' + u.label);
  }

  function doseLabel(med, qty) { return L.medLabel(med) + ', ' + L.fmtQty(qty, med.unit); }

  function addEntry(entry, label) {
    S.entries.push(entry);
    pushUndo({ op: 'add', id: entry.id, label: label });
    save(); render();
    toast('Logged ' + label + ' at ' + L.fmtWhen(entry.t, Date.now()) + '.', 'Undo', undo);
  }

  function warnList(warnings) {
    return el('ul', { class: 'warnlist' }, warnings.map(function (w) { return el('li', { text: w.text }); }));
  }

  var OVERRIDE_REASONS = ['I was advised to take it', 'I have already taken it', 'I am correcting the log'];

  function stopSheet(title, warnings, go) {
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
    openSheet(title || 'Stop. Not yet.',
      [el('div', { class: 'stopbar', text: 'STOP' }), warnList(warnings),
        field('1. Why?', null, reason),
        el('label', { class: 'check' }, agree, '2. I understand this breaks the rule shown above'),
        el('p', { class: 'small' }, own ? '3. Enter your code.' : ['3. Type this code: ', el('strong', { class: 'code', text: code })]),
        input, wrong],
      [btn("Don't log", '', closeSheet), logBtn]);
    $('sheet').firstChild.classList.add('stop');
    if (S.prefs.alarmSound) siren();
    try { if (navigator.vibrate) navigator.vibrate([400, 150, 400, 150, 400]); } catch (e) { /* optional */ }
  }

  function logDoses(items, t) {
    if (L.isFuture(t, Date.now())) { toast('That time has not happened yet.'); return; }
    var many = items.length > 1, warnings = [];
    L.checkTogether(S.config, S.entries, items.map(function (it) { return { medId: it.med.id, qty: it.qty }; }), t)
      .forEach(function (r, i) {
        r.warnings.forEach(function (w) {
          warnings.push(many ? Object.assign({}, w, { text: L.medLabel(items[i].med) + ': ' + w.text }) : w);
        });
      });
    var draft = L.normaliseEntry({ t: t, doses: items.reduce(function (d, it) { d[it.med.id] = it.qty; return d; }, {}) });
    L.saveWarnings(S.config, S.entries, draft, Date.now()).forEach(function (w) {
      if (w.later) warnings.push(w);
    });
    function go(note) {
      var doses = {};
      items.forEach(function (it) { doses[it.med.id] = it.qty; });
      addEntry(L.normaliseEntry({ t: t, doses: doses, note: note || '' }), many ? items.length + ' medicines' : doseLabel(items[0].med, items[0].qty));
    }
    if (!warnings.length) { closeSheet(); go(); return; }
    var breach = warnings.some(function (w) { return w.code !== 'caution'; });
    if (breach && S.prefs.alarm) { stopSheet('Stop. Not yet.', warnings, go); return; }
    openSheet('Check before logging',
      [warnList(warnings), el('p', { class: 'muted small', text: 'You can still log it. The log will mark this dose.' })],
      [btn("Don't log", 'plain', closeSheet), btn('Log anyway', 'warn', function () { closeSheet(); go(); })]);
  }

  function takeDose(med, qty) { askWhen([{ med: med, qty: qty }]); }

  function askWhen(items) {
    var now = nowMinute(), many = items.length > 1, it = many ? 'them' : 'it';
    var when = el('input', { type: 'datetime-local', value: toLocalInput(now), max: toLocalInput(now) });
    function ago(mins) {
      return btn(L.fmtDur(mins * L.MIN), 'plain small', function () { logDoses(items, nowMinute() - mins * L.MIN); }, L.fmtTime(now - mins * L.MIN));
    }
    var problem = el('p', { class: 'flag', role: 'alert' });
    problem.hidden = true;
    function atPicked() {
      var t = new Date(when.value).getTime();
      if (!isFinite(t)) { problem.textContent = 'Set the date and time first.'; problem.hidden = false; return; }
      if (t > Date.now()) { problem.textContent = 'That time has not happened yet. Pick now or earlier.'; problem.hidden = false; return; }
      logDoses(items, Math.floor(t / L.MIN) * L.MIN);
    }
    openSheet('When did you take ' + it + '?',
      [btn('Took ' + it + ' now', 'wide', function () { logDoses(items, nowMinute()); }, L.fmtTime(now)),
        el('h3', { class: 'muted', text: 'Took ' + it + ' earlier' }),
        el('div', { class: 'btnrow' }, ago(15), ago(30), ago(60), ago(120)),
        field('Or pick the time', null, when), problem,
        btn('Log at this time', 'plain wide', atPicked)],
      [btn('Cancel', 'plain', closeSheet)]);
  }

  function takeTogether(meds) {
    var picks = {}, rows = [];
    var next = btn('Next: when?', 'wide', function () {
      var items = meds.filter(function (m) { return picks[m.id]; }).map(function (m) { return { med: m, qty: picks[m.id] }; });
      if (items.length) askWhen(items);
    });
    meds.forEach(function (m) {
      if (m.doses.length === 1) picks[m.id] = m.doses[0];
      else if (m.usual !== null) picks[m.id] = m.usual;
      var chips = [];
      function chip(label, value) {
        var b = el('button', { type: 'button', class: 'pick', onclick: function () {
          picks[m.id] = value;
          chips.forEach(function (c) { c.b.setAttribute('aria-pressed', String(c.value === value)); });
        } }, label);
        b.setAttribute('aria-pressed', String(picks[m.id] === value));
        chips.push({ b: b, value: value });
        return b;
      }
      rows.push(el('div', { class: 'pickrow' }, el('div', { class: 'pickname', text: L.medLabel(m) }),
        el('div', { class: 'picks' }, m.doses.map(function (q) { return chip(L.fmtNum(q), q); }), chip('Skip', 0))));
    });
    openSheet('Took all of these?', [rows, next], [btn('Cancel', 'plain', closeSheet)]);
  }

  function slotMs(now, hm) {
    var d = new Date(now), p = hm.split(':');
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), +p[0], +p[1]).getTime();
  }

  function pillClass(why, slot) {
    if (slot && (slot.state === 'due' || slot.state === 'overdue')) return 'pill due';
    if (!why) return 'pill';
    if (why.status === 'ready') return 'pill ready';
    if (why.status === 'hold' || why.status === 'never') return 'pill hold';
    return 'pill';
  }

  function whyBlock(why) {
    if (!why) return null;
    return el('div', { class: 'why', 'data-why': why.status },
      el('strong', { text: why.headline }),
      why.why,
      why.timetable ? el('span', { class: 'timebit', text: why.timetable }) : null);
  }

  function nextUpHero(now) {
    var sum = L.nowSummary(S.config, S.entries, now);
    var names = sum.canNow.map(function (x) { return x.med.name; });
    var title, body, nextLine = null;
    if (!S.config.meds.filter(function (m) { return !m.archived; }).length) {
      title = 'Add a medicine to begin';
      body = 'Load the stand-in test list in Settings, or add medicines one by one. Nothing is guessed.';
    } else if (names.length) {
      title = names.length === 1 ? names[0] + ' can be taken now' : 'You can take these now';
      body = names.length === 1
        ? (sum.canNow[0].why && sum.canNow[0].why.why) || 'The gaps and limits in Settings allow a dose now.'
        : names.join(', ') + '. Scroll to a card and tap Took it.';
      if (sum.next && !sum.next.never) {
        nextLine = 'Next hold lifts: ' + L.medLabel(sum.next.med) + ' at ' + L.fmtWhen(sum.next.t, now) +
          ' (in ' + L.fmtDur(sum.next.t - now) + ').';
      }
    } else if (sum.next && !sum.next.never) {
      title = 'Nothing is allowed yet';
      body = (sum.next.why && sum.next.why.why) || ('Next unlock is ' + L.fmtWhen(sum.next.t, now) + '.');
      nextLine = 'Next unlock: ' + L.medLabel(sum.next.med) + ' at ' + L.fmtWhen(sum.next.t, now) +
        ' (in ' + L.fmtDur(sum.next.t - now) + ').';
    } else {
      title = 'Check each card';
      body = 'Open a card below for the gap, the 24-hour total, and whether a dose is held.';
    }
    var hero = el('section', { class: 'hero', 'data-card': 'next-up' },
      el('p', { class: 'kicker', text: 'Next up' }),
      el('h2', { text: title }),
      el('p', { text: body }),
      nextLine ? el('p', { class: 'nextline', text: nextLine }) : null);
    if (names.length > 1) {
      hero.appendChild(el('div', { class: 'hero-pills' }, names.map(function (n) { return el('span', { text: n }); })));
    }
    return hero;
  }

  function medCard(med, now, slot, allSlots) {
    var doses = L.dosesBefore(S.entries, now);
    var last = L.lastDose(doses, med.id);
    var tot = L.total24(doses, med.id, now);
    var why = L.whyThisGap(S.config, S.entries, med.id, now);
    var chipText = med.times.length ? med.times.map(function (hm) { return L.fmtTime(slotMs(now, hm)); }).join(', ') : 'as needed';
    var card = el('section', { class: 'card' + (slot ? ' due' : ''), 'data-med': med.id },
      el('div', { class: 'cardhead' },
        el('h3', { text: L.medLabel(med) }),
        el('span', { class: pillClass(why, slot), text: slot ? (slot.state === 'overdue' ? 'Overdue' : 'Due now') : (why ? why.pill : chipText) })));

    if (slot) {
      var late = now - slot.eff, moved = slot.eff > slot.t ? ' (moved from ' + L.fmtTime(slot.t) + ')' : '';
      card.appendChild(el('p', { class: 'dueline' + (slot.state === 'overdue' ? ' over' : ''),
        text: (slot.state === 'overdue' ? 'Overdue: ' : 'Due ') + L.fmtWhen(slot.eff, now) + moved }));
    }
    card.appendChild(whyBlock(why));
    L.activeNotes(S.config, S.entries, med.id, now).forEach(function (a) {
      card.appendChild(el('p', { class: 'flag info', text: L.medLabel(a.med) + ' still active until ' + L.fmtWhen(a.until, now) }));
    });
    var others = doses.filter(function (d) {
      var m = L.findMed(S.config, d.medId);
      return med.paraMg && m && m.paraMg && m.id !== med.id && d.t > now - L.DAY;
    });
    if (others.length) {
      var o = others[others.length - 1], om = L.findMed(S.config, o.medId);
      card.appendChild(el('p', { class: 'flag info', text: 'Also counted: ' + L.medLabel(om) + ' at ' + L.fmtWhen(o.t, now) + '.' }));
    }
    card.appendChild(el('div', { class: 'meta' },
      el('div', null, el('span', { text: 'Last dose' }), el('b', { text: last ? L.fmtWhen(last.t, now) + ' · ' + L.fmtQty(last.qty, med.unit) : 'none logged' })),
      el('div', null, el('span', { text: 'Last 24 h' }), el('b', null, L.fmtQty(tot, med.unit), ' · limit ', med.maxPer24 === null ? notSet() : L.fmtNum(med.maxPer24))),
      el('div', null, el('span', { text: 'Min gap' }), el('b', null, med.minGapH === null ? notSet() : L.fmtNum(med.minGapH) + ' h')),
      el('div', null, el('span', { text: 'Timetable' }), el('b', { text: chipText }))));
    var row = el('div', { class: 'btnrow' });
    med.doses.forEach(function (q) {
      var warn = L.check(S.config, S.entries, med.id, q, nowMinute()).some(function (w) { return w.code !== 'caution'; });
      row.appendChild(btn(med.doses.length === 1 ? 'Took it' : 'Took ' + L.fmtNum(q), warn ? 'warn' : '', function () { takeDose(med, q); }, warn ? 'check first' : ''));
    });
    card.appendChild(row);
    return card;
  }

  function paraCard(now) {
    var meds = S.config.meds.filter(function (m) { return m.paraMg && !m.archived; });
    if (!meds.length) return null;
    var bud = L.paraBudget(S.config, S.entries, now);
    var card = el('section', { class: 'card', 'data-card': 'para' }, el('h3', { text: 'Paracetamol, all brands' }));
    if (bud.limit === null) {
      card.appendChild(el('p', { class: 'big', text: L.fmtNum(bud.mg) + ' mg' }));
      card.appendChild(el('p', { class: 'muted' }, 'Shared 24 h limit: ', notSet(), '. Nothing is guessed.'));
    } else {
      card.appendChild(el('p', { class: 'big', text: L.fmtNum(bud.mg) + ' of ' + L.fmtNum(bud.limit) + ' mg' }));
      var meter = el('div', { class: 'meter-wrap' + (bud.over ? ' over' : '') },
        el('progress', { max: String(bud.limit), value: String(Math.min(bud.mg, bud.limit)), 'aria-label': 'Shared paracetamol in the last 24 hours' }));
      card.appendChild(meter);
      card.appendChild(el('p', { class: 'muted small', text: bud.over
        ? 'Over by ' + L.fmtNum(bud.mg - bud.limit) + ' mg. Counts ' + meds.map(function (m) { return m.name; }).join(' + ') + '.'
        : L.fmtNum(bud.left) + ' mg left in this rolling 24 h. Counts ' + meds.map(function (m) { return m.name; }).join(' + ') + '.' }));
    }
    return card;
  }

  function recoverCard() {
    if (!recoverRaw) return null;
    return el('section', { class: 'card recover', 'data-card': 'recover' },
      el('h3', { text: 'Saved data could not be read' }),
      el('p', { text: 'The log on this phone is still stored. Nothing was reset. Restore a backup, or download the unreadable copy.' }),
      el('div', { class: 'btnrow' },
        btn('Download unreadable copy', 'plain', function () {
          var a = el('a', { href: URL.createObjectURL(new Blob([recoverRaw], { type: 'application/json' })), download: 'meds-grok-unreadable.json' });
          document.body.appendChild(a); a.click(); a.remove();
        }),
        btn('Restore a backup', '', function () { $('restore-file') && $('restore-file').click(); setView('settings'); })));
  }

  function renderNow(main) {
    var now = Date.now();
    var rec = recoverCard();
    if (rec) main.appendChild(rec);
    photoCards().forEach(function (c) { main.appendChild(c); });
    var meds = S.config.meds.filter(function (m) { return !m.archived; });
    main.appendChild(nextUpHero(now));
    if (!meds.length) {
      main.appendChild(el('section', { class: 'card quiet' },
        el('p', null, el('strong', { text: 'No medicines yet. ' }), 'Add them in Settings, load a setup link, or load the stand-in test list.')));
    }
    var para = paraCard(now);
    if (para) main.appendChild(para);
    var allSlots = L.slots(S.config, S.entries, now);
    var due = allSlots.filter(function (s) { return s.state === 'due' || s.state === 'overdue'; });
    var dueByMed = {};
    due.forEach(function (s) { dueByMed[s.medId] = s; });
    if (meds.some(function (m) { return m.times.length; })) {
      main.appendChild(el('h2', { text: 'Due on the timetable' }));
      var dueMeds = meds.filter(function (m) { return dueByMed[m.id]; });
      if (dueMeds.length > 1) {
        main.appendChild(el('section', { class: 'card together' },
          el('p', null, el('strong', { text: dueMeds.length + ' due together' })),
          btn('Took all of these', 'wide', function () { takeTogether(dueMeds); })));
      }
      dueMeds.forEach(function (m) { main.appendChild(medCard(m, now, dueByMed[m.id], allSlots)); });
      if (!dueMeds.length) main.appendChild(el('section', { class: 'card quiet' }, el('p', { text: 'Nothing due on the timetable right now.' })));
    }
    var rest = meds.filter(function (m) { return !dueByMed[m.id]; });
    if (rest.length) main.appendChild(el('h2', { text: 'All medicines' }));
    rest.forEach(function (m) { main.appendChild(medCard(m, now, null, allSlots)); });
    main.appendChild(btn('Add bowels, pain, reactions or a note', 'plain wide', function () { editEntry(null); }));
    main.appendChild(btn('Read a photo of my sheet', 'plain wide', photoStart));
    main.appendChild(el('section', { class: 'card quiet essentials', 'data-card': 'essentials' },
      el('p', { class: 'muted small', text: 'Recovery Essentials' }),
      el('p', { class: 'small', text: 'Placeholder only: a post-surgery leg pillow, or a protein snack. This card never blocks logging or safety warnings.' })));
  }

  function toLocalInput(t) {
    var d = new Date(t), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function entryFields(draft) {
    var when = el('input', { type: 'datetime-local', value: toLocalInput(draft.t), max: toLocalInput(Date.now()) });
    var meds = S.config.meds.filter(function (m) { return !m.archived || draft.doses[m.id]; });
    var steppers = meds.map(function (m) {
      var out = el('output', { text: L.fmtNum(draft.doses[m.id] || 0) });
      function bump(d) {
        var v = Math.max(0, (draft.doses[m.id] || 0) + d);
        if (v) draft.doses[m.id] = v; else delete draft.doses[m.id];
        out.textContent = L.fmtNum(v);
      }
      return el('div', { class: 'stepper' }, el('span', { text: L.medLabel(m) }),
        el('span', null,
          el('button', { type: 'button', class: 'iconbtn', onclick: function () { bump(-1); } }, '−'),
          out,
          el('button', { type: 'button', class: 'iconbtn', onclick: function () { bump(1); } }, '+')));
    });
    var bowels = el('select', null, BOWELS.map(function (b) {
      return el('option', { value: b[0], selected: String(draft.bowels === null ? '' : draft.bowels) === b[0] }, b[1]);
    }));
    var painOpts = [el('option', { value: '', selected: draft.pain === null }, 'Not recorded')];
    for (var i = 0; i <= 10; i++) painOpts.push(el('option', { value: String(i), selected: draft.pain === i }, String(i)));
    var pain = el('select', null, painOpts);
    var reactions = el('textarea', { value: draft.reactions || '', rows: '2' });
    var note = el('textarea', { value: draft.note || '', rows: '3' });
    return {
      body: [field('When', null, when), meds.length ? el('div', { class: 'field' }, 'Medicines taken', steppers) : null,
        field('Bowels', 'Bristol stool type', bowels), field('Pain', '0 to 10', pain),
        field('Reactions or side effects', null, reactions), field('Notes', null, note)],
      collect: function (id) {
        var t = new Date(when.value).getTime();
        if (!isFinite(t)) { toast('Set the date and time.'); return null; }
        if (t > Date.now()) { toast('That time has not happened yet.'); return null; }
        return L.normaliseEntry({ id: id, t: t, doses: draft.doses, bowels: bowels.value, pain: pain.value, reactions: reactions.value.trim(), note: note.value.trim() });
      }
    };
  }

  function editEntry(existing) {
    var draft = existing ? JSON.parse(JSON.stringify(existing)) : { id: null, t: nowMinute(), doses: {}, bowels: null, pain: null, reactions: '', note: '' };
    var form = entryFields(draft);
    function commit(entry) {
      closeSheet();
      if (existing) {
        S.entries = S.entries.map(function (e) { return e.id === existing.id ? entry : e; });
        pushUndo({ op: 'edit', before: existing, label: 'edit' });
        save(); render(); toast('Saved.', 'Undo', undo);
      } else addEntry(entry, L.entryText(S.config, entry) || 'entry');
    }
    function onSave() {
      var entry = form.collect(existing ? existing.id : null);
      if (!entry) return;
      var warnings = L.saveWarnings(S.config, S.entries, entry, Date.now());
      if (!warnings.length) { commit(entry); return; }
      if (warnings.some(function (w) { return w.code === 'future'; })) { toast(warnings[0].text); return; }
      if (S.prefs.alarm) { stopSheet('Stop. This change breaks a rule.', warnings, function () { commit(entry); }); return; }
      openSheet('Check before saving', [warnList(warnings)],
        [btn("Don't save", 'plain', closeSheet), btn('Save anyway', 'warn', function () { commit(entry); })]);
    }
    function onDelete() {
      closeSheet();
      S.entries = S.entries.filter(function (e) { return e.id !== existing.id; });
      pushUndo({ op: 'delete', before: existing, label: 'delete' });
      save(); render(); toast('Entry deleted.', 'Undo', undo);
    }
    openSheet(existing ? 'Edit entry' : 'Add entry', form.body,
      [btn('Cancel', 'plain', closeSheet), existing ? btn('Delete', 'danger', onDelete) : null, btn('Save', '', onSave)]);
  }

  function renderLog(main) {
    var now = Date.now();
    var rec = recoverCard();
    if (rec) main.appendChild(rec);
    var doses = L.dosesBefore(S.entries, now), items = [];
    S.config.meds.forEach(function (m) {
      items.push(el('li', null, el('span', { text: L.medLabel(m) }),
        el('b', null, L.fmtNum(L.total24(doses, m.id, now)) + ' of ', m.maxPer24 === null ? notSet() : L.fmtNum(m.maxPer24))));
    });
    if (S.config.meds.some(function (m) { return m.paraMg; })) {
      var bud = L.paraBudget(S.config, S.entries, now);
      items.push(el('li', null, el('span', { text: 'Paracetamol, all brands' }),
        el('b', null, L.fmtNum(bud.mg) + ' of ', bud.limit === null ? notSet() : L.fmtNum(bud.limit) + ' mg')));
    }
    main.appendChild(el('section', { class: 'card' }, el('h3', { text: 'Last 24 hours' }),
      el('p', { class: 'muted small', text: 'Rolling total up to ' + L.fmtTime(now) + '.' }), el('ul', { class: 'totals' }, items)));
    main.appendChild(el('div', { class: 'btnrow' },
      btn('Add entry', 'small', function () { editEntry(null); }),
      btn('Undo', 'plain small', undo),
      btn('Copy last 3 days', 'plain small', copyLast3),
      btn('Doctor summary', 'plain small', copyDoctor)));
    main.appendChild(el('h2', { text: 'Log' }));
    var rows = S.entries.slice().sort(function (a, b) { return b.t - a.t; });
    if (!rows.length) {
      main.appendChild(el('div', { class: 'card empty', text: 'Nothing logged yet.' }));
      return;
    }
    rows.forEach(function (e) {
      var warns = L.entryWarnings(S.config, S.entries, e);
      var chips = el('div', { class: 'logchips' });
      S.config.meds.forEach(function (m) {
        if (!e.doses[m.id]) return;
        chips.appendChild(el('div', { class: 'logchip' }, el('span', { text: m.name }), el('b', { text: L.fmtQty(e.doses[m.id], m.unit) })));
      });
      if (e.pain !== null) chips.appendChild(el('div', { class: 'logchip' }, el('span', { text: 'Pain' }), el('b', { text: String(e.pain) + '/10' })));
      if (e.bowels !== null) chips.appendChild(el('div', { class: 'logchip' }, el('span', { text: 'Bowels' }), el('b', { text: e.bowels === 'none' ? 'none' : 'type ' + e.bowels })));
      var card = el('section', { class: 'card logcard', 'data-entry': e.id },
        el('div', { class: 'when', text: L.fmtDay(e.t) + ' · ' + L.fmtTime(e.t) }),
        warns.length ? el('p', { class: 'warnmark small', text: 'Breaks a gap or limit' }) : null,
        chips.childNodes.length ? chips : el('p', { class: 'muted small', text: 'No medicine on this row.' }),
        e.reactions ? el('p', { class: 'small', text: 'Reactions: ' + e.reactions }) : null,
        e.note ? el('p', { class: 'muted small', text: e.note }) : null,
        el('div', { class: 'logactions' },
          btn('Edit', 'plain small', function () { editEntry(e); }),
          btn('Delete', 'danger small', function () {
            S.entries = S.entries.filter(function (x) { return x.id !== e.id; });
            pushUndo({ op: 'delete', before: e, label: 'delete' });
            save(); render(); toast('Entry deleted.', 'Undo', undo);
          })));
      main.appendChild(card);
    });
  }

  function showCopy(title, text) {
    var box = el('textarea', { class: 'copybox', readOnly: true, value: text });
    openSheet(title, [box], [btn('Close', 'plain', closeSheet), btn('Copy', '', function () {
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { toast('Copied.'); }, function () { box.select(); });
      else { box.select(); toast('Press and hold to copy.'); }
    })]);
  }
  function copyLast3() { showCopy('Last 3 days', L.buildCopyText(S.config, S.entries, Date.now(), 3)); }
  function copyDoctor() { showCopy('Doctor or pharmacist summary', L.buildDoctorSummary(S.config, S.entries, Date.now())); }

  function backup() {
    var now = Date.now(), d = new Date(now), p = function (n) { return (n < 10 ? '0' : '') + n; };
    var name = 'meds-grok-backup-' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '.json';
    var a = el('a', { href: URL.createObjectURL(new Blob([L.makeBackup(S.config, S.entries, now, S.fixes)], { type: 'application/json' })), download: name });
    document.body.appendChild(a); a.click(); a.remove();
    S.lastBackup = now; save(); toast('Backup saved as ' + name + '.');
  }

  function restoreFrom(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var data;
      try { data = L.parseBackup(String(reader.result)); } catch (e) { toast('That is not a Grok Meds backup file.'); return; }
      openSheet('Restore this backup?',
        [el('p', { text: data.entries.length + ' log entries. This replaces what is on this phone. Undo is available afterwards.' })],
        [btn('Cancel', 'plain', closeSheet), btn('Restore', 'warn', function () {
          closeSheet();
          recoverRaw = null;
          S.fixes = data.fixes;
          replaceAll(data.config, data.entries, 'restore');
          toast('Backup restored.', 'Undo', undo);
        })]);
    };
    reader.readAsText(file);
  }

  function replaceAll(config, entries, label) {
    pushUndo({ op: 'replace', config: S.config, entries: S.entries, label: label });
    S.config = config;
    S.entries = entries;
    save(); render();
  }

  function numInput(value) {
    return el('input', { type: 'number', inputmode: 'decimal', min: '0', step: 'any', value: value === null ? '' : String(value), placeholder: 'not set' });
  }

  function editMed(existing) {
    var m = existing || L.normaliseMed({ name: '', doses: [1] }, 0);
    var name = el('input', { type: 'text', value: m.name === 'Medicine' && !existing ? '' : m.name });
    var strength = el('input', { type: 'text', value: m.strength });
    var doses = el('input', { type: 'text', value: m.doses.join(', ') });
    var times = el('input', { type: 'text', value: m.times.join(', '), placeholder: '08:00, 14:00' });
    var gap = numInput(m.minGapH), max = numInput(m.maxPer24), para = numInput(m.paraMg), active = numInput(m.activeH);
    var opioid = el('input', { type: 'checkbox', checked: m.opioid });
    openSheet(existing ? 'Edit medicine' : 'Add a medicine',
      [field('Name', null, name), field('Strength', 'Shown on the card. Not used in calculations unless paracetamol mg is set.', strength),
        field('Dose buttons', 'For example 1, 2', doses), field('Set times', 'Timetable only. Blank means as needed.', times),
        field('Minimum gap (hours)', 'Blank means not set.', gap), field('Limit in 24 hours', 'Blank means not set.', max),
        field('Paracetamol in one unit (mg)', 'Blank if this product has none.', para),
        el('label', { class: 'check' }, opioid, 'This is an opioid'),
        field('Still active for (hours)', 'Shown on the other opioid. Blank means not set.', active)],
      [btn('Cancel', 'plain', closeSheet), existing ? btn('Remove', 'danger', function () {
        closeSheet();
        S.config.meds = S.config.meds.map(function (x) { return x.id === existing.id ? Object.assign({}, x, { archived: true, times: [] }) : x; });
        save(); render();
      }) : null, btn('Save', '', function () {
        var next = L.normaliseMed({
          id: m.id, name: name.value, strength: strength.value, doses: doses.value, times: times.value,
          minGapH: gap.value, maxPer24: max.value, paraMg: para.value, opioid: opioid.checked, activeH: active.value
        }, 0);
        if (existing) S.config.meds = S.config.meds.map(function (x) { return x.id === existing.id ? next : x; });
        else S.config.meds.push(next);
        S.config = L.normaliseConfig(S.config);
        closeSheet(); save(); render();
      })]);
  }

  function renderSettings(main) {
    var rec = recoverCard();
    if (rec) main.appendChild(rec);
    main.appendChild(el('h2', { text: 'Medicines' }));
    S.config.meds.filter(function (m) { return !m.archived; }).forEach(function (m) {
      main.appendChild(el('section', { class: 'card' }, el('h3', { text: L.medLabel(m) }),
        el('p', { class: 'muted small', text: 'Gap ' + (m.minGapH === null ? 'not set' : m.minGapH + ' h') + ' · 24 h max ' + (m.maxPer24 === null ? 'not set' : m.maxPer24) }),
        btn('Edit', 'plain small', function () { editMed(m); })));
    });
    main.appendChild(btn('Add a medicine', 'wide', function () { editMed(null); }));
    main.appendChild(btn('Load stand-in test list', 'plain wide', function () {
      openSheet('Load the stand-in test list?',
        [el('p', { text: 'Para A, Para B, Opioid A, Opioid B SR and Medicine C. Made-up names for testing. Your log is kept.' })],
        [btn('Cancel', 'plain', closeSheet), btn('Load list', '', function () {
          closeSheet();
          replaceAll(L.TEST_LIST, S.entries, 'loading the test list');
        })]);
    }));
    main.appendChild(btn('Copy setup link', 'plain wide', function () {
      var url = location.origin + location.pathname + '#setup=' + L.encodeSetup(S.config);
      showCopy('Setup link', url);
    }));

    main.appendChild(el('h2', { text: 'Shared rules' }));
    var para = numInput(S.config.paraLimitMg), gap = numInput(S.config.opioidGapH);
    function saveRules() {
      S.config.paraLimitMg = L.num(para.value);
      S.config.opioidGapH = L.num(gap.value);
      save(); toast('Saved.');
    }
    para.addEventListener('change', saveRules);
    gap.addEventListener('change', saveRules);
    main.appendChild(el('section', { class: 'card' },
      field('Paracetamol limit in 24 hours (mg)', 'Blank means not set. Nothing is guessed.', para),
      field('Minimum gap between two different opioids (hours)', 'Blank means not set.', gap)));

    main.appendChild(el('h2', { text: 'Reminders' }));
    var lead = numInput(S.prefs.lead);
    lead.addEventListener('change', function () { S.prefs.lead = L.num(lead.value) || 30; save(); });
    function prefCheck(key, label) {
      var box = el('input', { type: 'checkbox', checked: S.prefs[key] });
      box.addEventListener('change', function () { S.prefs[key] = box.checked; save(); checkReminders(); });
      return el('label', { class: 'check' }, box, label);
    }
    main.appendChild(el('section', { class: 'card' },
      prefCheck('remind', 'Flash and buzz when a dose is coming up'),
      field('How many minutes before', null, lead),
      prefCheck('beep', 'Beep as well'),
      el('p', { class: 'muted small', text: 'Reminders only work while this app is open on the screen. A browser cannot sound them when the app is closed or the phone is locked.' })));

    main.appendChild(el('h2', { text: 'Stop alarm' }));
    var code = el('input', { type: 'text', inputmode: 'numeric', value: S.prefs.code, placeholder: 'not set' });
    code.addEventListener('change', function () { S.prefs.code = code.value.replace(/\D/g, '').slice(0, 8); save(); });
    main.appendChild(el('section', { class: 'card' },
      prefCheck('alarm', 'Red alarm, a reason and a code before logging a dose that breaks a rule'),
      field('Your own code (optional)', 'Blank: a 4-digit code is shown to type.', code)));

    main.appendChild(el('h2', { text: 'Photo reading' }));
    var savedKey = aiKey();
    var keyIn = el('input', { type: 'password', autocomplete: 'off', placeholder: 'sk-ant-…' });
    main.appendChild(el('section', { class: 'card' },
      el('p', { text: 'A photo you choose is sent to Anthropic with a generic transcription prompt. The log is not sent. Medicine names stay on this phone and are matched after the reading. Rows are shown for checking; only ticked rows are added.' }),
      el('p', { class: savedKey ? 'flag info' : 'muted', text: savedKey ? 'A key is saved on this phone.' : 'Off until you save your own Anthropic key.' }),
      field('Key for the AI service', 'Kept on this phone only. Left out of backups.', keyIn),
      btn('Save key', 'plain', function () {
        var v = keyIn.value.trim();
        if (!/^sk-ant-\S{10,}$/.test(v)) { toast('That does not look like an Anthropic key.'); return; }
        try { localStorage.setItem(AI_KEY, v); } catch (e) { toast('Could not save the key.'); return; }
        render(); toast('Key saved on this phone.');
      }),
      S.fixes.length ? btn('Show corrections', 'plain wide', showFixes) : el('p', { class: 'muted small', text: 'Corrections stay on this phone and are applied locally to later readings.' })));

    main.appendChild(el('h2', { text: 'Look' }));
    main.appendChild(el('section', { class: 'card' }, el('div', { class: 'seg' },
      [['auto', 'Match phone'], ['light', 'Light'], ['dark', 'Dark']].map(function (o) {
        return el('button', { type: 'button', 'aria-pressed': String(S.theme === o[0]), onclick: function () { S.theme = o[0]; save(); applyTheme(); render(); } }, o[1]);
      }))));

    main.appendChild(el('h2', { text: 'Backup' }));
    var file = el('input', { type: 'file', accept: '.json,application/json', hidden: true, id: 'restore-file', onchange: function () { if (file.files[0]) restoreFrom(file.files[0]); file.value = ''; } });
    main.appendChild(el('section', { class: 'card' },
      el('p', { text: 'The log lives only on this phone. Nothing is sent anywhere, except a photo you choose to have read.' }),
      el('div', { class: 'btnrow' }, btn('Back up to a file', 'wide', backup), btn('Restore from a file', 'plain wide', function () { file.click(); })),
      file));
    main.appendChild(el('p', { class: 'muted small', text: 'Grok Meds ' + VERSION + ' · ' + S.entries.length + ' log entries on this phone.' }));
  }

  function aiKey() { try { return localStorage.getItem(AI_KEY) || ''; } catch (e) { return ''; } }

  function idb() {
    return new Promise(function (resolve, reject) {
      var r = indexedDB.open('meds-grok-photos', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('photos', { keyPath: 'id' }); };
      r.onsuccess = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
    });
  }
  function qLoad() {
    return idb().then(function (db) {
      return new Promise(function (resolve) {
        var req = db.transaction('photos').objectStore('photos').getAll();
        req.onsuccess = function () { Q = req.result || []; qReady = true; resolve(); };
        req.onerror = function () { Q = []; qReady = true; resolve(); };
      });
    }).catch(function () { qReady = true; });
  }
  function qPut(rec) {
    return idb().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction('photos', 'readwrite');
        tx.objectStore('photos').put(rec);
        tx.oncomplete = function () { resolve(); };
      });
    }).then(qLoad);
  }
  function qDel(id) {
    return idb().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction('photos', 'readwrite');
        tx.objectStore('photos').delete(id);
        tx.oncomplete = function () { resolve(); };
      });
    }).then(qLoad);
  }

  function photoCards() {
    return Q.map(function (rec) {
      var title = rec.state === 'read' ? 'Photo read: check the rows' : rec.state === 'stuck' ? 'Photo could not be read' : 'Photo waiting to be read';
      return el('section', { class: 'card quiet' }, el('p', null, el('strong', { text: title })),
        el('div', { class: 'btnrow' },
          rec.state === 'read' ? btn('Check rows', 'small', function () { reviewRec(rec); }) : btn('Read now', 'small', function () { readRec(rec); }),
          btn('Delete', 'plain small', function () { qDel(rec.id).then(render); })));
    });
  }

  function jpegFromFile(file) {
    return createImageBitmap(file).then(function (bmp) {
      var scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      var c = document.createElement('canvas');
      c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.82).split(',')[1];
    });
  }

  function photoStart() {
    if (!aiKey()) {
      openSheet('Photo reading is off', [el('p', { text: 'Save your own Anthropic API key in Settings first. The photo is the only thing that leaves the phone.' })],
        [btn('OK', '', closeSheet)]);
      return;
    }
    var cam = el('input', { type: 'file', accept: 'image/*', capture: 'environment', hidden: true });
    var pick = el('input', { type: 'file', accept: 'image/*', hidden: true });
    cam.addEventListener('change', function () { if (cam.files[0]) photoPicked(cam.files[0]); });
    pick.addEventListener('change', function () { if (pick.files[0]) photoPicked(pick.files[0]); });
    openSheet('Read a photo of your sheet',
      [el('p', { text: 'Only the photo is sent. The log stays on this phone. Rows come back for you to check and tick.' }),
        navigator.onLine === false ? el('p', { class: 'flag info', text: 'No connection. The photo is kept on this phone and read when you are back online and the app is open.' }) : null,
        btn('Take a photo', 'wide', function () { cam.click(); }),
        btn('Choose a photo', 'plain wide', function () { pick.click(); }), cam, pick],
      [btn('Cancel', 'plain', closeSheet)]);
  }

  function photoPicked(file) {
    closeSheet();
    jpegFromFile(file).then(function (jpeg) {
      var rec = { id: 'p' + Date.now().toString(36), t: Date.now(), data: jpeg, state: 'wait', tries: 0, out: null };
      return qPut(rec).then(function () {
        if (navigator.onLine === false) { toast('Photo kept. It will be read when there is a connection.'); render(); return; }
        return readRec(rec);
      });
    }).catch(function () { toast('That photo could not be opened.'); });
  }

  function readRec(rec) {
    if (!aiKey()) { photoStart(); return Promise.resolve(); }
    if (navigator.onLine === false) { toast('No connection. The photo stays on this phone.'); return Promise.resolve(); }
    qBusy = rec.id;
    openSheet('Reading the handwriting…', [el('p', { text: 'Only the photo is being sent.' })]);
    return window.GrokMedsAI.read({ apiKey: aiKey(), image: rec.data, mediaType: 'image/jpeg', prompt: L.photoPrompt(rec.t) })
      .then(function (res) {
        rec.out = L.parsePhotoJson(res.outputText);
        L.rowsFromRead(rec.out, S.config, Date.now(), S.fixes);
        rec.state = 'read'; rec.data = null;
        return qPut(rec).then(function () { closeSheet(); reviewRec(rec); });
      }).catch(function (e) {
        rec.tries = (rec.tries || 0) + 1;
        rec.state = rec.tries < 6 ? 'wait' : 'stuck';
        rec.err = String(e && e.message || e);
        return qPut(rec).then(function () {
          closeSheet();
          toast(rec.err || 'The photo was not read. Nothing was added to the log.');
          render();
        });
      }).then(function () { qBusy = null; });
  }

  function reviewRec(rec) {
    var res = L.rowsFromRead(rec.out, S.config, Date.now(), S.fixes);
    res.rows.forEach(function (row) { row.on = !row.future && !row.unsure && !L.similarEntry(S.entries, row.entry, 20 * L.MIN); });
    function draw() {
      var add = btn('Add ticked rows', 'wide', function () {
        var picked = res.rows.filter(function (row) { return row.on && !row.future; });
        var learnt = [];
        picked.forEach(function (row) { if (row.fixed) learnt = learnt.concat(L.corrections(row.read, row.entry)); });
        var merged = L.mergeEntries(S.entries, picked.map(function (row) { return row.entry; }));
        if (learnt.length) S.fixes = L.addFixes(S.fixes, learnt, Date.now());
        closeSheet();
        qDel(rec.id).then(function () {
          replaceAll(S.config, merged.entries, 'photo rows');
          toast('Added ' + merged.added + ' rows from the photo.');
        });
      });
      var nodes = res.rows.map(function (row, i) {
        var box = el('input', { type: 'checkbox', checked: row.on && !row.future, disabled: row.future, onchange: function () { row.on = box.checked; } });
        return el('div', { class: 'readrow' },
          el('label', { class: 'check' }, box, el('span', { text: L.fmtDay(row.entry.t) + ' ' + L.fmtTime(row.entry.t) + ' · ' + (L.entryText(S.config, row.entry) || '(nothing recorded)') })),
          row.future ? el('p', { class: 'flag', text: 'This time has not happened yet, so it cannot be added.' }) : null,
          row.unsure ? el('p', { class: 'flag', text: 'Check: ' + row.unsure }) : null,
          el('button', { type: 'button', class: 'linkbtn', onclick: function () { changeRow(res, i, rec, draw); } }, 'Change this row'));
      });
      openSheet('Check these rows',
        [el('p', { text: 'Only ticked rows are added. Nothing is logged until you confirm.' }), nodes, add],
        [btn('Add nothing', 'plain', function () { closeSheet(); })]);
    }
    draw();
  }

  function changeRow(res, i, rec, redraw) {
    var row = res.rows[i], form = entryFields(JSON.parse(JSON.stringify(row.entry)));
    openSheet('Change this row', form.body, [btn('Back', 'plain', redraw), btn('Save change', '', function () {
      var e = form.collect(row.entry.id);
      if (!e) return;
      row.entry = e; row.fixed = true; row.future = L.isFuture(e.t, Date.now()); row.on = !row.future;
      redraw();
    })]);
  }

  function showFixes() {
    openSheet('Corrections saved on this phone',
      S.fixes.map(function (f, i) {
        return el('div', { class: 'readrow' }, el('p', { text: L.fixText(S.config, f) }),
          el('button', { type: 'button', class: 'linkbtn', onclick: function () { S.fixes.splice(i, 1); save(); showFixes(); } }, 'Forget this'));
      }),
      [btn('Close', '', closeSheet)]);
  }

  function pump() {
    if (!qReady || qBusy || document.hidden || navigator.onLine === false || !aiKey()) return;
    var rec = Q.filter(function (r) { return r.state === 'wait' && r.data; })[0];
    if (rec) readRec(rec);
  }

  function clearHash() {
    try { history.replaceState(history.state, '', location.pathname + location.search); } catch (e) { location.hash = ''; }
  }
  function checkSetupLink() {
    var m = /^#setup=([A-Za-z0-9_-]+)$/.exec(location.hash || '');
    if (!m) return;
    var cfg;
    try { cfg = L.decodeSetup(m[1]); } catch (e) { clearHash(); toast('That setup link is not valid.'); return; }
    clearHash();
    openSheet('Load this medicine list?',
      [el('p', { text: cfg.meds.length + ' medicines. Paracetamol limit: ' + (cfg.paraLimitMg === null ? 'not set' : cfg.paraLimitMg + ' mg') })],
      [btn('Cancel', 'plain', closeSheet), btn('Load list', '', function () { closeSheet(); replaceAll(cfg, S.entries, 'setup link'); })]);
  }
  function checkLogLink() {
    var m = /^#log=([A-Za-z0-9_-]+)$/.exec(location.hash || '');
    if (!m) return;
    var data;
    try { data = L.decodeLog(m[1], S.config); } catch (e) { clearHash(); toast('That log link is not valid.'); return; }
    clearHash();
    var split = L.rejectFutureEntries(data.entries, Date.now());
    openSheet('Bring these entries into your log?',
      [el('p', { text: split.entries.length + ' entries can be added.' }),
        split.future.length ? el('p', { class: 'flag', text: split.future.length + ' future-dated rows were left out.' }) : null],
      [btn('Cancel', 'plain', closeSheet), btn('Add these', '', function () {
        var r = L.mergeEntries(S.entries, split.entries);
        closeSheet(); replaceAll(S.config, r.entries, 'log link');
      })]);
  }
  function checkLinks() { checkSetupLink(); checkLogLink(); }

  var fired = {}, dismissed = {}, audio = null;
  function unlockAudio() {
    if (audio) return;
    try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { audio = null; }
  }
  function beep() {
    if (!audio) return;
    var o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = 880; g.gain.value = 0.05;
    o.connect(g); g.connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.18);
  }
  function siren() {
    unlockAudio();
    if (!audio) return;
    var o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = 520; g.gain.value = 0.06;
    o.connect(g); g.connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.3);
  }
  function checkReminders() {
    var box = $('alert');
    if (!S.prefs.remind) { box.hidden = true; return; }
    var now = Date.now();
    var items = L.reminders(S.config, S.entries, now, S.prefs.lead).filter(function (r) { return !dismissed[r.key]; });
    if (!items.length) { box.hidden = true; return; }
    var fresh = items.filter(function (r) { return !fired[r.key]; });
    fresh.forEach(function (r) { fired[r.key] = true; });
    box.textContent = '';
    box.appendChild(el('div', null, items.map(function (r) {
      var med = L.findMed(S.config, r.medId);
      return el('p', { text: (r.kind === 'due' ? 'Due ' : 'Can be taken from ') + L.fmtWhen(r.t, now) + ': ' + (med ? L.medLabel(med) : '') });
    })));
    box.appendChild(el('button', { type: 'button', onclick: function () { items.forEach(function (r) { dismissed[r.key] = true; }); box.hidden = true; } }, 'OK'));
    box.hidden = false;
    if (fresh.length) {
      box.classList.add('flash');
      if (S.prefs.beep) beep();
      try { if (navigator.vibrate) navigator.vibrate([250, 120, 250]); } catch (e) { /* optional */ }
    }
  }

  function applyTheme() {
    var dark = S.theme === 'dark' || (S.theme === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#0a1018' : '#0c6d78');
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
    Array.prototype.forEach.call(document.querySelectorAll('.dock button'), function (b) {
      if (b.getAttribute('data-view') === view) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
  }
  function setView(v) { view = v; hideToast(); render(); window.scrollTo(0, 0); }
  Array.prototype.forEach.call(document.querySelectorAll('.dock button'), function (b) {
    b.addEventListener('click', function () { setView(b.getAttribute('data-view')); });
  });
  document.addEventListener('click', unlockAudio, { once: true });
  setInterval(function () {
    if (document.hidden) return;
    if (view === 'now' && !sheetOpen) render(); else { renderClock(); checkReminders(); }
    pump();
  }, 20000);

  load();
  applyTheme();
  render();
  checkLinks();
  window.addEventListener('hashchange', checkLinks);
  qLoad().then(function () { render(); pump(); });
  window.addEventListener('online', pump);

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(function () { /* offline use needs this */ });
  }
})();
