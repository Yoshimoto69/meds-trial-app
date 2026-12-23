// Run with: node --test entries/grok/tests/logic.test.js
// Stand-in medicines only. No real personal list lives in this repository.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../logic.js');

const H = L.H, MIN = L.MIN;
const at = (h, m, dayOffset) => new Date(2026, 2, 10 + (dayOffset || 0), h, m || 0).getTime();
const config = L.TEST_LIST;

let n = 0;
const dose = (medId, qty, t) => ({ id: 'e' + (++n), t, doses: { [medId]: qty }, bowels: null, pain: null, reactions: '', note: '' });
const codes = (w) => w.map((x) => x.code).sort();

test('blank, zero, negative and junk all mean "not set"', () => {
  for (const v of [null, undefined, '', 0, -3, 'abc', NaN]) assert.equal(L.num(v), null);
  assert.equal(L.num('4'), 4);
});

test('missing limits stay missing: nothing is filled in', () => {
  const c = L.normaliseConfig({ meds: [{ id: 'x', name: 'X' }] });
  assert.equal(c.paraLimitMg, null);
  assert.equal(c.opioidGapH, null);
  const m = c.meds[0];
  assert.deepEqual([m.minGapH, m.maxPer24, m.paraMg, m.activeH], [null, null, null, null]);
});

test('rolling 24 h window: a dose exactly 24 h old has dropped out', () => {
  const now = at(12);
  const entries = [dose('pa', 2, now - 24 * H), dose('pa', 1, now - 24 * H + MIN), dose('pa', 2, now)];
  assert.equal(L.total24(L.dosesBefore(entries, now), 'pa', now), 3);
});

test('acceptance 1: Opioid A at 8:21 leads with earliest 12:21 and timetable 2:00 pm; reminder fires for 12:21', () => {
  const entries = [dose('oa', 1, at(8, 21))];
  const now = at(11, 30);
  const en = L.earliestNext(config, entries, 'oa', now);
  assert.equal(en.known, true);
  assert.equal(en.ready, false);
  assert.equal(en.t, at(12, 21));
  const up = L.slots(config, entries, now).find((s) => s.medId === 'oa' && s.state === 'upcoming');
  assert.equal(up.t, at(14, 0));
  assert.ok(en.t < up.eff);
  const soon = L.reminders(config, entries, at(11, 51), 30).filter((r) => r.medId === 'oa');
  assert.deepEqual(soon.map((r) => [r.kind, r.phase, r.t]), [['can', 'soon', at(12, 21)]]);
  const dueOnly = L.reminders(config, entries, at(13, 35), 30).filter((r) => r.medId === 'oa');
  assert.deepEqual(dueOnly.map((r) => [r.kind, r.t]), [['due', at(14, 0)]]);
});

test('acceptance 2: Para B at 4:30 holds Para A until 10:30; Para A at 8:00 allows Para B from 12:00', () => {
  const afterB = [dose('pb', 2, at(4, 30))];
  assert.equal(L.earliestNext(config, afterB, 'pa', at(5)).t, at(10, 30));
  assert.deepEqual(codes(L.check(config, afterB, 'pa', 2, at(10, 29))), ['too-soon']);
  assert.deepEqual(L.check(config, afterB, 'pa', 2, at(10, 30)), []);
  const afterA = [dose('pa', 2, at(8, 0))];
  assert.equal(L.earliestNext(config, afterA, 'pb', at(9)).t, at(12, 0));
  assert.deepEqual(codes(L.check(config, afterA, 'pb', 2, at(11, 59))), ['too-soon']);
  assert.deepEqual(L.check(config, afterA, 'pb', 2, at(12, 0)), []);
});

test('acceptance 3: shared 4,000 mg limit; Para B x2 at 2:00 am is over; earliest 8:00 am; one Para A from midnight', () => {
  const entries = [dose('pa', 2, at(8, 0)), dose('pb', 2, at(14, 0)), dose('pa', 2, at(20, 0))];
  const now = at(2, 0, 1);
  assert.equal(L.paraTotal24(config, L.dosesBefore(entries, now), now), 3330);
  const w = L.check(config, entries, 'pb', 2, now);
  assert.deepEqual(codes(w), ['over-para']);
  assert.equal(w[0].total + w[0].add, 4660);
  const enB = L.earliestNext(config, entries, 'pb', now);
  assert.equal(enB.reason, 'para-limit');
  assert.equal(enB.t, at(8, 0, 1));
  assert.deepEqual(codes(L.check(config, entries, 'pa', 1, at(23, 59))), ['too-soon']);
  assert.deepEqual(L.check(config, entries, 'pa', 1, at(0, 0, 1)), []);
  assert.equal(L.earliestNext(config, entries, 'pa', now).ready, true);
});

test('acceptance 4: Opioid B at 8:04 pm yesterday moves today 8:00 pm to 8:04 pm and holds Opioid A until 8:04 am', () => {
  const entries = [dose('ob', 1, at(20, 4, -1))];
  const morning = at(7, 0);
  const enA = L.earliestNext(config, entries, 'oa', morning);
  assert.equal(enA.t, at(8, 4));
  assert.equal(enA.reason, 'opioid');
  const notes = L.activeNotes(config, entries, 'oa', morning);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].until, at(8, 4));
  assert.equal(L.activeNotes(config, entries, 'oa', at(8, 4)).length, 0);
  const slot = L.slots(config, entries, at(19, 0)).find((s) => s.medId === 'ob' && s.t === at(20, 0));
  assert.equal(slot.eff, at(20, 4));
  assert.equal(slot.state, 'upcoming');
  const due = L.slots(config, entries, at(20, 4)).find((s) => s.medId === 'ob' && s.t === at(20, 0));
  assert.equal(due.eff, at(20, 4));
  assert.equal(due.state, 'due');
});

test('acceptance 5: Medicine C never shows an earliest time', () => {
  assert.deepEqual(L.earliestNext(config, [dose('mc', 1, at(8))], 'mc', at(9)), { known: false });
});

test('acceptance 6: photo request carries no log content and no medicine list', () => {
  const p = L.photoPrompt(at(9, 5));
  const blob = p.system + '\n' + p.text;
  assert.match(blob, /Transcribe the handwritten sheet/);
  assert.doesNotMatch(blob, /Para A|Opioid A|Medicine C|4000|log entries|last dose/i);
  assert.doesNotMatch(blob, /8:21|pain 6/);
});

test('acceptance 7: backdating warns when it breaks a later dose; future times are rejected; edits that break a rule warn', () => {
  const later = dose('oa', 1, at(12, 21));
  const earlier = dose('oa', 1, at(10, 0));
  const warnings = L.saveWarnings(config, [later], earlier, at(13, 0));
  assert.ok(warnings.some((w) => w.later && w.code === 'too-soon'));
  const future = L.saveWarnings(config, [], dose('oa', 1, at(16, 0)), at(15, 0));
  assert.deepEqual(codes(future), ['future']);
  const imported = L.decodeLog(L.encodeLog({
    meds: { oa: 'Opioid A' },
    entries: [{ w: '2026-03-10T18:00', d: { oa: 1 } }, { w: '2026-03-10T08:21', d: { oa: 1 } }]
  }), config);
  const split = L.rejectFutureEntries(imported.entries, at(12, 0));
  assert.equal(split.future.length, 1);
  assert.equal(split.entries.length, 1);
  const edited = Object.assign({}, later, { t: at(8, 30) });
  const editWarn = L.saveWarnings(config, [dose('oa', 1, at(8, 21))], edited, at(13, 0));
  assert.ok(editWarn.some((w) => w.code === 'too-soon'));
});

test('paracetamol gap uses the gap of the product that was taken', () => {
  const entries = [dose('pa', 2, at(8)), dose('pb', 2, at(9))];
  assert.equal(L.earliestNext(config, entries, 'pa', at(10)).t, at(15));
  assert.equal(L.earliestNext(config, entries, 'pb', at(10)).t, at(15));
});

test('24 h limit not set: never warns about a total', () => {
  const entries = [];
  for (let i = 0; i < 7; i++) entries.push(dose('oa', 2, at(0) + i * 4 * H));
  assert.deepEqual(L.check(config, entries, 'oa', 2, at(4, 0, 1)), []);
});

test('a set time is a timetable: earliest allowed can be before it', () => {
  const entries = [dose('oa', 1, at(8, 21))];
  const en = L.earliestNext(config, entries, 'oa', at(11, 30));
  const up = L.slots(config, entries, at(11, 30)).find((s) => s.medId === 'oa' && s.t === at(14));
  assert.ok(en.t < up.t);
});

test('held set time moves later', () => {
  const entries = [dose('ob', 1, at(20, 4, -1))];
  const slot = L.slots(config, entries, at(19)).find((s) => s.medId === 'ob' && s.t === at(20));
  assert.ok(slot.eff > slot.t);
});

test('photo rows stay unconfirmed: unclear, future and unmatched are held back', () => {
  const out = {
    comment: '',
    rows: [
      { date: '2026-03-10', time: '8:21', doses: [{ written: 'Opioid A', qty: 1 }], pain: '', bowels: '', reactions: '', note: '', unsure: '' },
      { date: '2026-03-10', time: '9:00', doses: [{ written: 'Para A', qty: 2 }], pain: '6', bowels: '', reactions: 'nausea', note: '', unsure: 'The 2 could be a 3.' },
      { date: '2026-03-10', time: '23:00', doses: [], pain: '3', bowels: '', reactions: '', note: '', unsure: '' },
      { date: '10 March', time: '09:00', doses: [], pain: '', bowels: '', reactions: '', note: '', unsure: '' }
    ]
  };
  const r = L.rowsFromRead(out, config, at(12, 0), []);
  assert.equal(r.rows.length, 3);
  assert.equal(r.rows[0].unsure, '');
  assert.equal(r.rows[1].unsure, 'The 2 could be a 3.');
  assert.equal(r.rows[1].entry.reactions, 'nausea');
  assert.equal(r.rows[2].future, true);
  assert.equal(r.skipped.length, 1);
});

test('local corrections map a written name without sending the log', () => {
  const fixes = L.addFixes([], [{ k: 'med', w: 'P.A', m: 'pa' }], 1);
  const r = L.rowsFromRead({
    rows: [{ date: '2026-03-10', time: '08:00', doses: [{ written: 'P.A', qty: 2 }], pain: '', bowels: '', reactions: '', note: '', unsure: '' }],
    comment: ''
  }, config, at(12), fixes);
  assert.deepEqual(r.rows[0].entry.doses, { pa: 2 });
});

test('parsePhotoJson accepts fenced JSON and rejects junk', () => {
  const obj = L.parsePhotoJson('```json\n{"rows":[],"comment":""}\n```');
  assert.deepEqual(obj.rows, []);
  assert.throws(() => L.parsePhotoJson('not json'));
});

test('copy text and doctor summary include totals and do not invent limits', () => {
  const now = at(20);
  const entries = [dose('pa', 2, at(8)), dose('pb', 2, at(14))];
  const text = L.buildCopyText(config, entries, now);
  assert.match(text, /Paracetamol, all brands: 2,330 mg of 4,000 mg/);
  const unset = L.normaliseConfig({ meds: [{ id: 'mc', name: 'Medicine C', doses: [1] }] });
  assert.match(L.buildCopyText(unset, [dose('mc', 1, at(8))], now), /24 h max not set/);
  const doc = L.buildDoctorSummary(config, entries, now);
  assert.match(doc, /not advice/);
  assert.match(doc, /Shared paracetamol limit: 4,000 mg/);
});

test('backup round-trips and rejects other files; unreadable store is reported, never silently accepted', () => {
  const entries = [dose('pa', 2, at(8))];
  const back = L.parseBackup(L.makeBackup(config, entries, at(10), []));
  assert.equal(back.entries[0].doses.pa, 2);
  assert.throws(() => L.parseBackup('{"app":"meds"}'));
  assert.equal(L.tryParseStore('{nope').ok, false);
  assert.equal(L.tryParseStore(JSON.stringify({ config, entries })).ok, true);
});

test('setup link round-trips; test list has no guessed extras', () => {
  assert.deepEqual(L.decodeSetup(L.encodeSetup(config)), config);
  assert.equal(config.paraLimitMg, 4000);
  assert.equal(L.findMed(config, 'pb').paraMg, 665);
  assert.equal(L.findMed(config, 'mc').minGapH, null);
});

test('reactions are kept on the entry and in the copy text', () => {
  const e = L.normaliseEntry({ t: at(9), doses: { pa: 1 }, reactions: 'itchy', note: '' });
  assert.equal(e.reactions, 'itchy');
  assert.match(L.entryText(config, e), /reactions: itchy/);
});

test('medicines logged together are checked against each other', () => {
  const r = L.checkTogether(config, [], [{ medId: 'pa', qty: 2 }, { medId: 'pb', qty: 2 }], at(8));
  assert.deepEqual(r.map((x) => codes(x.warnings)), [[], ['too-soon']]);
});
