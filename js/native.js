// Brücke zur Android-App (Capacitor). Im Browser macht dieses Modul nichts.
//
// In der App plant es echte Handy-Benachrichtigungen für die eigenen Aufgaben
// (ein Jahr im Voraus, bei jedem App-Start neu), nimmt Plan-Links entgegen und
// holt die aktuelle config.js von der Webseite.

import { localToday, toISODate, toYMD } from './dates.js';
import { formatRange } from './format.js';

const CHANNEL_ID = 'putzplan';
const ACTION_TYPE = 'putzplan-aufgabe';
const NOTIFY_KEY = 'wg-putzplan:notify';
const CONFIG_KEY = 'wg-putzplan:remote-config';
const TEST_ID = 1;

const bridge = () => globalThis.Capacitor;

export function isNativeApp() {
  const cap = bridge();
  return Boolean(cap?.isNativePlatform?.() && typeof cap.nativePromise === 'function');
}

const notifications = (method, options = {}) => bridge().nativePromise('LocalNotifications', method, options);

// ------------------------------------------------------------ Einstellungen

export function remindersWanted() {
  try {
    return localStorage.getItem(NOTIFY_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setRemindersWanted(on) {
  try {
    localStorage.setItem(NOTIFY_KEY, on ? 'on' : 'off');
  } catch {
    /* egal */
  }
}

// ------------------------------------------------------------ Erinnerungen berechnen (rein, testbar)

const fill = (template, values) => template.replace(/\{(\w+)\}/g, (all, key) => values[key] ?? all);

/** Standardtext für eine Erinnerung ohne eigenen Text. */
export function reminderText(kind, day, lastDay) {
  if (kind === 'bath') {
    if (day < 0) return 'Morgen bist du dran: {task} ({range})';
    if (day === 0) return 'Ab heute bist du dran: {task} ({range})';
    if (day >= lastDay) return 'Letzter Tag: {task} – schon erledigt?';
    return 'Denk dran: {task} ({range})';
  }
  if (day < 0) return 'Ab morgen bist du dran: {task}';
  if (day === 0) return 'Neue Woche – du bist dran: {task}';
  return 'Denk dran: {task} – schon erledigt?';
}

/** Schlüssel für „erledigt“: Beginn des Zeitraums + Aufgabe. */
export const doneKey = (from, taskId) => `${toISODate(from)}:${taskId}`;

/**
 * Alle Benachrichtigungen einer Person ab `now` für die nächsten `weeks` Wochen.
 * Zeiten kommen aus `reminders` (eigene Einstellung) oder config.reminders.
 * Was in `done` steht, ist erledigt und meldet sich nicht mehr.
 */
export function buildReminders(schedule, personId, { now = new Date(), weeks = 52, reminders = null, done = null } = {}) {
  const { config } = schedule;
  const person = schedule.person(personId);
  if (!person) return [];
  const times = reminders ?? config.reminders ?? {};
  const lastDay = (schedule.bathTask?.days ?? 7) - 1;

  const result = [];
  // +1: die laufende Woche zählt mit, damit am Wochenende keine Woche fehlt
  for (const item of schedule.upcomingFor(personId, localToday(now), weeks + 1)) {
    if (done?.has(doneKey(item.from, item.task.id))) continue;
    const isBath = item.kind === 'bath';
    const list = (isBath ? times.bath : times.weekly) ?? [];
    const kindCode = isBath ? 990 : config.tasks.findIndex((t) => t.id === item.task.id) * 10;
    const label = `${item.task.emoji} ${item.task.name}`;
    const range = formatRange(item.from, item.to);
    const context = isBath
      ? `${item.task.short} · ${range} (letzte ${schedule.bathTask.days} Tage im Monat)`
      : `KW ${item.week.kw.week} · ${range}`;

    list.slice(0, 9).forEach((reminder, i) => {
      const day = reminder.day ?? 0;
      if (isBath && day > lastDay) return;
      const [hh, mm] = reminder.time.split(':').map(Number);
      const { y, m, d } = toYMD(item.from + day);
      const at = new Date(y, m - 1, d, hh, mm);
      if (at <= now) return;
      result.push({
        // eindeutig und 32-Bit: Tag · 1000 + Aufgabe · 10 + Erinnerung (Bad: 990)
        id: (item.from + day) * 1000 + kindCode + i,
        title: fill(reminder.text ?? reminderText(item.kind, day, lastDay), { task: label, name: person.name, range }),
        body: item.override?.note ? `${context} · ${item.override.note}` : context,
        schedule: { at: at.toISOString(), allowWhileIdle: true },
        channelId: CHANNEL_ID,
        smallIcon: 'ic_stat_putzplan',
        iconColor: '#FF5FA2',
        autoCancel: true,
        isExactNotification: false,
        actionTypeId: ACTION_TYPE,
        extra: { done: doneKey(item.from, item.task.id), label },
      });
    });
  }
  return result.sort((a, b) => a.schedule.at.localeCompare(b.schedule.at));
}

// ------------------------------------------------------------ Android-Benachrichtigungen

/** 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale' */
export async function permission({ ask = false } = {}) {
  let { display } = await notifications('checkPermissions');
  if (ask && display !== 'granted' && display !== 'denied') {
    ({ display } = await notifications('requestPermissions'));
  }
  return display;
}

async function ensureChannel() {
  await notifications('createChannel', {
    id: CHANNEL_ID,
    name: 'Putzplan-Erinnerungen',
    description: 'Erinnert dich an deine Aufgaben im WG-Putzplan',
    importance: 4,
    visibility: 1,
    vibration: true,
  });
}

async function cancelPending() {
  const { notifications: pending = [] } = await notifications('getPending');
  if (pending.length) await notifications('cancel', { notifications: pending.map((n) => ({ id: n.id })) });
}

/**
 * Plant alle Erinnerungen neu. Ergebnis:
 * { status: 'on', count, next }
 * { status: 'off' }            – selbst ausgeschaltet
 * { status: 'ask' }            – Erlaubnis noch nicht erteilt (noch nicht gefragt)
 * { status: 'no-permission' }  – Benachrichtigungen in Android blockiert
 * { status: 'no-person' }      – noch kein Name gewählt
 */
export async function syncReminders(schedule, personId, { ask = false, reminders = null, done = null } = {}) {
  await cancelPending();
  if (!personId) return { status: 'no-person' };
  if (!remindersWanted()) return { status: 'off' };
  const allowed = await permission({ ask });
  if (allowed !== 'granted') return { status: allowed === 'denied' ? 'no-permission' : 'ask' };

  await ensureChannel();
  await notifications('registerActionTypes', { types: [{ id: ACTION_TYPE, actions: [{ id: 'done', title: '✅ Erledigt' }] }] }).catch(() => {});
  const list = buildReminders(schedule, personId, { reminders, done });
  if (list.length) await notifications('schedule', { notifications: list });
  return { status: 'on', count: list.length, next: list[0] ?? null };
}

export async function sendTestNotification() {
  if ((await permission({ ask: true })) !== 'granted') return false;
  await ensureChannel();
  await notifications('schedule', {
    notifications: [{
      id: TEST_ID,
      title: '🧽 So sehen deine Erinnerungen aus',
      body: 'Montags kommt hier deine Aufgabe für die Woche – und rechtzeitig der Baddienst.',
      schedule: { at: new Date(Date.now() + 3000).toISOString(), allowWhileIdle: true },
      channelId: CHANNEL_ID,
      smallIcon: 'ic_stat_putzplan',
      iconColor: '#FF5FA2',
      autoCancel: true,
      isExactNotification: false,
    }],
  });
  return true;
}

// ------------------------------------------------------------ Zurück-Taste

/**
 * Zurück = erst offenen Dialog schließen (`closeOverlay` gibt true zurück),
 * dann vorherige Ansicht; auf der Startansicht wandert die App in den Hintergrund.
 */
export function handleBackButton(closeOverlay = () => false) {
  bridge().nativeCallback('App', 'addListener', { eventName: 'backButton' }, (data) => {
    if (closeOverlay()) return;
    if (data?.canGoBack) window.history.back();
    else bridge().nativePromise('App', 'minimizeApp').catch(() => {});
  });
}

// ------------------------------------------------------------ Plan-Links (wgputzplan://plan?d=… oder https://…#plan=…)

/** Ruft `handler(url)` auf, wenn die App über einen Link geöffnet wird – auch beim Kaltstart. */
export function handleAppLinks(handler) {
  // Beim Kaltstart kommt derselbe Link über beide Wege – nur einmal melden.
  let last = '';
  let lastAt = 0;
  const once = (url) => {
    if (!url || (url === last && Date.now() - lastAt < 10_000)) return;
    last = url;
    lastAt = Date.now();
    handler(url);
  };
  bridge().nativeCallback('App', 'addListener', { eventName: 'appUrlOpen' }, (data) => once(data?.url));
  bridge()
    .nativePromise('App', 'getLaunchUrl')
    .then((data) => once(data?.url))
    .catch(() => {});
}

/** Tipp auf eine Erinnerung oder ihren „Erledigt“-Knopf: handler(actionId, extra). */
export function handleNotificationActions(handler) {
  bridge().nativeCallback('LocalNotifications', 'addListener', { eventName: 'localNotificationActionPerformed' }, (data) => {
    handler(data?.actionId ?? 'tap', data?.notification?.extra ?? null);
  });
}

// ------------------------------------------------------------ Aktuelle config.js von der Webseite

async function importConfig(text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
  try {
    const module = await import(url);
    return module.CONFIG ?? null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Zuletzt geladene Online-Konfiguration (offline verfügbar) oder null. */
export async function cachedConfig() {
  try {
    const text = localStorage.getItem(CONFIG_KEY);
    return text ? await importConfig(text) : null;
  } catch {
    return null;
  }
}

/**
 * Lädt config.js von der Webseite. Gibt die neue Konfiguration zurück, wenn sie
 * sich geändert hat und `validate` sie akzeptiert – sonst null.
 */
export async function fetchConfig(siteUrl, validate) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(new URL('js/config.js', siteUrl), { cache: 'no-store', signal: controller.signal });
    if (!res.ok) return null;
    const text = await res.text();
    let previous = null;
    try {
      previous = localStorage.getItem(CONFIG_KEY);
    } catch {
      /* egal */
    }
    if (text === previous) return null;
    const config = await importConfig(text);
    if (!config || !validate(config)) return null;
    localStorage.setItem(CONFIG_KEY, text);
    return config;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
