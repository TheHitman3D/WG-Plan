// Kalender-Helfer ohne Zeitzonen-Ärger: Ein Tag ist eine ganze Zahl
// (Tage seit dem 1.1.1970). Damit gibt es keine Sommerzeit-Sprünge.

const DAY_MS = 86_400_000;

export const mod = (a, n) => ((a % n) + n) % n;

export function fromYMD(y, m, d) {
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function parseISODate(str) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str));
  if (!match) throw new Error(`Ungültiges Datum: "${str}" (erwartet JJJJ-MM-TT)`);
  return fromYMD(Number(match[1]), Number(match[2]), Number(match[3]));
}

export function parseISOMonth(str) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(str));
  if (!match) throw new Error(`Ungültiger Monat: "${str}" (erwartet JJJJ-MM)`);
  return { y: Number(match[1]), m: Number(match[2]) };
}

export function toYMD(day) {
  const date = new Date(day * DAY_MS);
  return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
}

export function toISODate(day) {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** 0 = Montag … 6 = Sonntag */
export function weekday(day) {
  return mod(day + 3, 7); // 1.1.1970 war ein Donnerstag
}

export function mondayOf(day) {
  return day - weekday(day);
}

export function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** ISO-8601-Kalenderwoche (KW), wie in Deutschland üblich. */
export function isoWeek(day) {
  const thursday = mondayOf(day) + 3;
  const { y } = toYMD(thursday);
  return { year: y, week: Math.floor((thursday - fromYMD(y, 1, 1)) / 7) + 1 };
}

/** Heutiges Datum in der lokalen Zeitzone des Geräts. */
export function localToday(now = new Date()) {
  return fromYMD(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function addMonths({ y, m }, delta) {
  const index = y * 12 + (m - 1) + delta;
  return { y: Math.floor(index / 12), m: mod(index, 12) + 1 };
}
