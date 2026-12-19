# WG-Putzplan 🧽🍽️🗑️🛁

Der Putzplan der WG als Web-App – statt angepinntem Bild im Gruppenchat.

- **Heute:** Wer ist diese Woche mit was dran? Wähl deinen Namen aus und du siehst sofort *deine* Aufgaben, das nächste Bad und die kommenden Wochen. Erledigtes hakst du ab.
- **Tauschen:** Tipp auf einen Namen → wer übernimmt? Als Vertretung oder als echter Tausch („dafür machst du meinen Müll in KW 3“). Aufgaben können auch mal entfallen.
- **Anpassen:** Mitbewohner (Name, Farbe, Emoji, Ein-/Auszug), Aufgaben, Reihenfolge, Bad, Titel und Hinweis-Kasten – alles in der App, ohne Programmieren.
- **Teilen ohne Server:** Änderungen gehen als Link in den WG-Chat. Wer ihn antippt, sieht vorher, was sich ändert, und übernimmt den Plan.
- **Monat / Jahr:** Die Übersicht wie auf dem Poster – inkl. Druckansicht (A4 quer, als PDF) und „Wer macht wie viel?“.
- **Erinnern:** Persönlicher Kalender zum Abonnieren (iPhone, Google, …) mit Erinnerungen montags um 9:00 und ans Bad.
- **Android-App:** Dieselbe App als APK mit echten Handy-Benachrichtigungen, eigenen Erinnerungszeiten (z. B. schon am Sonntagabend) und „✅ Erledigt“-Knopf direkt in der Benachrichtigung. Download: **[wg-putzplan.apk](https://github.com/TheHitman3D/WG-Plan/releases/latest/download/wg-putzplan.apk)**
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

### In der App (empfohlen)

Tab **Anpassen**. Alles, was man dort ändert, gilt sofort auf dem eigenen Handy. Damit die anderen es bekommen: **„An die WG schicken“** → WhatsApp öffnet sich mit einer Zusammenfassung und einem Link. Wer den Link antippt, sieht, was sich ändert, und tippt auf „Übernehmen“. Bis dahin erinnert ein grüner Hinweis daran, dass die Änderung noch nicht geteilt ist.

- Änderungen an der **Reihenfolge**, beim **Einzug/Auszug** und bei **neuen/entfallenen Aufgaben** gelten ab einer gewählten Woche – die Wochen davor bleiben, wie sie waren.
- Gibt es mehrere Stände, gewinnt der neueste. Ein älterer Link warnt vorher.
- Wo die Android-App installiert ist, öffnet „In der App öffnen“ den Link direkt in der App. Sonst: Link kopieren → in der App unter Anpassen einfügen.

### Für Webseite und Kalender-Abos

Die Webseite und die Kalender-Abos kennen nur [`js/config.js`](js/config.js). Damit sie einen geänderten Plan bekommen: in der App **Anpassen → Für die Webseite → config.js kopieren**, auf GitHub `js/config.js` öffnen, alles ersetzen, committen. Wer die Datei von Hand ändert, setzt `updatedAt` auf die aktuelle Zeit – sonst behalten Handys mit einem neueren Stand ihren.

In `config.js` stehen u. a.:

- **Namen & Farben** – `people`, **Aufgaben** – `tasks` (optional mit `from`/`until`), **Bad** – `bath`
- **Reihenfolge** – `start`, `rotation`, `bathAnchor`, ab einer Woche geändert: `changes`
- **Standard-Erinnerungen** – `reminders` (jeder kann in der App eigene Zeiten einstellen)
- **Tausch / Vertretung** – `overrides`. Beispiel: Jannik ist ab dem 27.12. in Holland und Erik übernimmt den Spüler in KW 53:

  ```js
  overrides: [
    { date: '2026-12-28', task: 'spueler', person: 'erik', note: 'Tausch mit Jannik' },
  ],
  ```

  `date` ist irgendein Tag der betroffenen Woche (beim Bad: irgendein Tag des Monats, `task: 'bad'`), `person: null` = entfällt. Getauschte Einträge bekommen ein ⇄ in der App.

## Entwickeln

Die Web-App hat keine Abhängigkeiten, Node ≥ 20 reicht (`npm ci` braucht man nur für die Android-App).

```bash
npm test          # Plan-Logik und Kalender-Export prüfen
npm run dev       # App direkt aus dem Repo: http://localhost:8080
npm run preview   # fertige Seite inkl. Kalender-Abos bauen und starten
```

| Datei | Inhalt |
|---|---|
| `js/config.js` | Einstellungen der WG (Stand der Webseite) |
| `js/schedule.js` | Wer ist wann dran (Rotation, Änderungen ab Datum, Bad, Tausch) |
| `js/plan.js` | Plan prüfen, bearbeiten, als Link teilen, Unterschiede beschreiben |
| `js/ics.js` | Kalender-Export (.ics mit Erinnerungen) |
| `js/app.js` | Oberfläche: Heute, Monat, Jahr, Erinnern |
| `js/edit.js`, `js/sheets.js` | Anpassen-Tab, Dialoge für Tausch und Plan-Links |
| `js/store.js`, `js/ui.js` | Speicher auf dem Gerät, kleine UI-Bausteine |
| `js/native.js` | Android: Benachrichtigungen, Plan-Links, Zurück-Taste |
| `scripts/build.mjs` | baut `_site/` inkl. `ics/all.ics`, `ics/<name>.ics` (mit `--app`: `www/` für die Android-App) |
| `android/` | Android-Projekt (Capacitor) |

## Android-App

**Download:** https://github.com/TheHitman3D/WG-Plan/releases/latest/download/wg-putzplan.apk

Installieren: Link am Handy öffnen → herunterladen → öffnen. Beim ersten Mal fragt Android, ob der Browser „Apps aus unbekannten Quellen“ installieren darf – einmal erlauben. Danach in der App den eigenen Namen wählen und Benachrichtigungen erlauben.

- Die Erinnerungen plant die App direkt auf dem Handy (ein Jahr im Voraus, auch ohne Internet). Standard sind die Zeiten aus `reminders` in `js/config.js`, unter „Erinnern → Zeiten anpassen“ stellt jeder seine eigenen ein. Abgehakte Aufgaben melden sich nicht mehr.
- Plan-Änderungen kommen per Link aus dem WG-Chat oder beim Öffnen von der Webseite – dafür muss keine neue APK installiert werden.
- Jeder Push auf `main`, der die App betrifft, baut über `.github/workflows/android.yml` eine neue APK und veröffentlicht sie als Release. Der Link oben zeigt immer auf die neueste Version.

### Signatur-Schlüssel (einmalig)

Damit sich neue Versionen über die alte installieren lassen, muss jede APK mit demselben Schlüssel signiert sein. Dafür im Repo unter **Settings → Secrets and variables → Actions** zwei Secrets anlegen:

| Secret | Inhalt |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | der Keystore (`.jks`), base64-kodiert |
| `ANDROID_KEYSTORE_PASSWORD` | dessen Passwort |

Der Schlüssel-Alias muss `wgputzplan` heißen. Ohne Secrets baut der Workflow trotzdem, signiert aber mit einem wechselnden Debug-Schlüssel – dann muss man vor jedem Update die alte App deinstallieren.

Eigenen Schlüssel erzeugen:

```bash
keytool -genkeypair -keystore wg-putzplan.jks -storetype PKCS12 -alias wgputzplan -keyalg EC -groupname secp256r1 -validity 10000 -dname "CN=WG-Putzplan, O=WG"
base64 -w0 wg-putzplan.jks
```

### Lokal bauen

Braucht Node ≥ 24, JDK 21 und das Android-SDK.

```bash
npm ci
npm run build:app                      # www/ bauen und ins Android-Projekt kopieren
cd android && ./gradlew assembleDebug  # → app/build/outputs/apk/debug/
```

## Online stellen (GitHub Pages)

1. Im Repo unter **Settings → Pages → Build and deployment → Source** „**GitHub Actions**“ wählen.
2. Auf `main` pushen – der Workflow `.github/workflows/pages.yml` testet, baut und veröffentlicht.
3. Die App liegt dann unter `https://<github-name>.github.io/<repo>/`, die Abos unter `…/ics/flow.ics` usw.

Der Workflow baut zusätzlich jeden Monat neu, damit die Kalender-Abos nie auslaufen.

---

Schriften: [Bebas Neue](https://github.com/dharmatype/Bebas-Neue) und [DM Sans](https://github.com/googlefonts/dm-fonts), beide SIL Open Font License (lokal eingebunden, siehe `assets/fonts/`).
