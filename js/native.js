// Brücke zur Android-App (Capacitor). Im Browser macht dieses Modul nichts.
//
// In der App plant es echte Handy-Benachrichtigungen für die eigenen Aufgaben
// (ein Jahr im Voraus, bei jedem App-Start neu) und holt die aktuelle
// config.js von der Webseite, damit ein Tausch ohne App-Update ankommt.

import { localToday, toYMD } from './dates.js';
import { formatRange } from './format.js';

const CHANNEL_ID = 'putzplan';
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

/**
 * Alle Benachrichtigungen einer Person ab `now` für die nächsten `weeks` Wochen.
 * Zeiten und Texte kommen aus config.reminders – genau wie beim Kalender-Export.
 */
export function buildReminders(schedule, personId, { now = new Date(), weeks = 52 } = {}) {
  const { config } = schedule;
  const person = schedule.person(personId);
  if (!person) return [];

  const result = [];
  // +1: die laufende Woche zählt mit, damit am Wochenende keine Woche fehlt
  for (const item of schedule.upcomingFor(personId, localToday(now), weeks + 1)) {
    const isBath = item.kind === 'bath';
    const reminders = (isBath ? config.reminders?.bath : config.reminders?.weekly) ?? [];
    const kindIndex = isBath ? 9 : config.tasks.findIndex((t) => t.id === item.task.id);
    const label = `${item.task.emoji} ${item.task.name}`;
    const range = formatRange(item.from, item.to);
    const context = isBath
      ? `Bad · ${range} (letzte ${config.bath.days} Tage im Monat)`
      : `KW ${item.week.kw.week} · ${range}`;

    reminders.forEach((reminder, i) => {
      const [hh, mm] = reminder.time.split(':').map(Number);
      const { y, m, d } = toYMD(item.from + (reminder.day ?? 0));
      const at = new Date(y, m - 1, d, hh, mm);
      if (at <= now) return;
      result.push({
        // eindeutig und 32-Bit: Tag · 100 + Aufgabe · 10 + Erinnerung
        id: (item.from + (reminder.day ?? 0)) * 100 + kindIndex * 10 + i,
        title: fill(reminder.text ?? label, { task: label, name: person.name, range }),
        body: item.override?.note ? `${context} · ${item.override.note}` : context,
        schedule: { at: at.toISOString(), allowWhileIdle: true },
        channelId: CHANNEL_ID,
        smallIcon: 'ic_stat_putzplan',
        iconColor: '#FF5FA2',
        autoCancel: true,
        isExactNotification: false,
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
export async function syncReminders(schedule, personId, { ask = false } = {}) {
  await cancelPending();
  if (!personId) return { status: 'no-person' };
  if (!remindersWanted()) return { status: 'off' };
  const allowed = await permission({ ask });
  if (allowed !== 'granted') return { status: allowed === 'denied' ? 'no-permission' : 'ask' };

  await ensureChannel();
  const list = buildReminders(schedule, personId);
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

/** Zurück = vorherige Ansicht; auf der Startansicht wandert die App in den Hintergrund. */
export function handleBackButton() {
  bridge().nativeCallback('App', 'addListener', { eventName: 'backButton' }, (data) => {
    if (data?.canGoBack) window.history.back();
    else bridge().nativePromise('App', 'minimizeApp').catch(() => {});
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
