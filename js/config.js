// Zentrale Einstellungen des WG-Putzplans.
// Das meiste lässt sich auch direkt in der App unter „Anpassen“ ändern und per
// Link an die WG schicken. Diese Datei ist der Stand für Webseite und Kalender-Abos.
//
// WICHTIG: Wer hier etwas ändert, setzt `updatedAt` auf die aktuelle Zeit.
// Apps mit einem neueren Stand (z. B. nach einem Tausch per Link) behalten sonst ihren.

export const CONFIG = {
  updatedAt: '2026-12-19T00:00:00.000Z',

  title: 'WG-Putzplan',

  // Kasten oben im Kopf. Eine Zeile mit „+♥“ am Anfang wird pink.
  notice: {
    title: 'Küchendienst',
    text: '+♥ Lucia will appreciate this\nHalte dich bitte an deinen Küchendienst.',
  },

  people: [
    { id: 'flow', name: 'Flow', color: '#cba8f4' },
    { id: 'erik', name: 'Erik', color: '#97e4bf' },
    { id: 'jannik', name: 'Jannik', color: '#ffc28c' },
  ],

  // Wöchentliche Aufgaben – Wechsel immer montags.
  tasks: [
    { id: 'saub', short: 'Saub.', name: 'Allgemeine Sauberkeit', emoji: '🧽' },
    { id: 'spueler', short: 'Spüler', name: 'Geschirrspüler', emoji: '🍽️' },
    { id: 'muell', short: 'Müll', name: 'Müll runterbringen', emoji: '🗑️' },
  ],

  // Baddienst: an den letzten `days` Kalendertagen jedes Monats.
  bath: { id: 'bad', short: 'Bad', name: 'Bad putzen', emoji: '🛁', days: 7, enabled: true },

  // Erster Tag des Plans (muss ein Montag sein): KW 52/2026.
  start: '2026-12-21',

  // Reihenfolge der Rotation. In der Startwoche bekommt Aufgabe 1 (Saub.)
  // die erste Person, Aufgabe 2 (Spüler) die zweite, Aufgabe 3 (Müll) die
  // dritte. Danach rückt jede Aufgabe jeden Montag eine Person weiter.
  rotation: ['flow', 'erik', 'jannik'],

  // Bad: wer ist in welchem Monat dran? Danach monatlich in der Rotation weiter.
  bathAnchor: { month: '2026-12', person: 'jannik' },

  // Neue Reihenfolge ab einem Montag (z. B. wenn jemand einzieht). Die Wochen
  // davor bleiben unverändert. Beispiel:
  //   { from: '2027-03-01', rotation: ['erik', 'jannik', 'flow', 'lucia'] },
  changes: [],

  // Standard-Erinnerungen (jeder kann in der App eigene Zeiten einstellen).
  // `day` = Tage nach Beginn (0 = erster Tag, -1 = Abend davor).
  // Platzhalter im Text: {task}, {name}, {range}
  reminders: {
    weekly: [{ day: 0, time: '09:00', text: 'Neue Woche – du bist dran: {task}' }],
    bath: [
      { day: 0, time: '09:00', text: 'Ab heute bist du mit dem Bad dran ({range}).' },
      { day: 6, time: '18:00', text: 'Letzter Tag fürs Bad – schon geputzt?' },
    ],
  },

  // Wo der Plan online liegt. Die Android-App lädt von dort die aktuelle
  // Version dieser Datei – ein Tausch kommt so ohne App-Update aufs Handy.
  siteUrl: 'https://thehitman3d.github.io/WG-Plan/',
  apkUrl: 'https://github.com/TheHitman3D/WG-Plan/releases/latest/download/wg-putzplan.apk',

  // Tausch / Vertretung: überschreibt einzelne Einträge des Plans.
  // `date` = irgendein Tag der betroffenen Woche (beim Bad: des Monats),
  // `person: null` = Aufgabe entfällt in der Woche.
  // Beispiel:
  //   { date: '2026-12-28', task: 'spueler', person: 'erik', note: 'Tausch mit Jannik' },
  //   { date: '2026-12-01', task: 'bad', person: 'flow', note: 'Jannik ist in Holland' },
  overrides: [],
};
