/* Grok Meds: dose timing and totals. Pure functions only: no DOM, no storage, no network.
   Every limit is either a positive number or null ("not set"). Nothing here invents a limit. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GrokMedsLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MIN = 60000, H = 3600000, DAY = 24 * H;
  var SLOT = { dueBefore: 30 * MIN, overdueAfter: 60 * MIN, matchBefore: 4 * H, matchAfter: 6 * H };
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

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

  function isFuture(t, now) {
    return Number(t) > Number(now);
  }

  function wallClock(t) {
    var d = new Date(t), p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    return p2(d.getHours()) + ':' + p2(d.getMinutes());
  }

  function parseWall(str) {
    var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(str));
    if (!m) throw new Error('Bad time: ' + str);
    return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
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
      doses: doses,
      usual: usual,
      times: times,
      minGapH: num(raw.minGapH),
      maxPer24: num(raw.maxPer24),
      paraMg: num(raw.paraMg),
      opioid: !!raw.opioid,
      activeH: num(raw.activeH),
      caution: String(raw.caution || '').trim(),
      remind: raw.remind !== false,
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
      t: t,
      doses: doses,
      bowels: bowels,
      pain: pain,
      reactions: String(raw.reactions || '').trim(),
      note: String(raw.note || '')
    };
  }

  function findMed(config, id) {
    for (var i = 0; i < config.meds.length; i++) if (config.meds[i].id === id) return config.meds[i];
    return null;
  }

  function findMedByName(config, name) {
    var want = String(name || '').trim().toLowerCase();
    if (!want) return null;
    for (var i = 0; i < config.meds.length; i++) {
      var m = config.meds[i];
      if (m.archived) continue;
      if (m.name.trim().toLowerCase() === want) return m;
      if (medLabel(m).trim().toLowerCase() === want) return m;
    }
    return null;
  }

  /* ---------- doses ---------- */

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

  /* After a dose of any paracetamol product, wait the gap set for the product that was taken.
     If that product has no gap, fall back to this medicine's own gap. Nothing is invented. */
  function gapRules(config, med) {
    var rules = [];
    if (med.paraMg) {
      config.meds.forEach(function (m) {
        if (!m.paraMg) return;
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

  function checkTogether(config, entries, items, T) {
    var soFar = {}, out = [];
    items.forEach(function (it) {
      var temp = Object.keys(soFar).length
        ? entries.concat([{ id: '~together', t: T, doses: soFar, bowels: null, pain: null, reactions: '', note: '' }]) : entries;
      out.push({ medId: it.medId, qty: it.qty, warnings: check(config, temp, it.medId, it.qty, T) });
      soFar = Object.assign({}, soFar);
      soFar[it.medId] = (soFar[it.medId] || 0) + it.qty;
    });
    return out;
  }

  function entryWarnings(config, entries, entry) {
    var out = [];
    Object.keys(entry.doses || {}).forEach(function (id) {
      check(config, entries, id, entry.doses[id], entry.t, { entryId: entry.id, medId: id }).forEach(function (w) {
        if (w.code !== 'caution') out.push(w);
      });
    });
    return out;
  }

  /* Warnings for saving `entry` into `entries`. Includes later doses whose gap or 24-hour
     limit would break because this row sits before them. Future times are reported separately. */
  function saveWarnings(config, entries, entry, now) {
    var out = [];
    if (isFuture(entry.t, now)) {
      out.push({ code: 'future', text: 'That time has not happened yet. Pick now or earlier.' });
      return out;
    }
    var others = entries.filter(function (e) { return e.id !== entry.id; });
    var withNew = others.concat([entry]).sort(function (a, b) { return a.t - b.t; });
    entryWarnings(config, withNew, entry).forEach(function (w) { out.push(w); });
    withNew.forEach(function (later) {
      if (later.id === entry.id || later.t < entry.t) return;
      if (later.t === entry.t && later.id < entry.id) return;
      entryWarnings(config, withNew, later).forEach(function (w) {
        out.push(Object.assign({}, w, {
          later: true,
          text: 'This would break a later dose at ' + fmtWhen(later.t, now) + ': ' + w.text
        }));
      });
    });
    return out;
  }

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

  function heldUntil(config, entries, medId, T, S) {
    var r = earliestNext(config, entries, medId, T);
    return r.known && !r.ready && !r.never ? Math.max(S, r.t) : S;
  }

  function slotTime(now, offsetDays, hhmm) {
    var d = new Date(now), p = hhmm.split(':');
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offsetDays, +p[0], +p[1]).getTime();
  }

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

  var REMIND_NOW_FOR = 15 * MIN;
  var REMIND_CAN_AHEAD = 30 * MIN;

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
      if (can !== null && (!s || can <= s.eff - REMIND_CAN_AHEAD)) add(med, can, 'can');
      if (s) add(med, s.eff, 'due');
    });
    return out.sort(function (a, b) { return a.t - b.t; });
  }

  /* ---------- photo reading: request carries the photo only ---------- */

  function photoPrompt(now) {
    var d = new Date(now), p2 = function (n) { return (n < 10 ? '0' : '') + n; };
    var today = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
    return {
      system: [
        'You transcribe a photo of a handwritten medication log. Return JSON only, matching this shape:',
        '{"rows":[{"date":"YYYY-MM-DD","time":"HH:MM","doses":[{"written":"name as written","qty":1}],"pain":"","bowels":"","reactions":"","note":"","unsure":""}],"comment":""}',
        'One row per handwritten line. Do not invent rows. If a digit, time, date or name is unclear, still give your best reading and say what is unclear in "unsure".',
        'date: YYYY-MM-DD. time: HH:MM on the 24-hour clock. qty is how many units were taken, not milligrams.',
        'pain: a whole number 0 to 10 as text, or empty. bowels: "none" or a stool type "1" to "7", or empty.',
        'reactions: any side effect or reaction written on the row. note: any other remark. comment: only if the photo itself is a problem.',
        'Every row is on or before the day the photo was taken. The photo was taken on ' + fmtDay(now, true) + ' (' + today + ') at ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + '.'
      ].join('\n'),
      text: 'Transcribe the handwritten sheet in this photo. Return JSON only.'
    };
  }

  function parsePhotoJson(text) {
    var s = String(text || '').trim();
    var fence = /```(?:json)?\s*([\s\S]*?)```/.exec(s);
    if (fence) s = fence[1].trim();
    var start = s.indexOf('{'), end = s.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('No JSON in the reading');
    return JSON.parse(s.slice(start, end + 1));
  }

  function applyFixesToWritten(written, fixes) {
    var w = String(written || '').replace(/\s+/g, ' ').trim();
    (fixes || []).forEach(function (f) {
      if (f && f.k === 'med' && f.w && f.m && w.toLowerCase() === String(f.w).toLowerCase()) w = f.m;
    });
    return w;
  }

  function rowsFromRead(output, config, now, fixes) {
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
        var written = String(x.written || x.medicine || '').replace(/\s+/g, ' ').trim();
        var mapped = applyFixesToWritten(written, fixes);
        var med = findMed(config, mapped) || findMedByName(config, mapped) || findMedByName(config, written);
        var key = med && !med.archived ? med.id : '~' + i;
        if (!med || med.archived) names[key] = written || 'unknown medicine';
        d[key] = (d[key] || 0) + q;
        readDoses.push({ id: med && !med.archived ? med.id : null, written: written.slice(0, 40), qty: q });
      });
      if (bad) { skipped.push(label + ': a dose had no usable number'); return; }
      var wall = dm[1] + '-' + dm[2] + '-' + dm[3] + 'T' + (tm[1].length < 2 ? '0' : '') + tm[1] + ':' + tm[2];
      var got = importRows({ meds: names, entries: [{ w: wall, d: d, p: r.pain, b: r.bowels, n: String(r.note || '').trim(), r: String(r.reactions || '').trim() }] }, config);
      var entry = got.entries[0];
      rows.push({
        entry: entry,
        read: { t: entry.t, doses: readDoses, pain: entry.pain, bowels: entry.bowels },
        unsure: String(r.unsure || '').trim(),
        future: isFuture(entry.t, now),
        unmatched: got.unmatched
      });
    });
    rows.sort(function (a, b) { return a.entry.t - b.entry.t; });
    return { rows: rows, skipped: skipped, comment: String(output.comment || '').trim() };
  }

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
    return a.t === b.t && d(a) === d(b) && a.pain === b.pain && a.bowels === b.bowels && (a.note || '') === (b.note || '') && (a.reactions || '') === (b.reactions || '');
  }

  function mergeEntries(existing, incoming) {
    var out = existing.slice(), added = 0, skipped = 0;
    incoming.forEach(function (e) {
      if (out.some(function (x) { return sameEntry(x, e); })) skipped++;
      else { out.push(e); added++; }
    });
    return { entries: out, added: added, skipped: skipped };
  }

  /* ---------- corrections kept on the phone, applied locally ---------- */

  var FIX_KINDS = { day: 1, time: 1, qty: 1, med: 1, missed: 1, extra: 1, pain: 1, bowels: 1 };
  var FIX_MAX = 40;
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
  function addFixes(list, fresh, now) {
    var out = normaliseFixes(list);
    (fresh || []).map(normaliseFix).filter(Boolean).forEach(function (f) {
      var same = out.filter(function (x) { return fixKey(x) === fixKey(f); })[0];
      if (same) { same.n += 1; same.at = now; } else { f.n = 1; f.at = now; out.push(f); }
    });
    out.sort(function (a, b) { return b.at - a.at; });
    return out.slice(0, FIX_MAX);
  }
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
  function fixText(config, f) {
    var med = f.m ? findMed(config, f.m) : null, name = '';
    if (f.m) name = med && !med.archived ? medLabel(med) : 'a medicine no longer in Settings';
    function clock(hm) {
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

  /* ---------- import, sharing, backup ---------- */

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
      return normaliseEntry({
        id: 'i' + i + '-' + Math.random().toString(36).slice(2, 8),
        t: parseWall(e.w), doses: doses, pain: e.p, bowels: e.b, note: note, reactions: e.r || ''
      });
    });
    return { entries: entries, unmatched: unmatched };
  }

  function rejectFutureEntries(entries, now) {
    var kept = [], future = [];
    entries.forEach(function (e) {
      if (isFuture(e.t, now)) future.push(e);
      else kept.push(e);
    });
    return { entries: kept, future: future };
  }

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
    if (e.reactions) parts.push('reactions: ' + e.reactions.replace(/\s+/g, ' ').trim());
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

  function buildDoctorSummary(config, entries, now) {
    var lines = [
      'Medication log summary for a doctor or pharmacist',
      'Generated ' + fmtDay(now, true) + ' ' + fmtTime(now) + '. This is a copy of what was logged. It is not advice.',
      '',
      'Medicines and the rules typed into Settings:'
    ];
    config.meds.filter(function (m) { return !m.archived; }).forEach(function (m) {
      lines.push('- ' + medLabel(m) +
        '; gap ' + (m.minGapH === null ? 'not set' : fmtNum(m.minGapH) + ' h') +
        '; 24 h max ' + (m.maxPer24 === null ? 'not set' : fmtNum(m.maxPer24)) +
        (m.paraMg ? '; paracetamol ' + fmtNum(m.paraMg) + ' mg per ' + m.unit : '') +
        (m.times.length ? '; timetable ' + m.times.join(', ') : '; as needed') +
        (m.opioid ? '; opioid' : '') +
        (m.activeH !== null ? '; still active ' + fmtNum(m.activeH) + ' h' : ''));
    });
    lines.push('Shared paracetamol limit: ' + (config.paraLimitMg === null ? 'not set' : fmtNum(config.paraLimitMg) + ' mg in 24 h'));
    lines.push('Gap between different opioids: ' + (config.opioidGapH === null ? 'not set' : fmtNum(config.opioidGapH) + ' h'));
    lines.push('');
    lines.push(buildCopyText(config, entries, now, 3));
    var reactions = entries.filter(function (e) { return e.reactions; }).sort(function (a, b) { return a.t - b.t; });
    if (reactions.length) {
      lines.push('');
      lines.push('Reactions / side effects recorded:');
      reactions.forEach(function (e) { lines.push('  ' + fmtDay(e.t) + ' ' + fmtTime(e.t) + '  ' + e.reactions); });
    }
    return lines.join('\n');
  }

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

  function encodeSetup(config) { return b64uEncode(JSON.stringify(normaliseConfig(config))); }
  function encodeLog(payload) { return b64uEncode(JSON.stringify(payload)); }

  function decodeSetup(s) {
    var cfg = normaliseConfig(JSON.parse(b64uDecode(s)));
    if (!cfg.meds.length) throw new Error('No medicines in setup link');
    return cfg;
  }

  function decodeLog(s, config) {
    var payload = JSON.parse(b64uDecode(s));
    if (!payload || !Array.isArray(payload.entries) || !payload.entries.length) throw new Error('No entries in link');
    var r = importRows(payload, config);
    return { entries: r.entries.sort(function (a, b) { return a.t - b.t; }), unmatched: r.unmatched };
  }

  function parseBackup(text) {
    var obj = JSON.parse(text);
    if (!obj || obj.app !== 'meds-grok' || !obj.config || !Array.isArray(obj.entries)) throw new Error('Not a Grok Meds backup file');
    return { config: normaliseConfig(obj.config), entries: obj.entries.map(normaliseEntry), fixes: normaliseFixes(obj.fixes) };
  }

  function makeBackup(config, entries, now, fixes) {
    return JSON.stringify({ app: 'meds-grok', v: 1, saved: new Date(now).toISOString(), config: config, entries: entries, fixes: normaliseFixes(fixes) }, null, 1);
  }

  function tryParseStore(raw) {
    try {
      var o = JSON.parse(raw);
      if (!o || typeof o !== 'object') throw new Error('bad');
      return {
        ok: true,
        config: normaliseConfig(o.config),
        entries: (o.entries || []).map(normaliseEntry),
        undo: Array.isArray(o.undo) ? o.undo : [],
        theme: o.theme === 'light' || o.theme === 'dark' ? o.theme : 'auto',
        prefs: o.prefs || {},
        fixes: normaliseFixes(o.fixes),
        lastBackup: o.lastBackup || null
      };
    } catch (e) {
      return { ok: false, error: String(e && e.message || e) };
    }
  }

  function paraBudget(config, entries, now) {
    var doses = dosesBefore(entries, now);
    var mg = paraTotal24(config, doses, now);
    var lim = config.paraLimitMg;
    return {
      mg: mg,
      limit: lim,
      left: lim === null ? null : Math.max(0, lim - mg),
      over: lim !== null && mg > lim,
      pct: lim === null ? null : Math.min(100, Math.round((mg / lim) * 1000) / 10)
    };
  }

  function otherParaDoses(config, doses, med, now) {
    if (!med.paraMg) return [];
    return doses.filter(function (d) {
      var m = findMed(config, d.medId);
      return m && m.paraMg && m.id !== med.id && d.t > now - DAY && d.t <= now;
    });
  }

  /* Plain-English reason a medicine is available or held. Never invents a missing limit. */
  function whyThisGap(config, entries, medId, now) {
    var med = findMed(config, medId);
    if (!med) return null;
    var en = earliestNext(config, entries, medId, now);
    var doses = dosesBefore(entries, now);
    var last = lastDose(doses, medId);
    var upcoming = slots(config, entries, now).filter(function (s) {
      return s.medId === medId && (s.state === 'upcoming' || s.state === 'due' || s.state === 'overdue');
    })[0] || null;
    var timetable = null;
    if (upcoming) {
      var moved = upcoming.eff > upcoming.t ? ' (moved from ' + fmtTime(upcoming.t) + ')' : '';
      if (upcoming.state === 'due' || upcoming.state === 'overdue') {
        timetable = (upcoming.state === 'overdue' ? 'Overdue timetable slot: ' : 'Timetable slot: ') +
          fmtWhen(upcoming.eff, now) + moved + '.';
      } else {
        var earlyOk = en.known && !en.never && (en.ready ? now : en.t) < upcoming.eff;
        timetable = earlyOk
          ? 'Earliest allowed: ' + (en.ready ? 'now' : fmtWhen(en.t, now)) + '. Timetable slot: ' +
            fmtWhen(upcoming.eff, now) + moved + '. The set time is the timetable; your rules allow a dose before it.'
          : 'Next timetable slot: ' + fmtWhen(upcoming.eff, now) + moved + '.';
      }
    }

    if (!en.known) {
      return {
        status: 'unset', pill: 'No rules set', headline: 'No gap or limit is set',
        why: 'Settings has no minimum gap and no 24-hour limit for ' + medLabel(med) +
          '. The app will not guess one. A blank setting stays "not set".',
        timetable: timetable, earliest: en
      };
    }
    if (en.ready) {
      var whyReady = last
        ? 'Last ' + medLabel(med) + ' was at ' + fmtWhen(last.t, now) + ' (' + fmtDur(now - last.t) +
          ' ago). The gaps and limits in Settings allow another dose now.'
        : 'Nothing is logged yet for ' + medLabel(med) + ', and the gaps and limits in Settings allow a dose now.';
      var others = otherParaDoses(config, doses, med, now);
      if (others.length) {
        var o = others[others.length - 1], om = findMed(config, o.medId);
        whyReady += ' ' + medLabel(om) + ' was also taken at ' + fmtWhen(o.t, now) + '; that shared gap has passed.';
      }
      if (med.paraMg) {
        whyReady += config.paraLimitMg === null
          ? ' Shared paracetamol limit: not set.'
          : ' Shared paracetamol: ' + fmtNum(paraTotal24(config, doses, now)) + ' mg of ' +
            fmtNum(config.paraLimitMg) + ' mg in the last 24 h.';
      }
      return { status: 'ready', pill: 'Can take now', headline: 'You can take this now', why: whyReady, timetable: timetable, earliest: en };
    }
    if (en.never) {
      return {
        status: 'never', pill: 'Over limit', headline: 'This dose does not fit the 24-hour limit',
        why: 'The smallest dose button is larger than the 24-hour limit in Settings, so no later time fits.',
        timetable: timetable, earliest: en
      };
    }

    var from = en.fromId ? findMed(config, en.fromId) : null;
    var lastFrom = from ? lastDose(doses, from.id) : last;
    var why, pill = 'Hold';
    if (en.reason === 'own') {
      why = 'Last ' + medLabel(med) + ' was at ' + fmtWhen(last.t, now) + '. The minimum gap is ' +
        fmtNum(en.gapH) + ' h, so the next dose is ' + fmtWhen(en.t, now) + ' (in ' + fmtDur(en.t - now) + ').';
    } else if (en.reason === 'para') {
      why = medLabel(from) + ' also contains paracetamol and was taken at ' + fmtWhen(lastFrom.t, now) +
        '. The gap after that product is ' + fmtNum(en.gapH) + ' h, so ' + med.name + ' waits until ' +
        fmtWhen(en.t, now) + '.';
      pill = 'Paracetamol gap';
    } else if (en.reason === 'opioid') {
      why = medLabel(from) + ' was taken at ' + fmtWhen(lastFrom.t, now) + '. This opioid waits ' +
        fmtNum(en.gapH) + ' h after that dose, until ' + fmtWhen(en.t, now) + '.';
      if (from && from.activeH !== null) {
        why += ' ' + medLabel(from) + ' is still active until ' + fmtWhen(lastFrom.t + from.activeH * H, now) + '.';
      }
      pill = 'Opioid hold';
    } else if (en.reason === 'max') {
      why = 'The rolling 24-hour total for ' + medLabel(med) + ' is at the limit of ' + fmtNum(en.max) +
        '. A dose drops out of that window at ' + fmtWhen(en.t, now) + '.';
      pill = '24 h limit';
    } else if (en.reason === 'para-limit') {
      var mg = paraTotal24(config, doses, now);
      why = 'Shared paracetamol is ' + fmtNum(mg) + ' mg in the last 24 h' +
        (config.paraLimitMg === null ? '' : ' of ' + fmtNum(config.paraLimitMg) + ' mg') +
        '. Another dose of ' + medLabel(med) + ' would go over that total. The next fit is ' +
        fmtWhen(en.t, now) + '.';
      pill = 'Paracetamol total';
    } else {
      why = 'The next allowed time is ' + fmtWhen(en.t, now) + '.';
    }
    return {
      status: 'hold', pill: pill, headline: 'Held until ' + fmtWhen(en.t, now),
      why: why, timetable: timetable, earliest: en
    };
  }

  function nowSummary(config, entries, now) {
    var meds = config.meds.filter(function (m) { return !m.archived; });
    var canNow = [], waiting = [];
    meds.forEach(function (m) {
      var en = earliestNext(config, entries, m.id, now);
      var qty = Math.min.apply(null, m.doses);
      var warns = check(config, entries, m.id, qty, now).filter(function (w) { return w.code !== 'caution'; });
      var why = whyThisGap(config, entries, m.id, now);
      if ((!en.known || en.ready) && !warns.length) {
        canNow.push({ med: m, why: why });
        return;
      }
      waiting.push({
        med: m, why: why, never: !!en.never,
        t: en.never ? Infinity : (en.known && !en.ready ? en.t : now)
      });
    });
    waiting.sort(function (a, b) { return a.t - b.t; });
    return { canNow: canNow, next: waiting[0] || null, waiting: waiting, para: paraBudget(config, entries, now) };
  }

  function nextUp(config, entries, now) {
    var upcoming = slots(config, entries, now).filter(function (s) { return s.state === 'upcoming'; })[0];
    return upcoming || null;
  }

  var TEST_LIST = normaliseConfig({
    paraLimitMg: 4000,
    opioidGapH: null,
    meds: [
      { id: 'pa', name: 'Para A', strength: '500 mg', doses: [1, 2], minGapH: 4, maxPer24: 8, paraMg: 500 },
      { id: 'pb', name: 'Para B', strength: '665 mg', doses: [2], minGapH: 6, maxPer24: 6, paraMg: 665 },
      { id: 'oa', name: 'Opioid A', strength: '5 mg', doses: [1, 2], minGapH: 4, times: ['08:00', '14:00'], opioid: true },
      { id: 'ob', name: 'Opioid B SR', strength: '50 mg', doses: [1], times: ['20:00'], maxPer24: 1, opioid: true, activeH: 12 },
      { id: 'mc', name: 'Medicine C', doses: [1] }
    ]
  });

  return {
    MIN: MIN, H: H, DAY: DAY, SLOT: SLOT, TEST_LIST: TEST_LIST,
    num: num, fmtNum: fmtNum, fmtTime: fmtTime, fmtDay: fmtDay, fmtWhen: fmtWhen, fmtDur: fmtDur, fmtQty: fmtQty,
    medLabel: medLabel, dayStart: dayStart, isFuture: isFuture, wallClock: wallClock, parseWall: parseWall,
    normaliseMed: normaliseMed, normaliseConfig: normaliseConfig, normaliseEntry: normaliseEntry, findMed: findMed, findMedByName: findMedByName,
    flatDoses: flatDoses, dosesBefore: dosesBefore, lastDose: lastDose, total24: total24, paraTotal24: paraTotal24,
    gapRules: gapRules, check: check, checkTogether: checkTogether, entryWarnings: entryWarnings, saveWarnings: saveWarnings,
    whenFits: whenFits, earliestNext: earliestNext, activeNotes: activeNotes, slots: slots, dueNow: dueNow, reminders: reminders,
    paraBudget: paraBudget, whyThisGap: whyThisGap, nowSummary: nowSummary, nextUp: nextUp,
    photoPrompt: photoPrompt, parsePhotoJson: parsePhotoJson, rowsFromRead: rowsFromRead, similarEntry: similarEntry,
    mergeEntries: mergeEntries, importRows: importRows, rejectFutureEntries: rejectFutureEntries,
    normaliseFixes: normaliseFixes, addFixes: addFixes, corrections: corrections, fixText: fixText,
    entryText: entryText, totalsLines: totalsLines, buildCopyText: buildCopyText, buildDoctorSummary: buildDoctorSummary,
    encodeSetup: encodeSetup, decodeSetup: decodeSetup, encodeLog: encodeLog, decodeLog: decodeLog,
    parseBackup: parseBackup, makeBackup: makeBackup, tryParseStore: tryParseStore
  };
});
