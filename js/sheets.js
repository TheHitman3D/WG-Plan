// Dialoge: Tauschen/Vertreten und „Neuer Plan per Link“.

import { localToday, mondayOf, toYMD } from './dates.js';
import { MONTHS, formatDayLong, formatRange } from './format.js';
import { appIntentLink, applySwap, assignmentOf, clearOverride, diffPlans } from './plan.js';
import { closeSheet, esc, openSheet, parseTarget, targetKey, updateSheet } from './ui.js';

const APP_ID = 'io.github.thehitman3d.wgputzplan';

// ------------------------------------------------------------ Hilfen

/** Wochen zur Auswahl („KW 52 · ab 21. Dez.“), ab der laufenden bzw. ersten Woche. */
export function weekOptions(schedule, today, { count = 26, skipCurrent = false, selected = null } = {}) {
  let monday = Math.max(mondayOf(today), schedule.startDay);
  if (skipCurrent && monday === mondayOf(today) && today > schedule.startDay) monday += 7;
  const out = [];
  for (let i = 0; i < count; i++, monday += 7) {
    const wk = schedule.week(monday);
    const { d, m } = toYMD(monday);
    const sel = selected === monday ? ' selected' : '';
    out.push(`<option value="${monday}"${sel}>KW ${wk.kw.week} · ab ${d}. ${MONTHS[m - 1].slice(0, 3)}. ${toYMD(monday).y}</option>`);
  }
  return out.join('');
}

function describeTarget(schedule, target) {
  if (target.kind === 'bath') {
    const b = schedule.bath(target.y, target.m);
    return { emoji: b.task.emoji, title: `${b.task.name} · ${MONTHS[target.m - 1]}`, sub: `${b.task.short} · ${formatRange(b.from, b.to)}`, short: `${b.task.short} im ${MONTHS[target.m - 1]}` };
  }
  const wk = schedule.week(target.monday);
  const a = wk.assignments.find((x) => x.task.id === target.task);
  const task = a?.task ?? schedule.tasks.find((t) => t.id === target.task);
  return { emoji: task.emoji, title: task.name, sub: `KW ${wk.kw.week} · ${formatRange(wk.monday, wk.sunday)}`, short: `${task.short} in KW ${wk.kw.week}` };
}

const itemTarget = (item) => (item.kind === 'bath' ? { kind: 'bath', y: item.bath.y, m: item.bath.m } : { kind: 'task', monday: item.from, task: item.task.id });

// ------------------------------------------------------------ Tauschen

let swap = null; // { target, person, pickTarget }

function swapHTML(ctx) {
  const { schedule, state } = ctx;
  const { target } = swap;
  const current = assignmentOf(schedule, target);
  const info = describeTarget(schedule, target);
  const people = schedule.activePeople(state.today);
  const a = current.person;
  const picked = swap.person === undefined ? null : swap.person === null ? { none: true } : schedule.person(swap.person);

  let picker = '';
  if (swap.pickTarget) {
    const opts = [];
    const first = Math.max(mondayOf(state.today), schedule.startDay);
    for (let w = 0; w < 10; w++) {
      const wk = schedule.week(first + w * 7);
      const group = wk.assignments
        .map((x) => {
          const key = targetKey({ kind: 'task', monday: wk.monday, task: x.task.id });
          return `<option value="${esc(key)}"${key === targetKey(target) ? ' selected' : ''}>${esc(x.task.emoji)} ${esc(x.task.short)} – ${esc(x.person.name)}</option>`;
        })
        .join('');
      opts.push(`<optgroup label="KW ${wk.kw.week} · ${formatRange(wk.monday, wk.sunday)}">${group}</optgroup>`);
    }
    if (schedule.bathEnabled) {
      let { y, m } = toYMD(first);
      const baths = [];
      for (let i = 0; i < 6; i++) {
        const b = schedule.bath(y, m);
        if (b.to >= state.today) {
          const key = targetKey({ kind: 'bath', y, m });
          baths.push(`<option value="${esc(key)}"${key === targetKey(target) ? ' selected' : ''}>${esc(b.task.emoji)} ${MONTHS[m - 1]} (${formatRange(b.from, b.to)}) – ${esc(b.person.name)}</option>`);
        }
        ({ y, m } = m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 });
      }
      opts.push(`<optgroup label="${esc(schedule.bathTask.short)}">${baths.join('')}</optgroup>`);
    }
    picker = `<label class="field"><span>Was?</span><select data-change="swap-target">${opts.join('')}</select></label>`;
  }

  const chips = people
    .map((p) => {
      const on = swap.person === p.id;
      return `<button type="button" class="chip chip-btn${on ? ' is-me' : ''}" data-action="swap-pick" data-person="${esc(p.id)}" style="--c:${p.color}" aria-pressed="${on}">${p.emoji ? `${esc(p.emoji)} ` : ''}${esc(p.name)}</button>`;
    })
    .join('');
  const noneOn = swap.person === null;

  let back = '';
  if (picked && !picked.none && picked.id !== a.id && !a.none) {
    const from = target.kind === 'bath' ? schedule.bath(target.y, target.m).from : target.monday;
    const items = schedule
      .upcomingFor(picked.id, Math.max(mondayOf(state.today), from - 21), 12)
      .filter((item) => targetKey(itemTarget(item)) !== targetKey(target) && item.to >= state.today)
      .slice(0, 8);
    const rows = items.map((item) => {
      const t = describeTarget(schedule, itemTarget(item));
      return `<label class="choice"><input type="radio" name="swap-back" value="${esc(targetKey(itemTarget(item)))}"><span>${esc(a.name)} macht dafür ${esc(picked.name)}s <b>${esc(item.task.emoji)} ${esc(t.short)}</b> <span class="muted">(${formatRange(item.from, item.to)})</span></span></label>`;
    });
    back = `
      <h4>Und im Gegenzug?</h4>
      <div class="choices">
        <label class="choice"><input type="radio" name="swap-back" value="" checked><span>Nichts – ${esc(picked.name)} springt einfach ein</span></label>
        ${rows.join('')}
      </div>`;
  }

  const same = picked && !picked.none && picked.id === a.id;
  const canSave = swap.person !== undefined && !same;
  return `
    <header class="sheet-head">
      <span class="sheet-emoji" aria-hidden="true">${esc(info.emoji)}</span>
      <div><h3>${esc(info.title)}</h3><p class="muted">${esc(info.sub)}</p></div>
      <button type="button" class="sheet-x" data-action="sheet-close" aria-label="Schließen">✕</button>
    </header>
    ${picker}
    <p class="sheet-now">Eingeteilt: ${ctx.chip(current.regular)}${current.override ? ` · jetzt: ${ctx.chip(a, { override: current.override })}${current.override.note ? ` <span class="muted">„${esc(current.override.note)}“</span>` : ''}` : ''}</p>
    <h4>Wer übernimmt?</h4>
    <div class="chips">${chips}<button type="button" class="chip chip-btn chip-none${noneOn ? ' is-me' : ''}" data-action="swap-pick" data-person="-" aria-pressed="${noneOn}">Entfällt</button></div>
    ${same ? `<p class="muted small">${esc(a.name)} ist hier sowieso dran.</p>` : ''}
    ${back}
    <label class="field"><span>Notiz <span class="muted">(optional)</span></span><input id="swap-note" maxlength="60" placeholder="z. B. bin im Urlaub" value="${esc(swap.note ?? '')}"></label>
    <div class="sheet-actions">
      <button type="button" class="btn btn-primary" data-action="swap-save"${canSave ? '' : ' disabled'}>Speichern</button>
      ${current.override ? '<button type="button" class="btn" data-action="swap-reset">Tausch aufheben</button>' : ''}
      <button type="button" class="btn btn-ghost" data-action="sheet-close">Abbrechen</button>
    </div>`;
}

const readNote = () => document.getElementById('swap-note')?.value.trim() ?? '';

export function openSwap(ctx, target, { pickTarget = false } = {}) {
  if (!target || !assignmentOf(ctx.schedule, target)) return;
  swap = { target, person: undefined, note: '', pickTarget };
  openSheet(swapHTML(ctx), { label: 'Tauschen' });
}

// ------------------------------------------------------------ Plan per Link

let incoming = null;

export function openImport(ctx, plan) {
  incoming = plan;
  const { schedule } = ctx;
  const changes = diffPlans(ctx.plan, plan);
  const by = plan.updatedBy ? (plan.people.find((p) => p.id === plan.updatedBy)?.name ?? '') : '';
  const when = plan.updatedAt ? new Date(plan.updatedAt) : null;
  const whenText = when ? `${formatDayLong(localToday(when))}, ${when.getHours()}:${String(when.getMinutes()).padStart(2, '0')} Uhr` : '';
  const older = (plan.updatedAt ?? '') < (ctx.plan.updatedAt ?? '');
  const shown = changes.slice(0, 14);
  const androidWeb = !ctx.NATIVE && /Android/i.test(navigator.userAgent) && ctx.payload;

  openSheet(`
    <header class="sheet-head">
      <span class="sheet-emoji" aria-hidden="true">📥</span>
      <div><h3>Neuer Plan-Stand</h3><p class="muted">${by ? `von ${esc(by)} · ` : ''}${esc(whenText)}</p></div>
      <button type="button" class="sheet-x" data-action="sheet-close" aria-label="Schließen">✕</button>
    </header>
    ${older ? `<div class="banner warn">⚠️ Dieser Link ist älter als dein Plan. Wenn du ihn übernimmst, gehen neuere Änderungen auf deinem Handy verloren.</div>` : ''}
    ${changes.length
      ? `<p>Das ändert sich:</p><ul class="diff">${shown.map((c) => `<li>${esc(c)}</li>`).join('')}${changes.length > shown.length ? `<li class="muted">… und ${changes.length - shown.length} weitere</li>` : ''}</ul>`
      : '<p>Inhaltlich ist alles gleich wie bei dir.</p>'}
    <div class="sheet-actions">
      <button type="button" class="btn btn-primary" data-action="import-accept">Übernehmen</button>
      ${androidWeb ? `<a class="btn" href="${esc(appIntentLink(ctx.payload, APP_ID, location.href.split('#')[0]))}">📱 In der App öffnen</a>` : ''}
      <button type="button" class="btn btn-ghost" data-action="sheet-close">Abbrechen</button>
    </div>
    ${schedule && !ctx.NATIVE ? '<p class="muted small">Der Plan wird auf diesem Gerät gespeichert. Kalender-Abos zeigen weiter den Stand der Webseite.</p>' : ''}`, { label: 'Neuer Plan' });
}

// ------------------------------------------------------------ Aktionen

export const sheetActions = {
  'sheet-close'() {
    closeSheet();
  },
  swap(el, ctx) {
    openSwap(ctx, parseTarget(el.dataset.target));
  },
  'swap-new'(el, ctx) {
    const { schedule, state } = ctx;
    const wk = schedule.week(Math.max(state.today, schedule.startDay));
    const first = wk.assignments.find((a) => a.person.id === state.me) ?? wk.assignments[0];
    if (!first) return;
    openSwap(ctx, { kind: 'task', monday: wk.monday, task: first.task.id }, { pickTarget: true });
  },
  'swap-pick'(el, ctx) {
    swap.note = readNote();
    const id = el.dataset.person;
    const value = id === '-' ? null : id;
    swap.person = swap.person === value ? undefined : value;
    updateSheet(swapHTML(ctx));
  },
  'swap-save'(el, ctx) {
    if (swap.person === undefined) return;
    const backKey = document.querySelector('#sheet input[name="swap-back"]:checked')?.value || '';
    const back = backKey ? parseTarget(backKey) : null;
    const note = readNote();
    const { schedule } = ctx;
    const current = assignmentOf(schedule, swap.target);
    const info = describeTarget(schedule, swap.target);
    const who = swap.person === null ? null : schedule.person(swap.person);
    try {
      const next = applySwap(ctx.plan, { target: swap.target, person: swap.person, note, back });
      let message = who ? `${who.name} übernimmt ${info.short}` : `${info.short} entfällt`;
      if (back && who) message = `Getauscht: ${who.name} ⇄ ${current.person.name}`;
      if (ctx.commit(next, message)) closeSheet();
    } catch (err) {
      ctx.toast(err.message);
    }
  },
  'swap-reset'(el, ctx) {
    const info = describeTarget(ctx.schedule, swap.target);
    if (ctx.commit(clearOverride(ctx.plan, swap.target), `Tausch aufgehoben: ${info.short}`)) closeSheet();
  },
  'import-accept'(el, ctx) {
    if (!incoming) return;
    ctx.acceptImport(incoming);
    incoming = null;
    closeSheet();
  },
};

export const sheetChanges = {
  'swap-target'(el, ctx) {
    const target = parseTarget(el.value);
    if (!target) return;
    swap = { ...swap, target, person: undefined, note: readNote() };
    updateSheet(swapHTML(ctx));
  },
};
