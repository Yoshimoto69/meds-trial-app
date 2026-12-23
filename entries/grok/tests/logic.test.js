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

test('paracetamol total adds every brand in mg, including Para B 665 mg', () => {
  const now = at(20);
  const entries = [dose('pa', 2, at(8)), dose('pb', 2, at(14)), dose('oa', 2, at(15))];
  assert.equal(L.paraTotal24(config, L.dosesBefore(entries, now), now), 2 * 500 + 2 * 665);
  assert.equal(L.findMed(config, 'pb').paraMg, 665);
});

test('own minimum gap: warns one minute early, clear at exactly the gap', () => {
  const entries = [dose('oa', 1, at(8))];
  assert.deepEqual(codes(L.check(config, entries, 'oa', 1, at(11, 59))), ['too-soon']);
  assert.deepEqual(L.check(config, entries, 'oa', 1, at(12, 0)), []);
});

test('paracetamol gap applies across brands, using the gap of the product that was taken', () => {
  let entries = [dose('pa', 2, at(8))];
  let w = L.check(config, entries, 'pb', 2, at(11, 59));
  assert.deepEqual(codes(w), ['too-soon']);
  assert.equal(w[0].kind, 'para');
  assert.equal(w[0].until, at(12));
  assert.deepEqual(L.check(config, entries, 'pb', 2, at(12)), []);
  entries = [dose('pb', 2, at(8))];
  assert.deepEqual(codes(L.check(config, entries, 'pa', 1, at(13, 59))), ['too-soon']);
  assert.deepEqual(L.check(config, entries, 'pa', 1, at(14)), []);
});

test('paracetamol gap with one gap not set uses the one that is set; none set means no gap warning', () => {
  const c = L.normaliseConfig({
    paraLimitMg: 4000,
    meds: [{ id: 'a', name: 'A', paraMg: 500, minGapH: 4 }, { id: 'b', name: 'B', paraMg: 500 }, { id: 'c', name: 'C', paraMg: 500 }]
  });
  assert.deepEqual(codes(L.check(c, [dose('a', 1, at(8))], 'b', 1, at(10))), ['too-soon']);
  assert.deepEqual(codes(L.check(c, [dose('b', 1, at(8))], 'a', 1, at(10))), ['too-soon']);
  assert.deepEqual(L.check(c, [dose('b', 1, at(8))], 'c', 1, at(8, 5)), []);
});

test('opioid hold: Opioid B SR still-active window holds Opioid A; unset shared gap invents nothing', () => {
  const entries = [dose('ob', 1, at(20, 4, -1))];
  const w = L.check(config, entries, 'oa', 1, at(8, 3));
  assert.deepEqual(codes(w), ['opioid-gap']);
  assert.equal(w[0].until, at(8, 4));
  assert.deepEqual(L.check(config, entries, 'oa', 1, at(8, 4)), []);
  const afterA = [dose('oa', 1, at(8))];
  assert.deepEqual(L.check(config, afterA, 'ob', 1, at(8, 1)), []);
});

test('24 h limit per medicine: at the limit is fine, over it warns', () => {
  const entries = [dose('pa', 2, at(0)), dose('pa', 2, at(4)), dose('pa', 2, at(8))];
  assert.deepEqual(L.check(config, entries, 'pa', 2, at(12)), []);
  const w = L.check(config, entries.concat(dose('pa', 2, at(12))), 'pa', 1, at(16));
  assert.ok(codes(w).includes('over-max'));
});

test('paracetamol limit is shared: exactly 4,000 mg is fine, over it warns; unset limit never warns', () => {
  const seven = [dose('pa', 2, at(0)), dose('pa', 2, at(4)), dose('pa', 2, at(8)), dose('pa', 1, at(12))];
  assert.deepEqual(L.check(config, seven, 'pa', 1, at(16)), []);
  const over = L.check(config, [dose('pb', 2, at(0)), dose('pb', 2, at(6)), dose('pb', 2, at(12))], 'pa', 1, at(18));
  assert.deepEqual(codes(over), ['over-para']);
  const noLimit = Object.assign({}, config, { paraLimitMg: null });
  assert.deepEqual(L.check(noLimit, [dose('pb', 2, at(0)), dose('pb', 2, at(6)), dose('pb', 2, at(12))], 'pa', 1, at(18)), []);
});

test('rolling 24 h paracetamol: a dose exactly 24 h old has dropped out of the shared total', () => {
  const now = at(8, 0, 1);
  const entries = [dose('pa', 2, at(8, 0)), dose('pb', 2, at(8, 1))];
  assert.equal(L.paraTotal24(config, L.dosesBefore(entries, now), now), 2 * 665);
  const stillIn = at(7, 59, 1);
  assert.equal(L.paraTotal24(config, L.dosesBefore(entries, stillIn), stillIn), 2 * 500 + 2 * 665);
});

test('earliest next: "not set" when there is no gap and no limit', () => {
  assert.deepEqual(L.earliestNext(config, [dose('mc', 1, at(8))], 'mc', at(9)), { known: false });
});

test('earliest next: now when nothing stands in the way', () => {
  const r = L.earliestNext(config, [], 'oa', at(9));
  assert.equal(r.known, true);
  assert.equal(r.ready, true);
});

test('earliest next: from the minimum gap, another paracetamol brand, another opioid, and the shared limit', () => {
  assert.equal(L.earliestNext(config, [dose('oa', 1, at(8, 21))], 'oa', at(9)).reason, 'own');
  const para = L.earliestNext(config, [dose('pb', 2, at(4, 30))], 'pa', at(5));
  assert.equal(para.reason, 'para');
  assert.equal(para.fromId, 'pb');
  const opioid = L.earliestNext(config, [dose('ob', 1, at(20, 4, -1))], 'oa', at(7));
  assert.equal(opioid.reason, 'opioid');
  const entries = [dose('pa', 2, at(8, 0)), dose('pb', 2, at(14, 0)), dose('pa', 2, at(20, 0))];
  const lim = L.earliestNext(config, entries, 'pb', at(2, 0, 1));
  assert.equal(lim.reason, 'para-limit');
});

test('earliest next: a dose bigger than the limit is flagged as never fitting', () => {
  const c = L.normaliseConfig({ meds: [{ id: 'x', name: 'X', doses: [2], maxPer24: 1 }] });
  assert.equal(L.earliestNext(c, [], 'x', at(9)).never, true);
});

test('"still active" shows on the other opioid for the set number of hours only', () => {
  const entries = [dose('ob', 1, at(20, 4, -1))];
  assert.equal(L.activeNotes(config, entries, 'oa', at(8, 3)).length, 1);
  assert.equal(L.activeNotes(config, entries, 'oa', at(8, 4)).length, 0);
  assert.equal(L.activeNotes(config, entries, 'ob', at(8)).length, 0);
  assert.equal(L.activeNotes(config, entries, 'pa', at(8)).length, 0);
});

test('scheduled dose: upcoming, due, overdue, missed, taken', () => {
  const state = (entries, now) => L.slots(config, entries, now).find((s) => s.medId === 'ob' && s.t === at(20)).state;
  assert.equal(state([], at(19, 29)), 'upcoming');
  assert.equal(state([], at(19, 30)), 'due');
  assert.equal(state([], at(21, 0)), 'due');
  assert.equal(state([], at(21, 1)), 'overdue');
  assert.equal(state([], at(2, 1, 1)), 'missed');
  assert.equal(state([dose('ob', 1, at(20, 20))], at(20, 30)), 'taken');
});

test('due now and next timetable slot', () => {
  assert.equal(L.dueNow(config, [], at(12)).some((s) => s.state === 'due'), false);
  assert.equal(L.nextUp(config, [], at(12)).t, at(14));
  const due = L.dueNow(config, [], at(8, 5));
  assert.equal(due.some((s) => s.medId === 'oa'), true);
});

test('log rows are flagged from their own time, including two brands in one row', () => {
  const a = dose('oa', 1, at(8)), b = dose('oa', 1, at(9)), c = dose('oa', 1, at(13));
  const entries = [a, b, c];
  assert.deepEqual(L.entryWarnings(config, entries, a), []);
  assert.deepEqual(codes(L.entryWarnings(config, entries, b)), ['too-soon']);
  assert.deepEqual(L.entryWarnings(config, entries, c), []);
  const both = { id: 'both', t: at(8), doses: { pa: 2, pb: 2 }, bowels: null, pain: null, reactions: '', note: '' };
  assert.deepEqual(codes(L.entryWarnings(config, [both], both)), ['too-soon', 'too-soon']);
});

test('two taps in the same minute: only the second one is flagged', () => {
  const first = dose('pa', 2, at(19, 10)), second = dose('pb', 2, at(19, 10));
  assert.deepEqual(L.entryWarnings(config, [first, second], first), []);
  assert.deepEqual(codes(L.entryWarnings(config, [first, second], second)), ['too-soon']);
});

test('a set time moves later when an earlier dose holds it back, and is not due until then', () => {
  const entries = [dose('ob', 1, at(20, 4, -1))];
  const slot = (now) => L.slots(config, entries, now).find((s) => s.medId === 'ob' && s.t === at(20));
  assert.equal(slot(at(19)).eff, at(20, 4));
  assert.equal(slot(at(19)).state, 'upcoming');
  assert.equal(slot(at(20, 4)).state, 'due');
});

test('reminders: as-needed paracetamol, 30 minutes before it is next allowed', () => {
  const entries = [dose('pa', 2, at(22, 0, -1)), dose('pb', 2, at(4, 30))];
  const keys = (now) => L.reminders(config, entries, now, 30).map((r) => r.medId + ' ' + r.phase + ' ' + r.kind);
  assert.deepEqual(keys(at(9, 59)), []);
  assert.ok(keys(at(10, 0)).includes('pa soon can'));
  assert.ok(keys(at(10, 0)).includes('pb soon can'));
  assert.ok(keys(at(10, 30)).includes('pa now can'));
});

test('reminders: a timetable medicine is also flagged when its own gap allows it well before the set time', () => {
  const pick = (r) => r.filter((x) => x.medId === 'oa').map((x) => [x.kind, x.phase, L.fmtTime(x.t)]);
  const log = [dose('oa', 1, at(8, 21))];
  assert.deepEqual(pick(L.reminders(config, log, at(11, 51), 30)), [['can', 'soon', '12:21 pm']]);
  assert.deepEqual(pick(L.reminders(config, log, at(13, 35), 30)), [['due', 'soon', '2:00 pm']]);
});

test('a log kept elsewhere comes in by id or by name, and unmatched names are kept in the note', () => {
  const s = L.encodeLog({
    meds: { pa: 'Para A', x1: 'opioid a', zz: 'Mystery' },
    entries: [
      { w: '2026-03-10T03:00', d: { pa: 2 }, p: 5 },
      { w: '2026-03-09T20:04', d: { x1: 1 }, n: 'after tea' },
      { w: '2026-03-10T04:30', d: { zz: 2 }, b: 4 }
    ]
  });
  const got = L.decodeLog(s, config);
  assert.deepEqual(got.unmatched, ['Mystery']);
  assert.equal(got.entries[0].doses.oa, 1);
  assert.match(got.entries[2].note, /Mystery/);
  assert.throws(() => L.decodeLog(L.encodeLog({ entries: [] }), config));
});

test('adding rows to a log skips the ones already there', () => {
  const a = dose('pa', 2, at(8)), b = dose('pb', 2, at(14));
  const again = Object.assign({}, a, { id: 'other-id' });
  const r = L.mergeEntries([a], [again, b]);
  assert.deepEqual([r.added, r.skipped, r.entries.length], [1, 1, 2]);
});

test('future timestamps are rejected on save, import and photo rows', () => {
  assert.equal(L.isFuture(at(16), at(15)), true);
  assert.equal(L.isFuture(at(15), at(15)), false);
  const split = L.rejectFutureEntries([dose('oa', 1, at(8)), dose('oa', 1, at(18))], at(12));
  assert.equal(split.future.length, 1);
  assert.equal(split.entries.length, 1);
});

test('backdating a chain warns when a later dose would break', () => {
  const first = dose('oa', 1, at(8, 21));
  const later = dose('oa', 1, at(12, 21));
  const moved = Object.assign({}, first, { t: at(10, 0) });
  const warnings = L.saveWarnings(config, [later], moved, at(13));
  assert.ok(warnings.some((w) => w.later && w.code === 'too-soon'));
});

test('setup link rejects junk and empty lists; unicode names round-trip', () => {
  assert.throws(() => L.decodeSetup('not-a-setup'));
  assert.throws(() => L.decodeSetup(L.encodeSetup({ meds: [] })));
  const odd = L.normaliseConfig({ meds: [{ id: 'u', name: 'Tést – ünïcode' }] });
  assert.deepEqual(L.decodeSetup(L.encodeSetup(odd)), odd);
});

test('unreadable store is reported; a readable store keeps theme and entries', () => {
  assert.equal(L.tryParseStore('').ok, false);
  assert.equal(L.tryParseStore('null').ok, false);
  const parsed = L.tryParseStore(JSON.stringify({ config, entries: [dose('pa', 2, at(8))], theme: 'dark' }));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.theme, 'dark');
  assert.equal(parsed.entries[0].doses.pa, 2);
});

test('formatting helpers', () => {
  assert.equal(L.fmtTime(at(0, 5)), '12:05 am');
  assert.equal(L.fmtTime(at(12, 0)), '12:00 pm');
  assert.equal(L.fmtDur(59 * MIN), '59 min');
  assert.equal(L.fmtDur(130 * MIN), '2 h 10 min');
  assert.equal(L.fmtNum(4000), '4,000');
  assert.equal(L.fmtWhen(at(21, 0, -1), at(8)), 'yesterday 9:00 pm');
});

test('why this gap: ready, own hold, shared paracetamol gap, opioid hold, unset rules', () => {
  const ready = L.whyThisGap(config, [], 'pa', at(9));
  assert.equal(ready.status, 'ready');
  assert.match(ready.why, /allow a dose now/);
  const own = L.whyThisGap(config, [dose('oa', 1, at(8, 21))], 'oa', at(11, 30));
  assert.equal(own.status, 'hold');
  assert.match(own.why, /minimum gap is 4 h/);
  assert.match(own.timetable, /Earliest allowed: 12:21 pm/);
  assert.match(own.timetable, /Timetable slot: 2:00 pm/);
  const para = L.whyThisGap(config, [dose('pb', 2, at(4, 30))], 'pa', at(5));
  assert.equal(para.pill, 'Paracetamol gap');
  assert.match(para.why, /Para B 665 mg also contains paracetamol/);
  assert.match(para.why, /6 h/);
  const opioid = L.whyThisGap(config, [dose('ob', 1, at(20, 4, -1))], 'oa', at(7));
  assert.equal(opioid.pill, 'Opioid hold');
  assert.match(opioid.why, /still active until/);
  const unset = L.whyThisGap(config, [], 'mc', at(9));
  assert.equal(unset.status, 'unset');
  assert.match(unset.why, /not set/);
});

test('why this gap: shared 24 h paracetamol total names the milligram hold', () => {
  const entries = [dose('pa', 2, at(8, 0)), dose('pb', 2, at(14, 0)), dose('pa', 2, at(20, 0))];
  const why = L.whyThisGap(config, entries, 'pb', at(2, 0, 1));
  assert.equal(why.pill, 'Paracetamol total');
  assert.match(why.why, /3,330 mg/);
  assert.match(why.why, /4,000 mg/);
});

test('now summary lists what can be taken and the next unlock', () => {
  const empty = L.nowSummary(config, [], at(9));
  assert.ok(empty.canNow.some((x) => x.med.id === 'pa'));
  assert.ok(empty.canNow.some((x) => x.med.id === 'mc'));
  const held = L.nowSummary(config, [dose('pb', 2, at(4, 30))], at(5));
  assert.equal(held.canNow.some((x) => x.med.id === 'pa'), false);
  assert.equal(held.next.t, at(10, 30));
  assert.ok(held.waiting.some((x) => x.med.id === 'pa' && x.t === at(10, 30)));
  assert.ok(held.waiting.some((x) => x.med.id === 'pb' && x.t === at(10, 30)));
  const bud = L.paraBudget(config, [dose('pa', 2, at(8)), dose('pb', 2, at(14))], at(20));
  assert.equal(bud.mg, 2330);
  assert.equal(bud.limit, 4000);
  assert.equal(bud.left, 1670);
});

test('para budget with no shared limit stays not set', () => {
  const c = L.normaliseConfig({ meds: [{ id: 'pa', name: 'Para A', paraMg: 500, doses: [1] }] });
  const bud = L.paraBudget(c, [dose('pa', 2, at(8))], at(9));
  assert.equal(bud.limit, null);
  assert.equal(bud.left, null);
  assert.equal(bud.mg, 1000);
});

test('photo reading: a row already in the log is recognised even when the logged time is a few minutes out', () => {
  const log = [dose('oa', 1, at(8, 23))];
  const row = (doses, t) => ({ id: 'r', t, doses, bowels: null, pain: null, reactions: '', note: '' });
  assert.equal(L.similarEntry(log, row({ oa: 1 }, at(8, 21)), 20 * MIN).t, at(8, 23));
  assert.equal(L.similarEntry(log, row({ oa: 1 }, at(8, 50)), 20 * MIN), null);
});

test('corrections: a changed row records what was misread, with no dates or notes', () => {
  const r = L.rowsFromRead({
    rows: [{ date: '2026-03-10', time: '10:15', doses: [{ written: 'Para A', qty: 1 }], pain: '6', bowels: '', reactions: '', note: 'after lunch', unsure: '' }],
    comment: ''
  }, config, at(23, 59), []).rows[0];
  const changed = L.normaliseEntry(Object.assign({}, r.entry, { t: at(10, 45), doses: { pa: 2 }, pain: 8 }));
  const c = L.corrections(r.read, changed);
  assert.ok(c.some((f) => f.k === 'time'));
  assert.ok(c.some((f) => f.k === 'qty'));
  assert.ok(!/2026|lunch/.test(JSON.stringify(c)));
});

test('whenFits: oldest dose dropping out is when the next amount fits', () => {
  const items = [{ t: at(8), amt: 1000 }, { t: at(14), amt: 1330 }, { t: at(20), amt: 1000 }];
  assert.equal(L.whenFits(items, 1330, 4000), at(8, 0, 1));
  assert.equal(L.whenFits(items, 5000, 4000), Infinity);
});

