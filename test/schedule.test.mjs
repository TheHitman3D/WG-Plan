import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../js/config.js';
import { createSchedule } from '../js/schedule.js';
import { fromYMD, isoWeek, parseISODate, toISODate } from '../js/dates.js';

const schedule = createSchedule(CONFIG);
const NAME = { F: 'Flow', E: 'Erik', J: 'Jannik' };

// Abgeschrieben von den beiden Plan-Bildern (2026: Dezember, 2027: ganzes Jahr).
// Montag der Woche → [Saub., Spüler, Müll]
const POSTER_WEEKS = `
2026-12-21 FEJ  2026-12-28 EJF
2027-01-04 JFE  2027-01-11 FEJ  2027-01-18 EJF  2027-01-25 JFE
2027-02-01 FEJ  2027-02-08 EJF  2027-02-15 JFE  2027-02-22 FEJ
2027-03-01 EJF  2027-03-08 JFE  2027-03-15 FEJ  2027-03-22 EJF  2027-03-29 JFE
2027-04-05 FEJ  2027-04-12 EJF  2027-04-19 JFE  2027-04-26 FEJ
2027-05-03 EJF  2027-05-10 JFE  2027-05-17 FEJ  2027-05-24 EJF  2027-05-31 JFE
2027-06-07 FEJ  2027-06-14 EJF  2027-06-21 JFE  2027-06-28 FEJ
2027-07-05 EJF  2027-07-12 JFE  2027-07-19 FEJ  2027-07-26 EJF
2027-08-02 JFE  2027-08-09 FEJ  2027-08-16 EJF  2027-08-23 JFE  2027-08-30 FEJ
2027-09-06 EJF  2027-09-13 JFE  2027-09-20 FEJ  2027-09-27 EJF
2027-10-04 JFE  2027-10-11 FEJ  2027-10-18 EJF  2027-10-25 JFE
2027-11-01 FEJ  2027-11-08 EJF  2027-11-15 JFE  2027-11-22 FEJ  2027-11-29 EJF
2027-12-06 JFE  2027-12-13 FEJ  2027-12-20 EJF  2027-12-27 JFE
`.trim().split(/\s+/).reduce((acc, token, i, all) => (i % 2 ? acc : [...acc, [token, all[i + 1]]]), []);

// Monat → [Bad von, Bad bis, Person]
const POSTER_BATH = [
  ['2026-12', 25, 31, 'J'],
  ['2027-01', 25, 31, 'F'], ['2027-02', 22, 28, 'E'], ['2027-03', 25, 31, 'J'],
  ['2027-04', 24, 30, 'F'], ['2027-05', 25, 31, 'E'], ['2027-06', 24, 30, 'J'],
  ['2027-07', 25, 31, 'F'], ['2027-08', 25, 31, 'E'], ['2027-09', 24, 30, 'J'],
  ['2027-10', 25, 31, 'F'], ['2027-11', 24, 30, 'E'], ['2027-12', 25, 31, 'J'],
];

test('Wochenaufgaben stimmen mit dem Plan überein', () => {
  assert.equal(POSTER_WEEKS.length, 54);
  for (const [monday, code] of POSTER_WEEKS) {
    const day = parseISODate(monday);
    // jeder Tag der Woche liefert dieselbe Woche
    for (let i = 0; i < 7; i++) {
      const wk = schedule.week(day + i);
      assert.equal(toISODate(wk.monday), monday);
      const got = wk.assignments.map((a) => a.person.name);
      assert.deepEqual(got, [...code].map((c) => NAME[c]), `Woche ab ${monday}`);
    }
  }
});

test('Jede Person hat jede Woche genau eine Aufgabe', () => {
  for (let w = 0; w < 200; w++) {
    const wk = schedule.week(schedule.startDay + w * 7);
    const ids = wk.assignments.map((a) => a.person.id).sort();
    assert.deepEqual(ids, ['erik', 'flow', 'jannik']);
  }
});

test('Baddienst: letzte 7 Kalendertage, Rotation wie im Plan', () => {
  for (const [month, fromD, toD, who] of POSTER_BATH) {
    const [y, m] = month.split('-').map(Number);
    const b = schedule.bath(y, m);
    assert.equal(b.from, fromYMD(y, m, fromD), `${month} von`);
    assert.equal(b.to, fromYMD(y, m, toD), `${month} bis`);
    assert.equal(b.person.name, NAME[who], `${month} Person`);
  }
  // Schaltjahr 2028: 23.–29. Februar
  const feb28 = schedule.bath(2028, 2);
  assert.equal(feb28.from, fromYMD(2028, 2, 23));
  assert.equal(feb28.to, fromYMD(2028, 2, 29));
});

test('bathOn erkennt den Bad-Zeitraum', () => {
  assert.equal(schedule.bathOn(fromYMD(2026, 12, 24)), null);
  assert.equal(schedule.bathOn(fromYMD(2026, 12, 25)).person.name, 'Jannik');
  assert.equal(schedule.bathOn(fromYMD(2026, 12, 31)).person.name, 'Jannik');
  assert.equal(schedule.bathOn(fromYMD(2027, 1, 1)), null);
  assert.equal(schedule.bathOn(fromYMD(2027, 2, 22)).person.name, 'Erik');
});

test('Kalenderwochen wie auf dem Plan', () => {
  const cases = [
    ['2026-12-21', 52], ['2026-12-28', 53], ['2027-01-04', 1], ['2027-01-25', 4],
    ['2027-03-29', 13], ['2027-05-31', 22], ['2027-08-30', 35], ['2027-11-29', 48], ['2027-12-27', 52],
  ];
  for (const [date, kw] of cases) assert.equal(isoWeek(parseISODate(date)).week, kw, date);
});

test('Wochen vor dem Start sind inaktiv', () => {
  assert.equal(schedule.week(fromYMD(2026, 12, 19)).active, false);
  assert.equal(schedule.week(fromYMD(2026, 12, 21)).active, true);
});

test('upcomingFor listet Aufgaben und Bad chronologisch', () => {
  const items = schedule.upcomingFor('jannik', fromYMD(2026, 12, 21), 3);
  const summary = items.map((i) => `${toISODate(i.from)} ${i.task.id}`);
  assert.deepEqual(summary, [
    '2026-12-21 muell',
    '2026-12-25 bad',
    '2026-12-28 spueler',
    '2027-01-04 saub',
  ]);
});

test('Tausch/Vertretung überschreibt einzelne Einträge', () => {
  const s = createSchedule({
    ...CONFIG,
    overrides: [
      { date: '2026-12-30', task: 'spueler', person: 'erik', note: 'Tausch' },
      { date: '2026-12-02', task: 'bad', person: 'flow', note: 'Jannik in Holland' },
    ],
  });
  const wk = s.week(fromYMD(2026, 12, 28));
  assert.deepEqual(wk.assignments.map((a) => a.person.name), ['Erik', 'Erik', 'Flow']);
  assert.equal(wk.assignments[1].override.note, 'Tausch');
  assert.equal(s.bath(2026, 12).person.name, 'Flow');
  // Rest bleibt unverändert
  assert.equal(s.bath(2027, 1).person.name, 'Flow');
  assert.deepEqual(s.week(fromYMD(2027, 1, 4)).assignments.map((a) => a.person.name), ['Jannik', 'Flow', 'Erik']);
});

test('Fehlerhafte Konfiguration wird erkannt', () => {
  assert.throws(() => createSchedule({ ...CONFIG, start: '2026-12-22' }), /Montag/);
  assert.throws(() => createSchedule({ ...CONFIG, rotation: ['flow', 'erik', 'yanic'] }), /yanic/);
  assert.throws(() => createSchedule({ ...CONFIG, overrides: [{ date: '2027-01-01', task: 'abwasch', person: 'flow' }] }), /abwasch/);
});
