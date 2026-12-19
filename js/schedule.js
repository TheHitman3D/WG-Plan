// Die eigentliche Putzplan-Logik: Wer ist wann womit dran?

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

export function createSchedule(config) {
  const people = new Map(config.people.map((p) => [p.id, p]));
  const { tasks, bath: bathTask, rotation } = config;
  const taskIds = new Set(tasks.map((t) => t.id));

  const requirePerson = (id, where) => {
    if (!people.has(id)) throw new Error(`Unbekannte Person "${id}" in ${where}`);
  };

  rotation.forEach((id) => requirePerson(id, 'rotation'));
  if (rotation.length < tasks.length) {
    throw new Error('Die Rotation braucht mindestens so viele Personen wie Aufgaben.');
  }

  const startDay = parseISODate(config.start);
  if (weekday(startDay) !== 0) throw new Error(`start (${config.start}) muss ein Montag sein.`);

  const anchor = parseISOMonth(config.bathAnchor.month);
  const anchorMonthIndex = anchor.y * 12 + anchor.m - 1;
  requirePerson(config.bathAnchor.person, 'bathAnchor');
  const anchorPos = rotation.indexOf(config.bathAnchor.person);
  if (anchorPos < 0) throw new Error('bathAnchor.person muss in der Rotation stehen.');

  // Tausch/Vertretung vorab indizieren
  const weekOverrides = new Map();
  const bathOverrides = new Map();
  for (const o of config.overrides ?? []) {
    requirePerson(o.person, `overrides (${o.date})`);
    const day = parseISODate(o.date);
    if (o.task === bathTask.id) {
      const { y, m } = toYMD(day);
      bathOverrides.set(`${y}-${m}`, o);
    } else if (taskIds.has(o.task)) {
      weekOverrides.set(`${mondayOf(day)}:${o.task}`, o);
    } else {
      throw new Error(`Unbekannte Aufgabe "${o.task}" in overrides (${o.date})`);
    }
  }

  /** Alle Wochenaufgaben der Woche, in der `day` liegt. */
  function week(day) {
    const monday = mondayOf(day);
    const index = Math.floor((monday - startDay) / 7);
    const assignments = tasks.map((task, i) => {
      const override = weekOverrides.get(`${monday}:${task.id}`) ?? null;
      const personId = override ? override.person : rotation[mod(i + index, rotation.length)];
      return { task, person: people.get(personId), override };
    });
    return {
      monday,
      sunday: monday + 6,
      index,
      kw: isoWeek(monday),
      active: monday >= startDay,
      assignments,
    };
  }

  /** Baddienst für einen Monat (letzte `days` Kalendertage). */
  function bath(y, m) {
    const to = fromYMD(y, m, daysInMonth(y, m));
    const from = to - (bathTask.days - 1);
    const override = bathOverrides.get(`${y}-${m}`) ?? null;
    const offset = y * 12 + (m - 1) - anchorMonthIndex;
    const personId = override ? override.person : rotation[mod(anchorPos + offset, rotation.length)];
    return { y, m, from, to, task: bathTask, person: people.get(personId), override, active: to >= startDay };
  }

  /** Baddienst, falls `day` im Bad-Zeitraum liegt – sonst null. */
  function bathOn(day) {
    const { y, m } = toYMD(day);
    const b = bath(y, m);
    return day >= b.from && day <= b.to ? b : null;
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

    let cursor = toYMD(firstMonday);
    for (let i = 0; i < 24; i++) {
      const b = bath(cursor.y, cursor.m);
      if (b.from > horizon) break;
      if (b.active && b.to >= fromDay && b.person.id === personId) {
        items.push({ kind: 'bath', from: b.from, to: b.to, task: bathTask, override: b.override, bath: b });
      }
      cursor = cursor.m === 12 ? { y: cursor.y + 1, m: 1 } : { y: cursor.y, m: cursor.m + 1 };
    }

    return items.sort((a, b) => a.from - b.from || (a.kind === 'bath') - (b.kind === 'bath'));
  }

  return {
    config,
    people: config.people,
    tasks,
    bathTask,
    startDay,
    person: (id) => people.get(id) ?? null,
    week,
    bath,
    bathOn,
    upcomingFor,
  };
}
