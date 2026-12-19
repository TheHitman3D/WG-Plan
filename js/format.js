// Deutsche Datums-Texte

import { toYMD, weekday } from './dates.js';

export const MONTHS = [
  'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember',
];
export const MONTHS_SHORT = [
  'Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni',
  'Juli', 'Aug.', 'Sept.', 'Okt.', 'Nov.', 'Dez.',
];
export const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
export const WEEKDAYS_LONG = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

/** "21.–27. Dez." bzw. "28. Dez. – 3. Jan." */
export function formatRange(from, to) {
  const a = toYMD(from);
  const b = toYMD(to);
  if (a.y === b.y && a.m === b.m) return `${a.d}.–${b.d}. ${MONTHS_SHORT[b.m - 1]}`;
  return `${a.d}. ${MONTHS_SHORT[a.m - 1]} – ${b.d}. ${MONTHS_SHORT[b.m - 1]}`;
}

/** "Mo, 21. Dez." */
export function formatDay(day) {
  const { d, m } = toYMD(day);
  return `${WEEKDAYS[weekday(day)]}, ${d}. ${MONTHS_SHORT[m - 1]}`;
}

/** "Montag, 21. Dezember 2026" */
export function formatDayLong(day) {
  const { y, m, d } = toYMD(day);
  return `${WEEKDAYS_LONG[weekday(day)]}, ${d}. ${MONTHS[m - 1]} ${y}`;
}

/** "heute", "morgen", "übermorgen", "in 5 Tagen" */
export function relDays(n) {
  if (n === 0) return 'heute';
  if (n === 1) return 'morgen';
  if (n === 2) return 'übermorgen';
  if (n === -1) return 'gestern';
  return n > 0 ? `in ${n} Tagen` : `vor ${-n} Tagen`;
}
