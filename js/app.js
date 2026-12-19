import { CONFIG as BUNDLED } from './config.js';
import { createSchedule } from './schedule.js';
import { buildCalendar } from './ics.js';
import { addMonths, daysInMonth, fromYMD, localToday, mondayOf, toYMD, weekday } from './dates.js';
import { MONTHS, WEEKDAYS, WEEKDAYS_LONG, formatDay, formatDayLong, formatRange, relDays } from './format.js';
import { decodePlan, diffPlans, encodePlan, extractPayload, newerPlan, planLink, sanitizePlan, sharedPart, stamp, withLocalKeys } from './plan.js';
import * as store from './store.js';
import { chip as chipHTML, closeSheet, copyText, esc, initSheet, isSheetOpen, openExternal, safeColor, toast, whatsappUrl } from './ui.js';
import {
  cachedConfig,
  doneKey,
  fetchConfig,
  handleAppLinks,
  handleBackButton,
  handleNotificationActions,
  isNativeApp,
  sendTestNotification,
  setRemindersWanted,
  syncReminders,
} from './native.js';
import { editActions, editChanges, editForms, effectiveReminders, remindersEditor, renderEdit } from './edit.js';
import { openImport, sheetActions, sheetChanges } from './sheets.js';

const NATIVE = isNativeApp(); // läuft in der Android-App?
const VIEWS = ['heute', 'monat', 'jahr', 'erinnern', 'anpassen'];
const ACCENTS = ['var(--pink)', 'var(--peach)', 'var(--teal)']; // Jan–Apr, Mai–Aug, Sep–Dez

// ---------------------------------------------------------------- Plan-Stände
//
// WEB   = Plan der Webseite (eingebaute config.js, in der App ggf. frisch geladen)
// PLAN  = was gerade gilt: WEB oder ein neuerer eigener Stand (bearbeitet / per Link)
// Baseline = was die WG zuletzt hatte (geteilt, empfangen oder von der Webseite)

const safePlan = (raw) => {
  try {
    return raw ? sanitizePlan(raw) : null;
  } catch {
    return null;
  }
};

let WEB = sanitizePlan(BUNDLED);
let PLAN = WEB;
let CONFIG = withLocalKeys(PLAN, BUNDLED);
let schedule = createSchedule(CONFIG);
let startMonth = toYMD(schedule.startDay);

const app = document.getElementById('app');
const state = {
  today: localToday(),
  me: null,
  prefs: store.loadPrefs(),
  done: store.loadDone(),
  feedsOnline: null,
  lastView: null,
  reminders: null,
  staleView: false,
  rev: 0, // zählt jede Plan-Änderung (für Entwürfe in edit.js)
};

const contentKey = (plan) => {
  const { updatedAt, updatedBy, ...rest } = sharedPart(plan);
  return JSON.stringify(rest);
};
const baseline = () => safePlan(store.loadBaseline()) ?? WEB;
const hasUnshared = () => contentKey(PLAN) !== contentKey(baseline());
const differsFromWeb = () => contentKey(PLAN) !== contentKey(WEB);

function applyPlan(plan) {
  PLAN = plan;
  state.rev++;
  CONFIG = withLocalKeys(plan, BUNDLED);
  schedule = createSchedule(CONFIG);
  startMonth = toYMD(schedule.startDay);
  if (state.me && !schedule.person(state.me)) setMe(null);
  renderStatic();
}

/** Gilt ein eigener (neuerer) Stand? Sonst der Plan der Webseite. */
function choosePlan({ announce = false } = {}) {
  const local = safePlan(store.loadLocalPlan());
  const winner = newerPlan(WEB, local);
  if (local && winner !== local) {
    // Webseite ist neuer: eigener Stand ist überholt
    store.saveLocalPlan(null);
    store.saveBaseline(null);
    if (announce) toast('Neuer Plan von der Webseite geladen');
  }
  applyPlan(winner === local ? local : WEB);
}

// ---------------------------------------------------------------- Helfer

const chip = (person, opts = {}) => chipHTML(person, { me: state.me, ...opts });
const monthKey = ({ y, m }) => `${y}-${String(m).padStart(2, '0')}`;
const monthValue = ({ y, m }) => y * 12 + m;
const timeLabel = (time) => time.replace(/^0/, '');
const taskTarget = (wk, a) => ({ kind: 'task', monday: wk.monday, task: a.task.id });
const bathTarget = (b) => ({ kind: 'bath', y: b.y, m: b.m });
const isDone = (from, taskId) => Boolean(state.done[doneKey(from, taskId)]);

function setMe(id) {
  state.me = id;
  store.saveMe(id);
}

function bathStatus(bath, today) {
  if (today < bath.from) return `startet ${relDays(bath.from - today)}`;
  if (today > bath.to) return 'vorbei';
  const left = bath.to - today;
  return left === 0 ? 'heute letzter Tag' : `läuft · noch ${left + 1} Tage`;
}

/** Bad-Zeiträume, die eine Woche berühren (Woche kann über zwei Monate gehen). */
function bathsInWeek(wk) {
  if (!schedule.bathEnabled) return [];
  const result = [];
  for (const { y, m } of [toYMD(wk.monday), toYMD(wk.sunday)]) {
    const b = schedule.bath(y, m);
    if (b.active && b.from <= wk.sunday && b.to >= wk.monday && !result.some((x) => x.from === b.from)) result.push(b);
  }
  return result;
}

function siteBase() {
  if (!NATIVE && /^https?:$/.test(location.protocol)) return location.href.split('#')[0];
  return CONFIG.siteUrl ?? '';
}

function weekText(wk) {
  const lines = [`🧹 ${PLAN.title} · KW ${wk.kw.week} (${formatRange(wk.monday, wk.sunday)})`];
  for (const a of wk.assignments) lines.push(`${a.task.emoji} ${a.task.short}: ${a.person.name}`);
  for (const b of bathsInWeek(wk)) lines.push(`${b.task.emoji} ${b.task.short} (${formatRange(b.from, b.to)}): ${b.person.name}`);
  const url = siteBase();
  if (url) lines.push('', `👉 ${url}`);
  return lines.join('\n');
}

function shareBanner() {
  if (!hasUnshared()) return '';
  return `<div class="banner share-banner"><span>📤 Deine Änderung ist erst auf deinem Handy.</span>
    <button type="button" class="btn btn-wa" data-action="share">An die WG schicken</button></div>`;
}

// ---------------------------------------------------------------- Ansicht: Heute

function pickerHTML(me) {
  const buttons = schedule
    .activePeople(state.today)
    .map(
      (p) =>
        `<button type="button" class="chip chip-btn${p.id === state.me ? ' is-me' : ''}" data-action="me" data-person="${esc(p.id)}" style="--c:${safeColor(p.color)}" aria-pressed="${p.id === state.me}">${p.emoji ? `${esc(p.emoji)} ` : ''}${esc(p.name)}</button>`,
    )
    .join('');
  const text = me
    ? `Du bist <b>${esc(me.name)}</b>. Nicht du? Tipp auf deinen Namen.`
    : '<b>Wer bist du?</b> Dann zeig ich dir deine Aufgaben.';
  return `<section class="picker${me ? ' is-set' : ''}"><p>${text}</p><div class="chips">${buttons}</div></section>`;
}

function doneButton(from, task, started) {
  if (!started) return '';
  const key = doneKey(from, task.id);
  const done = Boolean(state.done[key]);
  return `<button type="button" class="done-btn${done ? ' is-done' : ''}" data-action="done" data-key="${esc(key)}" data-label="${esc(`${task.emoji} ${task.name}`)}" aria-pressed="${done}" aria-label="${esc(task.name)} ${done ? 'erledigt – rückgängig' : 'als erledigt abhaken'}">${done ? '✓' : ''}</button>`;
}

function helloHTML(me, wk, bath, started) {
  const mine = wk.assignments.filter((a) => a.person.id === me.id);
  const tasks = mine.length
    ? `<ul class="hello-tasks">${mine
        .map((a) => `<li class="${isDone(wk.monday, a.task.id) ? 'is-done' : ''}">${doneButton(wk.monday, a.task, started)}<span aria-hidden="true">${esc(a.task.emoji)}</span> ${esc(a.task.name)}</li>`)
        .join('')}</ul>`
    : '<p class="hello-free">Du hast diese Woche frei 🎉</p>';

  let bathLine = '';
  if (bath && bath.active && bath.person.id === me.id && state.today <= bath.to) {
    const running = state.today >= bath.from;
    const also = mine.length ? 'Außerdem bist du dran:' : 'Du bist dran:';
    bathLine = `<p class="hello-bath${isDone(bath.from, bath.task.id) ? ' is-done' : ''}">${running ? doneButton(bath.from, bath.task, true) : ''}<span>${esc(bath.task.emoji)} ${also} <b>${esc(bath.task.name)}</b>, ${formatRange(bath.from, bath.to)} · ${bathStatus(bath, state.today)}</span></p>`;
  } else if (schedule.bathEnabled) {
    const nextBath = schedule.upcomingFor(me.id, wk.monday, 16).find((i) => i.kind === 'bath');
    if (nextBath) bathLine = `<p class="hello-bath muted">${esc(nextBath.task.emoji)} Dein nächstes ${esc(nextBath.task.short)}: ${formatRange(nextBath.from, nextBath.to)}</p>`;
  }
  const allDone = mine.length && started && mine.every((a) => isDone(wk.monday, a.task.id));

  return `
    <section class="hello" style="--c:${safeColor(me.color)}">
      <h2>Hey ${esc(me.name)} ${esc(me.emoji ?? '👋')}</h2>
      ${mine.length ? `<p class="hello-sub">${allDone ? 'Alles erledigt diese Woche – stark! 💪' : started ? 'Diese Woche bist du dran mit' : 'In der ersten Woche bist du dran mit'}</p>` : ''}
      ${tasks}
      ${bathLine}
      ${mine.length && started && !allDone ? '<p class="hello-hint muted small">Fertig? Hak es ab – dann kommen keine Erinnerungen mehr.</p>' : ''}
    </section>`;
}

function taskCard(wk, a) {
  const mine = a.person.id === state.me ? ' mine' : '';
  const done = a.person.id === state.me && isDone(wk.monday, a.task.id) ? ' is-done' : '';
  return `
    <article class="card${mine}${done}${a.person.none ? ' is-none' : ''}" style="--c:${a.person.none ? 'var(--line-2)' : safeColor(a.person.color)}">
      <span class="card-emoji" aria-hidden="true">${done ? '✅' : esc(a.task.emoji)}</span>
      <div class="card-body">
        <span class="card-label">${esc(a.task.short)}</span>
        <span class="card-title">${esc(a.task.name)}</span>
        ${a.override?.note ? `<span class="card-note">⇄ ${esc(a.override.note)}</span>` : ''}
      </div>
      ${chip(a.person, { size: 'chip-lg', override: a.override, target: taskTarget(wk, a) })}
    </article>`;
}

function bathCard(bath) {
  const mine = bath.person.id === state.me ? ' mine' : '';
  const running = state.today >= bath.from && state.today <= bath.to;
  const done = bath.person.id === state.me && isDone(bath.from, bath.task.id) ? ' is-done' : '';
  return `
    <article class="card card-bath${mine}${done}${running ? ' running' : ''}" style="--c:${safeColor(bath.person.color)}">
      <span class="card-emoji" aria-hidden="true">${done ? '✅' : esc(bath.task.emoji)}</span>
      <div class="card-body">
        <span class="card-label">${esc(bath.task.short)} · ${formatRange(bath.from, bath.to)}</span>
        <span class="card-title">${bathStatus(bath, state.today)}</span>
        ${bath.override?.note ? `<span class="card-note">⇄ ${esc(bath.override.note)}</span>` : ''}
      </div>
      ${chip(bath.person, { size: 'chip-lg', override: bath.override, target: bathTarget(bath) })}
    </article>`;
}

function renderToday() {
  const { today } = state;
  const started = today >= schedule.startDay;
  const ref = Math.max(today, schedule.startDay);
  const wk = schedule.week(ref);
  const next = schedule.week(wk.monday + 7);
  const { y, m } = toYMD(ref);
  const bath = schedule.bathEnabled ? schedule.bath(y, m) : null;
  const me = schedule.person(state.me);

  const untilChange = 7 - weekday(today);
  const changeText = started
    ? untilChange === 1 ? 'Wechsel morgen' : `Wechsel in ${untilChange} Tagen`
    : `Start ${relDays(schedule.startDay - today)}`;

  const upcoming = me
    ? schedule.upcomingFor(me.id, wk.monday, 6).map((item) => {
        const now = today >= item.from && today <= item.to;
        const done = isDone(item.from, item.task.id);
        const label = item.kind === 'task' ? `KW ${item.week.kw.week} · ${formatRange(item.from, item.to)}` : formatRange(item.from, item.to);
        return `
          <li class="${item.kind === 'bath' ? 'up-bath' : ''}${now ? ' now' : ''}${done ? ' is-done' : ''}" style="--c:${safeColor(me.color)}">
            <span class="up-date">${label}</span>
            <span class="up-task"><span aria-hidden="true">${esc(item.task.emoji)}</span> ${esc(item.task.name)}${item.override ? ' <span class="swap">⇄</span>' : ''}</span>
            ${done ? '<span class="pill">erledigt ✓</span>' : now ? '<span class="pill">jetzt</span>' : ''}
          </li>`;
      })
    : [];

  const waText = encodeURIComponent(weekText(wk));

  app.innerHTML = `
    ${shareBanner()}
    ${pickerHTML(me)}
    ${started ? '' : `<div class="banner">🚀 Der Plan startet ${relDays(schedule.startDay - today)} – am <b>${formatDayLong(schedule.startDay)}</b>.</div>`}
    ${me ? helloHTML(me, wk, bath, started) : ''}

    <section aria-labelledby="this-week">
      <div class="section-head">
        <h2 id="this-week">${started ? 'Diese Woche' : 'Erste Woche'}</h2>
        <span class="muted">KW ${wk.kw.week} · ${formatRange(wk.monday, wk.sunday)}</span>
        <span class="pill">${changeText}</span>
      </div>
      <div class="cards">
        ${wk.assignments.map((a) => taskCard(wk, a)).join('')}
        ${bath && bath.active ? bathCard(bath) : ''}
      </div>
      <p class="tap-hint muted small">Jemand kann nicht? Tipp auf den Namen zum Tauschen.</p>
    </section>

    <section aria-labelledby="next-week">
      <div class="section-head">
        <h3 id="next-week">Nächste Woche</h3>
        <span class="muted">KW ${next.kw.week} · ${formatRange(next.monday, next.sunday)}</span>
      </div>
      <div class="mini-row">
        ${next.assignments.map((a) => `<div class="mini"><span>${esc(a.task.emoji)} ${esc(a.task.short)}</span>${chip(a.person, { override: a.override, target: taskTarget(next, a) })}</div>`).join('')}
      </div>
    </section>

    ${me ? `
    <section aria-labelledby="upcoming">
      <div class="section-head"><h3 id="upcoming">Deine nächsten Aufgaben</h3></div>
      <ol class="up-list">${upcoming.join('')}</ol>
    </section>` : ''}

    <div class="actions">
      <button type="button" class="btn" data-action="copy-week" data-week="${wk.monday}">📋 Wochenplan kopieren</button>
      <a class="btn btn-wa" href="https://wa.me/?text=${waText}" target="_blank" rel="noopener">In WhatsApp teilen</a>
      <a class="btn btn-ghost" href="#erinnern">🔔 Erinnerungen</a>
      <a class="btn btn-ghost" href="#anpassen">⚙️ Plan anpassen</a>
    </div>`;

  return y;
}

// ---------------------------------------------------------------- Monatskarte

function monthCard(y, m, { compact = false } = {}) {
  const first = fromYMD(y, m, 1);
  const last = fromYMD(y, m, daysInMonth(y, m));
  const bath = schedule.bath(y, m);
  const { today } = state;
  const rows = [];
  const columns = schedule.tasksBetween(Math.max(mondayOf(first), schedule.startDay), last);

  for (let monday = mondayOf(first); monday <= last; monday += 7) {
    const wk = schedule.week(monday);
    if (!wk.active) continue;
    const current = today >= wk.monday && today <= wk.sunday;
    const days = WEEKDAYS.map((_, i) => {
      const day = monday + i;
      if (day < first || day > last) return '<td class="d"></td>';
      const cls = ['d'];
      if (i >= 5) cls.push('we');
      if (bath.active && day >= bath.from && day <= bath.to) cls.push('bath');
      if (day === today) cls.push('today');
      const label = day === today ? ' aria-label="heute"' : '';
      return `<td class="${cls.join(' ')}"><span${label}>${toYMD(day).d}</span></td>`;
    }).join('');
    const tasks = columns
      .map((t, i) => {
        const a = wk.assignments.find((x) => x.task.id === t.id);
        const sep = i === 0 ? ' sep' : '';
        if (!a) return `<td class="t na${sep}"></td>`;
        return `<td class="t${sep}">${chip(a.person, { override: a.override, target: compact ? null : taskTarget(wk, a) })}</td>`;
      })
      .join('');
    rows.push(`<tr class="${current ? 'is-current' : ''}"><th class="kw" scope="row">${String(wk.kw.week).padStart(2, '0')}</th>${days}${tasks}</tr>`);
  }
  if (!rows.length) return '';

  const isThisMonth = monthValue(toYMD(today)) === monthValue({ y, m });
  const title = compact
    ? `<a href="#monat/${monthKey({ y, m })}">${MONTHS[m - 1]}</a>`
    : `${MONTHS[m - 1]} <span class="mc-year">${y}</span>`;
  const bathTag = bath.active
    ? `<div class="mc-bath"><span>${esc(bath.task.short)} ${toYMD(bath.from).d}.–${toYMD(bath.to).d}.</span>${chip(bath.person, { override: bath.override, target: compact ? null : bathTarget(bath) })}</div>`
    : '';

  return `
    <article class="month-card${compact ? ' compact' : ''}${isThisMonth ? ' is-this-month' : ''}" style="--accent:${ACCENTS[Math.floor((m - 1) / 4)]};--bc:${bath.active ? safeColor(bath.person.color) : 'transparent'}">
      <header class="mc-head"><h3>${title}</h3>${bathTag}</header>
      <table class="month-table" style="--tasks:${Math.max(1, columns.length)}">
        <colgroup><col class="c-kw">${'<col class="c-d">'.repeat(7)}${'<col class="c-t">'.repeat(columns.length)}</colgroup>
        <thead><tr>
          <th scope="col" class="kw">KW</th>
          ${WEEKDAYS.map((d, i) => `<th scope="col"${i >= 5 ? ' class="we"' : ''}>${d}</th>`).join('')}
          ${columns.map((t, i) => `<th scope="col"${i === 0 ? ' class="sep"' : ''} title="${esc(t.name)}">${esc(t.short)}</th>`).join('')}
        </tr></thead>
        <tbody>${rows.join('')}</tbody>
      </table>
    </article>`;
}

function pager(prevHref, prevDisabled, middle, nextHref, label) {
  return `
    <div class="pager">
      <a class="pager-btn" href="${prevHref}" aria-label="${label} zurück"${prevDisabled ? ' aria-disabled="true" tabindex="-1"' : ''}>‹</a>
      ${middle}
      <a class="pager-btn" href="${nextHref}" aria-label="${label} vor">›</a>
    </div>`;
}

// ---------------------------------------------------------------- Ansicht: Monat

function renderMonth(arg) {
  const ref = Math.max(state.today, schedule.startDay);
  let cur = toYMD(ref);
  const match = /^(\d{4})-(\d{2})$/.exec(arg ?? '');
  if (match) cur = { y: Number(match[1]), m: Math.min(12, Math.max(1, Number(match[2]))) };
  if (monthValue(cur) < monthValue(startMonth)) cur = { ...startMonth };

  const prev = addMonths(cur, -1);
  const next = addMonths(cur, 1);
  const atStart = monthValue(prev) < monthValue(startMonth);
  const isRef = monthValue(cur) === monthValue(toYMD(ref));

  app.innerHTML = `
    ${shareBanner()}
    <section class="month-view">
      ${pager(
        `#monat/${monthKey(prev)}`,
        atStart,
        `<div class="pager-mid">${isRef ? 'Aktueller Monat' : '<a class="btn btn-ghost" href="#monat">Zum aktuellen Monat</a>'}</div>`,
        `#monat/${monthKey(next)}`,
        'Monat',
      )}
      ${monthCard(cur.y, cur.m)}
      <p class="tap-hint muted small">Tipp auf einen Namen, um zu tauschen oder jemanden einspringen zu lassen.</p>
      <div class="actions">
        <a class="btn btn-ghost" href="#jahr/${cur.y}">Ganzes Jahr ${cur.y}</a>
      </div>
    </section>`;
  return cur.y;
}

// ---------------------------------------------------------------- Ansicht: Jahr

/** Wer macht wie viel? Zählt den Plan inklusive Tausch. */
function fairnessHTML(y) {
  const from = Math.max(fromYMD(y, 1, 1), schedule.startDay);
  const to = fromYMD(y, 12, 31);
  if (from > to) return '';
  const counts = new Map();
  const get = (id) => {
    if (!counts.has(id)) counts.set(id, { tasks: {}, bath: 0, extra: 0, given: 0, total: 0 });
    return counts.get(id);
  };
  const count = (person, regular, key) => {
    if (person.none) return;
    const c = get(person.id);
    if (key === 'bath') c.bath++;
    else c.tasks[key] = (c.tasks[key] ?? 0) + 1;
    c.total++;
    if (regular && regular.id !== person.id) {
      c.extra++;
      get(regular.id).given++;
    }
  };
  for (let monday = mondayOf(from) + (weekday(from) ? 7 : 0); monday <= to; monday += 7) {
    for (const a of schedule.week(monday).assignments) count(a.person, a.regular, a.task.id);
  }
  if (schedule.bathEnabled) {
    for (let m = 1; m <= 12; m++) {
      const b = schedule.bath(y, m);
      if (b.active) count(b.person, b.regular, 'bath');
    }
  }
  const tasks = schedule.tasksBetween(from, to);
  const people = schedule.people.filter((p) => counts.has(p.id) && counts.get(p.id).total + counts.get(p.id).given > 0);
  if (!people.length) return '';
  const rows = people
    .map((p) => {
      const c = get(p.id);
      const swaps = c.extra || c.given ? `${c.extra ? `+${c.extra}` : ''}${c.extra && c.given ? ' / ' : ''}${c.given ? `−${c.given}` : ''}` : '–';
      return `<tr><th scope="row">${chip(p)}</th>${tasks.map((t) => `<td>${c.tasks[t.id] ?? 0}</td>`).join('')}${schedule.bathEnabled ? `<td>${c.bath}</td>` : ''}<td class="sum">${c.total}</td><td class="muted">${swaps}</td></tr>`;
    })
    .join('');
  return `
    <section class="fairness" aria-labelledby="fair-h">
      <div class="section-head"><h3 id="fair-h">Wer macht wie viel? ${y}</h3></div>
      <div class="table-scroll">
        <table class="fair-table">
          <thead><tr><th></th>${tasks.map((t) => `<th scope="col" title="${esc(t.name)}">${esc(t.emoji)}<span>${esc(t.short)}</span></th>`).join('')}${schedule.bathEnabled ? `<th scope="col">${esc(schedule.bathTask.emoji)}<span>${esc(schedule.bathTask.short)}</span></th>` : ''}<th scope="col">Σ</th><th scope="col" title="eingesprungen / abgegeben">⇄</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <p class="muted small">Zählt Wochen und Monate im Jahr ${y}, inklusive Tausch. ⇄ = eingesprungen / abgegeben.</p>
    </section>`;
}

function renderYear(arg) {
  const ref = Math.max(state.today, schedule.startDay);
  let y = /^\d{4}$/.test(arg ?? '') ? Number(arg) : toYMD(ref).y;
  if (y < startMonth.y) y = startMonth.y;

  const cards = [];
  for (let m = 1; m <= 12; m++) cards.push(monthCard(y, m, { compact: true }));

  app.innerHTML = `
    <section class="year-view">
      ${pager(`#jahr/${y - 1}`, y - 1 < startMonth.y, `<h2>Jahr ${y}</h2>`, `#jahr/${y + 1}`, 'Jahr')}
      <div class="year-grid${cards.filter(Boolean).length === 1 ? ' single' : ''}">${cards.join('')}</div>
      ${fairnessHTML(y)}
      ${NATIVE ? '' : `<div class="actions">
        <button type="button" class="btn" data-action="print">🖨️ Drucken / als PDF</button>
      </div>`}
    </section>`;
  return y;
}

// ---------------------------------------------------------------- Ansicht: Erinnern

function reminderSummary(r) {
  const weekly = (r.weekly ?? []).map((x) =>
    x.day < 0 ? `sonntags davor um ${timeLabel(x.time)} Uhr` : `${WEEKDAYS_LONG[x.day % 7].toLowerCase()}s um ${timeLabel(x.time)} Uhr`,
  );
  const last = (schedule.bathTask?.days ?? 7) - 1;
  const bath = (r.bath ?? []).map((x) => {
    const when = x.day < 0 ? 'am Abend davor' : x.day === 0 ? 'am ersten Tag' : x.day >= last ? 'am letzten Tag' : `am ${x.day + 1}. Tag`;
    return `${when} um ${timeLabel(x.time)} Uhr`;
  });
  return { weekly: weekly.join(' und ') || 'gar nicht', bath: bath.join(' und ') || 'gar nicht' };
}

function feedUrls(id) {
  const https = new URL(`ics/${id}.ics`, NATIVE ? CONFIG.siteUrl : location.href).href;
  const webcal = https.replace(/^https?:/, 'webcal:');
  const google = `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`;
  return { https, webcal, google };
}

function feedCard({ id, title, subtitle, color, person }) {
  const urls = feedUrls(id);
  const off = state.feedsOnline === false ? ' aria-disabled="true" tabindex="-1"' : '';
  const isMe = person && person.id === state.me ? ' is-me' : '';
  return `
    <article class="feed-card${isMe}" style="--c:${color}">
      <header>
        ${person ? chip(person, { size: 'chip-lg' }) : `<span class="feed-title">${esc(title)}</span>`}
        <span class="muted">${esc(subtitle)}</span>
      </header>
      <div class="feed-actions">
        <a class="btn btn-primary" href="${esc(urls.webcal)}"${off}>📅 Kalender abonnieren</a>
        <a class="btn" href="${esc(urls.google)}" target="_blank" rel="noopener"${off}>Google Kalender</a>
        <button type="button" class="btn" data-action="copy-link" data-url="${esc(urls.https)}"${state.feedsOnline === false ? ' disabled' : ''}>🔗 Link kopieren</button>
        ${NATIVE ? '' : `<button type="button" class="btn btn-ghost" data-action="download" data-person="${person ? esc(person.id) : ''}">⬇️ .ics-Datei laden</button>`}
      </div>
    </article>`;
}

function formatNext(notification) {
  const at = new Date(notification.schedule.at);
  const time = `${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`;
  return `${formatDay(localToday(at))}, ${time} Uhr`;
}

/** In der App: Status und Schalter für die Handy-Benachrichtigungen. */
function notifyCard() {
  const me = schedule.person(state.me);
  const r = reminderSummary(effectiveReminders(ctx));
  const s = state.reminders;
  let status;
  let buttons = '';

  if (!me) {
    status = '👤 Wähl zuerst unter „Heute“ deinen Namen aus – dann weiß die App, woran sie dich erinnern soll.';
    buttons = '<a class="btn btn-primary" href="#heute">Zu „Heute“</a>';
  } else if (!s || s.status === 'busy') {
    status = 'Einen Moment …';
  } else if (s.status === 'on') {
    status = `✅ <b>Aktiv für ${esc(me.name)}.</b>${s.next ? ` Nächste Erinnerung: ${formatNext(s.next)} – ${esc(s.next.title)}` : ' Gerade steht nichts an.'}`;
    buttons = `<button type="button" class="btn" data-action="notify-test">🔔 Test-Benachrichtigung</button>
      <button type="button" class="btn btn-ghost" data-action="notify-off">Ausschalten</button>`;
  } else if (s.status === 'no-permission') {
    status = '⚠️ Benachrichtigungen sind für die App blockiert. Erlaube sie unter <b>Einstellungen → Apps → WG-Putzplan → Benachrichtigungen</b> und tippe dann auf „Erneut versuchen“.';
    buttons = '<button type="button" class="btn btn-primary" data-action="notify-on">Erneut versuchen</button>';
  } else if (s.status === 'error') {
    status = '⚠️ Die Erinnerungen konnten nicht eingerichtet werden.';
    buttons = '<button type="button" class="btn btn-primary" data-action="notify-on">Erneut versuchen</button>';
  } else {
    status = s.status === 'off' ? '🔕 Erinnerungen sind ausgeschaltet.' : '🔔 Noch nicht eingeschaltet.';
    buttons = '<button type="button" class="btn btn-primary" data-action="notify-on">🔔 Erinnerungen einschalten</button>';
  }

  return `
    <article class="notify-card" style="--c:${me ? safeColor(me.color) : 'var(--teal)'}">
      <h3>Benachrichtigungen</h3>
      <p>Die App erinnert dich <b>${esc(r.weekly)}</b> an deine Aufgabe für die Woche${schedule.bathEnabled ? ` – und bei ${esc(schedule.bathTask.short)} <b>${esc(r.bath)}</b>` : ''}.
        Ein Tausch im Plan wird automatisch übernommen, Abgehaktes meldet sich nicht mehr.</p>
      <p class="notify-status">${status}</p>
      ${buttons ? `<div class="feed-actions">${buttons}</div>` : ''}
      ${me ? remindersEditor(ctx) : ''}
    </article>`;
}

/** Auf der Webseite: Download der Android-App. */
function appCard() {
  if (!CONFIG.apkUrl) return '';
  const android = /Android/i.test(navigator.userAgent);
  return `
    <article class="notify-card app-card">
      <h3>📱 Android-App</h3>
      <p>Mit echten Handy-Benachrichtigungen – ganz ohne Kalender-Abo.${android ? '' : ' <span class="muted">(nur für Android)</span>'}</p>
      <div class="feed-actions"><a class="btn btn-primary" href="${esc(CONFIG.apkUrl)}">⬇️ App herunterladen (APK)</a></div>
      <p class="muted small">Beim ersten Mal fragt Android, ob dein Browser Apps installieren darf: einmal erlauben, dann „Installieren“.
        Updates installierst du genauso über diesen Knopf.</p>
    </article>`;
}

function renderRemind() {
  const active = schedule.activePeople(state.today);
  const people = [...active].sort((a, b) => (b.id === state.me) - (a.id === state.me));
  const r = reminderSummary(CONFIG.reminders ?? {});
  const feeds = `
      <div class="feed-grid">
        ${people.map((p) => feedCard({ id: p.id, person: p, color: safeColor(p.color), subtitle: 'Persönlich · mit Erinnerungen' })).join('')}
        ${feedCard({ id: 'all', title: 'Ganze WG', color: 'var(--teal)', subtitle: 'Alle Aufgaben · ohne Erinnerungen' })}
      </div>`;
  const year = toYMD(Math.max(state.today, schedule.startDay)).y;

  if (NATIVE) {
    app.innerHTML = `
      <section class="remind">
        <div class="intro"><h2>Erinnerungen</h2></div>
        ${notifyCard()}
        <div class="section-head"><h3>Lieber im Kalender?</h3></div>
        <p class="muted">Du kannst den Plan der Webseite zusätzlich als Kalender abonnieren, z.&nbsp;B. mit der App <b>ICSx⁵</b>: „Link kopieren“ → in ICSx⁵ auf <b>+</b> → einfügen.</p>
        ${feeds}
      </section>`;
    return year;
  }

  const android = /Android/i.test(navigator.userAgent);
  app.innerHTML = `
    <section class="remind">
      <div class="intro">
        <h2>Erinnerungen aufs Handy</h2>
        <p>Dein Handy meldet sich <b>${esc(r.weekly)}</b> mit deiner Aufgabe für die Woche${schedule.bathEnabled ? ` – und wenn du mit ${esc(schedule.bathTask.short)} dran bist <b>${esc(r.bath)}</b>` : ''}.
          Mit <b>Android</b> geht das am einfachsten über die App (eigene Zeiten, Abhaken). Mit dem <b>iPhone</b> (oder wenn du lieber deinen Kalender nutzt)
          abonnierst du deinen persönlichen Plan als Kalender.</p>
      </div>
      ${android ? appCard() : ''}
      ${differsFromWeb() ? '<div class="banner warn">Dein Plan auf diesem Gerät weicht von der Webseite ab. Kalender-Abos zeigen den Stand der Webseite – bis jemand ihn dort einträgt (Anpassen → Für die Webseite).</div>' : ''}
      ${state.feedsOnline === false ? '<div class="banner warn">Die Abo-Links funktionieren, sobald der Plan online ist (GitHub Pages). Bis dahin kannst du die .ics-Datei laden und importieren.</div>' : ''}
      ${feeds}
      ${android ? '' : appCard()}

      <details class="howto" open>
        <summary>So geht's</summary>
        <h4>📱 iPhone / iPad</h4>
        <p>„Kalender abonnieren“ antippen → <b>Abonnieren</b> bestätigen. Achte darauf, dass bei „Hinweise entfernen“ <b>nichts</b> aktiv ist – sonst kommen keine Erinnerungen.</p>
        <h4>🤖 Android</h4>
        <p>Am besten die <b>Android-App</b> installieren. Alternativ als Kalender: kostenlose App <b>ICSx⁵</b> (Play Store / F-Droid) → „Link kopieren“ → in ICSx⁵ auf <b>+</b> → Link einfügen.</p>
        <h4>📆 Google Kalender</h4>
        <p>Am besten am Computer auf „Google Kalender“ klicken → <b>Hinzufügen</b>. Google übernimmt die Erinnerungen aus Abos meistens nicht – stell in den Einstellungen des Kalenders eine Benachrichtigung für ganztägige Termine ein (z.&nbsp;B. „am selben Tag um 9:00“).</p>
        <h4>⬇️ .ics-Datei</h4>
        <p>Importiert die nächsten 12 Monate auf einmal – mit dem Plan, wie er auf diesem Gerät steht. Spätere Änderungen kommen so aber nicht an.</p>
        <h4>🏠 Als Web-App auf den Homescreen</h4>
        <p>iPhone: in Safari <b>Teilen → Zum Home-Bildschirm</b>. Android: im Chrome-Menü <b>App installieren</b>.</p>
      </details>
    </section>`;
  return year;
}

// ---------------------------------------------------------------- Ansicht: Anpassen

function renderAdjust() {
  app.innerHTML = renderEdit(ctx);
  return toYMD(Math.max(state.today, schedule.startDay)).y;
}

// ---------------------------------------------------------------- Routing & Rendern

function route() {
  const [view, arg] = decodeURIComponent(location.hash.replace(/^#\/?/, '')).split('/');
  if (VIEWS.includes(view)) return { view, arg };
  return { view: VIEWS.includes(state.prefs.startView) ? state.prefs.startView : 'heute', arg: undefined };
}

function render() {
  state.today = localToday();
  state.staleView = false;
  const { view, arg } = route();
  document.body.dataset.view = view;
  document.querySelectorAll('.tabs a').forEach((a) => {
    if (a.dataset.view === view) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });

  const renderers = { heute: renderToday, monat: renderMonth, jahr: renderYear, erinnern: renderRemind, anpassen: renderAdjust };
  const year = renderers[view](arg);
  document.getElementById('hero-year').textContent = year;

  if (state.lastView !== null && state.lastView !== view) window.scrollTo({ top: 0 });
  state.lastView = view;
}

function noticeHTML(notice) {
  const lines = String(notice.text ?? '')
    .split('\n')
    .filter((l) => l.trim())
    .map((line) => {
      const heart = /^\s*\+?♥\s*/.exec(line);
      return heart
        ? `<span class="kitchen-heart"><b aria-hidden="true">+♥</b> ${esc(line.slice(heart[0].length))}</span>`
        : `<span>${esc(line)}</span>`;
    });
  return `${notice.title ? `<strong>${esc(notice.title)}</strong>` : ''}${lines.join('')}`;
}

function renderStatic() {
  const today = state.today;
  const people = schedule.activePeople(today);
  document.getElementById('legend').innerHTML = people.map((p) => chip(p)).join('');
  const tasks = schedule.tasksAt(Math.max(today, schedule.startDay));
  document.getElementById('footer-legend').textContent = tasks.map((t) => `${t.short} = ${t.name}`).join('  •  ');
  document.getElementById('footer-bath').textContent = schedule.bathEnabled
    ? `${schedule.bathTask.name}: jeweils an den letzten ${schedule.bathTask.days} Kalendertagen des Monats.`
    : '';
  document.getElementById('hero-title').textContent = PLAN.title;
  document.title = PLAN.title;
  const notice = document.getElementById('notice');
  notice.hidden = !PLAN.notice;
  if (PLAN.notice) notice.innerHTML = noticeHTML(PLAN.notice);
}

// ---------------------------------------------------------------- Ändern, Teilen, Empfangen

let undoPlan = null;

/**
 * Speichert einen geänderten Plan auf diesem Gerät.
 * rerender: false für Textfelder (damit der Fokus nicht wegspringt).
 */
function commit(next, message = 'Gespeichert ✓', { rerender = true } = {}) {
  let clean;
  try {
    clean = sanitizePlan(stamp(next, state.me));
  } catch (err) {
    toast(err.message || 'Das geht so nicht');
    return false;
  }
  if (contentKey(clean) === contentKey(PLAN)) {
    if (rerender) render();
    return true;
  }
  undoPlan = PLAN;
  store.saveLocalPlan(clean);
  applyPlan(clean);
  if (rerender) render();
  else state.staleView = true;
  refreshReminders();
  toast(message, {
    action: {
      label: 'Rückgängig',
      run: () => {
        if (!undoPlan) return;
        const back = undoPlan;
        undoPlan = null;
        commit(back, 'Rückgängig gemacht');
        undoPlan = null;
      },
    },
  });
  return true;
}

async function shareText() {
  const payload = await encodePlan(PLAN);
  const link = planLink(siteBase() || CONFIG.siteUrl, payload);
  const me = schedule.person(state.me);
  const changes = diffPlans(baseline(), PLAN);
  const lines = changes.slice(0, 8).map((c) => `• ${c}`);
  if (changes.length > 8) lines.push(`• … und ${changes.length - 8} weitere`);
  return {
    link,
    text: [`🧹 ${PLAN.title}: neuer Stand${me ? ` von ${me.name}` : ''}`, ...lines, '', '👉 Antippen, um den Plan zu übernehmen:', link].join('\n'),
  };
}

function markShared() {
  store.saveBaseline(sharedPart(PLAN));
  render();
}

async function share() {
  const { text } = await shareText();
  openExternal(whatsappUrl(text), NATIVE);
  markShared();
}

async function shareCopy() {
  const { link } = await shareText();
  const ok = await copyText(link);
  toast(ok ? 'Link kopiert ✓ – jetzt in den WG-Chat' : 'Kopieren hat nicht geklappt');
  if (ok) markShared();
}

/** Plan-Link aus Chat, Browser oder Eingabefeld. true, wenn es ein Plan-Link war. */
async function handleIncoming(text) {
  const payload = extractPayload(text);
  if (!payload) return false;
  let plan;
  try {
    plan = await decodePlan(payload);
  } catch (err) {
    toast(err.message || 'Der Link funktioniert nicht');
    return true;
  }
  if (contentKey(plan) === contentKey(PLAN)) {
    toast('Du hast diesen Stand schon ✓');
    return true;
  }
  ctx.payload = payload;
  openImport(ctx, plan);
  return true;
}

function acceptImport(plan) {
  store.saveLocalPlan(plan);
  store.saveBaseline(sharedPart(plan));
  undoPlan = null;
  applyPlan(plan);
  render();
  refreshReminders();
  toast('Plan übernommen ✓');
}

function resetToWeb() {
  store.saveLocalPlan(null);
  store.saveBaseline(null);
  applyPlan(WEB);
  render();
  refreshReminders();
  toast('Plan der Webseite geladen');
}

function setDone(key, on, label) {
  if (on) state.done[key] = new Date().toISOString();
  else delete state.done[key];
  state.done = store.saveDone(state.done);
  render();
  refreshReminders();
  const me = schedule.person(state.me);
  if (on && me) {
    toast(`✅ ${label.replace(/^\S+\s/, '')} erledigt`, {
      action: { label: 'WG sagen', run: () => openExternal(whatsappUrl(`✅ ${me.name}: ${label} ist erledigt!`), NATIVE) },
    });
  }
}

// ---------------------------------------------------------------- Kontext für edit.js und sheets.js

const ctx = {
  NATIVE,
  bundled: BUNDLED,
  state,
  payload: null,
  get plan() {
    return PLAN;
  },
  get web() {
    return WEB;
  },
  get config() {
    return CONFIG;
  },
  get schedule() {
    return schedule;
  },
  chip,
  toast,
  commit,
  render,
  share,
  handleIncoming,
  acceptImport,
  hasUnshared,
  differsFromWeb,
  savePrefs: () => store.savePrefs(state.prefs),
  refreshReminders: (opts) => refreshReminders(opts),
};

// ---------------------------------------------------------------- Android-App: Erinnerungen & Plan von der Webseite

const REMINDER_TOASTS = {
  on: '🔔 Erinnerungen sind an',
  off: '🔕 Erinnerungen sind aus',
  ask: 'Ohne Erlaubnis keine Erinnerungen',
  'no-permission': 'Benachrichtigungen sind blockiert',
  error: 'Das hat nicht geklappt',
};

let syncing = Promise.resolve();
function refreshReminders({ ask = false, announce = false } = {}) {
  if (!NATIVE) return Promise.resolve();
  // nacheinander, damit sich zwei Durchläufe nicht in die Quere kommen
  syncing = syncing.then(async () => {
    state.reminders = { status: 'busy' };
    if (route().view === 'erinnern') render();
    try {
      state.reminders = await syncReminders(schedule, state.me, {
        ask,
        reminders: state.prefs.reminders,
        done: new Set(Object.keys(state.done)),
      });
    } catch (err) {
      console.error('Erinnerungen:', err);
      state.reminders = { status: 'error' };
    }
    if (route().view === 'erinnern' && !document.activeElement?.closest?.('.rem-editor')) render();
    if (announce && REMINDER_TOASTS[state.reminders.status]) toast(REMINDER_TOASTS[state.reminders.status]);
  });
  return syncing;
}

let lastConfigCheck = 0;
async function updateConfigFromWeb() {
  if (!NATIVE || !CONFIG.siteUrl || Date.now() - lastConfigCheck < 10 * 60_000) return;
  lastConfigCheck = Date.now();
  const fresh = safePlan(await fetchConfig(CONFIG.siteUrl, (c) => safePlan(c) !== null));
  if (!fresh) return;
  const before = contentKey(PLAN);
  WEB = newerPlan(sanitizePlan(BUNDLED), fresh);
  choosePlan({ announce: true });
  if (contentKey(PLAN) !== before) {
    render();
    await refreshReminders();
  }
}

// ---------------------------------------------------------------- Aktionen

function downloadICS(personId) {
  const from = mondayOf(Math.max(state.today, schedule.startDay));
  const ics = buildCalendar(schedule, { personId: personId || null, from, to: from + 52 * 7 - 1 });
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `wg-putzplan-${personId || 'wg'}.ics`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const coreActions = {
  me(el) {
    const id = el.dataset.person;
    setMe(state.me === id ? null : id);
    render();
    // In der App: direkt nach Erlaubnis fragen und Erinnerungen einplanen
    if (NATIVE) refreshReminders({ ask: Boolean(state.me), announce: Boolean(state.me) });
  },
  done(el) {
    setDone(el.dataset.key, !state.done[el.dataset.key], el.dataset.label);
  },
  share() {
    share();
  },
  'share-copy'() {
    shareCopy();
  },
  'plan-reset-web'() {
    resetToWeb();
  },
  async 'notify-on'() {
    setRemindersWanted(true);
    await refreshReminders({ ask: true, announce: true });
  },
  async 'notify-off'() {
    setRemindersWanted(false);
    await refreshReminders({ announce: true });
  },
  async 'notify-test'() {
    try {
      const ok = await sendTestNotification();
      toast(ok ? 'Kommt in ein paar Sekunden …' : 'Benachrichtigungen sind blockiert');
    } catch {
      toast('Das hat nicht geklappt');
    }
  },
  async 'copy-week'(el) {
    const ok = await copyText(weekText(schedule.week(Number(el.dataset.week))));
    toast(ok ? 'Wochenplan kopiert ✓' : 'Kopieren hat nicht geklappt');
  },
  async 'copy-link'(el) {
    const ok = await copyText(el.dataset.url);
    toast(ok ? 'Link kopiert ✓' : 'Kopieren hat nicht geklappt');
  },
  download(el) {
    downloadICS(el.dataset.person);
    toast('Kalender-Datei wird geladen …');
  },
  print() {
    window.print();
  },
};

const actions = { ...coreActions, ...editActions, ...sheetActions };
const changes = { ...editChanges, ...sheetChanges };

document.addEventListener('click', (event) => {
  const el = event.target.closest('[data-action]');
  if (!el || !actions[el.dataset.action] || el.disabled) return;
  event.preventDefault();
  actions[el.dataset.action](el, ctx);
});

document.addEventListener('change', (event) => {
  const el = event.target.closest('[data-change]');
  if (el && changes[el.dataset.change]) changes[el.dataset.change](el, ctx);
});

document.addEventListener('submit', (event) => {
  const form = event.target.closest('[data-form]');
  if (!form || !editForms[form.dataset.form]) return;
  event.preventDefault();
  editForms[form.dataset.form](form, ctx);
});

// Nach Textfeld-Änderungen neu zeichnen, sobald man das Formular verlässt
document.addEventListener('focusout', () => {
  setTimeout(() => {
    if (!state.staleView) return;
    const active = document.activeElement;
    if (active && app.contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)) return;
    render();
  }, 0);
});

// ---------------------------------------------------------------- Start

async function checkFeeds() {
  if (!/^https?:$/.test(location.protocol)) {
    state.feedsOnline = false;
    return;
  }
  try {
    const res = await fetch('ics/all.ics', { method: 'HEAD', cache: 'no-store' });
    state.feedsOnline = res.ok;
  } catch {
    state.feedsOnline = false;
  }
}

/** Plan-Link im Browser (…/#plan=…): anzeigen und aus der Adresszeile nehmen. */
function consumeHashLink() {
  if (!/[#&]plan=/.test(location.hash)) return false;
  const href = location.href;
  history.replaceState(null, '', `${location.pathname}${location.search}#heute`);
  render();
  handleIncoming(href);
  return true;
}

window.addEventListener('hashchange', () => {
  if (consumeHashLink()) return;
  closeSheet();
  render();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (localToday() !== state.today) {
    state.today = localToday();
    renderStatic();
    render();
    refreshReminders(); // Erinnerungs-Fenster ein Stück weiterschieben
  }
  updateConfigFromWeb();
});
setInterval(() => {
  if (localToday() !== state.today && !isSheetOpen()) render();
}, 60_000);

async function start() {
  state.me = store.loadMe();
  initSheet();

  if (NATIVE) {
    document.documentElement.classList.add('native');
    handleBackButton(() => closeSheet());
    const cached = safePlan(await cachedConfig());
    if (cached) WEB = newerPlan(WEB, cached);
    state.feedsOnline = true;
  }

  choosePlan();
  if (state.me && !schedule.person(state.me)) setMe(null);
  render();

  if (NATIVE) {
    handleAppLinks((url) => handleIncoming(url));
    handleNotificationActions((actionId, extra) => {
      if (actionId === 'done' && extra?.done && !state.done[extra.done]) setDone(extra.done, true, extra.label ?? 'Aufgabe');
      else if (route().view !== 'heute') location.hash = '#heute';
    });
    await refreshReminders();
    await updateConfigFromWeb();
    return;
  }

  consumeHashLink();
  await checkFeeds();
  if (route().view === 'erinnern') render();
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

start();
