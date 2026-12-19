// Was nur auf diesem Gerät gespeichert wird (localStorage).

const PREFIX = 'wg-putzplan:';

function read(key, fallback = null) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    if (value === null || value === undefined) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* privater Modus – dann eben nur bis zum Neuladen */
  }
}

// Wer bin ich? (früher als reiner Text gespeichert)
export function loadMe() {
  try {
    const raw = localStorage.getItem(`${PREFIX}me`);
    if (!raw) return null;
    return raw.startsWith('"') ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
}
export function saveMe(id) {
  try {
    if (id) localStorage.setItem(`${PREFIX}me`, id);
    else localStorage.removeItem(`${PREFIX}me`);
  } catch {
    /* egal */
  }
}

// Eigener Plan-Stand (nach Änderung oder Import) und der zuletzt geteilte/empfangene Stand
export const loadLocalPlan = () => read('plan');
export const saveLocalPlan = (plan) => write('plan', plan);
export const loadBaseline = () => read('baseline');
export const saveBaseline = (plan) => write('baseline', plan);

// Persönliche Einstellungen
const PREF_DEFAULTS = { startView: 'heute', reminders: null };
export function loadPrefs() {
  const prefs = read('prefs', {});
  return { ...PREF_DEFAULTS, ...(prefs && typeof prefs === 'object' ? prefs : {}) };
}
export function savePrefs(prefs) {
  write('prefs', prefs);
}

// Erledigt-Haken: { "2026-12-21:muell": Zeitpunkt }
export function loadDone() {
  const done = read('done', {});
  return done && typeof done === 'object' ? done : {};
}
export function saveDone(done) {
  // alles älter als 120 Tage wegwerfen
  const cutoff = new Date(Date.now() - 120 * 86_400_000).toISOString().slice(0, 10);
  const kept = Object.fromEntries(Object.entries(done).filter(([key]) => key.slice(0, 10) >= cutoff));
  write('done', kept);
  return kept;
}
