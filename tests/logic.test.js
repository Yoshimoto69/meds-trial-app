// Run with: node --test tests/logic.test.js
// All medicines here are made up for testing. No real list lives in this repository.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../logic.js');

const H = L.H, MIN = L.MIN;
const at = (h, m, dayOffset) => new Date(2026, 2, 10 + (dayOffset || 0), h, m || 0).getTime();

const config = L.normaliseConfig({
  paraLimitMg: 4000,
  opioidGapH: 2,
  meds: [
    { id: 'pa', name: 'Para A', strength: '500 mg', doses: [1, 2], minGapH: 4, maxPer24: 8, paraMg: 500 },
    { id: 'pb', name: 'Para B', strength: '650 mg', doses: [2], minGapH: 6, maxPer24: 6, paraMg: 650 },
    { id: 'oa', name: 'Opioid A', doses: [1, 2], minGapH: 3, opioid: true },
    { id: 'ob', name: 'Opioid B', doses: [1], times: ['21:00'], maxPer24: 1, opioid: true, activeH: 8 },
    { id: 'lo', name: 'Log only', caution: 'Check first' }
  ]
});

let n = 0;
const dose = (medId, qty, t) => ({ id: 'e' + (++n), t, doses: { [medId]: qty }, bowels: null, pain: null, note: '' });
const codes = (w) => w.map((x) => x.code).sort();

test('blank, zero, negative and junk all mean "not set"', () => {
  for (const v of [null, undefined, '', 0, -3, 'abc', NaN]) assert.equal(L.num(v), null);
  assert.equal(L.num('4'), 4);
  assert.equal(L.num('1,5'), 1.5);
});

test('missing limits stay missing: nothing is filled in', () => {
  const c = L.normaliseConfig({ meds: [{ id: 'x', name: 'X' }] });
  assert.equal(c.paraLimitMg, null);
  assert.equal(c.opioidGapH, null);
  const m = c.meds[0];
  assert.deepEqual([m.minGapH, m.maxPer24, m.paraMg, m.activeH], [null, null, null, null]);
  assert.deepEqual(m.times, []);
});

test('rolling 24 h window: a dose exactly 24 h old has dropped out', () => {
  const now = at(12);
  const entries = [dose('pa', 2, now - 24 * H), dose('pa', 1, now - 24 * H + MIN), dose('pa', 2, now), dose('pa', 2, now + MIN)];
  const doses = L.dosesBefore(entries, now);
  assert.equal(L.total24(doses, 'pa', now), 3);
});

test('paracetamol total adds every brand in mg', () => {
  const now = at(20);
  const entries = [dose('pa', 2, at(8)), dose('pb', 2, at(14)), dose('oa', 2, at(15))];
  assert.equal(L.paraTotal24(config, L.dosesBefore(entries, now), now), 2 * 500 + 2 * 650);
});

test('own minimum gap: warns one minute early, clear at exactly the gap', () => {
  const entries = [dose('oa', 1, at(8))];
  assert.deepEqual(codes(L.check(config, entries, 'oa', 1, at(10, 59))), ['too-soon']);
  assert.deepEqual(codes(L.check(config, entries, 'oa', 1, at(11, 0))), []);
});

test('paracetamol gap applies across brands, using the gap of the product that was taken', () => {
  // A (4 h) then B: B waits A's 4 h, not its own 6 h.
  let entries = [dose('pa', 2, at(8))];
  let w = L.check(config, entries, 'pb', 2, at(11, 59));
  assert.deepEqual(codes(w), ['too-soon']);
  assert.equal(w[0].kind, 'para');
  assert.equal(w[0].until, at(12));
  assert.deepEqual(L.check(config, entries, 'pb', 2, at(12)), []);
  assert.equal(L.earliestNext(config, entries, 'pb', at(9)).t, at(12));
  // A then A: 4 h.
  assert.deepEqual(L.check(config, entries, 'pa', 1, at(12)), []);
  assert.deepEqual(codes(L.check(config, entries, 'pa', 1, at(11, 59))), ['too-soon']);
  // B (6 h) then A: A waits B's 6 h, not its own 4 h.
  entries = [dose('pb', 2, at(8))];
  assert.deepEqual(codes(L.check(config, entries, 'pa', 1, at(13, 59))), ['too-soon']);
  assert.deepEqual(L.check(config, entries, 'pa', 1, at(14)), []);
  // B then B: 6 h.
  assert.deepEqual(codes(L.check(config, entries, 'pb', 2, at(13, 59))), ['too-soon']);
  assert.deepEqual(L.check(config, entries, 'pb', 2, at(14)), []);
  // Both taken: each runs its own gap, and the later one decides. A at 8 (to 12), B at 9 (to 3 pm).
  entries = [dose('pa', 2, at(8)), dose('pb', 2, at(9))];
  assert.equal(L.earliestNext(config, entries, 'pa', at(10)).t, at(15));
  assert.equal(L.earliestNext(config, entries, 'pb', at(10)).t, at(15));
  // A product with no gap set gives none of its own: the medicine being taken falls back to its own gap.
  const c = L.normaliseConfig({ meds: [{ id: 'x', name: 'X', paraMg: 500 }, { id: 'y', name: 'Y', paraMg: 500, minGapH: 5 }] });
  assert.equal(L.earliestNext(c, [dose('x', 1, at(8))], 'y', at(9)).t, at(13));
  assert.equal(L.earliestNext(c, [dose('y', 1, at(8))], 'x', at(9)).t, at(13));
  assert.equal(L.earliestNext(c, [dose('x', 1, at(8))], 'x', at(9)).ready, true);      // nothing set between X and X, and nothing is made up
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

test('opioid gap: others wait for the active time one way, the shared gap the other way', () => {
  let entries = [dose('ob', 1, at(21))];
  let w = L.check(config, entries, 'oa', 1, at(4, 59, 1));
  assert.deepEqual(codes(w), ['opioid-gap']);
  assert.equal(w[0].until, at(5, 0, 1));
  assert.deepEqual(L.check(config, entries, 'oa', 1, at(5, 0, 1)), []);
  entries = [dose('oa', 1, at(20))];
  assert.deepEqual(codes(L.check(config, entries, 'ob', 1, at(21))), ['opioid-gap']);
  assert.deepEqual(L.check(config, entries, 'ob', 1, at(22)), []);
  const noGap = Object.assign({}, config, { opioidGapH: null });
  assert.deepEqual(L.check(noGap, entries, 'ob', 1, at(20, 1)), []);
});

test('24 h limit per medicine: at the limit is fine, over it warns', () => {
  const entries = [dose('pa', 2, at(0)), dose('pa', 2, at(4)), dose('pa', 2, at(8))];
  assert.deepEqual(L.check(config, entries, 'pa', 2, at(12)), []);
  const w = L.check(config, entries.concat(dose('pa', 2, at(12))), 'pa', 1, at(16));
  // The ninth tablet is over this medicine's limit, and also takes paracetamol past 4,000 mg.
  assert.deepEqual(codes(w), ['over-max', 'over-para']);
  assert.equal(w.find((x) => x.code === 'over-max').total, 8);
});

test('24 h limit not set: never warns about a total, however large', () => {
  const entries = [];
  for (let i = 0; i < 7; i++) entries.push(dose('oa', 2, at(0) + i * 3 * H));
  assert.deepEqual(L.check(config, entries, 'oa', 2, at(21)), []);
});

test('paracetamol limit is shared: exactly 4,000 mg is fine, over it warns', () => {
  // 2 x 650 at 00:00, 06:00 and 12:00 = 3,900 mg
  const entries = [dose('pb', 2, at(0)), dose('pb', 2, at(6)), dose('pb', 2, at(12))];
  let w = L.check(config, entries, 'pa', 1, at(18));
  assert.deepEqual(codes(w), ['over-para']);
  assert.equal(w[0].total + w[0].add, 4400);
  // 7 x 500 = 3,500 mg, one more 500 mg makes exactly 4,000
  const seven = [dose('pa', 2, at(0)), dose('pa', 2, at(4)), dose('pa', 2, at(8)), dose('pa', 1, at(12))];
  assert.deepEqual(L.check(config, seven, 'pa', 1, at(16)), []);
  assert.deepEqual(codes(L.check(config, seven, 'pa', 2, at(16))), ['over-max', 'over-para']);
  const noLimit = Object.assign({}, config, { paraLimitMg: null });
  assert.deepEqual(L.check(noLimit, entries, 'pa', 1, at(18)), []);
});

test('a caution note always comes up, and several warnings can stack', () => {
  assert.deepEqual(codes(L.check(config, [], 'lo', 1, at(9))), ['caution']);
  const entries = [dose('ob', 1, at(21)), dose('oa', 2, at(21, 30))];
  assert.deepEqual(codes(L.check(config, entries, 'ob', 1, at(21, 45))), ['opioid-gap', 'over-max']);
});

test('earliest next: "not set" when there is no gap and no limit', () => {
  assert.deepEqual(L.earliestNext(config, [dose('lo', 1, at(8))], 'lo', at(9)), { known: false });
});

test('earliest next: now when nothing stands in the way', () => {
  const r = L.earliestNext(config, [], 'oa', at(9));
  assert.equal(r.known, true);
  assert.equal(r.ready, true);
});

test('earliest next: from the minimum gap', () => {
  const r = L.earliestNext(config, [dose('oa', 2, at(8))], 'oa', at(9));
  assert.equal(r.ready, false);
  assert.equal(r.t, at(11));
  assert.equal(r.reason, 'own');
});

test('earliest next: from another paracetamol brand', () => {
  const r = L.earliestNext(config, [dose('pb', 2, at(8))], 'pa', at(9));
  assert.equal(r.t, at(14));
  assert.equal(r.reason, 'para');
  assert.equal(r.fromId, 'pb');
});

test('earliest next: from another opioid', () => {
  const r = L.earliestNext(config, [dose('ob', 1, at(21))], 'oa', at(21, 10));
  assert.equal(r.t, at(5, 0, 1));
  assert.equal(r.reason, 'opioid');
});

test('earliest next: when the 24 h limit is full, it is when the oldest dose drops out', () => {
  const r = L.earliestNext(config, [dose('ob', 1, at(21))], 'ob', at(22));
  assert.equal(r.t, at(21, 0, 1));
  assert.equal(r.reason, 'max');
  const entries = [dose('pa', 2, at(0)), dose('pa', 2, at(4)), dose('pa', 2, at(8)), dose('pa', 2, at(12))];
  const r2 = L.earliestNext(config, entries, 'pa', at(17));
  assert.equal(r2.t, at(0, 0, 1));
  assert.equal(r2.reason, 'max');
});

test('earliest next: from the shared paracetamol limit', () => {
  const entries = [dose('pb', 2, at(0)), dose('pb', 2, at(6)), dose('pb', 2, at(12))];
  const r = L.earliestNext(config, entries, 'pa', at(19));
  assert.equal(r.reason, 'para-limit');
  assert.equal(r.t, at(0, 0, 1));
});

test('earliest next: takes the latest of every rule that applies', () => {
  const entries = [dose('oa', 1, at(20, 30)), dose('ob', 1, at(21))];
  const r = L.earliestNext(config, entries, 'oa', at(21, 5));
  assert.equal(r.t, at(5, 0, 1));
  assert.equal(r.reason, 'opioid');
});

test('earliest next: a dose bigger than the limit is flagged as never fitting', () => {
  const c = L.normaliseConfig({ meds: [{ id: 'x', name: 'X', doses: [2], maxPer24: 1 }] });
  const r = L.earliestNext(c, [], 'x', at(9));
  assert.equal(r.never, true);
});

test('"still active" shows on the other opioid for the set number of hours only', () => {
  const entries = [dose('ob', 1, at(21))];
  const notes = L.activeNotes(config, entries, 'oa', at(23));
  assert.equal(notes.length, 1);
  assert.equal(notes[0].med.id, 'ob');
  assert.equal(notes[0].takenT, at(21));
  assert.equal(L.activeNotes(config, entries, 'oa', at(4, 59, 1)).length, 1);
  assert.equal(L.activeNotes(config, entries, 'oa', at(5, 0, 1)).length, 0);
  assert.equal(L.activeNotes(config, entries, 'ob', at(23)).length, 0);
  assert.equal(L.activeNotes(config, entries, 'pa', at(23)).length, 0);
});

test('scheduled dose: upcoming, due, overdue, missed, taken', () => {
  const state = (entries, now) => L.slots(config, entries, now).find((s) => s.t === at(21)).state;
  assert.equal(state([], at(20, 29)), 'upcoming');
  assert.equal(state([], at(20, 30)), 'due');
  assert.equal(state([], at(22, 0)), 'due');
  assert.equal(state([], at(22, 1)), 'overdue');
  assert.equal(state([], at(3, 1, 1)), 'missed');
  assert.equal(state([dose('ob', 1, at(21, 20))], at(21, 30)), 'taken');
  assert.equal(state([dose('ob', 1, at(18, 30))], at(21)), 'taken');
  // Last night's dose does not count for tonight.
  assert.equal(state([dose('ob', 1, at(21, 0, -1))], at(21)), 'due');
});

test('due now and next up', () => {
  assert.equal(L.dueNow(config, [], at(12)).length, 0);
  assert.equal(L.nextUp(config, [], at(12)).t, at(21));
  const due = L.dueNow(config, [], at(21, 5));
  assert.equal(due.length, 1);
  assert.equal(due[0].medId, 'ob');
  assert.equal(L.dueNow(config, [dose('ob', 1, at(21, 2))], at(21, 5)).length, 0);
  assert.equal(L.nextUp(config, [dose('ob', 1, at(21, 2))], at(21, 5)).t, at(21, 0, 1));
});

test('log rows are flagged from their own time, including two brands in one row', () => {
  const a = dose('oa', 1, at(8)), b = dose('oa', 1, at(9)), c = dose('oa', 1, at(13));
  const entries = [a, b, c];
  assert.deepEqual(L.entryWarnings(config, entries, a), []);
  assert.deepEqual(codes(L.entryWarnings(config, entries, b)), ['too-soon']);
  assert.deepEqual(L.entryWarnings(config, entries, c), []);
  const both = { id: 'both', t: at(8), doses: { pa: 2, pb: 2 }, bowels: null, pain: null, note: '' };
  assert.deepEqual(codes(L.entryWarnings(config, [both], both)), ['too-soon', 'too-soon']);
});

test('two taps in the same minute: only the second one is flagged', () => {
  const first = dose('pa', 2, at(19, 10)), second = dose('pb', 2, at(19, 10));
  const entries = [first, second];
  assert.deepEqual(L.entryWarnings(config, entries, first), []);
  assert.deepEqual(codes(L.entryWarnings(config, entries, second)), ['too-soon']);
});

test('copy text covers today and the two days before, oldest first, with totals', () => {
  const now = at(20);
  const entries = [
    dose('pa', 2, at(9, 0, -3)),
    dose('oa', 1, at(9, 0, -2)),
    { id: 'n1', t: at(10, 15, -1), doses: {}, bowels: 4, pain: 6, note: 'after  walk' },
    dose('pa', 2, at(8)), dose('pb', 2, at(14))
  ];
  const text = L.buildCopyText(config, entries, now);
  const lines = text.split('\n');
  assert.equal(lines[0], 'Meds log: Sun 8 Mar to Tue 10 Mar 2026');
  assert.ok(text.indexOf('Sun 8 Mar\n  9:00 am  Opioid A x1') > 0);
  assert.ok(text.indexOf('  10:15 am  pain 6/10; bowels: type 4; note: after walk') > 0);
  assert.ok(!/Sat 7 Mar/.test(text));
  assert.ok(text.indexOf('Para A 500 mg: 2 tablets (24 h max 8)') > 0);
  assert.ok(text.indexOf('Opioid A: 0 tablets (24 h max not set)') > 0);
  assert.ok(text.indexOf('Paracetamol, all brands: 2,300 mg of 4,000 mg') > 0);
  assert.ok(text.indexOf('Sun 8 Mar') < text.indexOf('Tue 10 Mar\n'));
});

test('setup link text round-trips and rejects junk', () => {
  const s = L.encodeSetup(config);
  assert.match(s, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(L.decodeSetup(s), config);
  const odd = L.normaliseConfig({ meds: [{ id: 'u', name: 'Tést – ünïcode', caution: 'naïve ✓' }] });
  assert.deepEqual(L.decodeSetup(L.encodeSetup(odd)), odd);
  assert.throws(() => L.decodeSetup('not-a-setup'));
  assert.throws(() => L.decodeSetup(L.encodeSetup({ meds: [] })));
});

test('backup round-trips and rejects other files', () => {
  const entries = [dose('pa', 2, at(8)), { id: 'n', t: at(9), doses: {}, bowels: 'none', pain: 0, note: 'x' }];
  const back = L.parseBackup(L.makeBackup(config, entries, at(10)));
  assert.deepEqual(back.config, config);
  assert.deepEqual(back.entries, entries);
  assert.throws(() => L.parseBackup('{"hello":1}'));
  assert.throws(() => L.parseBackup('nope'));
});

test('formatting', () => {
  assert.equal(L.fmtTime(at(0, 5)), '12:05 am');
  assert.equal(L.fmtTime(at(12, 0)), '12:00 pm');
  assert.equal(L.fmtTime(at(19, 30)), '7:30 pm');
  assert.equal(L.fmtDur(59 * MIN), '59 min');
  assert.equal(L.fmtDur(130 * MIN), '2 h 10 min');
  assert.equal(L.fmtDur(4 * H), '4 h');
  assert.equal(L.fmtNum(4000), '4,000');
  assert.equal(L.fmtNum(1330.5), '1,330.5');
  assert.equal(L.fmtQty(1), '1 tablet');
  assert.equal(L.fmtQty(2), '2 tablets');
  assert.equal(L.fmtWhen(at(21, 0, -1), at(8)), 'yesterday 9:00 pm');
});

test('a set time moves later when an earlier dose holds it back, and is not due until then', () => {
  const c = L.normaliseConfig({ paraLimitMg: 4000, meds: [
    { id: 'pa', name: 'Para A', doses: [1, 2], times: ['08:00', '14:00'], minGapH: 4, paraMg: 500 },
    { id: 'pb', name: 'Para B', doses: [2], minGapH: 6, paraMg: 650 }] });
  const entries = [dose('pb', 2, at(4, 30))];
  const slot = (now) => L.slots(c, entries, now).find((s) => s.t === at(8));
  assert.equal(slot(at(5)).eff, at(10, 30));
  assert.equal(slot(at(5)).state, 'upcoming');
  assert.equal(slot(at(8, 10)).state, 'upcoming');
  assert.equal(slot(at(10, 30)).state, 'due');
  assert.equal(slot(at(11, 31)).state, 'overdue');
  assert.equal(L.slots(c, [], at(8)).find((s) => s.t === at(8)).eff, at(8));
});

test('a dose up to 4 h before a set time counts for it', () => {
  const c = L.normaliseConfig({ meds: [{ id: 'n', name: 'N', doses: [2], times: ['08:00', '14:00', '20:00'], minGapH: 4 }] });
  const s = L.slots(c, [dose('n', 2, at(4, 30))], at(5)).find((x) => x.t === at(8));
  assert.equal(s.state, 'taken');
});

test('reminders: as-needed medicine, 30 minutes before it is next allowed, then "now" for 15 minutes', () => {
  const entries = [dose('pa', 2, at(22, 0, -1)), dose('pb', 2, at(4, 30))];
  const keys = (now, lead) => L.reminders(config, entries, now, lead === undefined ? 30 : lead).map((r) => r.medId + ' ' + r.phase + ' ' + r.kind);
  assert.deepEqual(keys(at(9, 59)), []);
  // Para B's own 6 h gap, and Para A held by the same dose: both at 10:30
  assert.deepEqual(keys(at(10, 0)), ['pa soon can', 'pb soon can']);
  assert.equal(L.reminders(config, entries, at(10, 0), 30)[0].t, at(10, 30));
  assert.deepEqual(keys(at(10, 30)), ['pa now can', 'pb now can']);
  assert.deepEqual(keys(at(10, 45)), ['pa now can', 'pb now can']);
  assert.deepEqual(keys(at(10, 46)), []);
  assert.deepEqual(keys(at(9, 40), 60), ['pa soon can', 'pb soon can']);
  // A reminder key stays the same while its phase lasts, so it fires once
  assert.equal(L.reminders(config, entries, at(10, 0), 30)[0].key, L.reminders(config, entries, at(10, 20), 30)[0].key);
});

test('reminders: only medicines taken in the last 24 h, never one with nothing set, and not when switched off', () => {
  const entries = [dose('pb', 2, at(4, 30)), dose('lo', 1, at(4, 30))];
  assert.deepEqual(L.reminders(config, entries, at(10, 5), 30).map((r) => r.medId), ['pb']);
  const off = L.normaliseConfig(Object.assign({}, config, { meds: config.meds.map((m) => m.id === 'pb' ? Object.assign({}, m, { remind: false }) : m) }));
  assert.deepEqual(L.reminders(off, entries, at(10, 5), 30), []);
  assert.deepEqual(L.reminders(config, [], at(10, 5), 30).filter((r) => r.kind === 'can'), []);
  assert.equal(config.meds[0].remind, true);
});

test('reminders: a set-time dose, including one that has been moved later', () => {
  const kinds = (entries, now) => L.reminders(config, entries, now, 30).filter((r) => r.medId === 'ob').map((r) => r.phase + ' ' + r.kind + ' ' + L.fmtTime(r.t));
  assert.deepEqual(kinds([], at(20, 29)), []);
  assert.deepEqual(kinds([], at(20, 30)), ['soon due 9:00 pm']);
  assert.deepEqual(kinds([], at(21, 10)), ['now due 9:00 pm']);
  assert.deepEqual(kinds([], at(21, 16)), []);
  // Taken at 9:40 pm last night with a limit of 1 in 24 h: tonight's dose moves to 9:40 pm
  const late = [dose('ob', 1, at(21, 40, -1))];
  assert.deepEqual(kinds(late, at(20, 45)), []);
  assert.deepEqual(kinds(late, at(21, 10)), ['soon due 9:40 pm']);
});

test('a log kept elsewhere comes in by id or by name, at the right clock time, and nothing is dropped silently', () => {
  const s = L.encodeLog({
    meds: { pa: 'Para A', x1: 'opioid a', zz: 'Mystery' },
    entries: [
      { w: '2026-03-10T03:00', d: { pa: 2 }, p: 5 },
      { w: '2026-03-09T20:04', d: { x1: 1 }, n: 'Pain 3-4' },
      { w: '2026-03-10T04:30', d: { zz: 2 }, b: 4 }
    ]
  });
  assert.match(s, /^[A-Za-z0-9_-]+$/);
  const got = L.decodeLog(s, config);
  assert.deepEqual(got.unmatched, ['Mystery']);
  assert.deepEqual(got.entries.map((e) => [e.t, e.doses, e.pain, e.bowels, e.note]), [
    [at(20, 4, -1), { oa: 1 }, null, null, 'Pain 3-4'],
    [at(3, 0), { pa: 2 }, 5, null, ''],
    [at(4, 30), {}, null, 4, 'Not matched to a medicine: Mystery x2']
  ]);
  assert.throws(() => L.decodeLog(L.encodeLog({ entries: [] }), config));
  assert.throws(() => L.decodeLog(L.encodeLog({ entries: [{ w: 'yesterday', d: {} }] }), config));
});

test('adding rows to a log skips the ones already there', () => {
  const a = dose('pa', 2, at(8)), b = dose('pb', 2, at(14));
  const again = Object.assign({}, a, { id: 'other-id' });
  const r = L.mergeEntries([a], [again, b]);
  assert.deepEqual([r.added, r.skipped, r.entries.length], [1, 1, 2]);
});

test('medicines logged together are checked against each other as well as the log', () => {
  const t = at(8);
  // Two paracetamol products in one go: the second is too soon after the first, and 2 + 2 stays under 4,000 mg
  let r = L.checkTogether(config, [], [{ medId: 'pa', qty: 2 }, { medId: 'pb', qty: 2 }], t);
  assert.deepEqual(r.map((x) => codes(x.warnings)), [[], ['too-soon']]);
  // Two opioids in one go: the shared gap applies to the second
  r = L.checkTogether(config, [], [{ medId: 'oa', qty: 1 }, { medId: 'ob', qty: 1 }], t);
  assert.deepEqual(r.map((x) => codes(x.warnings)), [[], ['opioid-gap']]);
  // Nothing clashes: no warnings, and the log itself still counts
  r = L.checkTogether(config, [dose('pa', 2, at(5))], [{ medId: 'oa', qty: 1 }, { medId: 'pa', qty: 2 }, { medId: 'lo', qty: 1 }], t);
  assert.deepEqual(r.map((x) => codes(x.warnings)), [[], ['too-soon'], ['caution']]);
  assert.deepEqual(L.checkTogether(config, [], [{ medId: 'oa', qty: 1 }, { medId: 'pa', qty: 2 }], t).map((x) => x.warnings.length), [0, 0]);
});

test('a usual dose is kept only when it is one of the dose buttons; otherwise it is "choose"', () => {
  assert.equal(L.normaliseMed({ name: 'A', doses: [1, 2], usual: 2 }, 0).usual, 2);
  assert.equal(L.normaliseMed({ name: 'A', doses: [1, 2], usual: 3 }, 0).usual, null);
  assert.equal(L.normaliseMed({ name: 'A', doses: [1, 2] }, 0).usual, null);
  assert.equal(L.normaliseMed({ name: 'A', doses: '1, 2', usual: '' }, 0).usual, null);
  assert.deepEqual(L.normaliseMed({ name: 'A' }, 0).doses, [1]);
});

test('reminders: a timetable medicine is also flagged when its own gap allows it well before the set time', () => {
  const c = L.normaliseConfig({ meds: [{ id: 'tt', name: 'Timetabled', doses: [1, 2], times: ['08:00', '14:00'], minGapH: 4 }] });
  const pick = (r) => r.map((x) => [x.kind, x.phase, L.fmtTime(x.t)]);
  let log = [dose('tt', 1, at(8, 21))];
  assert.deepEqual(pick(L.reminders(c, log, at(11, 40), 30)), []);
  assert.deepEqual(pick(L.reminders(c, log, at(11, 55), 30)), [['can', 'soon', '12:21 pm']]);
  assert.deepEqual(pick(L.reminders(c, log, at(12, 30), 30)), [['can', 'now', '12:21 pm']]);
  assert.deepEqual(pick(L.reminders(c, log, at(13, 35), 30)), [['due', 'soon', '2:00 pm']]);
  // Allowed only after the set time: the set time itself moves, and there is one reminder, not two
  log = [dose('tt', 1, at(10, 45))];
  assert.deepEqual(pick(L.reminders(c, log, at(14, 20), 30)), [['due', 'soon', '2:45 pm']]);
  // Allowed 15 minutes before the set time: too close to be worth a second reminder
  log = [dose('tt', 1, at(9, 45))];
  assert.deepEqual(pick(L.reminders(c, log, at(13, 40), 30)), [['due', 'soon', '2:00 pm']]);
});

test('photo reading: the request names the medicines by key, when the photo was taken and the person\'s notes, and nothing from the log', () => {
  const c = L.normaliseConfig({ meds: config.meds.concat([{ id: 'gone', name: 'Removed', archived: true }]) });
  const schema = L.readSchema(c);
  assert.deepEqual(schema.properties.rows.items.properties.doses.items.properties.medicine.enum, ['pa', 'pb', 'oa', 'ob', 'lo', 'other']);
  const p = L.readPrompt(c, at(9, 5), '  my 7s have a bar  ');
  assert.match(p.text, /^The photo was taken on Tue 10 Mar 2026 \(2026-03-10\) at 09:05\./);
  assert.match(p.system, /on or before the day the photo was taken/);
  assert.doesNotMatch(p.text, /Corrections the person made/);
  assert.match(p.text, /- key "pa": Para A 500 mg, counted in tablets, usual doses 1 or 2/);
  assert.match(p.text, /Notes from the person about their handwriting and their sheet:\nmy 7s have a bar/);
  assert.doesNotMatch(p.text, /Removed/);
  assert.doesNotMatch(L.readPrompt(c, at(9, 5), '').text, /Notes from the person/);
  assert.match(p.system, /say in "unsure" exactly what is unclear/);
});

test('photo reading: returned rows become entries; unclear, future and malformed rows are set aside, never repaired', () => {
  const out = {
    comment: ' Bottom of the sheet is cut off. ',
    rows: [
      { date: '2026-03-10', time: '8:21', doses: [{ medicine: 'oa', written: 'Op A', qty: 1 }], pain: '', bowels: '', note: 'LB 8-9', unsure: '' },
      { date: '2026-03-09', time: '17:30', doses: [{ medicine: 'oa', written: 'Op A', qty: 1 }, { medicine: 'pa', written: 'Para', qty: 2 }], pain: '6', bowels: '4', note: '', unsure: 'The 1 could be a 2.' },
      { date: '2026-03-10', time: '07:00', doses: [{ medicine: 'other', written: 'Ibu 200', qty: 2 }, { medicine: 'nope', written: '', qty: 1 }], pain: '5-6', bowels: 'none', note: 'with food', unsure: '' },
      { date: '2026-03-10', time: '23:00', doses: [], pain: '3', bowels: '', note: '', unsure: '' },
      { date: '10 March', time: '09:00', doses: [], pain: '', bowels: '', note: '', unsure: '' },
      { date: '2026-03-10', time: '25:00', doses: [], pain: '', bowels: '', note: '', unsure: '' },
      { date: '2026-03-10', time: '06:00', doses: [{ medicine: 'pa', written: 'Para', qty: 0 }], pain: '', bowels: '', note: '', unsure: '' }
    ]
  };
  const r = L.rowsFromRead(out, config, at(12, 0));
  assert.equal(r.comment, 'Bottom of the sheet is cut off.');
  assert.deepEqual(r.rows.map((x) => L.fmtDay(x.entry.t) + ' ' + L.fmtTime(x.entry.t)), ['Mon 9 Mar 5:30 pm', 'Tue 10 Mar 7:00 am', 'Tue 10 Mar 8:21 am', 'Tue 10 Mar 11:00 pm']);
  const [a, b, c2, d] = r.rows;
  assert.deepEqual([a.entry.doses, a.entry.pain, a.entry.bowels, a.unsure], [{ oa: 1, pa: 2 }, 6, 4, 'The 1 could be a 2.']);
  assert.deepEqual([b.entry.doses, b.entry.pain, b.entry.bowels], [{}, null, 'none']);
  assert.equal(b.entry.note, 'with food · Not matched to a medicine: Ibu 200 x2, unknown medicine x1');
  assert.deepEqual(b.unmatched, ['Ibu 200', 'unknown medicine']);
  assert.deepEqual([c2.entry.doses, c2.entry.note, c2.unsure, c2.future], [{ oa: 1 }, 'LB 8-9', '', false]);
  assert.equal(d.future, true);
  assert.deepEqual(r.skipped, ['10 March 09:00: the date or time could not be used', '2026-03-10 25:00: the date or time could not be used', '2026-03-10 06:00: a dose had no usable number']);
  assert.throws(() => L.rowsFromRead({ nothing: true }, config, at(12, 0)));
});

test('photo reading: a row already in the log is recognised even when the logged time is a few minutes out', () => {
  const log = [dose('oa', 1, at(8, 23)), { id: 'x', t: at(17, 30), doses: { oa: 1, pa: 2 }, bowels: null, pain: null, note: '' }, dose('oa', 1, at(16, 50))];
  const row = (doses, t) => ({ id: 'r', t, doses, bowels: null, pain: null, note: '' });
  assert.equal(L.similarEntry(log, row({ oa: 1 }, at(8, 21)), 20 * MIN).t, at(8, 23));
  assert.equal(L.similarEntry(log, row({ oa: 2 }, at(8, 21)), 20 * MIN).t, at(8, 23));     // same medicine, different count: still shown as a match to check
  assert.equal(L.similarEntry(log, row({ oa: 1 }, at(8, 50)), 20 * MIN), null);
  assert.equal(L.similarEntry(log, row({ oa: 1, pa: 2 }, at(17, 25)), 20 * MIN).t, at(17, 30));
  assert.equal(L.similarEntry(log, row({ pa: 2 }, at(8, 21)), 20 * MIN), null);
  assert.equal(L.similarEntry(log, row({ oa: 1 }, at(17, 5)), 20 * MIN).t, at(16, 50));   // the nearer of two candidates
  assert.equal(L.similarEntry(log, row({}, at(8, 23)), 20 * MIN).t, at(8, 23));
  assert.equal(L.similarEntry(log, row({}, at(8, 21)), 20 * MIN), null);
});

// What came back from a photo for one row, and the row as the person then set it.
const readRow = (row) => L.rowsFromRead({ rows: [Object.assign({ pain: '', bowels: '', note: '', unsure: '' }, row)], comment: '' }, config, at(23, 59)).rows[0];
const fixed = (row, change) => L.normaliseEntry(Object.assign({}, row.entry, change));

test('corrections: a changed row gives what was misread and what it should have been, with no dates and no notes', () => {
  const r = readRow({ date: '2026-03-10', time: '10:15', doses: [{ medicine: 'pa', written: 'Para', qty: 1 }], pain: '6', note: 'after lunch' });
  assert.deepEqual(r.read, { t: at(10, 15), doses: [{ id: 'pa', written: 'Para', qty: 1 }], pain: 6, bowels: null });
  assert.deepEqual(L.corrections(r.read, r.entry), []);                                    // nothing changed, nothing learnt
  assert.deepEqual(L.corrections(r.read, fixed(r, { note: 'something else entirely' })), []);   // notes are never kept

  const c = L.corrections(r.read, fixed(r, { t: at(10, 45, -1), doses: { pa: 2 }, pain: 8, bowels: 4 }));
  assert.deepEqual(c.map((f) => L.fixText(config, f, false)), [
    'A row was read as 1 day later than it was written.',
    'A time read as 10:15 am was 10:45 am.',
    'Para A 500 mg, written "Para": the number taken was read as 1 and was 2.',
    'A pain score read as 6 was 8.',
    'A bowels entry of 4 was on a row and was not read.'
  ]);
  assert.equal(L.fixText(config, c[1], true), 'A time read as 10:15 was 10:45.');
  assert.equal(L.fixText(config, c[2], true), 'Para A 500 mg (key "pa"), written "Para": the number taken was read as 1 and was 2.');
  assert.ok(!/2026|03-10|lunch/.test(JSON.stringify(c)));
});

test('corrections: a name on the sheet is learnt as a medicine; doses that were missed or made up are noted', () => {
  // One unmatched name on the row and one medicine put in: the name means that medicine.
  const other = readRow({ date: '2026-03-10', time: '07:00', doses: [{ medicine: 'other', written: 'P.Ost', qty: 2 }] });
  assert.deepEqual(L.corrections(other.read, fixed(other, { doses: { pb: 2 }, note: '' })).map((f) => L.fixText(config, f, true)),
    ['The medicine written "P.Ost" is Para B 650 mg (key "pb").']);
  // Changing only the time of that row teaches nothing about the unmatched name.
  assert.deepEqual(L.corrections(other.read, fixed(other, { t: at(7, 30) })).map((f) => f.k), ['time']);
  // Read as one medicine, was another, and a different number.
  const wrong = readRow({ date: '2026-03-10', time: '07:00', doses: [{ medicine: 'pa', written: 'Pan', qty: 2 }] });
  assert.deepEqual(L.corrections(wrong.read, fixed(wrong, { doses: { pb: 1 } })).map((f) => L.fixText(config, f, false)),
    ['The medicine written "Pan" is Para B 650 mg.', 'Para B 650 mg, written "Pan": the number taken was read as 2 and was 1.']);
  // A dose added to a row, and one taken off it.
  const two = readRow({ date: '2026-03-10', time: '07:00', doses: [{ medicine: 'pa', written: 'Pan', qty: 2 }, { medicine: 'oa', written: 'Op', qty: 1 }] });
  assert.deepEqual(L.corrections(two.read, fixed(two, { doses: { pa: 2, oa: 1, lo: 1 } })).map((f) => L.fixText(config, f, false)),
    ['A dose of Log only was on a row and was not read.']);
  assert.deepEqual(L.corrections(two.read, fixed(two, { doses: { pa: 2 } })).map((f) => L.fixText(config, f, false)),
    ['"Op" was read on a row where it was not written.']);
});

test('corrections: repeats are counted, the newest come first, the list is capped, and junk is dropped', () => {
  const t1 = { k: 'time', read: '10:15', to: '10:45' }, m1 = { k: 'med', w: 'O', m: 'pb' };
  let list = L.addFixes([], [t1, m1], 1000);
  list = L.addFixes(list, [{ k: 'time', read: '10:15', to: '10:45' }], 2000);
  assert.deepEqual(list.map((f) => [f.k, f.n, f.at]), [['time', 2, 2000], ['med', 1, 1000]]);
  assert.equal(L.fixText(config, list[0], true), 'A time read as 10:15 was 10:45. (2 times)');
  assert.deepEqual(L.normaliseFixes([null, { k: 'nope' }, { k: 'time', read: '9:5', to: '10:00' }, { k: 'time', read: '10:00', to: '10:00' },
    { k: 'med', w: '', m: 'pb' }, { k: 'qty', m: 'pa', read: 1, to: 1 }, { k: 'day', by: 0 }, { k: 'pain', read: '6', to: '6' }]), []);
  let many = [];
  for (let i = 0; i < 60; i++) many = L.addFixes(many, [{ k: 'time', read: '10:00', to: '11:' + (i < 10 ? '0' : '') + i }], i + 1);
  assert.equal(many.length, 40);
  assert.equal(many[0].to, '11:59');
  // Saved in a backup and read back; a backup made before corrections existed has none.
  const back = L.parseBackup(L.makeBackup(config, [], at(9, 0), list));
  assert.deepEqual(back.fixes, list);
  assert.deepEqual(L.parseBackup(JSON.stringify({ app: 'meds', config, entries: [] })).fixes, []);
});

test('corrections go with the next photo as hints, by medicine key, and leave out a medicine that has gone', () => {
  const fixes = L.addFixes([], [{ k: 'med', w: 'O', m: 'pb' }, { k: 'time', read: '10:15', to: '10:45' }, { k: 'missed', m: 'gone' }, { k: 'qty', m: 'zz', w: 'Z', read: 1, to: 2 }], 5);
  const c = L.normaliseConfig({ meds: config.meds.concat([{ id: 'gone', name: 'Removed', archived: true }]) });
  const text = L.readPrompt(c, at(9, 5), '', fixes).text;
  assert.match(text, /Corrections the person made to earlier readings of their sheets, most recent first\. [^\n]+\n- The medicine written "O" is Para B 650 mg \(key "pb"\)\.\n- A time read as 10:15 was 10:45\.\n\nTranscribe the sheet in the photo\.$/);
  assert.doesNotMatch(text, /Removed|no longer in Settings/);
  assert.equal(L.fixText(c, fixes[2], false), 'A dose of a medicine no longer in Settings was on a row and was not read.');
});

test('loading a new list says what would change, and nothing else', () => {
  const cur = L.normaliseConfig({ paraLimitMg: 4000, opioidGapH: null, meds: [
    { id: 'a', name: 'Alpha', strength: '200 mg', doses: [1, 2], times: ['08:00', '14:00'] },
    { id: 'b', name: 'Beta Old', strength: '665 mg', doses: [2], minGapH: 6, maxPer24: 6, paraMg: 665 },
    { id: 'gone', name: 'Gone', doses: [1] },
    { id: 'shelved', name: 'Shelved', doses: [1], archived: true }] });
  assert.deepEqual(L.configChanges(cur, cur), []);
  assert.deepEqual(L.configChanges(cur, JSON.parse(JSON.stringify(cur))), []);
  const next = JSON.parse(JSON.stringify(cur));
  next.meds[0].minGapH = 4; next.meds[0].maxPer24 = 6; next.meds[0].unit = 'capsule'; next.meds[0].times = ['08:00'];
  next.meds[1].name = 'Beta New';
  next.meds.splice(2, 1);
  next.meds[2].archived = false;
  next.meds.push({ id: 'n', name: 'Newcomer', strength: '5 mg', doses: [1] });
  next.paraLimitMg = null;
  const lines = L.configChanges(cur, next).map((c) => c.text);
  assert.deepEqual(lines, [
    'Alpha 200 mg: counted in was "tablet", now "capsule".',
    'Alpha 200 mg: set times was 8:00 am, 2:00 pm, now 8:00 am.',
    'Alpha 200 mg: minimum gap was not set, now 4 h.',
    'Alpha 200 mg: limit in 24 hours was not set, now 6.',
    'Beta Old 665 mg: name was "Beta Old", now "Beta New".',
    'Shelved comes back into the list.',
    'New medicine: Newcomer 5 mg.',
    'Removed: Gone.',
    'Paracetamol limit in 24 hours: was 4,000 mg, now not set.']);
  // A limit taken away is said as plainly as one added.
  const back = L.configChanges(next, cur).map((c) => c.text);
  assert.ok(back.includes('Alpha 200 mg: minimum gap was 4 h, now not set.'));
  assert.ok(back.includes('Removed: Newcomer 5 mg.'));
});
