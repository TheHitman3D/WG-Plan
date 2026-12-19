// iCalendar-Export (RFC 5545): Damit landen die Aufgaben im Handy-Kalender –
// inklusive Erinnerungen. Funktioniert im Browser und in Node (Build-Skript).

import { mondayOf, toISODate, toYMD } from './dates.js';
import { formatRange } from './format.js';

const CRLF = '\r\n';
const encoder = new TextEncoder();

export function escapeText(text) {
  return String(text)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** Zeilen auf max. 75 Byte falten, ohne UTF-8-Zeichen zu zerschneiden. */
export function foldLine(line) {
  const parts = [];
  let current = '';
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    const limit = parts.length === 0 ? 75 : 74; // Folgezeilen beginnen mit Leerzeichen
    if (bytes + size > limit) {
      parts.push(current);
      current = '';
      bytes = 0;
    }
    current += char;
    bytes += size;
  }
  parts.push(current);
  return parts.join(`${CRLF} `);
}

/** { day: 0, time: '09:00' } → Dauer relativ zum Beginn eines Ganztagstermins, z. B. "PT9H". */
export function alarmTrigger({ day = 0, time = '09:00' }) {
  const [hh, mm] = time.split(':').map(Number);
  let minutes = day * 1440 + hh * 60 + mm;
  if (minutes === 0) return 'PT0M';
  const sign = minutes < 0 ? '-' : '';
  minutes = Math.abs(minutes);
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  let out = `${sign}P${d ? `${d}D` : ''}`;
  if (h || m) out += `T${h ? `${h}H` : ''}${m ? `${m}M` : ''}`;
  return out;
}

const icsDate = (day) => toISODate(day).replace(/-/g, '');
const icsStamp = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

function fill(template, values) {
  return template.replace(/\{(\w+)\}/g, (all, key) => values[key] ?? all);
}

function weekSummaryLines(wk) {
  return wk.assignments.map((a) => `${a.task.short}: ${a.person.name}${a.override?.note ? ` (${a.override.note})` : ''}`);
}

/**
 * Baut eine .ics-Datei.
 * @param schedule  Ergebnis von createSchedule()
 * @param options.personId  null = ganze WG (ohne Erinnerungen), sonst persönlicher Kalender
 * @param options.from/to   Zeitraum als Tageszahl (siehe dates.js)
 */
export function buildCalendar(schedule, { personId = null, from, to, now = new Date(), alarms = personId !== null } = {}) {
  const { config } = schedule;
  const person = personId ? schedule.person(personId) : null;
  if (personId && !person) throw new Error(`Unbekannte Person "${personId}"`);

  const stamp = icsStamp(now);
  const calName = person ? `WG-Putzplan · ${person.name}` : 'WG-Putzplan';
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//WG-Putzplan//DE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(calName)}`,
    `X-WR-CALDESC:${escapeText(person ? `Deine Aufgaben im WG-Putzplan, ${person.name}` : 'Alle Aufgaben im WG-Putzplan')}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT12H',
    'X-PUBLISHED-TTL:PT12H',
  ];

  const addEvent = ({ uid, start, end, summary, description, reminders, values }) => {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${uid}@wg-putzplan`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${icsDate(start)}`,
      `DTEND;VALUE=DATE:${icsDate(end + 1)}`,
      `SUMMARY:${escapeText(summary)}`,
      `DESCRIPTION:${escapeText(description)}`,
      'TRANSP:TRANSPARENT',
      'CATEGORIES:WG-Putzplan',
    );
    if (alarms) {
      for (const r of reminders ?? []) {
        lines.push(
          'BEGIN:VALARM',
          'ACTION:DISPLAY',
          `DESCRIPTION:${escapeText(fill(r.text ?? summary, values))}`,
          `TRIGGER:${alarmTrigger(r)}`,
          'END:VALARM',
        );
      }
    }
    lines.push('END:VEVENT');
  };

  // Wochenaufgaben
  for (let monday = Math.max(mondayOf(from), schedule.startDay); monday <= to; monday += 7) {
    const wk = schedule.week(monday);
    const range = formatRange(wk.monday, wk.sunday);
    const description = [`KW ${wk.kw.week} · ${range}`, ...weekSummaryLines(wk)].join('\n');

    if (person) {
      for (const a of wk.assignments.filter((x) => x.person.id === person.id)) {
        const label = `${a.task.emoji} ${a.task.name}`;
        addEvent({
          uid: `${toISODate(monday)}-${a.task.id}-${person.id}`,
          start: wk.monday,
          end: wk.sunday,
          summary: label,
          description,
          reminders: config.reminders?.weekly,
          values: { task: label, name: person.name, range },
        });
      }
    } else {
      addEvent({
        uid: `${toISODate(monday)}-woche`,
        start: wk.monday,
        end: wk.sunday,
        summary: wk.assignments.map((a) => `${a.task.emoji} ${a.person.name}`).join(' · '),
        description,
        reminders: [],
        values: {},
      });
    }
  }

  // Baddienst
  let { y, m } = toYMD(from);
  for (;;) {
    const b = schedule.bath(y, m);
    if (b.from > to) break;
    if (b.active && b.to >= from && (!person || b.person.id === person.id)) {
      const range = formatRange(b.from, b.to);
      const label = `${b.task.emoji} ${b.task.name}`;
      addEvent({
        uid: `${y}-${String(m).padStart(2, '0')}-${b.task.id}${person ? `-${person.id}` : ''}`,
        start: b.from,
        end: b.to,
        summary: person ? label : `${b.task.emoji} Bad: ${b.person.name}`,
        description: `Baddienst ${range}: ${b.person.name}${b.override?.note ? ` (${b.override.note})` : ''}\nJeweils an den letzten ${b.task.days} Kalendertagen des Monats.`,
        reminders: config.reminders?.bath,
        values: { task: label, name: b.person.name, range },
      });
    }
    if (m === 12) { y += 1; m = 1; } else { m += 1; }
  }

  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join(CRLF) + CRLF;
}
