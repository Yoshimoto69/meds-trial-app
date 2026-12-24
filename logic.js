/* Meds: dose timing and totals. Pure functions only: no DOM, no storage, no network.
   Every limit is either a positive number or null ("not set"). Nothing here invents a limit. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MedsLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MIN = 60000, H = 3600000, DAY = 24 * H;
  // How scheduled doses behave around their set time.
  var SLOT = { dueBefore: 30 * MIN, overdueAfter: 60 * MIN, matchBefore: 4 * H, matchAfter: 6 * H };
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /* ---------- numbers and formatting ---------- */

  // A positive number, or null. Blank, zero, negative and junk all mean "not set".
  function num(v) {
    if (v === null || v === undefined || v === '') return null;
    var n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
    return isFinite(n) && n > 0 ? n : null;
  }

  function fmtNum(n) {
    var r = Math.round(n * 100) / 100;
    var parts = String(r).split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return parts.join('.');
  }

  function fmtTime(t) {
    var d = new Date(t), h = d.getHours(), m = d.getMinutes();
    return ((h % 12) || 12) + ':' + (m < 10 ? '0' : '') + m + (h < 12 ? ' am' : ' pm');
  }

  function dayStart(t, offsetDays) {
    var d = new Date(t);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + (offsetDays || 0)).getTime();
  }

  function fmtDay(t, withYear) {
    var d = new Date(t);
    return DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + (withYear ? ' ' + d.getFullYear() : '');
  }

  // A time, with the day added when it is not the same day as ref.
  function fmtWhen(t, ref) {
    var a = dayStart(t), b = dayStart(ref);
    if (a === b) return fmtTime(t);
    if (a === dayStart(ref, -1)) return 'yesterday ' + fmtTime(t);
    if (a === dayStart(ref, 1)) return 'tomorrow ' + fmtTime(t);
    return fmtDay(t) + ' ' + fmtTime(t);
  }

  function fmtDur(ms) {
    var mins = Math.max(0, Math.round(ms / MIN));
    if (mins < 60) return mins + ' min';
    var h = Math.floor(mins / 60), m = mins % 60;
    return h + ' h' + (m ? ' ' + m + ' min' : '');
  }

  function fmtQty(q, unit) {
    unit = unit || 'tablet';
    return fmtNum(q) + ' ' + unit + (q === 1 ? '' : 's');
  }

  function medLabel(med) {
    return med.name + (med.strength ? ' ' + med.strength : '');
  }

  /* ---------- settings ---------- */

  function normaliseMed(raw, i) {
    raw = raw || {};
    var doses = (Array.isArray(raw.doses) ? raw.doses : String(raw.doses || '').split(/[,\s]+/))
      .map(num).filter(function (n) { return n !== null; });
    doses = doses.filter(function (n, k) { return doses.indexOf(n) === k; }).sort(function (a, b) { return a - b; });
    var times = (Array.isArray(raw.times) ? raw.times : String(raw.times || '').split(/[,\s]+/))
      .map(function (s) {
        var m = /^(\d{1,2}):(\d{2})$/.exec(String(s).trim());
        if (!m || +m[1] > 23 || +m[2] > 59) return null;
        return (m[1].length < 2 ? '0' : '') + m[1] + ':' + m[2];
      }).filter(Boolean);
    times = times.filter(function (s, k) { return times.indexOf(s) === k; }).sort();
    if (!doses.length) doses = [1];
    var usual = num(raw.usual);
    if (doses.indexOf(usual) < 0) usual = null;
    return {
      id: String(raw.id || ('m' + i + '-' + Math.random().toString(36).slice(2, 8))),
      name: String(raw.name || '').trim() || 'Medicine',
      strength: String(raw.strength || '').trim(),
      unit: String(raw.unit || '').trim() || 'tablet',
      doses: doses,                         // button sizes only, not a limit
      usual: usual,                         // dose preselected when several medicines are logged together; null means choose
      times: times,                         // "HH:MM" set times; empty means as needed
      minGapH: num(raw.minGapH),
      maxPer24: num(raw.maxPer24),
      paraMg: num(raw.paraMg),              // mg of paracetamol in one unit
      opioid: !!raw.opioid,
      activeH: num(raw.activeH),            // "still active" flag shown on other opioids
      caution: String(raw.caution || '').trim(),
      remind: raw.remind !== false,         // include in the in-app reminders
      archived: !!raw.archived
    };
  }

  function normaliseConfig(raw) {
    raw = raw || {};
    var seen = {};
    var meds = (Array.isArray(raw.meds) ? raw.meds : []).map(normaliseMed).filter(function (m) {
      if (seen[m.id]) return false;
      seen[m.id] = true;
      return true;
    });
    return { v: 1, meds: meds, paraLimitMg: num(raw.paraLimitMg), opioidGapH: num(raw.opioidGapH) };
  }

  function normaliseEntry(raw) {
    raw = raw || {};
    var t = Number(raw.t);
    if (!isFinite(t)) throw new Error('Entry has no valid time');
    var doses = {};
    Object.keys(raw.doses || {}).forEach(function (id) {
      var q = num(raw.doses[id]);
      if (q !== null) doses[id] = q;
    });
    var bowels = null;
    if (raw.bowels === 'none') bowels = 'none';
    else if (num(raw.bowels) !== null && +raw.bowels >= 1 && +raw.bowels <= 7) bowels = Math.round(+raw.bowels);
    var pain = null;
    if (raw.pain !== null && raw.pain !== undefined && raw.pain !== '' && isFinite(+raw.pain) && +raw.pain >= 0 && +raw.pain <= 10) pain = Math.round(+raw.pain);
    return {
      id: String(raw.id || ('e' + t + '-' + Math.random().toString(36).slice(2, 8))),
      t: t, doses: doses, bowels: bowels, pain: pain, note: String(raw.note || '')
    };
  }

  function findMed(config, id) {
    for (var i = 0; i < config.meds.length; i++) if (config.meds[i].id === id) return config.meds[i];
    return null;
  }

  /* ---------- doses ---------- */

  // One row per medicine per log entry, oldest first.
  function flatDoses(entries) {
    var out = [];
    entries.forEach(function (e) {
      Object.keys(e.doses || {}).forEach(function (id) {
        var q = Number(e.doses[id]);
        if (q > 0) out.push({ t: e.t, medId: id, qty: q, entryId: e.id });
      });
    });
    return out.sort(function (a, b) { return a.t - b.t; });
  }

  /* Doses at or before T. When re-checking a dose that is already in the log (`exclude`),
     that dose is left out, and so is anything logged in the same minute but after it:
     a later tap must not make an earlier one look too soon. Other medicines in the
     same log row always count, because they were taken together. */
  function dosesBefore(entries, T, exclude) {
    var flat = flatDoses(entries), selfAt = -1;
    if (exclude) {
      for (var i = 0; i < flat.length; i++) {
        if (flat[i].entryId === exclude.entryId && flat[i].medId === exclude.medId) { selfAt = i; break; }
      }
    }
    return flat.filter(function (d, i) {
      if (d.t > T || i === selfAt) return false;
      if (selfAt >= 0 && d.t === T && i > selfAt && d.entryId !== exclude.entryId) return false;
      return true;
    });
  }

  function lastDose(doses, medId) {
    for (var i = doses.length - 1; i >= 0; i--) if (doses[i].medId === medId) return doses[i];
    return null;
  }

  // Rolling window: later than T minus 24 h, up to and including T.
  function inWindow(d, T) { return d.t > T - DAY && d.t <= T; }

  function total24(doses, medId, T) {
    return doses.reduce(function (s, d) { return d.medId === medId && inWindow(d, T) ? s + d.qty : s; }, 0);
  }

  function paraItems(config, doses, T) {
    var out = [];
    doses.forEach(function (d) {
      var m = findMed(config, d.medId);
      if (m && m.paraMg && inWindow(d, T)) out.push({ t: d.t, amt: d.qty * m.paraMg });
    });
    return out;
  }

  function paraTotal24(config, doses, T) {
    return paraItems(config, doses, T).reduce(function (s, x) { return s + x.amt; }, 0);
  }

  function maxSet(a, b) {
    if (a === null) return b;
    if (b === null) return a;
    return Math.max(a, b);
  }

  /* Minimum-gap rules that apply before taking `med`.
     - Its own minimum gap.
     - Paracetamol products share their gap: after any paracetamol product, wait the
       longer of that product's gap and this product's gap.
     - Opioids: the shared opioid gap applies between two different opioids, either way round.
       An opioid with a "stays active" time also makes the others wait that long after it (one way only). */
  function gapRules(config, med) {
    var rules = [];
    if (med.paraMg) {
      config.meds.forEach(function (m) {
        if (!m.paraMg) return;
        // After a dose of any paracetamol product, the gap is the one set for the product that was taken.
        // If that product has no gap set, this medicine's own gap is used.
        var g = m.minGapH !== null ? m.minGapH : med.minGapH;
        if (g !== null) rules.push({ from: m, gapH: g, kind: m.id === med.id ? 'own' : 'para' });
      });
    } else if (med.minGapH !== null) {
      rules.push({ from: med, gapH: med.minGapH, kind: 'own' });
    }
    if (med.opioid) {
      config.meds.forEach(function (m) {
        if (!m.opioid || m.id === med.id) return;
        var g = maxSet(config.opioidGapH, m.activeH);
        if (g !== null) rules.push({ from: m, gapH: g, kind: 'opioid' });
      });
    }
    return rules;
  }

  /* Warnings for taking `qty` of a medicine at time T. Never blocks: the caller decides.
     `exclude` = {entryId, medId} when re-checking a dose already in the log. */
  function check(config, entries, medId, qty, T, exclude) {
    var med = findMed(config, medId);
    if (!med) return [];
    var doses = dosesBefore(entries, T, exclude);
    var out = [];

    gapRules(config, med).forEach(function (r) {
      var last = lastDose(doses, r.from.id);
      if (!last) return;
      var until = last.t + r.gapH * H;
      if (T >= until) return;
      var ago = fmtDur(T - last.t), at = fmtWhen(last.t, T), gap = fmtNum(r.gapH) + ' h', text;
      if (r.kind === 'opioid') {
        text = 'Only ' + ago + ' since ' + medLabel(r.from) + ' (' + at + '). Wait at least ' + gap +
          ' after it. Earliest: ' + fmtWhen(until, T) + '.';
      } else if (r.kind === 'para') {
        text = 'Too soon: ' + medLabel(r.from) + ' also contains paracetamol and was taken ' + ago + ' ago (' + at +
          '). Minimum gap ' + gap + '. Earliest: ' + fmtWhen(until, T) + '.';
      } else {
        text = 'Too soon: last ' + medLabel(med) + ' was ' + ago + ' ago (' + at + '). Minimum gap ' + gap +
          '. Earliest: ' + fmtWhen(until, T) + '.';
      }
      out.push({ code: r.kind === 'opioid' ? 'opioid-gap' : 'too-soon', kind: r.kind, fromId: r.from.id, lastT: last.t, gapH: r.gapH, until: until, text: text });
    });

    if (med.maxPer24 !== null) {
      var tot = total24(doses, medId, T);
      if (tot + qty > med.maxPer24) {
        out.push({
          code: 'over-max', total: tot, qty: qty, max: med.maxPer24,
          text: 'Over the 24-hour limit: ' + fmtNum(tot) + ' in the last 24 h + ' + fmtNum(qty) + ' = ' + fmtNum(tot + qty) +
            '. Limit is ' + fmtQty(med.maxPer24, med.unit) + '.'
        });
      }
    }

    if (med.paraMg && config.paraLimitMg !== null) {
      var mg = paraTotal24(config, doses, T), add = qty * med.paraMg;
      if (mg + add > config.paraLimitMg) {
        out.push({
          code: 'over-para', total: mg, add: add, max: config.paraLimitMg,
          text: 'Over the paracetamol limit: ' + fmtNum(mg) + ' mg in the last 24 h + ' + fmtNum(add) + ' mg = ' + fmtNum(mg + add) +
            ' mg. Limit is ' + fmtNum(config.paraLimitMg) + ' mg across all brands.'
        });
      }
    }

    if (med.caution) out.push({ code: 'caution', text: med.caution });
    return out;
  }

  /* Warnings for several medicines logged together at time T. Each is judged with the ones
     listed before it counted as taken, so two that clash with each other are caught. */
  function checkTogether(config, entries, items, T) {
    var soFar = {}, out = [];
    items.forEach(function (it) {
      var temp = Object.keys(soFar).length
        ? entries.concat([{ id: '~together', t: T, doses: soFar, bowels: null, pain: null, note: '' }]) : entries;
      out.push({ medId: it.medId, qty: it.qty, warnings: check(config, temp, it.medId, it.qty, T) });
      soFar = Object.assign({}, soFar);
      soFar[it.medId] = (soFar[it.medId] || 0) + it.qty;
    });
    return out;
  }

  // Warnings for each dose already in a log entry, judged at the entry's own time.
  function entryWarnings(config, entries, entry) {
    var out = [];
    Object.keys(entry.doses || {}).forEach(function (id) {
      check(config, entries, id, entry.doses[id], entry.t, { entryId: entry.id, medId: id }).forEach(function (w) {
        if (w.code !== 'caution') out.push(w);
      });
    });
    return out;
  }

  // Earliest time `add` more fits under `max`, given what is in the 24 h window at `now`.
  function whenFits(items, add, max) {
    if (add > max) return Infinity;
    var sum = items.reduce(function (s, x) { return s + x.amt; }, 0);
    if (sum + add <= max) return -Infinity;
    items = items.slice().sort(function (a, b) { return a.t - b.t; });
    for (var i = 0; i < items.length; i++) {
      sum -= items[i].amt;
      if (sum + add <= max + 1e-9) return items[i].t + DAY;
    }
    return Infinity;
  }

  /* Earliest next time for a medicine, for its smallest dose button.
     known:false means no gap and no limit is set, so there is nothing to work from. */
  function earliestNext(config, entries, medId, now) {
    var med = findMed(config, medId);
    if (!med) return { known: false };
    var doses = dosesBefore(entries, now);
    var minQty = Math.min.apply(null, med.doses);
    var rules = 0, best = null;
    function consider(c) { if (!best || c.t > best.t) best = c; }

    gapRules(config, med).forEach(function (r) {
      rules++;
      var last = lastDose(doses, r.from.id);
      if (last) consider({ t: last.t + r.gapH * H, reason: r.kind, gapH: r.gapH, fromId: r.from.id });
    });
    if (med.maxPer24 !== null) {
      rules++;
      var own = doses.filter(function (d) { return d.medId === medId && inWindow(d, now); })
        .map(function (d) { return { t: d.t, amt: d.qty }; });
      consider({ t: whenFits(own, minQty, med.maxPer24), reason: 'max', max: med.maxPer24 });
    }
    if (med.paraMg && config.paraLimitMg !== null) {
      rules++;
      consider({ t: whenFits(paraItems(config, doses, now), minQty * med.paraMg, config.paraLimitMg), reason: 'para-limit', max: config.paraLimitMg });
    }
    if (!rules) return { known: false };
    if (!best || best.t <= now) return { known: true, ready: true, t: now, reason: null };
    return { known: true, ready: false, never: best.t === Infinity, t: best.t, reason: best.reason, gapH: best.gapH, fromId: best.fromId, max: best.max };
  }

  // Other opioids that are flagged as still active while this one is on screen.
  function activeNotes(config, entries, medId, now) {
    var med = findMed(config, medId);
    if (!med || !med.opioid) return [];
    var doses = dosesBefore(entries, now), out = [];
    config.meds.forEach(function (m) {
      if (m.id === medId || !m.opioid || m.activeH === null) return;
      var last = lastDose(doses, m.id);
      if (last && now < last.t + m.activeH * H) out.push({ med: m, takenT: last.t, until: last.t + m.activeH * H });
    });
    return out;
  }

  /* ---------- scheduled doses ---------- */

  // The set time S, or the later time that the gaps and limits allow, judged at time T.
  function heldUntil(config, entries, medId, T, S) {
    var r = earliestNext(config, entries, medId, T);
    return r.known && !r.ready && !r.never ? Math.max(S, r.t) : S;
  }

  function slotTime(now, offsetDays, hhmm) {
    var d = new Date(now), p = hhmm.split(':');
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offsetDays, +p[0], +p[1]).getTime();
  }

  /* Yesterday's, today's and tomorrow's set times with a state each:
     taken, upcoming, due (30 min before to 60 min after), overdue (to 6 h after), missed.
     `eff` is when the dose can really be taken: the set time, or later if a gap or a limit
     from the doses already logged holds it back. A held dose is upcoming, not due. */
  function slots(config, entries, now) {
    var doses = flatDoses(entries), out = [];
    config.meds.forEach(function (med) {
      if (med.archived || !med.times.length) return;
      var occ = [];
      [-1, 0, 1].forEach(function (off) {
        med.times.forEach(function (hm) { occ.push(slotTime(now, off, hm)); });
      });
      occ.sort(function (a, b) { return a - b; });
      var taken = {};
      doses.forEach(function (d) {
        if (d.medId !== med.id || d.t > now) return;
        var bestI = -1, bestDiff = Infinity;
        occ.forEach(function (S, i) {
          if (d.t < S - SLOT.matchBefore || d.t > S + SLOT.matchAfter) return;
          var diff = Math.abs(d.t - S);
          if (diff < bestDiff) { bestDiff = diff; bestI = i; }
        });
        if (bestI >= 0) taken[bestI] = d;
      });
      occ.forEach(function (S, i) {
        var state, eff = S;
        if (taken[i]) state = 'taken';
        else if (now > S + SLOT.matchAfter) state = 'missed';
        else {
          eff = heldUntil(config, entries, med.id, S, S);
          if (now < S - SLOT.dueBefore) state = 'upcoming';
          else {
            var hold = heldUntil(config, entries, med.id, now, S);
            if (hold > now && hold > S) { state = 'upcoming'; eff = hold; }
            else state = now <= eff + SLOT.overdueAfter ? 'due' : 'overdue';
          }
        }
        out.push({ medId: med.id, t: S, eff: eff, state: state, dose: taken[i] || null });
      });
    });
    return out.sort(function (a, b) { return a.eff - b.eff || a.t - b.t; });
  }

  function dueNow(config, entries, now) {
    return slots(config, entries, now).filter(function (s) { return s.state === 'due' || s.state === 'overdue'; });
  }

  function nextUp(config, entries, now) {
    var up = slots(config, entries, now).filter(function (s) { return s.state === 'upcoming'; });
    return up.length ? up[0] : null;
  }

  /* ---------- reminders ---------- */

  var REMIND_NOW_FOR = 15 * MIN;   // how long a "now" reminder stays up
  var REMIND_CAN_AHEAD = 30 * MIN; // a timetable medicine gets its own "can take" reminder when allowed this much before its set time

  /* Reminders that are live at `now`.
     - A medicine with set times: its next dose, at the time it can really be taken.
     - An as-needed medicine taken in the last 24 h: the time its gaps and limits next allow a dose.
     Each is "soon" from `leadMin` minutes before that time, then "now" for 15 minutes.
     Nothing is produced for a medicine with no gap or limit set: there is no time to work from. */
  function reminders(config, entries, now, leadMin) {
    var lead = (num(leadMin) || 0) * MIN, out = [];
    var past = dosesBefore(entries, now);
    var ref = past.length ? past[past.length - 1].t : null;
    var sl = slots(config, entries, now);
    function add(med, target, kind) {
      var phase = null;
      if (now >= target) { if (now <= target + REMIND_NOW_FOR) phase = 'now'; }
      else if (now >= target - lead) phase = 'soon';
      if (phase) out.push({ key: med.id + '|' + target + '|' + phase, medId: med.id, t: target, phase: phase, kind: kind });
    }
    // When the medicine's own gaps and limits next allow a dose, judged at the last dose logged.
    function allowedFrom(med) {
      if (ref === null) return null;
      var own = lastDose(past, med.id);
      if (!own || own.t <= now - DAY) return null;
      var r = earliestNext(config, entries, med.id, ref);
      return r.known && !r.ready && !r.never ? r.t : null;
    }
    config.meds.forEach(function (med) {
      if (med.archived || med.remind === false) return;
      var can = allowedFrom(med);
      if (!med.times.length) { if (can !== null) add(med, can, 'can'); return; }
      var s = sl.filter(function (x) { return x.medId === med.id && (x.state === 'upcoming' || x.state === 'due'); })[0];
      // A set time is the timetable, not the earliest the rules allow: say so when the rules allow it well before.
      if (can !== null && (!s || can <= s.eff - REMIND_CAN_AHEAD)) add(med, can, 'can');
      if (s) add(med, s.eff, 'due');
    });
    return out.sort(function (a, b) { return a.t - b.t; });
  }
  function parseWall(str) {
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(str));
    if (!m) throw new Error('Bad time: ' + str);
    return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
  }

  function encodeLog(payload) { return b64uEncode(JSON.stringify(payload)); }

  /* payload: { meds: { key: name }, entries: [{ w: wall time, d: { key: qty }, p: pain, b: bowels, n: note }] }
     Each key is matched to a medicine by id, then by name. A dose whose medicine cannot be
     matched is not dropped silently: it is written into that row's note and listed in `unmatched`. */
  // Rows written as { w: 'YYYY-MM-DDTHH:MM', d: { key: qty }, p, b, n } become log entries; keys match a medicine by id, then by name.
  function importRows(payload, config) {
    var names = payload.meds || {}, unmatched = [];
    function resolve(key) {
      var byId = findMed(config, key);
      if (byId) return byId.id;
      var want = String(names[key] || key).trim().toLowerCase();
      for (var i = 0; i < config.meds.length; i++) if (config.meds[i].name.trim().toLowerCase() === want) return config.meds[i].id;
      return null;
    }
    var entries = payload.entries.map(function (e, i) {
      var doses = {}, extra = [];
      Object.keys(e.d || {}).forEach(function (key) {
        var id = resolve(key);
        if (id) doses[id] = (doses[id] || 0) + Number(e.d[key]);
        else {
          var label = String(names[key] || key);
          extra.push(label + ' x' + fmtNum(Number(e.d[key])));
          if (unmatched.indexOf(label) < 0) unmatched.push(label);
        }
      });
      var note = [e.n || '', extra.length ? 'Not matched to a medicine: ' + extra.join(', ') : ''].filter(Boolean).join(' · ');
      return normaliseEntry({ id: 'i' + i + '-' + Math.random().toString(36).slice(2, 8), t: parseWall(e.w), doses: doses, pain: e.p, bowels: e.b, note: note });
    });
    return { entries: entries, unmatched: unmatched };
  }
  function decodeLog(s, config) {
    var payload = JSON.parse(b64uDecode(s));
    if (!payload || !Array.isArray(payload.entries) || !payload.entries.length) throw new Error('No entries in link');
    var r = importRows(payload, config);
    return { entries: r.entries.sort(function (a, b) { return a.t - b.t; }), unmatched: r.unmatched };
  }
  /* ---------- corrections to photo readings ---------- */

  // When the person changes a row that was read from a photo, the difference is kept as a small record of how
  // their writing was misread: the misread value and the right one. No dates and no notes.
  var FIX_KINDS = { day: 1, time: 1, qty: 1, med: 1, missed: 1, extra: 1, pain: 1, bowels: 1 };
  var FIX_MAX = 40, FIX_SEND = 30;
  function fixWord(v) { return String(v === null || v === undefined ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 40); }
  function normaliseFix(f) {
    if (!f || !FIX_KINDS[f.k]) return null;
    var o = { k: f.k, n: Math.max(1, Math.round(Number(f.n)) || 1), at: Number(f.at) > 0 ? Number(f.at) : 0 };
    var clock = /^\d\d:\d\d$/;
    if (f.k === 'day') { o.by = Math.round(Number(f.by)); if (!o.by || Math.abs(o.by) > 31) return null; }
    if (f.k === 'time') { o.read = fixWord(f.read); o.to = fixWord(f.to); if (!clock.test(o.read) || !clock.test(o.to) || o.read === o.to) return null; }
    if (f.k === 'qty') { o.m = fixWord(f.m); o.w = fixWord(f.w); o.read = Number(f.read); o.to = Number(f.to); if (!o.m || !(o.read > 0) || !(o.to > 0) || o.read === o.to) return null; }
    if (f.k === 'med') { o.m = fixWord(f.m); o.w = fixWord(f.w); if (!o.m || !o.w) return null; }
    if (f.k === 'missed') { o.m = fixWord(f.m); if (!o.m) return null; }
    if (f.k === 'extra') { o.w = fixWord(f.w); if (!o.w) return null; }
    if (f.k === 'pain' || f.k === 'bowels') {
      o.read = f.read === null || f.read === undefined ? null : fixWord(f.read);
      o.to = f.to === null || f.to === undefined ? null : fixWord(f.to);
      if (o.read === o.to) return null;
    }
    return o;
  }
  function normaliseFixes(list) {
    return (Array.isArray(list) ? list : []).map(normaliseFix).filter(Boolean).slice(0, FIX_MAX);
  }
  function fixKey(f) { return JSON.stringify([f.k, f.by, f.m, f.w, f.read, f.to]); }
  // Newest first. The same correction made again is counted, not stored twice.
  function addFixes(list, fresh, now) {
    var out = normaliseFixes(list);
    (fresh || []).map(normaliseFix).filter(Boolean).forEach(function (f) {
      var same = out.filter(function (x) { return fixKey(x) === fixKey(f); })[0];
      if (same) { same.n += 1; same.at = now; } else { f.n = 1; f.at = now; out.push(f); }
    });
    out.sort(function (a, b) { return b.at - a.at; });
    return out.slice(0, FIX_MAX);
  }
  function wallClock(t) { var d = new Date(t), p2 = function (n) { return (n < 10 ? '0' : '') + n; }; return p2(d.getHours()) + ':' + p2(d.getMinutes()); }
  // read: what came back from the photo for one row. entry: the row as the person confirmed it.
  function corrections(read, entry) {
    var out = [];
    var days = Math.round((dayStart(entry.t, 0) - dayStart(read.t, 0)) / DAY);
    if (days) out.push({ k: 'day', by: days });
    if (wallClock(read.t) !== wallClock(entry.t)) out.push({ k: 'time', read: wallClock(read.t), to: wallClock(entry.t) });
    var was = {}, loose = [], now = entry.doses || {}, gone = [], added = [];
    (read.doses || []).forEach(function (d) {
      if (!d.id) loose.push(d);
      else was[d.id] = { qty: (was[d.id] ? was[d.id].qty : 0) + d.qty, written: d.written };
    });
    Object.keys(was).forEach(function (id) {
      if (!(id in now)) gone.push(was[id]);
      else if (now[id] !== was[id].qty) out.push({ k: 'qty', m: id, w: was[id].written, read: was[id].qty, to: now[id] });
    });
    Object.keys(now).forEach(function (id) { if (!(id in was)) added.push(id); });
    // One name taken off and one medicine put on: the name on the sheet means that medicine.
    var from = gone.length === 1 && !loose.length ? gone[0] : !gone.length && loose.length === 1 ? loose[0] : null;
    if (from && added.length === 1) {
      out.push({ k: 'med', w: from.written, m: added[0] });
      if (from.qty !== now[added[0]]) out.push({ k: 'qty', m: added[0], w: from.written, read: from.qty, to: now[added[0]] });
    } else {
      added.forEach(function (id) { out.push({ k: 'missed', m: id }); });
      gone.forEach(function (g) { out.push({ k: 'extra', w: g.written }); });
    }
    if (read.pain !== entry.pain) out.push({ k: 'pain', read: read.pain, to: entry.pain });
    if (read.bowels !== entry.bowels) out.push({ k: 'bowels', read: read.bowels, to: entry.bowels });
    return out.map(normaliseFix).filter(Boolean);
  }
  // One correction in words: for the person (Settings), or for the AI service (with the medicine's key).
  // For the service, a correction about a medicine that is no longer in Settings gives ''.
  function fixText(config, f, forService) {
    var med = f.m ? findMed(config, f.m) : null, name = '';
    if (f.m) {
      if (!med || med.archived) { if (forService) return ''; name = 'a medicine no longer in Settings'; }
      else name = medLabel(med) + (forService ? ' (key "' + med.id + '")' : '');
    }
    function clock(hm) {
      if (forService) return hm;
      var h = +hm.slice(0, 2);
      return ((h + 11) % 12 + 1) + ':' + hm.slice(3) + (h < 12 ? ' am' : ' pm');
    }
    var t = '', n = Math.abs(f.by || 0);
    if (f.k === 'day') t = 'A row was read as ' + n + (n === 1 ? ' day ' : ' days ') + (f.by < 0 ? 'later' : 'earlier') + ' than it was written.';
    else if (f.k === 'time') t = 'A time read as ' + clock(f.read) + ' was ' + clock(f.to) + '.';
    else if (f.k === 'qty') t = name + (f.w ? ', written "' + f.w + '"' : '') + ': the number taken was read as ' + fmtNum(f.read) + ' and was ' + fmtNum(f.to) + '.';
    else if (f.k === 'med') t = 'The medicine written "' + f.w + '" is ' + name + '.';
    else if (f.k === 'missed') t = 'A dose of ' + name + ' was on a row and was not read.';
    else if (f.k === 'extra') t = '"' + f.w + '" was read on a row where it was not written.';
    else {
      var what = f.k === 'pain' ? 'A pain score' : 'A bowels entry';
      t = f.read === null ? what + ' of ' + f.to + ' was on a row and was not read.'
        : f.to === null ? what + ' was read as ' + f.read + ' where none was written.'
          : what + ' read as ' + f.read + ' was ' + f.to + '.';
    }
    return t + (f.n > 1 ? ' (' + f.n + ' times)' : '');
  }


  /* ---------- reading a photo of a handwritten sheet ----------
     The app sends the photo to an AI service with the text built here, and gets rows back in the shape of
     readSchema. Nothing goes into the log until the person has checked the rows. */
  function readSchema(config) {
    var keys = config.meds.filter(function (m) { return !m.archived; }).map(function (m) { return m.id; }).concat(['other']);
    var str = { type: 'string' };
    return {
      type: 'object', additionalProperties: false, required: ['rows', 'comment'],
      properties: {
        rows: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false,
            required: ['date', 'time', 'doses', 'pain', 'bowels', 'note', 'unsure'],
            properties: {
              date: str, time: str,
              doses: {
                type: 'array',
                items: {
                  type: 'object', additionalProperties: false, required: ['medicine', 'written', 'qty'],
                  properties: { medicine: { type: 'string', enum: keys }, written: str, qty: { type: 'number' } }
                }
              },
              pain: str, bowels: str, note: str, unsure: str
            }
          }
        },
        comment: str
      }
    };
  }
  function readPrompt(config, now, notes, fixes) {
    var d = new Date(now), p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    var today = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
    var meds = config.meds.filter(function (m) { return !m.archived; }).map(function (m) {
      return '- key "' + m.id + '": ' + medLabel(m) + ', counted in ' + m.unit + 's, usual doses ' + m.doses.map(fmtNum).join(' or ');
    });
    var system = [
      'You are transcribing a photo of a handwritten medication log sheet for the person who wrote it. Each row you return is shown to them to check before it goes into the medication log on their phone, and that log is used to work out when their next dose is allowed. A wrong time or dose in it matters more than a missing row, so accuracy comes before completeness.',
      'Return one row for each handwritten line that records something taken or noted at a time. Do not invent rows, and do not fill a gap from what would be usual: transcribe what is written.',
      'When a digit, a time, a date or a medicine name is unclear, overwritten or could be read two ways, still give your best reading, and say in "unsure" exactly what is unclear and what the other reading is. Leave "unsure" empty only when you are confident of the whole row. The app holds back every row with something in "unsure" until the person has looked at it, so flagging costs little and a confident wrong reading costs a lot.',
      'date: YYYY-MM-DD. The sheet usually gives the day as a heading or in the margin, often without the year; rows under a heading share its date. Every row is on or before the day the photo was taken, so choose the most recent date that fits. If a row\'s date cannot be worked out, give your best reading and say so in "unsure".',
      'time: HH:MM on the 24-hour clock. If the sheet does not show whether a time is am or pm and the order of the rows does not settle it, say so in "unsure".',
      'doses: one item for each medicine taken in that row. "medicine" is the key of the matching medicine from the list in the message, or "other" when it matches none of them. "written" is the name as it is written on the sheet. "qty" is how many were taken (tablets, capsules, mL: the unit the list counts in), not milligrams: "2 x 500 mg" is 2. If only a total in milligrams is written, convert it only when the strength in the list makes the count certain, and otherwise say so in "unsure". A row with no medicine has an empty list.',
      'pain: a single whole number from 0 to 10 when exactly one is written for the row, as text, for example "6". Otherwise leave it empty and copy what is written about pain into "note", for example "Pain 5-6".',
      'bowels: "none" when the row says there was no bowel movement, or a stool type number from "1" to "7" when one is written. Otherwise empty.',
      'note: any other handwritten remark on the row, copied as written. Empty if there is none.',
      'comment: one or two sentences only if something about the whole photo matters, for example that part of the sheet is cut off, blurred or in shadow, or that the photo does not show a medication log. Otherwise empty.'
    ].join('\n\n');
    var fixLines = (fixes || []).map(function (f) { var t = fixText(config, f, true); return t ? '- ' + t : ''; }).filter(Boolean).slice(0, FIX_SEND);
    var text = [
      'The photo was taken on ' + fmtDay(now, true) + ' (' + today + ') at ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + '.',
      'The medicines in the app:\n' + meds.join('\n'),
      String(notes || '').trim() ? 'Notes from the person about their handwriting and their sheet:\n' + String(notes).trim() : '',
      fixLines.length ? 'Corrections the person made to earlier readings of their sheets, most recent first. They show how this handwriting has been misread before. Use them as hints about the writing, and still transcribe what this sheet shows:\n' + fixLines.join('\n') : '',
      'Transcribe the sheet in the photo.'
    ].filter(Boolean).join('\n\n');
    return { system: system, text: text };
  }
  // The rows the service returned, checked and turned into log entries. Anything malformed is set aside, never repaired.
  function rowsFromRead(output, config, now) {
    var rows = [], skipped = [];
    if (!output || !Array.isArray(output.rows)) throw new Error('No rows in the reading');
    output.rows.forEach(function (r) {
      r = r || {};
      var dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(r.date || '').trim()), tm = /^(\d{1,2}):(\d{2})$/.exec(String(r.time || '').trim());
      var label = [r.date, r.time].filter(Boolean).join(' ') || 'a row with no date or time';
      if (!dm || !tm || +dm[2] < 1 || +dm[2] > 12 || +dm[3] < 1 || +dm[3] > 31 || +tm[1] > 23 || +tm[2] > 59) {
        skipped.push(label + ': the date or time could not be used');
        return;
      }
      var d = {}, names = {}, bad = false, readDoses = [];
      (Array.isArray(r.doses) ? r.doses : []).forEach(function (x, i) {
        x = x || {};
        var q = Number(x.qty);
        if (!isFinite(q) || q <= 0) { bad = true; return; }
        var med = x.medicine !== 'other' ? findMed(config, x.medicine) : null;
        var key = med && !med.archived ? med.id : '~' + i;
        if (!med || med.archived) names[key] = String(x.written || 'unknown medicine').trim() || 'unknown medicine';
        d[key] = (d[key] || 0) + q;
        readDoses.push({ id: med && !med.archived ? med.id : null, written: String(x.written || '').replace(/\s+/g, ' ').trim().slice(0, 40), qty: q });
      });
      if (bad) { skipped.push(label + ': a dose had no usable number'); return; }
      var wall = dm[1] + '-' + dm[2] + '-' + dm[3] + 'T' + (tm[1].length < 2 ? '0' : '') + tm[1] + ':' + tm[2];
      var got = importRows({ meds: names, entries: [{ w: wall, d: d, p: r.pain, b: r.bowels, n: String(r.note || '').trim() }] }, config);
      var entry = got.entries[0];
      rows.push({ entry: entry, read: { t: entry.t, doses: readDoses, pain: entry.pain, bowels: entry.bowels },
        unsure: String(r.unsure || '').trim(), future: entry.t > now, unmatched: got.unmatched });
    });
    rows.sort(function (a, b) { return a.entry.t - b.entry.t; });
    return { rows: rows, skipped: skipped, comment: String(output.comment || '').trim() };
  }
  /* An entry already in the log that looks like the same event as `e`: within `windowMs` of it and holding every
     medicine in it. A row with no medicine only matches the same minute. The nearest one wins. */
  function similarEntry(entries, e, windowMs) {
    var ids = Object.keys(e.doses), best = null;
    entries.forEach(function (x) {
      var gap = Math.abs(x.t - e.t);
      if (gap > windowMs) return;
      if (ids.length ? !ids.every(function (id) { return x.doses[id]; }) : gap !== 0) return;
      if (!best || gap < Math.abs(best.t - e.t)) best = x;
    });
    return best;
  }

  function sameEntry(a, b) {
    function d(e) { return JSON.stringify(Object.keys(e.doses).sort().map(function (k) { return [k, e.doses[k]]; })); }
    return a.t === b.t && d(a) === d(b) && a.pain === b.pain && a.bowels === b.bowels && (a.note || '') === (b.note || '');
  }

  // Adds incoming rows to a log, skipping any that are already there exactly.
  function mergeEntries(existing, incoming) {
    var out = existing.slice(), added = 0, skipped = 0;
    incoming.forEach(function (e) {
      if (out.some(function (x) { return sameEntry(x, e); })) skipped++;
      else { out.push(e); added++; }
    });
    return { entries: out, added: added, skipped: skipped };
  }

  /* ---------- sharing ---------- */

  function entryText(config, e) {
    var parts = [];
    config.meds.forEach(function (m) {
      if (e.doses && e.doses[m.id]) parts.push(medLabel(m) + ' x' + fmtNum(e.doses[m.id]));
    });
    Object.keys(e.doses || {}).forEach(function (id) {
      if (!findMed(config, id)) parts.push('(removed medicine) x' + fmtNum(e.doses[id]));
    });
    if (e.pain !== null && e.pain !== undefined) parts.push('pain ' + e.pain + '/10');
    if (e.bowels === 'none') parts.push('bowels: none');
    else if (e.bowels) parts.push('bowels: type ' + e.bowels);
    if (e.note) parts.push('note: ' + e.note.replace(/\s+/g, ' ').trim());
    return parts.join('; ');
  }

  function totalsLines(config, entries, now) {
    var doses = dosesBefore(entries, now), lines = [];
    config.meds.forEach(function (m) {
      var tot = total24(doses, m.id, now);
      if (m.archived && !tot) return;
      lines.push(medLabel(m) + ': ' + fmtQty(tot, m.unit) + ' (24 h max ' + (m.maxPer24 === null ? 'not set' : fmtNum(m.maxPer24)) + ')');
    });
    if (config.meds.some(function (m) { return m.paraMg; })) {
      lines.push('Paracetamol, all brands: ' + fmtNum(paraTotal24(config, doses, now)) + ' mg of ' +
        (config.paraLimitMg === null ? 'limit not set' : fmtNum(config.paraLimitMg) + ' mg'));
    }
    return lines;
  }

  // Plain text for today and the two days before it, oldest first.
  function buildCopyText(config, entries, now, days) {
    days = days || 3;
    var first = dayStart(now, -(days - 1));
    var lines = ['Meds log: ' + fmtDay(first) + ' to ' + fmtDay(now, true), ''];
    for (var i = 0; i < days; i++) {
      var from = dayStart(first, i), to = dayStart(first, i + 1);
      lines.push(fmtDay(from));
      var rows = entries.filter(function (e) { return e.t >= from && e.t < to; })
        .sort(function (a, b) { return a.t - b.t; });
      if (!rows.length) lines.push('  (nothing logged)');
      rows.forEach(function (e) { lines.push('  ' + fmtTime(e.t) + '  ' + entryText(config, e)); });
      lines.push('');
    }
    lines.push('Last 24 hours (to ' + fmtTime(now) + ' ' + fmtDay(now) + '):');
    totalsLines(config, entries, now).forEach(function (l) { lines.push('  ' + l); });
    return lines.join('\n');
  }

  /* ---------- setup link and backup ---------- */

  function b64uEncode(str) {
    var bytes = new TextEncoder().encode(str), bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function b64uDecode(s) {
    s = String(s).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  // What loading a new medicine list would change, as lines to read before agreeing to it.
  // Medicines are matched by their key, so a renamed medicine is a change and not a removal.
  function configChanges(cur, next) {
    cur = normaliseConfig(cur); next = normaliseConfig(next);
    var out = [];
    function hm(s) { var m = s.split(':'); return fmtTime(new Date(2000, 0, 1, +m[0], +m[1]).getTime()); }
    function text(v) { return v ? '"' + v + '"' : 'blank'; }
    function hours(v) { return v === null ? 'not set' : fmtNum(v) + ' h'; }
    function mg(v) { return v === null ? 'not set' : fmtNum(v) + ' mg'; }
    var fields = [
      ['name', 'name', text], ['strength', 'strength', text], ['unit', 'counted in', text],
      ['doses', 'dose buttons', function (d) { return d.map(fmtNum).join(', '); }],
      ['usual', 'usual dose', function (v) { return v === null ? 'choose each time' : fmtNum(v); }],
      ['times', 'set times', function (t) { return t.length ? t.map(hm).join(', ') : 'as needed'; }],
      ['minGapH', 'minimum gap', hours],
      ['maxPer24', 'limit in 24 hours', function (v) { return v === null ? 'not set' : fmtNum(v); }],
      ['paraMg', 'paracetamol in each one', function (v) { return v === null ? 'none' : fmtNum(v) + ' mg'; }],
      ['opioid', 'counted as an opioid', function (v) { return v ? 'yes' : 'no'; }],
      ['activeH', 'stays active for', function (v) { return v === null ? 'no wait' : fmtNum(v) + ' h'; }],
      ['caution', 'caution note', text],
      ['remind', 'reminders', function (v) { return v ? 'on' : 'off'; }]];
    next.meds.forEach(function (n) {
      if (n.archived) return;
      var c = findMed(cur, n.id);
      if (!c) { out.push({ kind: 'add', id: n.id, text: 'New medicine: ' + medLabel(n) + '.' }); return; }
      if (c.archived) out.push({ kind: 'add', id: n.id, text: medLabel(c) + ' comes back into the list.' });
      fields.forEach(function (f) {
        var was = f[2](c[f[0]]), now = f[2](n[f[0]]);
        if (was !== now) out.push({ kind: 'change', id: n.id, field: f[0], text: medLabel(c) + ': ' + f[1] + ' was ' + was + ', now ' + now + '.' });
      });
    });
    cur.meds.forEach(function (c) {
      var n = findMed(next, c.id);
      if (!c.archived && (!n || n.archived)) out.push({ kind: 'remove', id: c.id, text: 'Removed: ' + medLabel(c) + '.' });
    });
    if (cur.paraLimitMg !== next.paraLimitMg) out.push({ kind: 'change', field: 'paraLimitMg', text: 'Paracetamol limit in 24 hours: was ' + mg(cur.paraLimitMg) + ', now ' + mg(next.paraLimitMg) + '.' });
    if (cur.opioidGapH !== next.opioidGapH) out.push({ kind: 'change', field: 'opioidGapH', text: 'Gap between two different opioids: was ' + hours(cur.opioidGapH) + ', now ' + hours(next.opioidGapH) + '.' });
    return out;
  }

  function encodeSetup(config) { return b64uEncode(JSON.stringify(normaliseConfig(config))); }

  function decodeSetup(s) {
    var cfg = normaliseConfig(JSON.parse(b64uDecode(s)));
    if (!cfg.meds.length) throw new Error('No medicines in setup link');
    return cfg;
  }

  function parseBackup(text) {
    var obj = JSON.parse(text);
    if (!obj || obj.app !== 'meds' || !obj.config || !Array.isArray(obj.entries)) throw new Error('Not a Meds backup file');
    return { config: normaliseConfig(obj.config), entries: obj.entries.map(normaliseEntry), fixes: normaliseFixes(obj.fixes) };
  }

  function makeBackup(config, entries, now, fixes) {
    return JSON.stringify({ app: 'meds', v: 1, saved: new Date(now).toISOString(), config: config, entries: entries, fixes: normaliseFixes(fixes) }, null, 1);
  }

  return {
    MIN: MIN, H: H, DAY: DAY, SLOT: SLOT,
    num: num, fmtNum: fmtNum, fmtTime: fmtTime, fmtDay: fmtDay, fmtWhen: fmtWhen, fmtDur: fmtDur, fmtQty: fmtQty,
    medLabel: medLabel, dayStart: dayStart,
    normaliseMed: normaliseMed, normaliseConfig: normaliseConfig, normaliseEntry: normaliseEntry, findMed: findMed,
    flatDoses: flatDoses, dosesBefore: dosesBefore, lastDose: lastDose, total24: total24, paraTotal24: paraTotal24,
    gapRules: gapRules, check: check, checkTogether: checkTogether, entryWarnings: entryWarnings, whenFits: whenFits, earliestNext: earliestNext,
    activeNotes: activeNotes, slots: slots, dueNow: dueNow, nextUp: nextUp,
    entryText: entryText, totalsLines: totalsLines, buildCopyText: buildCopyText,
    reminders: reminders, parseWall: parseWall, encodeLog: encodeLog, decodeLog: decodeLog, importRows: importRows, readSchema: readSchema, readPrompt: readPrompt, rowsFromRead: rowsFromRead, similarEntry: similarEntry,
    normaliseFixes: normaliseFixes, addFixes: addFixes, corrections: corrections, fixText: fixText, mergeEntries: mergeEntries,
    configChanges: configChanges, encodeSetup: encodeSetup, decodeSetup: decodeSetup, parseBackup: parseBackup, makeBackup: makeBackup
  };
});
