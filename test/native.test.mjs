import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../js/config.js';
import { createSchedule } from '../js/schedule.js';
import { buildReminders, isNativeApp } from '../js/native.js';

const schedule = createSchedule(CONFIG);
const local = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min);
const when = (n) => {
  const at = new Date(n.schedule.at);
  return `${at.getFullYear()}-${at.getMonth() + 1}-${at.getDate()} ${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`;
};

test('Im Browser/Node ist das keine App', () => {
  assert.equal(isNativeApp(), false);
});

test('Erinnerungen für Jannik ab Samstag, 19.12.2026', () => {
  const list = buildReminders(schedule, 'jannik', { now: local(2026, 12, 19, 12), weeks: 3 });
  assert.deepEqual(
    list.map((n) => `${when(n)} | ${n.title} | ${n.body}`),
    [
      '2026-12-21 9:00 | Neue Woche – du bist dran: 🗑️ Müll runterbringen | KW 52 · 21.–27. Dez.',
      '2026-12-25 9:00 | Ab heute bist du mit dem Bad dran (25.–31. Dez.). | Bad · 25.–31. Dez. (letzte 7 Tage im Monat)',
      '2026-12-28 9:00 | Neue Woche – du bist dran: 🍽️ Geschirrspüler | KW 53 · 28. Dez. – 3. Jan.',
      '2026-12-31 18:00 | Letzter Tag fürs Bad – schon geputzt? | Bad · 25.–31. Dez. (letzte 7 Tage im Monat)',
      '2027-1-4 9:00 | Neue Woche – du bist dran: 🧽 Allgemeine Sauberkeit | KW 1 · 4.–10. Jan.',
    ],
  );
});

test('Vergangene Erinnerungen werden übersprungen', () => {
  const list = buildReminders(schedule, 'jannik', { now: local(2026, 12, 21, 10), weeks: 1 });
  assert.ok(list.every((n) => new Date(n.schedule.at) > local(2026, 12, 21, 10)));
  assert.equal(when(list[0]), '2026-12-25 9:00');
});

test('Ein Jahr Erinnerungen: eindeutige 32-Bit-IDs, ungenaue Alarme, eigenes Symbol', () => {
  for (const person of schedule.people) {
    const list = buildReminders(schedule, person.id, { now: local(2026, 12, 19, 12) });
    assert.ok(list.length >= 52 + 8, `${person.id}: ${list.length}`);
    assert.equal(new Set(list.map((n) => n.id)).size, list.length);
    for (const n of list) {
      assert.ok(Number.isInteger(n.id) && n.id > 1 && n.id < 2 ** 31);
      assert.equal(n.isExactNotification, false);
      assert.equal(n.smallIcon, 'ic_stat_putzplan');
      assert.match(n.schedule.at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    }
  }
});

test('Tausch-Notiz landet in der Benachrichtigung', () => {
  const s = createSchedule({ ...CONFIG, overrides: [{ date: '2026-12-28', task: 'spueler', person: 'erik', note: 'Tausch mit Jannik' }] });
  const erik = buildReminders(s, 'erik', { now: local(2026, 12, 19, 12), weeks: 2 });
  assert.deepEqual(
    erik.map((n) => `${when(n)} | ${n.body}`),
    [
      '2026-12-21 9:00 | KW 52 · 21.–27. Dez.',
      '2026-12-28 9:00 | KW 53 · 28. Dez. – 3. Jan.',
      '2026-12-28 9:00 | KW 53 · 28. Dez. – 3. Jan. · Tausch mit Jannik',
    ],
  );
  const jannik = buildReminders(s, 'jannik', { now: local(2026, 12, 19, 12), weeks: 2 });
  assert.ok(!jannik.some((n) => n.title.includes('Geschirrspüler')));
});

test('Unbekannte Person: keine Erinnerungen', () => {
  assert.deepEqual(buildReminders(schedule, 'yanic'), []);
});
