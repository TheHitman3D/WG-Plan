// Die eigentliche Putzplan-Logik: Wer ist wann womit dran?
//
// Grundregel: Aufgabe i geht in Woche w an rotation[(i + w) mod n].
// `changes` startet ab einem Montag eine neue Reihenfolge (z. B. wenn jemand
// einzieht), ohne die Wochen davor zu verändern. Aufgaben können mit
// `from`/`until` erst ab bzw. nur bis zu einer Woche gelten.

import {
  daysInMonth,
  fromYMD,
  isoWeek,
  mod,
  mondayOf,
  parseISODate,
  parseISOMonth,
  toYMD,
  weekday,
} from './dates.js';

/** Platzhalter, wenn eine Aufgabe in einer Woche entfällt. */
export const NOBODY = Object.freeze({ id: '-', name: 'Entfällt', color: '#3a3258', none: true });

const monthIndexOf = ({ y, m }) => y * 12 + (m - 1);

export function createSchedule(config) {
  const people = new Map(config.people.map((p) => [p.id, p]));
  if (people.size !== config.people.length) throw new Error('Jede Person braucht eine eigene id.');
  if (people.has(NOBODY.id)) throw new Error(`"${NOBODY.id}" ist als id reserviert.`);

  const requirePerson = (id, where) => {
    if (!people.has(id)) throw new Error(`Unbekannte Person "${id}" in ${where}`);
  };

  // ------------------------------------------------------------ Aufgaben
  const taskList = config.tasks.map((task) => ({
    task,
    from: task.from ? mondayOf(parseISODate(task.from)) : -Infinity,
    until: task.until ? mondayOf(parseISODate(task.until)) : Infinity,
  }));
  const taskIds = new Set(config.tasks.map((t) => t.id));
  if (taskIds.size !== config.tasks.length) throw new Error('Jede Aufgabe braucht eine eigene id.');

  const tasksCache = new Map();
  /** Aufgaben, die in der Woche ab `monday` gelten (in fester Reihenfolge). */
  function tasksAt(monday) {
    if (!tasksCache.has(monday)) {
      tasksCache.set(monday, taskList.filter((t) => monday >= t.from && monday < t.until).map((t) => t.task));
    }
    return tasksCache.get(monday);
  }

  const bathTask = config.bath ?? null;
  const bathEnabled = Boolean(bathTask) && bathTask.enabled !== false;
  if (bathEnabled && !(bathTask.days >= 1 && bathTask.days <= 28)) throw new Error('bath.days muss zwischen 1 und 28 liegen.');
  if (bathTask && taskIds.has(bathTask.id)) throw new Error(`Die id "${bathTask.id}" ist schon für das Bad vergeben.`);

  const startDay = parseISODate(config.start);
  if (weekday(startDay) !== 0) throw new Error(`start (${config.start}) muss ein Montag sein.`);

  // ------------------------------------------------------------ Phasen (Start + Änderungen)
  const checkRotation = (rotation, where) => {
    if (!Array.isArray(rotation) || rotation.length === 0) throw new Error(`${where}: Die Reihenfolge braucht mindestens eine Person.`);
    rotation.forEach((id) => requirePerson(id, where));
    if (new Set(rotation).size !== rotation.length) throw new Error(`${where}: Eine Person steht doppelt in der Reihenfolge.`);
  };

  const bathPeriod = (y, m) => {
    const to = fromYMD(y, m, daysInMonth(y, m));
    return { from: to - ((bathTask?.days ?? 7) - 1), to };
  };

  const phases = [];
  const phaseAt = (day) => {
    let found = phases[0];
    for (const p of phases) if (p.from <= day) found = p;
    return found;
  };
  const bathPersonIn = (phase, monthIndex) =>
    phase.rotation[mod(phase.anchorPos + monthIndex - phase.anchorMonth, phase.rotation.length)];

  checkRotation(config.rotation, 'rotation');
  const anchor = config.bathAnchor ?? { month: config.start.slice(0, 7), person: config.rotation[0] };
  requirePerson(anchor.person, 'bathAnchor');
  if (!config.rotation.includes(anchor.person)) throw new Error('bathAnchor.person muss in der Rotation stehen.');
  phases.push({
    from: startDay,
    rotation: config.rotation,
    anchorMonth: monthIndexOf(parseISOMonth(anchor.month)),
    anchorPos: config.rotation.indexOf(anchor.person),
    change: null,
  });

  const changes = [...(config.changes ?? [])].sort((a, b) => a.from.localeCompare(b.from));
  for (const change of changes) {
    const from = parseISODate(change.from);
    const where = `changes (${change.from})`;
    if (weekday(from) !== 0) throw new Error(`${where}: muss ein Montag sein.`);
    if (from < startDay) throw new Error(`${where}: liegt vor dem Start des Plans.`);
    checkRotation(change.rotation, where);

    // Bad: erster Monat, dessen Bad-Zeitraum nach der Änderung beginnt
    let first = toYMD(from);
    if (bathPeriod(first.y, first.m).from < from) first = first.m === 12 ? { y: first.y + 1, m: 1 } : { y: first.y, m: first.m + 1 };
    let bathPerson = change.bathAnchor?.person;
    let bathMonth = change.bathAnchor ? monthIndexOf(parseISOMonth(change.bathAnchor.month)) : monthIndexOf(first);
    if (bathPerson) {
      requirePerson(bathPerson, where);
      if (!change.rotation.includes(bathPerson)) throw new Error(`${where}: bathAnchor.person muss in der Reihenfolge stehen.`);
    } else {
      // Ohne Angabe geht es nahtlos weiter: wer laut alter Regel dran wäre, bleibt dran
      const before = bathPersonIn(phaseAt(from - 1), bathMonth);
      bathPerson = change.rotation.includes(before) ? before : change.rotation[0];
    }
    phases.push({ from, rotation: change.rotation, anchorMonth: bathMonth, anchorPos: change.rotation.indexOf(bathPerson), change });
  }

  // ------------------------------------------------------------ Tausch / Vertretung
  const weekOverrides = new Map();
  const bathOverrides = new Map();
  for (const o of config.overrides ?? []) {
    if (o.person !== null) requirePerson(o.person, `overrides (${o.date})`);
    const day = parseISODate(o.date);
    if (bathTask && o.task === bathTask.id) {
      const { y, m } = toYMD(day);
      bathOverrides.set(`${y}-${m}`, o);
    } else if (taskIds.has(o.task)) {
      weekOverrides.set(`${mondayOf(day)}:${o.task}`, o);
    } else {
      throw new Error(`Unbekannte Aufgabe "${o.task}" in overrides (${o.date})`);
    }
  }
  const personOf = (override, fallbackId) => (override ? (override.person === null ? NOBODY : people.get(override.person)) : people.get(fallbackId));

  // ------------------------------------------------------------ Abfragen

  /** Alle Wochenaufgaben der Woche, in der `day` liegt. */
  function week(day) {
    const monday = mondayOf(day);
    const phase = phaseAt(monday);
    const index = Math.floor((monday - phase.from) / 7);
    const tasks = tasksAt(monday);
    const assignments = tasks.map((task, i) => {
      const override = weekOverrides.get(`${monday}:${task.id}`) ?? null;
      const regular = people.get(phase.rotation[mod(i + index, phase.rotation.length)]);
      return { task, person: personOf(override, regular.id), regular, override };
    });
    return {
      monday,
      sunday: monday + 6,
      index,
      kw: isoWeek(monday),
      active: monday >= startDay,
      tasks,
      rotation: phase.rotation,
      assignments,
    };
  }

  /** Baddienst für einen Monat (letzte `days` Kalendertage). */
  function bath(y, m) {
    const { from, to } = bathPeriod(y, m);
    if (!bathEnabled) return { y, m, from, to, task: bathTask, person: NOBODY, regular: NOBODY, override: null, active: false };
    const regular = people.get(bathPersonIn(phaseAt(from), monthIndexOf({ y, m })));
    const override = bathOverrides.get(`${y}-${m}`) ?? null;
    return { y, m, from, to, task: bathTask, person: personOf(override, regular.id), regular, override, active: to >= startDay };
  }

  /** Baddienst, falls `day` im Bad-Zeitraum liegt – sonst null. */
  function bathOn(day) {
    const { y, m } = toYMD(day);
    const b = bath(y, m);
    return b.active && day >= b.from && day <= b.to ? b : null;
  }

  /**
   * Nächste Aufgaben einer Person ab der Woche von `fromDay`.
   * Liefert Wochenaufgaben und Bad-Termine chronologisch sortiert.
   */
  function upcomingFor(personId, fromDay, weeks = 8) {
    const firstMonday = mondayOf(fromDay);
    const horizon = firstMonday + weeks * 7 - 1;
    const items = [];

    for (let w = 0; w < weeks; w++) {
      const wk = week(firstMonday + w * 7);
      if (!wk.active) continue;
      for (const a of wk.assignments) {
        if (a.person.id === personId) {
          items.push({ kind: 'task', from: wk.monday, to: wk.sunday, task: a.task, override: a.override, week: wk });
        }
      }
    }

    if (bathEnabled) {
      let cursor = toYMD(firstMonday);
      for (let i = 0; i < 24; i++) {
        const b = bath(cursor.y, cursor.m);
        if (b.from > horizon) break;
        if (b.active && b.to >= fromDay && b.person.id === personId) {
          items.push({ kind: 'bath', from: b.from, to: b.to, task: bathTask, override: b.override, bath: b });
        }
        cursor = cursor.m === 12 ? { y: cursor.y + 1, m: 1 } : { y: cursor.y, m: cursor.m + 1 };
      }
    }

    return items.sort((a, b) => a.from - b.from || (a.kind === 'bath') - (b.kind === 'bath'));
  }

  /** Personen, die ab `day` (noch) im Plan sind – für Auswahl und Legende. */
  function activePeople(day) {
    const ids = new Set(phaseAt(mondayOf(day)).rotation);
    for (const p of phases) if (p.from > day) p.rotation.forEach((id) => ids.add(id));
    return config.people.filter((p) => ids.has(p.id));
  }

  /** Aufgaben, die irgendwo in [from, to] gelten – für Tabellenspalten. */
  function tasksBetween(from, to) {
    const ids = new Set();
    for (let monday = mondayOf(from); monday <= to; monday += 7) tasksAt(monday).forEach((t) => ids.add(t.id));
    return config.tasks.filter((t) => ids.has(t.id));
  }

  return {
    config,
    people: config.people,
    tasks: config.tasks,
    bathTask,
    bathEnabled,
    startDay,
    phases: phases.map(({ from, rotation, change }) => ({ from, rotation, change })),
    person: (id) => people.get(id) ?? null,
    week,
    bath,
    bathOn,
    upcomingFor,
    activePeople,
    tasksAt: (day) => tasksAt(mondayOf(day)),
    tasksBetween,
    rotationAt: (day) => phaseAt(mondayOf(day)).rotation,
  };
}
