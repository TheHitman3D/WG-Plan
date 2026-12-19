import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../js/config.js';
import { createSchedule } from '../js/schedule.js';
import { fromYMD } from '../js/dates.js';
import { alarmTrigger, buildCalendar, escapeText, foldLine } from '../js/ics.js';

const schedule = createSchedule(CONFIG);
const now = new Date('2026-12-19T12:00:00Z');
const range = { from: fromYMD(2026, 12, 1), to: fromYMD(2027, 12, 31), now };

const unfold = (ics) => ics.replace(/\r\n /g, '');
const events = (ics) => unfold(ics).split('BEGIN:VEVENT').slice(1);

test('alarmTrigger rechnet Uhrzeiten in Dauern um', () => {
  assert.equal(alarmTrigger({ day: 0, time: '09:00' }), 'PT9H');
  assert.equal(alarmTrigger({ day: 0, time: '09:30' }), 'PT9H30M');
  assert.equal(alarmTrigger({ day: 6, time: '18:00' }), 'P6DT18H');
  assert.equal(alarmTrigger({ day: -1, time: '09:00' }), '-PT15H');
  assert.equal(alarmTrigger({ day: 1, time: '00:00' }), 'P1D');
  assert.equal(alarmTrigger({ day: 0, time: '00:00' }), 'PT0M');
});

test('Text wird korrekt escaped', () => {
  assert.equal(escapeText('a,b;c\\d\ne'), 'a\\,b\\;c\\\\d\\ne');
});

test('Lange Zeilen werden UTF-8-sicher gefaltet', () => {
  const line = `SUMMARY:${'🧽 Allgemeine Sauberkeit · '.repeat(8)}`;
  const folded = foldLine(line);
  for (const part of folded.split('\r\n')) {
    assert.ok(new TextEncoder().encode(part).length <= 75, part);
  }
  assert.equal(folded.replace(/\r\n /g, ''), line);
});

test('Persönlicher Kalender: jede Woche eine Aufgabe + Bad jeden 3. Monat', () => {
  const ics = buildCalendar(schedule, { ...range, personId: 'flow' });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.ok(!/[^\r]\n/.test(ics), 'nur CRLF-Zeilenenden');

  const evs = events(ics);
  const weekly = evs.filter((e) => !e.includes('Bad putzen'));
  const bath = evs.filter((e) => e.includes('Bad putzen'));
  assert.equal(weekly.length, 54); // KW 52/2026 bis KW 52/2027
  assert.equal(bath.length, 4); // Jan, Apr, Jul, Okt 2027

  const first = weekly[0];
  assert.match(first, /DTSTART;VALUE=DATE:20261221/);
  assert.match(first, /DTEND;VALUE=DATE:20261228/);
  assert.match(first, /SUMMARY:🧽 Allgemeine Sauberkeit/);
  assert.match(first, /TRIGGER:PT9H/);
  assert.match(first, /UID:2026-12-21-saub-flow@wg-putzplan/);

  assert.match(bath[0], /DTSTART;VALUE=DATE:20270125/);
  assert.match(bath[0], /DTEND;VALUE=DATE:20270201/);
  assert.match(bath[0], /TRIGGER:P6DT18H/);
});

test('WG-Kalender: eine Zeile pro Woche, keine Erinnerungen', () => {
  const ics = buildCalendar(schedule, { ...range });
  const evs = events(ics);
  assert.equal(evs.filter((e) => e.includes('-woche@')).length, 54);
  assert.equal(evs.filter((e) => e.includes('Bad:')).length, 13);
  assert.ok(!ics.includes('BEGIN:VALARM'));
  assert.match(evs[0], /SUMMARY:🧽 Flow · 🍽️ Erik · 🗑️ Jannik/);
});

test('UIDs sind eindeutig', () => {
  for (const personId of [null, 'flow', 'erik', 'jannik']) {
    const ics = buildCalendar(schedule, { ...range, personId });
    const uids = unfold(ics).match(/^UID:.*$/gm);
    assert.equal(new Set(uids).size, uids.length);
  }
});
