// Plan bearbeiten und mit der WG teilen – ganz ohne Server.
//
// Der Plan (Personen, Aufgaben, Reihenfolge, Tausch …) ist ein JSON-Objekt.
// Änderungen landen erst auf dem eigenen Handy und gehen dann als Link in den
// WG-Chat: Wer den Link öffnet, bekommt den neuen Plan. Bei mehreren Ständen
// gewinnt der neueste (`updatedAt`).
//
// Alle Funktionen hier sind rein (geben einen neuen Plan zurück) und testbar.

import { mondayOf, parseISODate, toISODate, toYMD } from './dates.js';
import { formatRange, MONTHS } from './format.js';
import { createSchedule } from './schedule.js';

export const PALETTE = ['#cba8f4', '#97e4bf', '#ffc28c', '#ff9ecf', '#8fd3ff', '#fff09a', '#ffa3a3', '#b5f27a', '#c9b8ff', '#7fe0d0'];
export const DEFAULT_TITLE = 'WG-Putzplan';
export const LIMITS = { people: 12, tasks: 12, name: 24, short: 14, taskName: 40, note: 60, title: 40, noticeTitle: 30, noticeText: 300 };

/** Felder, die nicht mitgeteilt werden – sie kommen immer aus der eingebauten config.js. */
const LOCAL_KEYS = ['siteUrl', 'apkUrl'];

const clone = (value) => JSON.parse(JSON.stringify(value));
const ID_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const COLOR_RE = /^#[0-9a-f]{6}$/i;

// ------------------------------------------------------------ Prüfen & bereinigen

class PlanError extends Error {}

function text(value, max, { required = false, field = 'Text' } = {}) {
  // eslint-disable-next-line no-control-regex
  const s = typeof value === 'string' ? value.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim() : '';
  if (required && !s) throw new PlanError(`${field} fehlt.`);
  return [...s].slice(0, max).join('');
}
function id(value, field = 'id') {
  if (typeof value !== 'string' || !ID_RE.test(value)) throw new PlanError(`Ungültige ${field}: ${JSON.stringify(value)}`);
  return value;
}
function match(value, re, field) {
  if (typeof value !== 'string' || !re.test(value)) throw new PlanError(`Ungültiges Feld ${field}: ${JSON.stringify(value)}`);
  return value;
}
function list(value, max, field) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > max) throw new PlanError(`${field}: zu viele Einträge oder keine Liste.`);
  return value;
}
/** Erstes sichtbares Zeichen (auch zusammengesetzte Emojis wie 👨‍👩‍👧). */
function firstGrapheme(value) {
  const s = text(value, 16);
  if (!s) return '';
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    const [first] = new Intl.Segmenter('de', { granularity: 'grapheme' }).segment(s);
    return first ? first.segment.slice(0, 16) : '';
  }
  return [...s].slice(0, 2).join('');
}
const emoji = (value) => firstGrapheme(value) || '•';

function reminderList(value) {
  return list(value, 5, 'reminders').map((r) => {
    const day = Number(r?.day ?? 0);
    if (!Number.isInteger(day) || day < -7 || day > 27) throw new PlanError('Erinnerung: ungültiger Tag.');
    const out = { day, time: match(r?.time, TIME_RE, 'reminders.time') };
    const t = text(r?.text, 120);
    if (t) out.text = t;
    return out;
  });
}

/**
 * Macht aus beliebigen Daten (z. B. aus einem Link) einen sicheren Plan –
 * oder wirft einen Fehler. Danach prüft createSchedule() die Logik.
 */
export function sanitizePlan(raw) {
  if (!raw || typeof raw !== 'object') throw new PlanError('Kein Plan.');
  const plan = {};
  plan.title = text(raw.title, LIMITS.title) || DEFAULT_TITLE;
  if (raw.notice && typeof raw.notice === 'object') {
    const notice = { title: text(raw.notice.title, LIMITS.noticeTitle), text: text(raw.notice.text, LIMITS.noticeText) };
    plan.notice = notice.title || notice.text ? notice : null;
  } else {
    plan.notice = null;
  }

  plan.people = list(raw.people, LIMITS.people, 'people').map((p) => {
    const person = { id: id(p?.id), name: text(p?.name, LIMITS.name, { required: true, field: 'Name' }), color: match(p?.color, COLOR_RE, 'color').toLowerCase() };
    if (p.emoji) person.emoji = emoji(p.emoji);
    return person;
  });
  if (!plan.people.length) throw new PlanError('Der Plan braucht mindestens eine Person.');

  plan.tasks = list(raw.tasks, LIMITS.tasks, 'tasks').map((t) => {
    const task = {
      id: id(t?.id),
      short: text(t?.short, LIMITS.short, { required: true, field: 'Kurzname' }),
      name: text(t?.name, LIMITS.taskName) || text(t?.short, LIMITS.taskName),
      emoji: emoji(t?.emoji),
    };
    if (t.from) task.from = match(t.from, DATE_RE, 'tasks.from');
    if (t.until) task.until = match(t.until, DATE_RE, 'tasks.until');
    return task;
  });

  const b = raw.bath && typeof raw.bath === 'object' ? raw.bath : null;
  plan.bath = b
    ? {
        id: id(b.id ?? 'bad'),
        short: text(b.short, LIMITS.short) || 'Bad',
        name: text(b.name, LIMITS.taskName) || 'Bad putzen',
        emoji: emoji(b.emoji ?? '🛁'),
        days: Math.min(28, Math.max(1, Math.round(Number(b.days) || 7))),
        enabled: b.enabled !== false,
      }
    : { id: 'bad', short: 'Bad', name: 'Bad putzen', emoji: '🛁', days: 7, enabled: false };

  plan.start = match(raw.start, DATE_RE, 'start');
  plan.rotation = list(raw.rotation, LIMITS.people, 'rotation').map((x) => id(x, 'rotation'));
  plan.bathAnchor = raw.bathAnchor
    ? { month: match(raw.bathAnchor.month, MONTH_RE, 'bathAnchor.month'), person: id(raw.bathAnchor.person) }
    : { month: plan.start.slice(0, 7), person: plan.rotation[0] };

  plan.changes = list(raw.changes, 60, 'changes').map((c) => {
    const change = { from: match(c?.from, DATE_RE, 'changes.from'), rotation: list(c?.rotation, LIMITS.people, 'rotation').map((x) => id(x)) };
    if (c.bathAnchor) change.bathAnchor = { month: match(c.bathAnchor.month, MONTH_RE, 'bathAnchor.month'), person: id(c.bathAnchor.person) };
    return change;
  });

  const r = raw.reminders && typeof raw.reminders === 'object' ? raw.reminders : {};
  plan.reminders = { weekly: reminderList(r.weekly), bath: reminderList(r.bath) };

  plan.overrides = list(raw.overrides, 1000, 'overrides').map((o) => {
    const override = { date: match(o?.date, DATE_RE, 'overrides.date'), task: id(o?.task), person: o?.person === null ? null : id(o?.person) };
    const note = text(o?.note, LIMITS.note);
    if (note) override.note = note;
    return override;
  });

  plan.updatedAt = typeof raw.updatedAt === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(raw.updatedAt) ? raw.updatedAt : '';
  plan.updatedBy = typeof raw.updatedBy === 'string' && ID_RE.test(raw.updatedBy) ? raw.updatedBy : '';

  try {
    createSchedule(plan);
  } catch (err) {
    throw new PlanError(err.message);
  }
  return plan;
}

/** true, wenn sich der Plan bauen lässt. */
export function isValidPlan(raw) {
  try {
    sanitizePlan(raw);
    return true;
  } catch {
    return false;
  }
}

/** Eingebaute config.js + optional ein (neuerer) Plan → Plan für die App, inkl. siteUrl/apkUrl. */
export function withLocalKeys(plan, bundled) {
  const out = { ...plan };
  for (const key of LOCAL_KEYS) if (bundled[key] !== undefined) out[key] = bundled[key];
  return out;
}

/** Welcher Plan gilt? Der neuere – bei Gleichstand der eigene. */
export function newerPlan(a, b) {
  if (!a) return b;
  if (!b) return a;
  return (b.updatedAt ?? '') > (a.updatedAt ?? '') ? b : a;
}

export function stamp(plan, by = '', now = new Date()) {
  return { ...plan, updatedAt: now.toISOString(), updatedBy: by || '' };
}

// ------------------------------------------------------------ Hilfen

const iso = (day) => toISODate(day);
const monthKey = ({ y, m }) => `${y}-${String(m).padStart(2, '0')}`;

export function slugId(name, taken) {
  const base =
    String(name)
      .toLowerCase()
      .replace(/ä/g, 'ae')
      .replace(/ö/g, 'oe')
      .replace(/ü/g, 'ue')
      .replace(/ß/g, 'ss')
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 18) || 'x';
  const used = new Set(taken);
  if (!used.has(base) && base !== 'bad') return base;
  for (let i = 2; ; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`;
}

export function nextColor(plan) {
  const used = new Set(plan.people.map((p) => p.color.toLowerCase()));
  return PALETTE.find((c) => !used.has(c)) ?? PALETTE[plan.people.length % PALETTE.length];
}

/** Reihenfolge so gedreht, dass in der Woche ab `monday` Aufgabe 1 an Platz 1 geht usw. */
export function orderAt(schedule, monday) {
  const wk = schedule.week(monday);
  const n = wk.rotation.length;
  return wk.rotation.map((_, j) => wk.rotation[(((j + wk.index) % n) + n) % n]);
}

/** Erster Monat, dessen Bad-Zeitraum am oder nach `day` beginnt. */
export function firstBathMonth(schedule, day) {
  let { y, m } = toYMD(day);
  if (schedule.bath(y, m).from < day) ({ y, m } = m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 });
  return { y, m };
}

function sameOrder(a, b) {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

const overrideKey = (schedule, o) => {
  const day = parseISODate(o.date);
  if (schedule.bathTask && o.task === schedule.bathTask.id) return `bad:${monthKey(toYMD(day))}`;
  return `${o.task}:${mondayOf(day)}`;
};

function rebuild(plan) {
  return createSchedule(plan);
}

// ------------------------------------------------------------ Tausch & Vertretung

/**
 * Ziel eines Tauschs: { kind: 'task', monday, task } oder { kind: 'bath', y, m }.
 * Gibt { date, task } für die Override-Liste zurück.
 */
function targetRef(schedule, target) {
  if (target.kind === 'bath') return { date: iso(schedule.bath(target.y, target.m).from), task: schedule.bathTask.id };
  return { date: iso(target.monday), task: target.task };
}

export function assignmentOf(schedule, target) {
  if (target.kind === 'bath') return schedule.bath(target.y, target.m);
  const wk = schedule.week(target.monday);
  return wk.assignments.find((a) => a.task.id === target.task) ?? null;
}

/** Setzt (oder entfernt) einen Eintrag. person: id, null = entfällt, undefined = zurücksetzen. */
export function setOverride(plan, target, person, note = '') {
  const schedule = rebuild(plan);
  const ref = targetRef(schedule, target);
  const key = overrideKey(schedule, ref);
  const overrides = plan.overrides.filter((o) => overrideKey(schedule, o) !== key);
  const current = assignmentOf(schedule, target);
  if (!current) throw new Error('Diese Aufgabe gibt es in der Woche nicht.');
  const isRegular = person !== null && person === current.regular.id;
  if (person !== undefined && !(isRegular && !note)) {
    overrides.push({ ...ref, person, ...(note ? { note } : {}) });
  }
  overrides.sort((a, b) => a.date.localeCompare(b.date) || a.task.localeCompare(b.task));
  return { ...plan, overrides };
}

/**
 * Vertretung oder Tausch.
 * - person übernimmt `target` (statt der eingeteilten Person A)
 * - mit `back`: A übernimmt dafür `back` (eine Aufgabe von `person`)
 */
export function applySwap(plan, { target, person, note = '', back = null }) {
  const schedule = rebuild(plan);
  const current = assignmentOf(schedule, target);
  if (!current) throw new Error('Diese Aufgabe gibt es in der Woche nicht.');
  const a = current.person;
  const b = person === null ? null : schedule.person(person);
  let next = plan;
  if (back && b && !a.none) {
    next = setOverride(next, target, b.id, note || `Tausch mit ${a.name}`);
    next = setOverride(next, back, a.id, `Tausch mit ${b.name}`);
  } else {
    const auto = person === null ? '' : a.none ? '' : `für ${a.name}`;
    next = setOverride(next, target, person, note || auto);
  }
  return next;
}

export function clearOverride(plan, target) {
  return setOverride(plan, target, undefined);
}

// ------------------------------------------------------------ Reihenfolge, Personen, Aufgaben

/**
 * Neue Reihenfolge ab dem Montag `from` (Woche davor bleibt, wie sie war).
 * `order[i]` macht in der ersten Woche Aufgabe i. `bathPerson` (optional)
 * macht das erste Bad danach.
 */
export function setOrderFrom(plan, { from, order, bathPerson = null }) {
  const schedule = rebuild(plan);
  const monday = mondayOf(from);
  const bathMonth = firstBathMonth(schedule, monday);

  if (monday <= schedule.startDay) {
    // vor dem Start: einfach den Start-Plan ändern
    const first = firstBathMonth(schedule, schedule.startDay);
    const bathAnchor =
      bathPerson && order.includes(bathPerson)
        ? { month: monthKey(first), person: bathPerson }
        : order.includes(plan.bathAnchor.person)
          ? plan.bathAnchor
          : { month: monthKey(first), person: order[0] };
    return {
      ...plan,
      rotation: [...order],
      bathAnchor,
      changes: plan.changes.filter((c) => parseISODate(c.from) > schedule.startDay),
    };
  }

  const changes = plan.changes.filter((c) => c.from !== iso(monday));
  const without = { ...plan, changes };
  const before = rebuild(without);
  const bathSame = !bathPerson || before.bath(bathMonth.y, bathMonth.m).regular.id === bathPerson;
  if (sameOrder(orderAt(before, monday), order) && bathSame) return without; // nichts geändert
  const change = { from: iso(monday), rotation: [...order] };
  if (bathPerson && order.includes(bathPerson)) change.bathAnchor = { month: monthKey(bathMonth), person: bathPerson };
  changes.push(change);
  changes.sort((a, b) => a.from.localeCompare(b.from));
  return { ...plan, changes };
}

export function removeChange(plan, from) {
  return { ...plan, changes: plan.changes.filter((c) => c.from !== from) };
}

export function addPerson(plan, { name, color, emoji: em = '', from }) {
  const schedule = rebuild(plan);
  const personId = slugId(name, plan.people.map((p) => p.id));
  const person = { id: personId, name: text(name, LIMITS.name, { required: true, field: 'Name' }), color: color || nextColor(plan) };
  if (em) person.emoji = emoji(em);
  const next = { ...plan, people: [...plan.people, person] };
  const monday = Math.max(mondayOf(from), schedule.startDay);
  return { plan: setOrderFrom(next, { from: monday, order: [...orderAt(schedule, monday), personId] }), id: personId };
}

const isReferenced = (plan, personId) =>
  plan.rotation.includes(personId) ||
  plan.bathAnchor.person === personId ||
  plan.changes.some((c) => c.rotation.includes(personId) || c.bathAnchor?.person === personId) ||
  plan.overrides.some((o) => o.person === personId);

/** Person zieht aus: ab `from` nicht mehr in der Reihenfolge. */
export function removePerson(plan, { id: personId, from }) {
  const schedule = rebuild(plan);
  const monday = Math.max(mondayOf(from), schedule.startDay);
  const order = orderAt(schedule, monday).filter((x) => x !== personId);
  if (!order.length) throw new Error('Mindestens eine Person muss im Plan bleiben.');
  // Spätere Änderungen ohne die Person; künftige Tausche mit ihr fallen weg.
  const later = (c) => parseISODate(c.from) > monday;
  const changes = [];
  for (const c of plan.changes) {
    if (!later(c)) {
      changes.push(c);
      continue;
    }
    const rest = { from: c.from, rotation: c.rotation.filter((x) => x !== personId) };
    if (c.bathAnchor && c.bathAnchor.person !== personId) rest.bathAnchor = c.bathAnchor;
    if (rest.rotation.length) changes.push(rest);
  }
  let next = {
    ...plan,
    changes,
    overrides: plan.overrides.filter((o) => !(o.person === personId && parseISODate(o.date) >= monday)),
  };
  next = setOrderFrom(next, { from: monday, order });
  if (!isReferenced(next, personId)) next = { ...next, people: next.people.filter((p) => p.id !== personId) };
  return next;
}

export function updatePerson(plan, personId, fields) {
  return {
    ...plan,
    people: plan.people.map((p) => {
      if (p.id !== personId) return p;
      const out = { ...p };
      if (fields.name !== undefined) out.name = text(fields.name, LIMITS.name) || p.name;
      if (fields.color !== undefined && COLOR_RE.test(fields.color)) out.color = fields.color.toLowerCase();
      if (fields.emoji !== undefined) {
        const e = firstGrapheme(fields.emoji);
        if (e) out.emoji = e;
        else delete out.emoji;
      }
      return out;
    }),
  };
}

export function addTask(plan, { short, name = '', emoji: em = '', from }) {
  const schedule = rebuild(plan);
  const taskId = slugId(short, [...plan.tasks.map((t) => t.id), plan.bath?.id].filter(Boolean));
  const task = {
    id: taskId,
    short: text(short, LIMITS.short, { required: true, field: 'Kurzname' }),
    name: text(name, LIMITS.taskName) || text(short, LIMITS.taskName),
    emoji: emoji(em || '✨'),
  };
  const monday = mondayOf(from);
  if (monday > schedule.startDay) task.from = iso(monday);
  return { plan: { ...plan, tasks: [...plan.tasks, task] }, id: taskId };
}

/** Aufgabe fällt ab `from` weg. War sie nie aktiv, verschwindet sie ganz. */
export function removeTask(plan, { id: taskId, from }) {
  const schedule = rebuild(plan);
  const task = plan.tasks.find((t) => t.id === taskId);
  if (!task) return plan;
  const monday = Math.max(mondayOf(from), schedule.startDay);
  const taskFrom = task.from ? parseISODate(task.from) : schedule.startDay;
  const overrides = plan.overrides.filter((o) => !(o.task === taskId && parseISODate(o.date) >= monday));
  if (taskFrom >= monday) {
    return { ...plan, tasks: plan.tasks.filter((t) => t.id !== taskId), overrides: overrides.filter((o) => o.task !== taskId) };
  }
  return { ...plan, tasks: plan.tasks.map((t) => (t.id === taskId ? { ...t, until: iso(monday) } : t)), overrides };
}

export function updateTask(plan, taskId, fields) {
  const fix = (t) => {
    const out = { ...t };
    if (fields.short !== undefined) out.short = text(fields.short, LIMITS.short) || t.short;
    if (fields.name !== undefined) out.name = text(fields.name, LIMITS.taskName) || out.short;
    if (fields.emoji !== undefined) out.emoji = emoji(fields.emoji);
    return out;
  };
  if (plan.bath && taskId === plan.bath.id) {
    const bath = fix(plan.bath);
    if (fields.days !== undefined) bath.days = Math.min(28, Math.max(1, Math.round(Number(fields.days) || plan.bath.days)));
    if (fields.enabled !== undefined) bath.enabled = Boolean(fields.enabled);
    return { ...plan, bath };
  }
  return { ...plan, tasks: plan.tasks.map((t) => (t.id === taskId ? fix(t) : t)) };
}

export function updateMeta(plan, { title, notice }) {
  const out = { ...plan };
  if (title !== undefined) out.title = text(title, LIMITS.title) || DEFAULT_TITLE;
  if (notice !== undefined) {
    out.notice = notice ? { title: text(notice.title, LIMITS.noticeTitle), text: text(notice.text, LIMITS.noticeText) } : null;
    if (out.notice && !out.notice.title && !out.notice.text) out.notice = null;
  }
  return out;
}

// ------------------------------------------------------------ Teilen per Link

const toBase64Url = (bytes) => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromBase64Url = (str) => {
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

const MAX_PLAN_BYTES = 256 * 1024;

async function pipe(bytes, stream) {
  // Stück für Stück lesen und abbrechen, wenn ein Link absurd groß entpackt (Zip-Bombe)
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_PLAN_BYTES) {
      await reader.cancel();
      throw new PlanError('Der Link ist zu groß.');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/** Nur die Teile, die geteilt werden. */
export function sharedPart(plan) {
  const out = clone(plan);
  for (const key of LOCAL_KEYS) delete out[key];
  return out;
}

/** Plan → kurzer Text für einen Link. "1…" = komprimiert, "0…" = unkomprimiert. */
export async function encodePlan(plan) {
  const bytes = new TextEncoder().encode(JSON.stringify(sharedPart(plan)));
  if (typeof CompressionStream === 'function') {
    try {
      return `1${toBase64Url(await pipe(bytes, new CompressionStream('deflate-raw')))}`;
    } catch {
      /* unten unkomprimiert */
    }
  }
  return `0${toBase64Url(bytes)}`;
}

/** Text aus einem Link → geprüfter Plan (wirft bei Unsinn). */
export async function decodePlan(payload) {
  const kind = payload[0];
  const body = payload.slice(1);
  if (!/^[A-Za-z0-9_-]+$/.test(body) || body.length > 20000) throw new PlanError('Der Link ist kaputt.');
  let bytes;
  try {
    bytes = fromBase64Url(body);
    if (kind === '1') {
      if (typeof DecompressionStream !== 'function') throw new PlanError('Dieses Gerät kann den Link nicht lesen.');
      bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
    } else if (kind !== '0') {
      throw new PlanError('Unbekanntes Link-Format.');
    }
  } catch (err) {
    throw err instanceof PlanError ? err : new PlanError('Der Link ist kaputt oder unvollständig.');
  }
  let raw;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new PlanError('Der Link ist kaputt oder unvollständig.');
  }
  return sanitizePlan(raw);
}

/** Findet den Plan-Teil in einem Link oder eingefügten Text. */
export function extractPayload(input) {
  const m = /(?:[#?&]plan=|wgputzplan:\/\/plan\?d=)([01][A-Za-z0-9_-]+)/.exec(String(input ?? ''));
  return m ? m[1] : null;
}

export function planLink(siteUrl, payload) {
  return `${siteUrl.split('#')[0]}#plan=${payload}`;
}

/** Link, der direkt die Android-App öffnet (aus dem Browser heraus). */
export function appIntentLink(payload, appId, fallbackUrl) {
  return `intent://plan?d=${payload}#Intent;scheme=wgputzplan;package=${appId};S.browser_fallback_url=${encodeURIComponent(fallbackUrl)};end`;
}

// ------------------------------------------------------------ Was hat sich geändert?

function overrideText(schedule, o) {
  const day = parseISODate(o.date);
  const who = o.person === null ? 'entfällt' : (schedule.person(o.person)?.name ?? o.person);
  if (schedule.bathTask && o.task === schedule.bathTask.id) {
    const { y, m } = toYMD(day);
    return `${schedule.bathTask.emoji} Bad ${MONTHS[m - 1]} ${y}: ${who}`;
  }
  const wk = schedule.week(day);
  const task = schedule.tasks.find((t) => t.id === o.task);
  return `${task?.emoji ?? ''} ${task?.short ?? o.task} KW ${wk.kw.week} (${formatRange(wk.monday, wk.sunday)}): ${who}`.trim();
}

const kwOf = (schedule, date) => {
  const { kw } = schedule.week(parseISODate(date));
  return `KW ${kw.week}/${String(kw.year).slice(2)}`;
};

/** Liste verständlicher Änderungen von Plan a zu Plan b (für die Vorschau beim Import). */
export function diffPlans(a, b) {
  const out = [];
  const sa = createSchedule(a);
  const sb = createSchedule(b);
  const name = (s, pid) => s.person(pid)?.name ?? pid;

  if (a.title !== b.title) out.push(`Titel: „${b.title}“`);
  if (JSON.stringify(a.notice) !== JSON.stringify(b.notice)) out.push(b.notice ? `Hinweis-Box: „${b.notice.title || b.notice.text}“` : 'Hinweis-Box ausgeblendet');

  const pa = new Map(a.people.map((p) => [p.id, p]));
  const pb = new Map(b.people.map((p) => [p.id, p]));
  for (const p of b.people) {
    const old = pa.get(p.id);
    if (!old) out.push(`Neu in der WG: ${p.name}`);
    else {
      if (old.name !== p.name) out.push(`${old.name} heißt jetzt ${p.name}`);
      if (old.color !== p.color || (old.emoji ?? '') !== (p.emoji ?? '')) out.push(`${p.name}: neue Farbe/Emoji`);
    }
  }
  for (const p of a.people) if (!pb.has(p.id)) out.push(`${p.name} ist nicht mehr im Plan`);

  const ta = new Map(a.tasks.map((t) => [t.id, t]));
  const tb = new Map(b.tasks.map((t) => [t.id, t]));
  for (const t of b.tasks) {
    const old = ta.get(t.id);
    if (!old) out.push(`Neue Aufgabe: ${t.emoji} ${t.name}${t.from ? ` ab ${kwOf(sb, t.from)}` : ''}`);
    else {
      if (old.short !== t.short || old.name !== t.name || old.emoji !== t.emoji) out.push(`Aufgabe umbenannt: ${t.emoji} ${t.short} – ${t.name}`);
      if (old.until !== t.until && t.until) out.push(`${t.emoji} ${t.short} fällt ab ${kwOf(sb, t.until)} weg`);
    }
  }
  for (const t of a.tasks) if (!tb.has(t.id)) out.push(`Aufgabe gelöscht: ${t.emoji} ${t.short}`);

  if (JSON.stringify(a.bath) !== JSON.stringify(b.bath)) {
    if (a.bath.enabled !== b.bath.enabled) out.push(b.bath.enabled ? `${b.bath.emoji} ${b.bath.short} ist wieder im Plan` : `${a.bath.emoji} ${a.bath.short} ist aus dem Plan`);
    else out.push(`${b.bath.emoji} ${b.bath.short}: ${b.bath.name}, letzte ${b.bath.days} Tage im Monat`);
  }

  if (a.start !== b.start || !sameOrder(a.rotation, b.rotation) || JSON.stringify(a.bathAnchor) !== JSON.stringify(b.bathAnchor)) {
    out.push(`Reihenfolge ab Start: ${b.rotation.map((x) => name(sb, x)).join(' → ')}`);
  }
  const ca = new Map(a.changes.map((c) => [c.from, JSON.stringify(c)]));
  const cb = new Map(b.changes.map((c) => [c.from, JSON.stringify(c)]));
  for (const c of b.changes) {
    if (ca.get(c.from) !== cb.get(c.from)) out.push(`Neue Reihenfolge ab ${kwOf(sb, c.from)}: ${c.rotation.map((x) => name(sb, x)).join(' → ')}`);
  }
  for (const c of a.changes) if (!cb.has(c.from)) out.push(`Reihenfolge ab ${kwOf(sa, c.from)} zurückgenommen`);

  const oa = new Map(a.overrides.map((o) => [overrideKey(sa, o), o]));
  const ob = new Map(b.overrides.map((o) => [overrideKey(sb, o), o]));
  for (const [key, o] of ob) {
    const old = oa.get(key);
    if (!old || old.person !== o.person || (old.note ?? '') !== (o.note ?? '')) out.push(`Tausch: ${overrideText(sb, o)}${o.note ? ` (${o.note})` : ''}`);
  }
  for (const [key, o] of oa) if (!ob.has(key)) out.push(`Tausch aufgehoben: ${overrideText(sa, { ...o, person: null }).replace(/: entfällt$/, '')}`);

  if (JSON.stringify(a.reminders) !== JSON.stringify(b.reminders)) out.push('Standard-Erinnerungszeiten geändert');
  return out;
}

// ------------------------------------------------------------ Export für GitHub

/** Inhalt für js/config.js – damit auch Webseite und Kalender-Abos den Plan bekommen. */
export function toConfigModule(plan, bundled) {
  const data = withLocalKeys(sharedPart(plan), bundled);
  return `// Zentrale Einstellungen des WG-Putzplans.
// Exportiert aus der App am ${new Date().toLocaleDateString('de-DE')} – am einfachsten in der App unter
// „Anpassen“ bearbeiten und hier wieder einfügen. \`updatedAt\` entscheidet, welcher Stand gilt:
// Wer hier von Hand etwas ändert, setzt updatedAt auf jetzt (z. B. ${new Date().toISOString()}).

export const CONFIG = ${JSON.stringify(data, null, 2)};
`;
}
