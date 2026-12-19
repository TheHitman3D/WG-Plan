# WG-Putzplan 🧽🍽️🗑️🛁

Der Putzplan der WG als Web-App – statt angepinntem Bild im Gruppenchat.

- **Heute:** Wer ist diese Woche mit was dran? Wähl deinen Namen aus und du siehst sofort *deine* Aufgaben, das nächste Bad und die kommenden Wochen.
- **Monat / Jahr:** Die Übersicht wie auf dem Poster – inkl. Druckansicht (A4 quer, als PDF speicherbar).
- **Erinnern:** Persönlicher Kalender zum Abonnieren. Das Handy erinnert dann montags um 9:00 an die Aufgabe der Woche und ans Bad (erster Tag 9:00, letzter Tag 18:00). Kein Login, kein Server, keine Putzplan-App nötig.
- **Wochenplan teilen:** Ein Tipp kopiert den Plan der Woche als Text für WhatsApp.
- Installierbar auf dem Homescreen und funktioniert auch offline.

## Die Regeln

| | |
|---|---|
| **Saub.** | Allgemeine Sauberkeit |
| **Spüler** | Geschirrspüler |
| **Müll** | Müll runterbringen |
| **Bad** | jeweils an den letzten 7 Kalendertagen des Monats |

- Start: Montag, 21.12.2026 (KW 52) mit Saub. → Flow, Spüler → Erik, Müll → Jannik.
- Wechsel immer montags: Jede Aufgabe rückt eine Person weiter (Flow → Erik → Jannik → Flow …). Jede Person hat also jede Woche genau eine Aufgabe.
- Bad: Dezember 2026 Jannik, dann monatlich Flow → Erik → Jannik …

Die Tests (`test/schedule.test.mjs`) prüfen jede einzelne Woche und jeden Bad-Monat gegen die ursprünglichen Plan-Bilder für Dez. 2026 und 2027.

## Anpassen

Alles Wichtige steht in [`js/config.js`](js/config.js):

- **Namen & Farben** – `people`
- **Erinnerungszeiten** – `reminders`
- **Tausch / Vertretung** – `overrides`. Beispiel: Jannik ist ab dem 27.12. in Holland und Erik übernimmt den Spüler in KW 53:

  ```js
  overrides: [
    { date: '2026-12-28', task: 'spueler', person: 'erik', note: 'Tausch mit Jannik' },
  ],
  ```

  `date` ist irgendein Tag der betroffenen Woche (beim Bad: irgendein Tag des Monats, `task: 'bad'`). Getauschte Einträge bekommen ein ⇄ in der App, und die Kalender-Abos aktualisieren sich automatisch.

## Entwickeln

Keine Abhängigkeiten, nur Node ≥ 20.

```bash
npm test          # Plan-Logik und Kalender-Export prüfen
npm run dev       # App direkt aus dem Repo: http://localhost:8080
npm run preview   # fertige Seite inkl. Kalender-Abos bauen und starten
```

| Datei | Inhalt |
|---|---|
| `js/config.js` | Einstellungen der WG |
| `js/schedule.js` | Wer ist wann dran (Rotation, Bad, Tausch) |
| `js/ics.js` | Kalender-Export (.ics mit Erinnerungen) |
| `js/app.js` | Oberfläche |
| `scripts/build.mjs` | baut `_site/` inkl. `ics/all.ics`, `ics/<name>.ics` |

## Online stellen (GitHub Pages)

1. Im Repo unter **Settings → Pages → Build and deployment → Source** „**GitHub Actions**“ wählen.
2. Auf `main` pushen – der Workflow `.github/workflows/pages.yml` testet, baut und veröffentlicht.
3. Die App liegt dann unter `https://<github-name>.github.io/<repo>/`, die Abos unter `…/ics/flow.ics` usw.

Der Workflow baut zusätzlich jeden Monat neu, damit die Kalender-Abos nie auslaufen.

---

Schriften: [Bebas Neue](https://github.com/dharmatype/Bebas-Neue) und [DM Sans](https://github.com/googlefonts/dm-fonts), beide SIL Open Font License (lokal eingebunden, siehe `assets/fonts/`).
