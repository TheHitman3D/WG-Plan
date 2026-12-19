import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CONFIG } from '../js/config.js';
import { createSchedule } from '../js/schedule.js';
import { fromYMD } from '../js/dates.js';
import {
  addPerson,
  addTask,
  applySwap,
  clearOverride,
  decodePlan,
  diffPlans,
  encodePlan,
  extractPayload,
  newerPlan,
  orderAt,
  removePerson,
  removeTask,
  sanitizePlan,
  setOrderFrom,
  sharedPart,
  slugId,
  toConfigModule,
  updatePerson,
  updateTask,
  withLocalKeys,
} from '../js/plan.js';

const base = sanitizePlan(CONFIG);
const names = (plan, y, m, d) => createSchedule(plan).week(fromYMD(y, m, d)).assignments.map((a) => a.person.name);
const KW53 = fromYMD(2026, 12, 28);

test('Die eingebaute config.js ist ein gültiger Plan', () => {
  assert.equal(base.title, 'WG-Putzplan');
  assert.deepEqual(base.rotation, ['flow', 'erik', 'jannik']);
  assert.equal(base.bath.enabled, true);
  assert.equal(base.siteUrl, undefined, 'siteUrl wird nicht geteilt');
  assert.equal(withLocalKeys(base, CONFIG).siteUrl, CONFIG.siteUrl);
});

test('Fremde Daten werden bereinigt oder abgelehnt', () => {
  const evil = {
    ...base,
    siteUrl: 'https://evil.example/',
    people: base.people.map((p, i) => (i === 0 ? { ...p, name: '<img src=x onerror=alert(1)>Flow\u0007', color: '#ABCDEF', hack: 1 } : p)),
  };
  const clean = sanitizePlan(evil);
  assert.equal(clean.siteUrl, undefined);
  assert.equal(clean.people[0].color, '#abcdef');
  assert.equal(clean.people[0].hack, undefined);
  assert.ok(!clean.people[0].name.includes('\u0007'));
  assert.ok(clean.people[0].name.length <= 24);

  assert.throws(() => sanitizePlan({ ...base, people: [{ ...base.people[0], color: 'red" onclick="x' }, ...base.people.slice(1)] }), /color/);
  assert.throws(() => sanitizePlan({ ...base, people: [{ ...base.people[0], id: '../x' }, ...base.people.slice(1)] }), /id/);
  assert.throws(() => sanitizePlan({ ...base, rotation: ['flow', 'niemand'] }), /niemand/);
  assert.throws(() => sanitizePlan(null), /Kein Plan/);
});

test('Plan-Link: hin und zurück, auch aus eingefügtem Text', async () => {
  const payload = await encodePlan(withLocalKeys(base, CONFIG));
  assert.match(payload, /^1[A-Za-z0-9_-]+$/);
  assert.ok(payload.length < 1500, `Link zu lang: ${payload.length}`);
  const back = await decodePlan(payload);
  assert.deepEqual(back, sharedPart(base));

  const chat = `Neuer Plan 👉 https://thehitman3d.github.io/WG-Plan/#plan=${payload} bitte öffnen`;
  assert.equal(extractPayload(chat), payload);
  assert.equal(extractPayload(`wgputzplan://plan?d=${payload}`), payload);
  assert.equal(extractPayload('hallo'), null);

  await assert.rejects(decodePlan('1AAAA'), /kaputt|unvollständig/);
  await assert.rejects(decodePlan('9abc'), /Format/);
});

test('Der neuere Plan gewinnt', () => {
  const old = { ...base, updatedAt: '2026-12-19T00:00:00.000Z' };
  const fresh = { ...base, updatedAt: '2026-12-20T10:00:00.000Z' };
  assert.equal(newerPlan(old, fresh), fresh);
  assert.equal(newerPlan(fresh, old), fresh);
  assert.equal(newerPlan(null, old), old);
});

test('Vertretung: Erik übernimmt Jannik den Spüler in KW 53', () => {
  const plan = applySwap(base, { target: { kind: 'task', monday: KW53, task: 'spueler' }, person: 'erik' });
  assert.deepEqual(names(plan, 2026, 12, 28), ['Erik', 'Erik', 'Flow']);
  assert.equal(plan.overrides[0].note, 'für Jannik');
  assert.deepEqual(names(clearOverride(plan, { kind: 'task', monday: KW53, task: 'spueler' }), 2026, 12, 28), ['Erik', 'Jannik', 'Flow']);
});

test('Tausch: Jannik macht dafür Eriks Saub. in KW 1', () => {
  const kw1 = fromYMD(2027, 1, 4);
  // KW 53: Saub. Erik, Spüler Jannik, Müll Flow – KW 1: Saub. Jannik, Spüler Flow, Müll Erik
  const plan = applySwap(base, {
    target: { kind: 'task', monday: KW53, task: 'spueler' },
    person: 'erik',
    back: { kind: 'task', monday: kw1, task: 'muell' },
  });
  assert.deepEqual(names(plan, 2026, 12, 28), ['Erik', 'Erik', 'Flow']);
  assert.deepEqual(names(plan, 2027, 1, 4), ['Jannik', 'Flow', 'Jannik']);
  assert.deepEqual(plan.overrides.map((o) => o.note), ['Tausch mit Jannik', 'Tausch mit Erik']);
});

test('Bad tauschen und Aufgabe entfallen lassen', () => {
  let plan = applySwap(base, { target: { kind: 'bath', y: 2026, m: 12 }, person: 'flow', note: 'Jannik in Holland' });
  assert.equal(createSchedule(plan).bath(2026, 12).person.name, 'Flow');
  plan = applySwap(plan, { target: { kind: 'task', monday: KW53, task: 'muell' }, person: null, note: 'Silvester' });
  const wk = createSchedule(plan).week(KW53);
  assert.equal(wk.assignments[2].person.id, '-');
  // gleiche Stelle nochmal setzen ersetzt den alten Eintrag
  plan = applySwap(plan, { target: { kind: 'task', monday: KW53, task: 'muell' }, person: 'jannik' });
  assert.equal(plan.overrides.filter((o) => o.task === 'muell').length, 1);
});

test('Neue Person ab KW 10: Wochen davor bleiben, Rotation läuft weiter', () => {
  const kw10 = fromYMD(2027, 3, 8);
  const { plan, id } = addPerson(base, { name: 'Lücia', from: kw10 });
  assert.equal(id, 'luecia');
  assert.equal(plan.people.at(-1).color.length, 7);
  assert.deepEqual(names(plan, 2027, 3, 1), ['Erik', 'Jannik', 'Flow']);
  assert.deepEqual(names(plan, 2027, 3, 8), ['Jannik', 'Flow', 'Erik']); // = alter Plan
  assert.deepEqual(names(plan, 2027, 3, 15), ['Flow', 'Erik', 'Lücia']); // Jannik frei
  assert.equal(plan.changes.length, 1);
});

test('Person zieht aus: verschwindet aus der Rotation, Geschichte bleibt', () => {
  const kw1 = fromYMD(2027, 1, 4);
  let plan = applySwap(base, { target: { kind: 'task', monday: fromYMD(2027, 1, 11), task: 'saub' }, person: 'jannik' });
  plan = removePerson(plan, { id: 'jannik', from: kw1 });
  assert.deepEqual(names(plan, 2026, 12, 28), ['Erik', 'Jannik', 'Flow']);
  assert.ok(!names(plan, 2027, 1, 4).includes('Jannik'));
  assert.ok(plan.people.some((p) => p.id === 'jannik'), 'bleibt für die Geschichte');
  assert.equal(plan.overrides.length, 0, 'künftige Tausche mit Jannik fallen weg');
  assert.deepEqual(createSchedule(plan).activePeople(fromYMD(2027, 2, 1)).map((p) => p.id), ['flow', 'erik']);

  // vor dem Start entfernt: ganz weg
  const gone = removePerson(base, { id: 'jannik', from: fromYMD(2026, 12, 14) });
  assert.ok(!gone.people.some((p) => p.id === 'jannik'));
  assert.deepEqual(gone.rotation, ['flow', 'erik']);
});

test('Reihenfolge ab einer Woche ändern – ohne Änderung kein Eintrag', () => {
  const kw2 = fromYMD(2027, 1, 11);
  const s = createSchedule(base);
  const current = orderAt(s, kw2);
  assert.deepEqual(current, ['flow', 'erik', 'jannik']);
  assert.equal(setOrderFrom(base, { from: kw2, order: current }).changes.length, 0);

  const plan = setOrderFrom(base, { from: kw2, order: ['erik', 'flow', 'jannik'], bathPerson: 'erik' });
  assert.deepEqual(names(plan, 2027, 1, 4), ['Jannik', 'Flow', 'Erik']);
  assert.deepEqual(names(plan, 2027, 1, 11), ['Erik', 'Flow', 'Jannik']);
  assert.equal(createSchedule(plan).bath(2027, 1).person.name, 'Erik');
  // gleiche Woche nochmal: ersetzt statt doppelt
  assert.equal(setOrderFrom(plan, { from: kw2, order: ['jannik', 'erik', 'flow'] }).changes.length, 1);
  // vor dem Start: ändert direkt den Start
  const early = setOrderFrom(base, { from: fromYMD(2026, 12, 21), order: ['erik', 'flow', 'jannik'] });
  assert.deepEqual(early.rotation, ['erik', 'flow', 'jannik']);
  assert.equal(early.changes.length, 0);
});

test('Aufgaben hinzufügen, umbenennen, wegfallen lassen', () => {
  const kw5 = fromYMD(2027, 2, 1);
  const added = addTask(base, { short: 'Pflanzen', name: 'Pflanzen gießen', emoji: '🪴', from: kw5 });
  assert.equal(added.id, 'pflanzen');
  let plan = added.plan;
  const s = createSchedule(plan);
  assert.equal(s.week(fromYMD(2027, 1, 25)).tasks.length, 3);
  assert.equal(s.week(kw5).tasks.length, 4);

  plan = updateTask(plan, 'muell', { short: 'Müll & Glas', emoji: '♻️' });
  assert.equal(plan.tasks.find((t) => t.id === 'muell').short, 'Müll & Glas');
  plan = removeTask(plan, { id: 'muell', from: kw5 });
  assert.equal(plan.tasks.find((t) => t.id === 'muell').until, '2027-02-01');
  // noch nie aktiv gewesen → ganz weg
  plan = removeTask(plan, { id: 'pflanzen', from: fromYMD(2027, 1, 4) });
  assert.ok(!plan.tasks.some((t) => t.id === 'pflanzen'));

  plan = updateTask(plan, 'bad', { days: 10, enabled: false });
  assert.equal(plan.bath.days, 10);
  assert.equal(createSchedule(plan).bath(2027, 1).active, false);
});

test('Personen umbenennen und einfärben', () => {
  const plan = updatePerson(base, 'jannik', { name: 'Yanic', color: '#123456', emoji: '🦊🦊' });
  assert.equal(plan.people[2].name, 'Yanic');
  assert.equal(plan.people[2].color, '#123456');
  assert.equal(plan.people[2].emoji, '🦊');
  assert.equal(updatePerson(base, 'jannik', { color: 'blau' }).people[2].color, base.people[2].color);
});

test('diffPlans beschreibt Änderungen verständlich', () => {
  let plan = applySwap(base, { target: { kind: 'task', monday: KW53, task: 'spueler' }, person: 'erik', note: 'Holland' });
  plan = updatePerson(plan, 'jannik', { name: 'Yanic' });
  plan = addTask(plan, { short: 'Pflanzen', from: fromYMD(2027, 2, 1) }).plan;
  const diff = diffPlans(base, plan);
  assert.ok(diff.some((d) => d.includes('Jannik heißt jetzt Yanic')), diff.join('\n'));
  assert.ok(diff.some((d) => d.startsWith('Tausch:') && d.includes('KW 53') && d.includes('Erik') && d.includes('Holland')), diff.join('\n'));
  assert.ok(diff.some((d) => d.includes('Neue Aufgabe') && d.includes('KW 5/27')), diff.join('\n'));
  assert.deepEqual(diffPlans(base, base), []);
  assert.ok(diffPlans(plan, base).some((d) => d.startsWith('Tausch aufgehoben')));
});

test('Export als config.js lässt sich wieder laden', async () => {
  const plan = addPerson(base, { name: 'Lucia', from: fromYMD(2027, 3, 8) }).plan;
  const source = toConfigModule(plan, CONFIG);
  const mod = await import(`data:text/javascript,${encodeURIComponent(source)}`);
  assert.equal(mod.CONFIG.siteUrl, CONFIG.siteUrl);
  assert.deepEqual(sanitizePlan(mod.CONFIG), plan);
});

test('slugId erzeugt eindeutige ids', () => {
  assert.equal(slugId('Jörg Müller', []), 'joerg-mueller');
  assert.equal(slugId('Flow', ['flow']), 'flow-2');
  assert.equal(slugId('Bad', []), 'bad-2');
  assert.equal(slugId('🙂', []), 'x');
});

test('Riesige Links (Zip-Bombe) werden abgelehnt', async () => {
  const zeros = new Uint8Array(2_000_000);
  const packed = new Uint8Array(await new Response(new Blob([zeros]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  let bin = '';
  for (const b of packed) bin += String.fromCharCode(b);
  const payload = `1${btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
  await assert.rejects(decodePlan(payload), /zu groß/);
});
