import { CONFIG as BUNDLED_CONFIG } from './config.js';
import { createSchedule } from './schedule.js';
import { buildCalendar } from './ics.js';
import { addMonths, daysInMonth, fromYMD, localToday, mondayOf, toYMD, weekday } from './dates.js';
import { MONTHS, WEEKDAYS, WEEKDAYS_LONG, formatDay, formatDayLong, formatRange, relDays } from './format.js';
import {
  cachedConfig,
  fetchConfig,
  handleBackButton,
  isNativeApp,
  sendTestNotification,
  setRemindersWanted,
  syncReminders,
} from './native.js';

const NATIVE = isNativeApp(); // läuft in der Android-App?
const VIEWS = ['heute', 'monat', 'jahr', 'erinnern'];
const ME_KEY = 'wg-putzplan:me';
const ACCENTS = ['var(--pink)', 'var(--peach)', 'var(--teal)']; // Jan–Apr, Mai–Aug, Sep–Dez

// In der App kann die Konfiguration zur Laufzeit von der Webseite aktualisiert werden.
let CONFIG = BUNDLED_CONFIG;
let schedule = createSchedule(CONFIG);
let startMonth = toYMD(schedule.startDay);

const app = document.getElementById('app');
const state = { today: localToday(), me: readMe(), feedsOnline: null, lastView: null, reminders: null };

// ---------------------------------------------------------------- Helfer

const esc = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function readMe() {
  try {
    const id = localStorage.getItem(ME_KEY);
    return schedule.person(id) ? id : null;
  } catch {
    return null;
  }
}

function saveMe(id) {
  state.me = id;
  try {
    if (id) localStorage.setItem(ME_KEY, id);
    else localStorage.removeItem(ME_KEY);
  } catch {
    /* privater Modus – egal */
  }
}

function chip(person, { size = '', override = null } = {}) {
  if (!person) return '<span class="chip chip-empty">–</span>';
  const me = person.id === state.me ? ' is-me' : '';
  const title = override ? ` title="${esc(override.note || 'Tausch')}"` : '';
  const swap = override ? '<span class="swap" aria-label="(getauscht)">⇄</span>' : '';
  return `<span class="chip ${size}${me}" data-person="${person.id}" style="--c:${person.color}"${title}>${esc(person.name)}${swap}</span>`;
}

const monthKey = ({ y, m }) => `${y}-${String(m).padStart(2, '0')}`;
const monthValue = ({ y, m }) => y * 12 + m;
const timeLabel = (time) => time.replace(/^0/, '');

function bathStatus(bath, today) {
  if (today < bath.from) return `startet ${relDays(bath.from - today)}`;
  if (today > bath.to) return 'erledigt';
  const left = bath.to - today;
  return left === 0 ? 'heute letzter Tag' : `läuft · noch ${left + 1} Tage`;
}

/** Bad-Zeiträume, die eine Woche berühren (Woche kann über zwei Monate gehen). */
function bathsInWeek(wk) {
  const months = [toYMD(wk.monday), toYMD(wk.sunday)];
  const result = [];
  for (const { y, m } of months) {
    const b = schedule.bath(y, m);
    if (b.active && b.from <= wk.sunday && b.to >= wk.monday && !result.some((x) => x.from === b.from)) result.push(b);
  }
  return result;
}

function appUrl() {
  if (NATIVE) return CONFIG.siteUrl ?? '';
  return /^https?:$/.test(location.protocol) ? location.href.split('#')[0] : '';
}

function weekText(wk) {
  const lines = [`🧹 WG-Putzplan · KW ${wk.kw.week} (${formatRange(wk.monday, wk.sunday)})`];
  for (const a of wk.assignments) lines.push(`${a.task.emoji} ${a.task.short}: ${a.person.name}`);
  for (const b of bathsInWeek(wk)) lines.push(`${b.task.emoji} Bad (${formatRange(b.from, b.to)}): ${b.person.name}`);
  const url = appUrl();
  if (url) lines.push('', `👉 ${url}`);
  return lines.join('\n');
}

// ---------------------------------------------------------------- Ansicht: Heute

function pickerHTML(me) {
  const buttons = schedule.people
    .map(
      (p) =>
        `<button type="button" class="chip chip-btn${p.id === state.me ? ' is-me' : ''}" data-action="me" data-person="${p.id}" style="--c:${p.color}" aria-pressed="${p.id === state.me}">${esc(p.name)}</button>`,
    )
    .join('');
  const text = me
    ? `Du bist <b>${esc(me.name)}</b>. Nicht du? Tipp auf deinen Namen.`
    : '<b>Wer bist du?</b> Dann zeig ich dir deine Aufgaben.';
  return `<section class="picker${me ? ' is-set' : ''}"><p>${text}</p><div class="chips">${buttons}</div></section>`;
}

function helloHTML(me, wk, bath, started) {
  const mine = wk.assignments.filter((a) => a.person.id === me.id);
  const tasks = mine.length
    ? `<ul class="hello-tasks">${mine.map((a) => `<li><span aria-hidden="true">${a.task.emoji}</span> ${esc(a.task.name)}</li>`).join('')}</ul>`
    : '<p class="hello-free">Du hast diese Woche frei 🎉</p>';

  let bathLine = '';
  if (bath.person.id === me.id && state.today <= bath.to) {
    bathLine = `<p class="hello-bath">🛁 Außerdem bist du mit dem <b>Bad</b> dran: ${formatRange(bath.from, bath.to)} · ${bathStatus(bath, state.today)}</p>`;
  } else {
    const nextBath = schedule.upcomingFor(me.id, wk.monday, 16).find((i) => i.kind === 'bath');
    if (nextBath) bathLine = `<p class="hello-bath muted">🛁 Dein nächstes Bad: ${formatRange(nextBath.from, nextBath.to)}</p>`;
  }

  return `
    <section class="hello" style="--c:${me.color}">
      <h2>Hey ${esc(me.name)} 👋</h2>
      <p class="hello-sub">${started ? 'Diese Woche bist du dran mit' : 'In der ersten Woche bist du dran mit'}</p>
      ${tasks}
      ${bathLine}
    </section>`;
}

function taskCard(a) {
  const mine = a.person.id === state.me ? ' mine' : '';
  return `
    <article class="card${mine}" style="--c:${a.person.color}">
      <span class="card-emoji" aria-hidden="true">${a.task.emoji}</span>
      <div class="card-body">
        <span class="card-label">${esc(a.task.short)}</span>
        <span class="card-title">${esc(a.task.name)}</span>
      </div>
      ${chip(a.person, { size: 'chip-lg', override: a.override })}
    </article>`;
}

function bathCard(bath) {
  const mine = bath.person.id === state.me ? ' mine' : '';
  const running = state.today >= bath.from && state.today <= bath.to;
  return `
    <article class="card card-bath${mine}${running ? ' running' : ''}" style="--c:${bath.person.color}">
      <span class="card-emoji" aria-hidden="true">${bath.task.emoji}</span>
      <div class="card-body">
        <span class="card-label">Bad · ${formatRange(bath.from, bath.to)}</span>
        <span class="card-title">${bathStatus(bath, state.today)}</span>
      </div>
      ${chip(bath.person, { size: 'chip-lg', override: bath.override })}
    </article>`;
}

function renderToday() {
  const { today } = state;
  const started = today >= schedule.startDay;
  const ref = Math.max(today, schedule.startDay);
  const wk = schedule.week(ref);
  const next = schedule.week(wk.monday + 7);
  const { y, m } = toYMD(ref);
  const bath = schedule.bath(y, m);
  const me = schedule.person(state.me);

  const untilChange = 7 - weekday(today);
  const changeText = started
    ? untilChange === 1 ? 'Wechsel morgen' : `Wechsel in ${untilChange} Tagen`
    : `Start ${relDays(schedule.startDay - today)}`;

  const upcoming = me
    ? schedule.upcomingFor(me.id, wk.monday, 6).map((item) => {
        const now = today >= item.from && today <= item.to;
        const label = item.kind === 'task' ? `KW ${item.week.kw.week} · ${formatRange(item.from, item.to)}` : formatRange(item.from, item.to);
        return `
          <li class="${item.kind === 'bath' ? 'up-bath' : ''}${now ? ' now' : ''}" style="--c:${me.color}">
            <span class="up-date">${label}</span>
            <span class="up-task"><span aria-hidden="true">${item.task.emoji}</span> ${esc(item.task.name)}${item.override ? ' <span class="swap">⇄</span>' : ''}</span>
            ${now ? '<span class="pill">jetzt</span>' : ''}
          </li>`;
      })
    : [];

  const waText = encodeURIComponent(weekText(wk));

  app.innerHTML = `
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
        ${wk.assignments.map(taskCard).join('')}
        ${bathCard(bath)}
      </div>
    </section>

    <section aria-labelledby="next-week">
      <div class="section-head">
        <h3 id="next-week">Nächste Woche</h3>
        <span class="muted">KW ${next.kw.week} · ${formatRange(next.monday, next.sunday)}</span>
      </div>
      <div class="mini-row">
        ${next.assignments.map((a) => `<div class="mini"><span>${a.task.emoji} ${esc(a.task.short)}</span>${chip(a.person, { override: a.override })}</div>`).join('')}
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
      <a class="btn btn-ghost" href="#erinnern">🔔 Erinnerungen einrichten</a>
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
    const tasks = wk.assignments.map((a, i) => `<td class="t${i === 0 ? ' sep' : ''}">${chip(a.person, { override: a.override })}</td>`).join('');
    rows.push(`<tr class="${current ? 'is-current' : ''}"><th class="kw" scope="row">${String(wk.kw.week).padStart(2, '0')}</th>${days}${tasks}</tr>`);
  }
  if (!rows.length) return '';

  const isThisMonth = monthValue(toYMD(today)) === monthValue({ y, m });
  const title = compact
    ? `<a href="#monat/${monthKey({ y, m })}">${MONTHS[m - 1]}</a>`
    : `${MONTHS[m - 1]} <span class="mc-year">${y}</span>`;
  const bathTag = bath.active
    ? `<div class="mc-bath"><span>Bad ${toYMD(bath.from).d}.–${toYMD(bath.to).d}.</span>${chip(bath.person, { override: bath.override })}</div>`
    : '';

  return `
    <article class="month-card${compact ? ' compact' : ''}${isThisMonth ? ' is-this-month' : ''}" style="--accent:${ACCENTS[Math.floor((m - 1) / 4)]};--bc:${bath.person.color}">
      <header class="mc-head"><h3>${title}</h3>${bathTag}</header>
      <table class="month-table">
        <colgroup><col class="c-kw">${'<col class="c-d">'.repeat(7)}${'<col class="c-t">'.repeat(schedule.tasks.length)}</colgroup>
        <thead><tr>
          <th scope="col" class="kw">KW</th>
          ${WEEKDAYS.map((d, i) => `<th scope="col"${i >= 5 ? ' class="we"' : ''}>${d}</th>`).join('')}
          ${schedule.tasks.map((t, i) => `<th scope="col"${i === 0 ? ' class="sep"' : ''} title="${esc(t.name)}">${esc(t.short)}</th>`).join('')}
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
    <section class="month-view">
      ${pager(
        `#monat/${monthKey(prev)}`,
        atStart,
        `<div class="pager-mid">${isRef ? 'Aktueller Monat' : '<a class="btn btn-ghost" href="#monat">Zum aktuellen Monat</a>'}</div>`,
        `#monat/${monthKey(next)}`,
        'Monat',
      )}
      ${monthCard(cur.y, cur.m)}
      <div class="actions">
        <a class="btn btn-ghost" href="#jahr/${cur.y}">Ganzes Jahr ${cur.y}</a>
      </div>
    </section>`;
  return cur.y;
}

// ---------------------------------------------------------------- Ansicht: Jahr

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
      ${NATIVE ? '' : `<div class="actions">
        <button type="button" class="btn" data-action="print">🖨️ Drucken / als PDF</button>
      </div>`}
    </section>`;
  return y;
}

// ---------------------------------------------------------------- Ansicht: Erinnern

function reminderSummary() {
  const r = CONFIG.reminders ?? {};
  const weekly = (r.weekly ?? []).map((x) => `${WEEKDAYS_LONG[x.day % 7].toLowerCase()}s um ${timeLabel(x.time)} Uhr`);
  const last = CONFIG.bath.days - 1;
  const bath = (r.bath ?? []).map((x) => {
    const when = x.day === 0 ? 'am ersten Tag' : x.day === last ? 'am letzten Tag' : `am ${x.day + 1}. Tag`;
    return `${when} um ${timeLabel(x.time)} Uhr`;
  });
  return { weekly: weekly.join(' und '), bath: bath.join(' und ') };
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
        ${NATIVE ? '' : `<button type="button" class="btn btn-ghost" data-action="download" data-person="${person ? person.id : ''}">⬇️ .ics-Datei laden</button>`}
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
  const r = reminderSummary();
  const s = state.reminders;
  let status;
  let buttons = '';

  if (!me) {
    status = '👤 Wähl zuerst unter „Heute“ deinen Namen aus – dann weiß die App, woran sie dich erinnern soll.';
    buttons = '<a class="btn btn-primary" href="#heute">Zu „Heute“</a>';
  } else if (!s || s.status === 'busy') {
    status = 'Einen Moment …';
  } else if (s.status === 'on') {
    status = `✅ <b>Aktiv für ${esc(me.name)}.</b>${s.next ? ` Nächste Erinnerung: ${formatNext(s.next)} – ${esc(s.next.title)}` : ''}`;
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
    <article class="notify-card" style="--c:${me ? me.color : 'var(--teal)'}">
      <h3>Benachrichtigungen</h3>
      <p>Die App erinnert dich <b>${esc(r.weekly)}</b> an deine Aufgabe für die Woche – und beim Bad <b>${esc(r.bath)}</b>.
        Ein Tausch im Plan wird automatisch übernommen.</p>
      <p class="notify-status">${status}</p>
      ${buttons ? `<div class="feed-actions">${buttons}</div>` : ''}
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
  const people = [...schedule.people].sort((a, b) => (b.id === state.me) - (a.id === state.me));
  const r = reminderSummary();
  const feeds = `
      <div class="feed-grid">
        ${people.map((p) => feedCard({ id: p.id, person: p, color: p.color, subtitle: 'Persönlich · mit Erinnerungen' })).join('')}
        ${feedCard({ id: 'all', title: 'Ganze WG', color: 'var(--teal)', subtitle: 'Alle Aufgaben · ohne Erinnerungen' })}
      </div>`;

  if (NATIVE) {
    app.innerHTML = `
      <section class="remind">
        <div class="intro"><h2>Erinnerungen</h2></div>
        ${notifyCard()}
        <div class="section-head"><h3>Lieber im Kalender?</h3></div>
        <p class="muted">Du kannst deinen Plan zusätzlich als Kalender abonnieren, z.&nbsp;B. mit der App <b>ICSx⁵</b>: „Link kopieren“ → in ICSx⁵ auf <b>+</b> → einfügen.</p>
        ${feeds}
      </section>`;
    return toYMD(Math.max(state.today, schedule.startDay)).y;
  }

  const android = /Android/i.test(navigator.userAgent);
  app.innerHTML = `
    <section class="remind">
      <div class="intro">
        <h2>Erinnerungen aufs Handy</h2>
        <p>Dein Handy meldet sich <b>${esc(r.weekly)}</b> mit deiner Aufgabe für die Woche – und wenn du mit dem Bad dran bist <b>${esc(r.bath)}</b>.
          Mit <b>Android</b> geht das am einfachsten über die App. Mit dem <b>iPhone</b> (oder wenn du lieber deinen Kalender nutzt)
          abonnierst du deinen persönlichen Plan als Kalender. Ändert sich der Plan (z.&nbsp;B. durch einen Tausch), aktualisieren sich App und Abo von selbst.</p>
      </div>
      ${android ? appCard() : ''}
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
        <p>Importiert die nächsten 12 Monate auf einmal. Spätere Änderungen kommen so aber nicht an – das Abo ist besser.</p>
        <h4>🏠 Als Web-App auf den Homescreen</h4>
        <p>iPhone: in Safari <b>Teilen → Zum Home-Bildschirm</b>. Android: im Chrome-Menü <b>App installieren</b>.</p>
      </details>
    </section>`;

  return toYMD(Math.max(state.today, schedule.startDay)).y;
}

// ---------------------------------------------------------------- Routing & Rendern

function route() {
  const [view, arg] = decodeURIComponent(location.hash.replace(/^#\/?/, '')).split('/');
  return { view: VIEWS.includes(view) ? view : 'heute', arg };
}

function render() {
  state.today = localToday();
  const { view, arg } = route();
  document.body.dataset.view = view;
  document.querySelectorAll('.tabs a').forEach((a) => {
    if (a.dataset.view === view) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });

  const renderers = { heute: renderToday, monat: renderMonth, jahr: renderYear, erinnern: renderRemind };
  const year = renderers[view](arg);
  document.getElementById('hero-year').textContent = year;

  if (state.lastView !== null && state.lastView !== view) window.scrollTo({ top: 0 });
  state.lastView = view;
}

function renderStatic() {
  document.getElementById('legend').innerHTML = schedule.people.map((p) => chip(p)).join('');
  document.getElementById('footer-legend').textContent = schedule.tasks.map((t) => `${t.short} = ${t.name}`).join('  •  ');
  document.getElementById('footer-bath').textContent = `Baddienst: jeweils an den letzten ${CONFIG.bath.days} Kalendertagen des Monats.`;
}

// ---------------------------------------------------------------- Aktionen

let toastTimer;
function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;opacity:0;top:0';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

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

// ---------------------------------------------------------------- Android-App: Erinnerungen & Konfiguration

function isValidConfig(config) {
  try {
    createSchedule(config);
    return true;
  } catch {
    return false;
  }
}

function applyConfig(config) {
  CONFIG = config;
  schedule = createSchedule(config);
  startMonth = toYMD(schedule.startDay);
  if (!schedule.person(state.me)) state.me = null;
}

const REMINDER_TOASTS = {
  on: '🔔 Erinnerungen sind an',
  off: '🔕 Erinnerungen sind aus',
  ask: 'Ohne Erlaubnis keine Erinnerungen',
  'no-permission': 'Benachrichtigungen sind blockiert',
  error: 'Das hat nicht geklappt',
};

async function refreshReminders({ ask = false, announce = false } = {}) {
  if (!NATIVE) return;
  state.reminders = { status: 'busy' };
  if (route().view === 'erinnern') render();
  try {
    state.reminders = await syncReminders(schedule, state.me, { ask });
  } catch (err) {
    console.error('Erinnerungen:', err);
    state.reminders = { status: 'error' };
  }
  if (route().view === 'erinnern') render();
  if (announce && REMINDER_TOASTS[state.reminders.status]) toast(REMINDER_TOASTS[state.reminders.status]);
}

let lastConfigCheck = 0;
async function updateConfigFromWeb() {
  if (!NATIVE || !CONFIG.siteUrl || Date.now() - lastConfigCheck < 10 * 60_000) return;
  lastConfigCheck = Date.now();
  const fresh = await fetchConfig(CONFIG.siteUrl, isValidConfig);
  if (!fresh) return;
  applyConfig(fresh);
  renderStatic();
  render();
  await refreshReminders();
}

const actions = {
  me(el) {
    const id = el.dataset.person;
    saveMe(state.me === id ? null : id);
    render();
    // In der App: direkt nach Erlaubnis fragen und Erinnerungen einplanen
    if (NATIVE) refreshReminders({ ask: Boolean(state.me), announce: Boolean(state.me) });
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

document.addEventListener('click', (event) => {
  const el = event.target.closest('[data-action]');
  if (!el || !actions[el.dataset.action]) return;
  event.preventDefault();
  actions[el.dataset.action](el);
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

window.addEventListener('hashchange', render);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (localToday() !== state.today) {
    render();
    refreshReminders(); // Erinnerungs-Fenster ein Stück weiterschieben
  }
  updateConfigFromWeb();
});
setInterval(() => {
  if (localToday() !== state.today) render();
}, 60_000);

async function start() {
  if (NATIVE) {
    document.documentElement.classList.add('native');
    handleBackButton();
    const cached = await cachedConfig();
    if (cached && isValidConfig(cached)) applyConfig(cached);
    state.feedsOnline = true;
  }

  renderStatic();
  render();

  if (NATIVE) {
    await refreshReminders();
    await updateConfigFromWeb();
    return;
  }

  await checkFeeds();
  if (route().view === 'erinnern') render();
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

start();
