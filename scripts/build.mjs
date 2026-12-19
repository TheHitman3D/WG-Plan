// Baut die fertige Seite – inklusive der Kalender-Abos (ics/*.ics).
// Aufruf:  node scripts/build.mjs [Zielordner] [--app]
//   ohne --app: Webseite nach _site/ (für GitHub Pages)
//   mit  --app: App-Inhalt nach www/ (für die Android-App, ohne Kalender-Dateien)

import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CONFIG } from '../js/config.js';
import { createSchedule } from '../js/schedule.js';
import { buildCalendar } from '../js/ics.js';
import { fromYMD, localToday, toISODate, toYMD } from '../js/dates.js';

const args = process.argv.slice(2);
const forApp = args.includes('--app');
const target = args.find((a) => !a.startsWith('--')) ?? (forApp ? 'www' : '_site');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.resolve(root, target);
if (root === out || root.startsWith(out + path.sep)) {
  throw new Error(`Zielordner ${out} würde das Projekt überschreiben.`);
}

const FILES = ['index.html', 'manifest.webmanifest', 'sw.js', 'css', 'js', 'assets'];

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
for (const file of FILES) await cp(path.join(root, file), path.join(out, file), { recursive: true });

if (forApp) {
  console.log(`✓ App-Inhalt gebaut: ${path.relative(root, out)}`);
} else {
  await writeFile(path.join(out, '.nojekyll'), '');

  // Kalender: ab 90 Tagen zurück bis Ende übernächsten Jahres.
  // Der GitHub-Workflow baut monatlich neu, damit die Abos nie auslaufen.
  const schedule = createSchedule(CONFIG);
  const today = localToday();
  const from = Math.max(schedule.startDay, today - 90);
  const to = fromYMD(toYMD(today).y + 2, 12, 31);

  await mkdir(path.join(out, 'ics'));
  for (const personId of [null, ...CONFIG.people.map((p) => p.id)]) {
    const name = `${personId ?? 'all'}.ics`;
    await writeFile(path.join(out, 'ics', name), buildCalendar(schedule, { personId, from, to }));
  }

  console.log(`✓ Seite gebaut: ${path.relative(root, out) || out}`);
  console.log(`✓ Kalender ${toISODate(from)} bis ${toISODate(to)}: all, ${CONFIG.people.map((p) => p.id).join(', ')}`);
}
