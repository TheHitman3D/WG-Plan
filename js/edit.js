// Ansicht „Anpassen“: Plan der WG bearbeiten, teilen und persönliche Einstellungen.

import { createSchedule } from './schedule.js';
import { mondayOf, parseISODate, toYMD } from './dates.js';
import { MONTHS, WEEKDAYS_LONG, formatRange } from './format.js';
import {
  LIMITS,
  addPerson,
  addTask,
  clearOverride,
  firstBathMonth,
  nextColor,
  orderAt,
  removeChange,
  removePerson,
  removeTask,
  setOrderFrom,
  toConfigModule,
  updateMeta,
  updatePerson,
  updateTask,
} from './plan.js';
import { closeSheet, copyText, esc, openSheet, targetKey } from './ui.js';
import { weekOptions } from './sheets.js';

const kwLabel = (schedule, day) => {
  const { kw } = schedule.week(day);
  return `KW ${kw.week}/${String(kw.year).slice(2)}`;
};
const defaultFrom = (schedule, today) => {
  const monday = mondayOf(today);
  return today < schedule.startDay ? schedule.startDay : monday + 7;
};

// Entwurf für die Reihenfolge (erst mit „Übernehmen“ gespeichert)
let draft = null; // { from, order, bath, rev }

function ensureDraft(ctx, from = null) {
  const { schedule, state } = ctx;
  if (draft && draft.rev === state.rev && (from === null || draft.from === from)) return draft;
  const monday = from ?? defaultFrom(schedule, state.today);
  const month = firstBathMonth(schedule, monday);
  draft = { from: monday, order: orderAt(schedule, monday), bath: schedule.bathEnabled ? schedule.bath(month.y, month.m).regular.id : '', rev: state.rev };
  return draft;
}

function draftPlan(ctx) {
  try {
    return setOrderFrom(ctx.plan, { from: draft.from, order: draft.order, bathPerson: draft.bath || null });
  } catch {
    return ctx.plan;
  }
}

// ------------------------------------------------------------ Abschnitte

function shareSection(ctx) {
  const { plan, state } = ctx;
  const by = plan.updatedBy ? ctx.schedule.person(plan.updatedBy)?.name : '';
  const when = plan.updatedAt ? new Date(plan.updatedAt) : null;
  const stand = !ctx.differsFromWeb()
    ? 'wie auf der Webseite'
    : when
    ? `${when.toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' })}, ${when.toLocaleTimeString('de-DE', { hour: 'numeric', minute: '2-digit' })} Uhr${by ? ` · von ${esc(by)}` : ''}`
    : 'Standard';
  const unshared = ctx.hasUnshared();
  const differsFromWeb = ctx.differsFromWeb();
  return `
    <article class="edit-card share-card${unshared ? ' is-unshared' : ''}">
      <h3>📤 Mit der WG teilen</h3>
      <p>${unshared
        ? '<b>Deine Änderungen sind erst auf deinem Handy.</b> Schick sie als Link in den WG-Chat – wer ihn antippt, hat den neuen Plan.'
        : 'Änderungen gelten sofort auf deinem Handy. Damit die anderen sie bekommen, schickst du danach einen Link in den WG-Chat.'}</p>
      <p class="muted small">Stand: ${stand}</p>
      <div class="btn-row">
        <button type="button" class="btn btn-wa" data-action="share">An die WG schicken</button>
        <button type="button" class="btn" data-action="share-copy">🔗 Link kopieren</button>
      </div>
      <details class="mini-details">
        <summary>Link bekommen, aber er öffnet sich nicht?</summary>
        <form class="inline-form" data-form="import-link">
          <input name="link" placeholder="Link hier einfügen" autocomplete="off" aria-label="Plan-Link">
          <button class="btn">Öffnen</button>
        </form>
      </details>
      ${differsFromWeb ? `<details class="mini-details"><summary>Zurück zum Plan der Webseite</summary>
        <p class="muted small">Verwirft alle Änderungen auf diesem Gerät und lädt den Plan, der auf der Webseite steht.</p>
        <button type="button" class="btn" data-action="plan-reset-web">↩︎ Plan der Webseite laden</button></details>` : ''}
    </article>`;
}

function meSection(ctx) {
  const { schedule, state } = ctx;
  const people = schedule.activePeople(state.today);
  const chips = people
    .map((p) => `<button type="button" class="chip chip-btn${p.id === state.me ? ' is-me' : ''}" data-action="me" data-person="${esc(p.id)}" style="--c:${p.color}" aria-pressed="${p.id === state.me}">${p.emoji ? `${esc(p.emoji)} ` : ''}${esc(p.name)}</button>`)
    .join('');
  const views = [['heute', 'Heute'], ['monat', 'Monat'], ['jahr', 'Jahr']]
    .map(([v, l]) => `<option value="${v}"${state.prefs.startView === v ? ' selected' : ''}>${l}</option>`)
    .join('');
  return `
    <article class="edit-card">
      <h3>👤 Für mich</h3>
      <p class="muted small">Nur auf diesem Gerät – wird nicht geteilt.</p>
      <div class="field"><span>Ich bin</span><div class="chips">${chips}</div></div>
      <label class="field"><span>Beim Öffnen zeigen</span><select data-change="pref-start">${views}</select></label>
      ${ctx.NATIVE ? '<p><a class="btn btn-ghost" href="#erinnern">⏰ Erinnerungszeiten einstellen</a></p>' : ''}
    </article>`;
}

function swapsSection(ctx) {
  const { schedule, plan, state } = ctx;
  const thisWeek = mondayOf(state.today);
  const rows = [];
  let past = 0;
  for (const o of plan.overrides) {
    const day = parseISODate(o.date);
    const isBath = schedule.bathTask && o.task === schedule.bathTask.id;
    const target = isBath ? { kind: 'bath', ...toYMD(day) } : { kind: 'task', monday: mondayOf(day), task: o.task };
    const end = isBath ? schedule.bath(target.y, target.m).to : target.monday + 6;
    if (end < thisWeek) {
      past++;
      continue;
    }
    let label;
    let regular;
    let person;
    if (isBath) {
      const b = schedule.bath(target.y, target.m);
      label = `${b.task.emoji} ${b.task.short} ${MONTHS[target.m - 1]}`;
      regular = b.regular;
      person = b.person;
    } else {
      const wk = schedule.week(target.monday);
      const a = wk.assignments.find((x) => x.task.id === o.task);
      if (!a) continue;
      label = `${a.task.emoji} ${a.task.short} · KW ${wk.kw.week}`;
      regular = a.regular;
      person = a.person;
    }
    rows.push(`
      <li>
        <span class="swap-what">${esc(label)}</span>
        <span class="swap-who">${ctx.chip(person, { target })} <span class="muted">statt ${esc(regular.name)}</span>${o.note ? ` <span class="muted">„${esc(o.note)}“</span>` : ''}</span>
        <button type="button" class="icon-btn" data-action="override-clear" data-target="${esc(targetKey(target))}" aria-label="Tausch aufheben" title="Tausch aufheben">✕</button>
      </li>`);
  }
  return `
    <article class="edit-card">
      <h3>⇄ Tausch & Vertretung</h3>
      <p class="muted small">Tipp im Plan einfach auf einen Namen – oder hier:</p>
      <div class="btn-row"><button type="button" class="btn btn-primary" data-action="swap-new">➕ Neuer Tausch</button></div>
      ${rows.length ? `<ul class="swap-list">${rows.join('')}</ul>` : '<p class="muted">Gerade ist nichts getauscht.</p>'}
      ${past ? `<p class="muted small">${past} frühere${past === 1 ? 'r' : ''} Tausch${past === 1 ? '' : 'e'} bleiben im Plan gespeichert.</p>` : ''}
    </article>`;
}

function peopleSection(ctx) {
  const { schedule, plan, state } = ctx;
  const active = schedule.activePeople(state.today);
  const former = plan.people.filter((p) => !active.includes(p));
  const rows = active
    .map(
      (p) => `
      <div class="edit-row" style="--c:${p.color}">
        <input type="color" class="color-in" value="${p.color}" data-change="person-color" data-id="${esc(p.id)}" aria-label="Farbe von ${esc(p.name)}">
        <input class="emoji-in" value="${esc(p.emoji ?? '')}" placeholder="🙂" data-change="person-emoji" data-id="${esc(p.id)}" aria-label="Emoji von ${esc(p.name)}">
        <input class="name-in" value="${esc(p.name)}" maxlength="${LIMITS.name}" data-change="person-name" data-id="${esc(p.id)}" aria-label="Name">
        <button type="button" class="icon-btn" data-action="person-remove" data-id="${esc(p.id)}" aria-label="${esc(p.name)} aus dem Plan nehmen" title="Zieht aus">✕</button>
      </div>`,
    )
    .join('');
  return `
    <article class="edit-card">
      <h3>🏠 Mitbewohner</h3>
      <p class="muted small">Name, Farbe und Emoji ändern sich überall – auch rückwirkend.</p>
      <div class="edit-rows">${rows}</div>
      ${former.length ? `<p class="muted small">Früher dabei: ${former.map((p) => `${esc(p.name)} <button type="button" class="link-btn" data-action="person-readd" data-id="${esc(p.id)}">wieder aufnehmen</button>`).join(' · ')}</p>` : ''}
      ${plan.people.length < LIMITS.people ? `
      <form class="add-form" data-form="add-person">
        <input type="color" class="color-in" name="color" value="${nextColor(plan)}" aria-label="Farbe">
        <input name="name" placeholder="Neue Person" maxlength="${LIMITS.name}" required aria-label="Name der neuen Person">
        <label class="from-sel"><span>macht mit ab</span><select name="from">${weekOptions(schedule, state.today, { selected: defaultFrom(schedule, state.today) })}</select></label>
        <button class="btn">➕ Einziehen</button>
      </form>` : ''}
    </article>`;
}

function tasksSection(ctx) {
  const { schedule, plan, state } = ctx;
  const ref = Math.max(state.today, schedule.startDay);
  const active = plan.tasks.filter((t) => !t.until || parseISODate(t.until) > mondayOf(ref));
  const rows = active
    .map((t) => {
      const from = t.from && parseISODate(t.from) > mondayOf(ref) ? ` <span class="muted small">ab ${kwLabel(schedule, parseISODate(t.from))}</span>` : '';
      const until = t.until ? ` <span class="muted small">bis ${kwLabel(schedule, parseISODate(t.until) - 7)}</span>` : '';
      return `
      <div class="edit-row">
        <input class="emoji-in" value="${esc(t.emoji)}" data-change="task-emoji" data-id="${esc(t.id)}" aria-label="Emoji">
        <input class="short-in" value="${esc(t.short)}" maxlength="${LIMITS.short}" data-change="task-short" data-id="${esc(t.id)}" aria-label="Kurzname">
        <input class="name-in" value="${esc(t.name)}" maxlength="${LIMITS.taskName}" data-change="task-name" data-id="${esc(t.id)}" aria-label="Beschreibung">
        <button type="button" class="icon-btn" data-action="task-remove" data-id="${esc(t.id)}" aria-label="${esc(t.short)} entfernen" title="Entfernen">✕</button>
        ${from || until ? `<span class="row-note">${from}${until}</span>` : ''}
      </div>`;
    })
    .join('');
  return `
    <article class="edit-card">
      <h3>🧽 Wöchentliche Aufgaben</h3>
      <p class="muted small">Jede Woche rückt jede Aufgabe eine Person weiter. Kurzname = Spalte im Plan.</p>
      <div class="edit-rows">${rows || '<p class="muted">Keine Aufgaben.</p>'}</div>
      ${plan.tasks.length < LIMITS.tasks ? `
      <form class="add-form" data-form="add-task">
        <input class="emoji-in" name="emoji" placeholder="✨" aria-label="Emoji">
        <input class="short-in" name="short" placeholder="Kurzname" maxlength="${LIMITS.short}" required aria-label="Kurzname">
        <input class="name-in" name="name" placeholder="Beschreibung (z. B. Pflanzen gießen)" maxlength="${LIMITS.taskName}" aria-label="Beschreibung">
        <label class="from-sel"><span>ab</span><select name="from">${weekOptions(schedule, state.today, { selected: defaultFrom(schedule, state.today) })}</select></label>
        <button class="btn">➕ Aufgabe</button>
      </form>` : ''}
    </article>`;
}

function orderSection(ctx) {
  const { schedule, plan, state } = ctx;
  const d = ensureDraft(ctx);
  const preview = createSchedule(draftPlan(ctx));
  const people = schedule.activePeople(state.today);
  const inOrder = new Set(d.order);
  const name = (pid) => esc(schedule.person(pid)?.name ?? pid);

  const list = d.order
    .map(
      (pid, i) => `
      <li style="--c:${schedule.person(pid)?.color}">
        <span class="order-n">${i + 1}</span>${ctx.chip(schedule.person(pid))}
        <span class="order-btns">
          <button type="button" class="icon-btn" data-action="order-move" data-i="${i}" data-dir="-1" aria-label="nach oben"${i === 0 ? ' disabled' : ''}>↑</button>
          <button type="button" class="icon-btn" data-action="order-move" data-i="${i}" data-dir="1" aria-label="nach unten"${i === d.order.length - 1 ? ' disabled' : ''}>↓</button>
          <button type="button" class="icon-btn" data-action="order-toggle" data-id="${esc(pid)}" aria-label="aussetzen"${d.order.length === 1 ? ' disabled' : ''}>✕</button>
        </span>
      </li>`,
    )
    .join('');
  const out = people.filter((p) => !inOrder.has(p.id));
  const weeks = [0, 1, 2, 3]
    .map((k) => {
      const wk = preview.week(d.from + k * 7);
      return `<tr><th scope="row">KW ${wk.kw.week}</th>${wk.assignments.map((a) => `<td>${ctx.chip(a.person)}</td>`).join('')}</tr>`;
    })
    .join('');
  const tasksHead = preview.week(d.from).tasks.map((t) => `<th scope="col">${esc(t.emoji)} ${esc(t.short)}</th>`).join('');
  let bath = '';
  if (schedule.bathEnabled) {
    const first = firstBathMonth(schedule, d.from);
    const months = [0, 1, 2].map((k) => {
      const mi = first.y * 12 + first.m - 1 + k;
      const b = preview.bath(Math.floor(mi / 12), (mi % 12) + 1);
      return `<span>${MONTHS[b.m - 1].slice(0, 3)}: ${ctx.chip(b.person)}</span>`;
    });
    const opts = d.order.map((pid) => `<option value="${esc(pid)}"${pid === d.bath ? ' selected' : ''}>${name(pid)}</option>`).join('');
    bath = `
      <label class="field"><span>${esc(schedule.bathTask.emoji)} ${esc(schedule.bathTask.short)} im ${MONTHS[first.m - 1]} macht</span><select data-change="order-bath">${opts}</select></label>
      <p class="order-bath">${months.join('')}</p>`;
  }
  const changes = plan.changes
    .map(
      (c) => `<li><span>Ab ${kwLabel(schedule, parseISODate(c.from))} <span class="muted">(${formatRange(parseISODate(c.from), parseISODate(c.from) + 6).split(' – ')[0]})</span>: ${c.rotation.map(name).join(' → ')}</span>
        <button type="button" class="icon-btn" data-action="change-remove" data-from="${c.from}" aria-label="zurücknehmen" title="zurücknehmen">✕</button></li>`,
    )
    .join('');
  const dirty = JSON.stringify(draftPlan(ctx).changes) !== JSON.stringify(plan.changes) || JSON.stringify(draftPlan(ctx).rotation) !== JSON.stringify(plan.rotation) || JSON.stringify(draftPlan(ctx).bathAnchor) !== JSON.stringify(plan.bathAnchor);

  return `
    <article class="edit-card">
      <h3>🔁 Reihenfolge</h3>
      <p class="muted small">Platz 1 macht in der ersten Woche die erste Aufgabe, Platz 2 die zweite … Danach rückt jede Aufgabe pro Woche einen Platz weiter. Wochen davor bleiben, wie sie waren.</p>
      <label class="field"><span>Gilt ab</span><select data-change="order-from">${weekOptions(schedule, state.today, { selected: d.from })}</select></label>
      <ol class="order-list">${list}</ol>
      ${out.length ? `<p class="muted small">Setzt aus: ${out.map((p) => `<button type="button" class="link-btn" data-action="order-toggle" data-id="${esc(p.id)}">${esc(p.name)} wieder rein</button>`).join(' · ')}</p>` : ''}
      <div class="table-scroll"><table class="order-preview"><thead><tr><th></th>${tasksHead}</tr></thead><tbody>${weeks}</tbody></table></div>
      ${bath}
      <div class="btn-row">
        <button type="button" class="btn btn-primary" data-action="order-apply"${dirty ? '' : ' disabled'}>Übernehmen</button>
        <button type="button" class="btn btn-ghost" data-action="order-reset"${dirty ? '' : ' disabled'}>Verwerfen</button>
      </div>
      ${changes ? `<h4>Geplante Änderungen</h4><ul class="change-list">${changes}</ul>` : ''}
    </article>`;
}

function bathSection(ctx) {
  const { plan } = ctx;
  const b = plan.bath;
  return `
    <article class="edit-card">
      <h3>${esc(b.emoji)} Monatsaufgabe</h3>
      <label class="switch"><input type="checkbox" data-change="bath-enabled"${b.enabled ? ' checked' : ''}><span>Gibt es (jeweils am Monatsende)</span></label>
      ${b.enabled ? `
      <div class="edit-row">
        <input class="emoji-in" value="${esc(b.emoji)}" data-change="task-emoji" data-id="${esc(b.id)}" aria-label="Emoji">
        <input class="short-in" value="${esc(b.short)}" maxlength="${LIMITS.short}" data-change="task-short" data-id="${esc(b.id)}" aria-label="Kurzname">
        <input class="name-in" value="${esc(b.name)}" maxlength="${LIMITS.taskName}" data-change="task-name" data-id="${esc(b.id)}" aria-label="Beschreibung">
      </div>
      <label class="field"><span>Wie viele Tage?</span><span class="days-in"><input type="number" min="1" max="28" value="${b.days}" data-change="bath-days" aria-label="Tage"> letzte Tage im Monat</span></label>` : ''}
    </article>`;
}

function looksSection(ctx) {
  const { plan } = ctx;
  const n = plan.notice;
  return `
    <article class="edit-card">
      <h3>🎨 Kopf & Hinweis</h3>
      <label class="field"><span>Titel</span><input value="${esc(plan.title)}" maxlength="${LIMITS.title}" data-change="meta-title"></label>
      <label class="switch"><input type="checkbox" data-change="notice-on"${n ? ' checked' : ''}><span>Hinweis-Kasten oben zeigen</span></label>
      ${n ? `
      <label class="field"><span>Überschrift</span><input value="${esc(n.title)}" maxlength="${LIMITS.noticeTitle}" data-change="notice-title"></label>
      <label class="field"><span>Text <span class="muted">(„+♥“ am Zeilenanfang wird pink)</span></span><textarea rows="3" maxlength="${LIMITS.noticeText}" data-change="notice-text">${esc(n.text)}</textarea></label>` : ''}
    </article>`;
}

function adminSection(ctx) {
  if (!ctx.bundled.siteUrl) return '';
  return `
    <details class="edit-card admin">
      <summary><h3>🛠️ Für die Webseite</h3></summary>
      <p class="muted small">Die Webseite und die Kalender-Abos (iPhone) kennen nur den Plan aus <code>js/config.js</code> auf GitHub.
        Damit sie den Stand von hier bekommen: kopieren → auf GitHub <code>js/config.js</code> öffnen → ✏️ bearbeiten → alles ersetzen → „Commit changes“.</p>
      <div class="btn-row"><button type="button" class="btn" data-action="export-config">📋 config.js kopieren</button></div>
    </details>`;
}

export function renderEdit(ctx) {
  return `
    <section class="edit">
      <div class="intro">
        <h2>Anpassen</h2>
        <p>Namen, Aufgaben, Reihenfolge, Tausch – alles hier. Was du änderst, gilt sofort bei dir. Danach den Link an die WG schicken.</p>
      </div>
      <div class="edit-grid">
        ${shareSection(ctx)}
        ${swapsSection(ctx)}
        ${meSection(ctx)}
        ${peopleSection(ctx)}
        ${tasksSection(ctx)}
        ${orderSection(ctx)}
        ${bathSection(ctx)}
        ${looksSection(ctx)}
        ${adminSection(ctx)}
      </div>
    </section>`;
}

// ------------------------------------------------------------ Erinnerungszeiten (persönlich, nur App)

function reminderRows(kind, list, lastDay) {
  const days =
    kind === 'bath'
      ? [[-1, 'Abend davor'], ...Array.from({ length: lastDay + 1 }, (_, i) => [i, i === 0 ? '1. Tag' : i === lastDay ? 'Letzter Tag' : `${i + 1}. Tag`])]
      : [[-1, 'Sonntag davor'], ...WEEKDAYS_LONG.map((d, i) => [i, d])];
  return list
    .map(
      (r, i) => `
      <div class="rem-row">
        <select data-change="rem-day" data-kind="${kind}" data-i="${i}" aria-label="Tag">${days.map(([v, l]) => `<option value="${v}"${v === r.day ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <input type="time" value="${r.time}" data-change="rem-time" data-kind="${kind}" data-i="${i}" aria-label="Uhrzeit">
        <button type="button" class="icon-btn" data-action="rem-del" data-kind="${kind}" data-i="${i}" aria-label="Erinnerung löschen">✕</button>
      </div>`,
    )
    .join('');
}

export function effectiveReminders(ctx) {
  const own = ctx.state.prefs.reminders;
  const base = own ?? ctx.config.reminders ?? {};
  return { weekly: [...(base.weekly ?? [])], bath: [...(base.bath ?? [])] };
}

export function remindersEditor(ctx) {
  const r = effectiveReminders(ctx);
  const lastDay = (ctx.schedule.bathTask?.days ?? 7) - 1;
  const own = Boolean(ctx.state.prefs.reminders);
  return `
    <details class="rem-editor"${own ? ' open' : ''}>
      <summary>⏰ Zeiten anpassen${own ? ' <span class="pill">eigene</span>' : ''}</summary>
      <h4>Wochenaufgabe</h4>
      ${reminderRows('weekly', r.weekly, lastDay) || '<p class="muted small">Keine Erinnerung.</p>'}
      <button type="button" class="link-btn" data-action="rem-add" data-kind="weekly">+ Erinnerung</button>
      ${ctx.schedule.bathEnabled ? `
      <h4>${esc(ctx.schedule.bathTask.emoji)} ${esc(ctx.schedule.bathTask.short)}</h4>
      ${reminderRows('bath', r.bath, lastDay) || '<p class="muted small">Keine Erinnerung.</p>'}
      <button type="button" class="link-btn" data-action="rem-add" data-kind="bath">+ Erinnerung</button>` : ''}
      ${own ? '<p><button type="button" class="btn btn-ghost" data-action="rem-reset">Standardzeiten der WG nehmen</button></p>' : ''}
      <p class="muted small">Gilt nur für dein Handy. Hast du eine Aufgabe abgehakt, kommen dafür keine Erinnerungen mehr.</p>
    </details>`;
}

function saveReminders(ctx, r) {
  ctx.state.prefs.reminders = {
    weekly: r.weekly.map(({ day, time }) => ({ day, time })).sort((a, b) => a.day - b.day || a.time.localeCompare(b.time)),
    bath: r.bath.map(({ day, time }) => ({ day, time })).sort((a, b) => a.day - b.day || a.time.localeCompare(b.time)),
  };
  ctx.savePrefs();
  ctx.render();
  ctx.refreshReminders();
}

// ------------------------------------------------------------ Bestätigen „ab wann?“

let pending = null;
function askFrom(ctx, { title, text, button, run }) {
  pending = run;
  openSheet(`
    <header class="sheet-head"><div><h3>${esc(title)}</h3></div><button type="button" class="sheet-x" data-action="sheet-close" aria-label="Schließen">✕</button></header>
    <p>${text}</p>
    <label class="field"><span>Ab</span><select id="ask-from">${weekOptions(ctx.schedule, ctx.state.today, { selected: defaultFrom(ctx.schedule, ctx.state.today) })}</select></label>
    <div class="sheet-actions">
      <button type="button" class="btn btn-primary" data-action="ask-confirm">${esc(button)}</button>
      <button type="button" class="btn btn-ghost" data-action="sheet-close">Abbrechen</button>
    </div>`);
}

// ------------------------------------------------------------ Aktionen, Eingaben, Formulare

export const editActions = {
  'ask-confirm'(el, ctx) {
    const from = Number(document.getElementById('ask-from')?.value);
    const run = pending;
    pending = null;
    closeSheet();
    run?.(from);
  },
  'person-remove'(el, ctx) {
    const person = ctx.schedule.person(el.dataset.id);
    askFrom(ctx, {
      title: `${person.name} zieht aus?`,
      text: `Ab der gewählten Woche ist <b>${esc(person.name)}</b> nicht mehr im Plan, die anderen übernehmen. Die Wochen davor bleiben, wie sie waren.`,
      button: 'Aus dem Plan nehmen',
      run: (from) => ctx.commit(removePerson(ctx.plan, { id: person.id, from }), `${person.name} ist ab ${kwLabel(ctx.schedule, from)} nicht mehr im Plan`),
    });
  },
  'person-readd'(el, ctx) {
    const person = ctx.schedule.person(el.dataset.id);
    askFrom(ctx, {
      title: `${person.name} wieder dabei?`,
      text: `${esc(person.name)} kommt ab der gewählten Woche wieder in die Reihenfolge (ans Ende).`,
      button: 'Wieder aufnehmen',
      run: (from) => {
        const order = [...orderAt(ctx.schedule, from), person.id];
        ctx.commit(setOrderFrom(ctx.plan, { from, order }), `${person.name} ist ab ${kwLabel(ctx.schedule, from)} wieder dabei`);
      },
    });
  },
  'task-remove'(el, ctx) {
    const task = ctx.plan.tasks.find((t) => t.id === el.dataset.id);
    askFrom(ctx, {
      title: `${task.emoji} ${task.short} entfernen?`,
      text: 'Ab der gewählten Woche gibt es die Aufgabe nicht mehr. In den Wochen davor bleibt sie stehen.',
      button: 'Entfernen',
      run: (from) => ctx.commit(removeTask(ctx.plan, { id: task.id, from }), `${task.short} fällt ab ${kwLabel(ctx.schedule, from)} weg`),
    });
  },
  'override-clear'(el, ctx) {
    const target = el.dataset.target.split(':');
    const t = target[0] === 'bath' ? { kind: 'bath', y: Number(target[1]), m: Number(target[2]) } : { kind: 'task', monday: Number(target[1]), task: target[2] };
    ctx.commit(clearOverride(ctx.plan, t), 'Tausch aufgehoben');
  },
  'order-move'(el, ctx) {
    const d = ensureDraft(ctx);
    const i = Number(el.dataset.i);
    const j = i + Number(el.dataset.dir);
    if (j < 0 || j >= d.order.length) return;
    [d.order[i], d.order[j]] = [d.order[j], d.order[i]];
    ctx.render();
  },
  'order-toggle'(el, ctx) {
    const d = ensureDraft(ctx);
    const id = el.dataset.id;
    if (d.order.includes(id)) {
      if (d.order.length === 1) return;
      d.order = d.order.filter((x) => x !== id);
      if (d.bath === id) d.bath = d.order[0];
    } else {
      d.order.push(id);
    }
    ctx.render();
  },
  'order-apply'(el, ctx) {
    const d = ensureDraft(ctx);
    const next = draftPlan(ctx);
    const label = kwLabel(ctx.schedule, d.from);
    draft = null;
    ctx.commit(next, `Neue Reihenfolge ab ${label}`);
  },
  'order-reset'(el, ctx) {
    draft = null;
    ctx.render();
  },
  'change-remove'(el, ctx) {
    draft = null;
    ctx.commit(removeChange(ctx.plan, el.dataset.from), 'Änderung der Reihenfolge zurückgenommen');
  },
  async 'export-config'(el, ctx) {
    const ok = await copyText(toConfigModule(ctx.plan, ctx.bundled));
    ctx.toast(ok ? 'config.js kopiert ✓ – jetzt auf GitHub einfügen' : 'Kopieren hat nicht geklappt');
  },
  'rem-add'(el, ctx) {
    const r = effectiveReminders(ctx);
    const kind = el.dataset.kind;
    if (r[kind].length >= 5) return;
    r[kind].push(kind === 'bath' ? { day: (ctx.schedule.bathTask?.days ?? 7) - 1, time: '18:00' } : { day: 3, time: '18:00' });
    saveReminders(ctx, r);
  },
  'rem-del'(el, ctx) {
    const r = effectiveReminders(ctx);
    r[el.dataset.kind].splice(Number(el.dataset.i), 1);
    saveReminders(ctx, r);
  },
  'rem-reset'(el, ctx) {
    ctx.state.prefs.reminders = null;
    ctx.savePrefs();
    ctx.render();
    ctx.refreshReminders();
    ctx.toast('Standardzeiten der WG ✓');
  },
};

// Textfelder: speichern, aber erst neu zeichnen, wenn man das Feld verlässt (sonst springt der Fokus weg)
const commitField = (ctx, next, message) => ctx.commit(next, message, { rerender: false }) || ctx.render();

export const editChanges = {
  'person-name'(el, ctx) {
    const p = ctx.schedule.person(el.dataset.id);
    if (el.value.trim() && el.value.trim() !== p.name) commitField(ctx, updatePerson(ctx.plan, p.id, { name: el.value }), `${p.name} heißt jetzt ${el.value.trim()}`);
    else el.value = p.name;
  },
  'person-color'(el, ctx) {
    commitField(ctx, updatePerson(ctx.plan, el.dataset.id, { color: el.value }), 'Farbe geändert');
  },
  'person-emoji'(el, ctx) {
    commitField(ctx, updatePerson(ctx.plan, el.dataset.id, { emoji: el.value }), 'Emoji geändert');
  },
  'task-emoji'(el, ctx) {
    commitField(ctx, updateTask(ctx.plan, el.dataset.id, { emoji: el.value }), 'Emoji geändert');
  },
  'task-short'(el, ctx) {
    if (!el.value.trim()) return ctx.render();
    commitField(ctx, updateTask(ctx.plan, el.dataset.id, { short: el.value }), 'Aufgabe umbenannt');
  },
  'task-name'(el, ctx) {
    commitField(ctx, updateTask(ctx.plan, el.dataset.id, { name: el.value }), 'Aufgabe umbenannt');
  },
  'bath-enabled'(el, ctx) {
    ctx.commit(updateTask(ctx.plan, ctx.plan.bath.id, { enabled: el.checked }), el.checked ? `${ctx.plan.bath.short} ist wieder im Plan` : `${ctx.plan.bath.short} ist aus dem Plan`);
  },
  'bath-days'(el, ctx) {
    commitField(ctx, updateTask(ctx.plan, ctx.plan.bath.id, { days: el.value }), 'Tage geändert');
  },
  'meta-title'(el, ctx) {
    commitField(ctx, updateMeta(ctx.plan, { title: el.value }), 'Titel geändert');
  },
  'notice-on'(el, ctx) {
    const notice = el.checked ? { title: 'Hinweis', text: 'Bitte haltet euch an den Plan 💚' } : null;
    ctx.commit(updateMeta(ctx.plan, { notice }), el.checked ? 'Hinweis-Kasten an' : 'Hinweis-Kasten aus');
  },
  'notice-title'(el, ctx) {
    commitField(ctx, updateMeta(ctx.plan, { notice: { ...ctx.plan.notice, title: el.value } }), 'Hinweis geändert');
  },
  'notice-text'(el, ctx) {
    commitField(ctx, updateMeta(ctx.plan, { notice: { ...ctx.plan.notice, text: el.value } }), 'Hinweis geändert');
  },
  'pref-start'(el, ctx) {
    ctx.state.prefs.startView = el.value;
    ctx.savePrefs();
    ctx.toast('Gespeichert ✓');
  },
  'order-from'(el, ctx) {
    draft = null;
    ensureDraft(ctx, Number(el.value));
    ctx.render();
  },
  'order-bath'(el, ctx) {
    ensureDraft(ctx).bath = el.value;
    ctx.render();
  },
  'rem-day'(el, ctx) {
    const r = effectiveReminders(ctx);
    r[el.dataset.kind][Number(el.dataset.i)] = { ...r[el.dataset.kind][Number(el.dataset.i)], day: Number(el.value) };
    saveReminders(ctx, r);
  },
  'rem-time'(el, ctx) {
    if (!/^\d{2}:\d{2}$/.test(el.value)) return;
    const r = effectiveReminders(ctx);
    r[el.dataset.kind][Number(el.dataset.i)] = { ...r[el.dataset.kind][Number(el.dataset.i)], time: el.value };
    saveReminders(ctx, r);
  },
};

export const editForms = {
  'add-person'(form, ctx) {
    const data = new FormData(form);
    const name = String(data.get('name') ?? '').trim();
    if (!name) return;
    try {
      const { plan } = addPerson(ctx.plan, { name, color: String(data.get('color')), from: Number(data.get('from')) });
      ctx.commit(plan, `${name} ist ab ${kwLabel(ctx.schedule, Number(data.get('from')))} dabei 🎉`);
    } catch (err) {
      ctx.toast(err.message);
    }
  },
  'add-task'(form, ctx) {
    const data = new FormData(form);
    const short = String(data.get('short') ?? '').trim();
    if (!short) return;
    try {
      const { plan } = addTask(ctx.plan, { short, name: String(data.get('name') ?? ''), emoji: String(data.get('emoji') ?? ''), from: Number(data.get('from')) });
      ctx.commit(plan, `Neue Aufgabe: ${short}`);
    } catch (err) {
      ctx.toast(err.message);
    }
  },
  'import-link'(form, ctx) {
    const link = String(new FormData(form).get('link') ?? '');
    ctx.handleIncoming(link).then((ok) => {
      if (!ok) ctx.toast('Das ist kein Plan-Link');
    });
  },
};

