// Kleine Bausteine für die Oberfläche (ohne App-Zustand).

export const esc = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Farbe nur, wenn sie wirklich eine ist (Schutz vor kaputten Plänen). */
export const safeColor = (color) => (/^#[0-9a-f]{6}$/i.test(color) ? color : '#888888');

/** Ziel eines Tauschs als Text für data-Attribute: "task:20808:spueler" / "bath:2026:12". */
export const targetKey = (t) => (t.kind === 'bath' ? `bath:${t.y}:${t.m}` : `task:${t.monday}:${t.task}`);
export function parseTarget(key) {
  const [kind, a, b] = String(key).split(':');
  if (kind === 'bath') return { kind, y: Number(a), m: Number(b) };
  if (kind === 'task') return { kind, monday: Number(a), task: b };
  return null;
}

/**
 * Namens-Chip. Mit `target` wird er zum Knopf, der den Tausch-Dialog öffnet.
 */
export function chip(person, { me = null, size = '', override = null, target = null } = {}) {
  if (!person) return '<span class="chip chip-empty">–</span>';
  const cls = ['chip', size, person.id === me ? 'is-me' : '', person.none ? 'chip-none' : ''].filter(Boolean).join(' ');
  const title = override ? ` title="${esc(override.note || 'Tausch')}"` : '';
  const swap = override ? '<span class="swap" aria-label="(getauscht)">⇄</span>' : '';
  const emoji = person.emoji ? `<span class="chip-emoji" aria-hidden="true">${esc(person.emoji)}</span>` : '';
  const inner = `${emoji}${esc(person.name)}${swap}`;
  const style = person.none ? '' : ` style="--c:${safeColor(person.color)}"`;
  if (target) {
    return `<button type="button" class="${cls} chip-tap" data-action="swap" data-target="${esc(targetKey(target))}" data-person="${esc(person.id)}"${style}${title} aria-label="${esc(person.name)} – tippen zum Tauschen">${inner}</button>`;
  }
  return `<span class="${cls}" data-person="${esc(person.id)}"${style}${title}>${inner}</span>`;
}

// ------------------------------------------------------------ Toast (mit optionalem Knopf)

let toastTimer;
export function toast(message, { action = null, duration = action ? 6000 : 2200 } = {}) {
  const el = document.getElementById('toast');
  el.innerHTML = `<span>${esc(message)}</span>${action ? `<button type="button" class="toast-btn">${esc(action.label)}</button>` : ''}`;
  el.classList.toggle('has-action', Boolean(action));
  if (action) {
    el.querySelector('.toast-btn').addEventListener('click', () => {
      el.classList.remove('show');
      action.run();
    }, { once: true });
  }
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), duration);
}

// ------------------------------------------------------------ Zwischenablage & Links

export async function copyText(text) {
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

/** Öffnet WhatsApp & Co. In der App übernimmt Android, im Browser ein neuer Tab. */
export function openExternal(url, native) {
  if (native) window.location.href = url;
  else window.open(url, '_blank', 'noopener');
}

export const whatsappUrl = (text) => `https://wa.me/?text=${encodeURIComponent(text)}`;

// ------------------------------------------------------------ Dialog von unten ("Sheet")

const sheet = () => document.getElementById('sheet');

export function openSheet(html, { label = '' } = {}) {
  const el = sheet();
  el.querySelector('.sheet-body').innerHTML = html;
  el.setAttribute('aria-label', label);
  if (!el.open) {
    if (typeof el.showModal === 'function') el.showModal();
    else el.setAttribute('open', '');
  }
  document.documentElement.classList.add('sheet-open');
}

export function updateSheet(html) {
  const body = sheet().querySelector('.sheet-body');
  const scroll = body.scrollTop;
  body.innerHTML = html;
  body.scrollTop = scroll;
}

export function closeSheet() {
  const el = sheet();
  if (!el.open) return false;
  if (typeof el.close === 'function') el.close();
  else el.removeAttribute('open');
  document.documentElement.classList.remove('sheet-open');
  return true;
}

export const isSheetOpen = () => sheet().open;

/** Klick neben das Sheet schließt es. */
export function initSheet(onClose) {
  const el = sheet();
  el.addEventListener('click', (event) => {
    if (event.target === el) closeSheet();
  });
  el.addEventListener('close', () => {
    document.documentElement.classList.remove('sheet-open');
    onClose?.();
  });
}
