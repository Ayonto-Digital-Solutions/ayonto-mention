# M1-Plan: Ayonto Mention 2.0

Stand: 22.12.2026 · Grundlage: [Konzept](v2-concept.de.md) §9, Meilenstein M1

M1 liefert: `ayonto_text`, Anfrage-Plug-in, Editor-Kern, Klartext mit Positionszuordnung, Entwurf und Übernahme, Änderungen von außen, Schreibschutz.

## 1. Pakete

Jedes Paket ist ein eigener Branch von `origin/main`, für sich lokal prüfbar und für sich PR-fähig. Zusammengeführt wird am Ende (P7).

| | Paket | Inhalt | Lokal geprüft durch | Braucht |
|---|---|---|---|---|
| P1 | **Klartext-Kern** | Markdown → Klartext mit Positionszuordnung, Hash, Klartext → Markdown, Textvergleich, Änderungen von außen. Reines TypeScript unter `pcf/src/domain`, gemeinsame Testvektoren unter `testvectors/` | `npm test`, Gegenproben (§4) | — |
| P2 | **Datenvertrag und Tabelle** | Tabelle `ayonto_text` und Rollen als Lösungsquelle aus einem Generator-Skript, Anfrage-Protokoll, Prüfliste für die Zielumgebung | Python-Prüfungen unter `.github/scripts`, Drift-Prüfung des Generators | — |
| P3 | **Anfrage-Plug-in** | Entwurf speichern, Lesen, Übernehmen als Logik ohne Dataverse-SDK. Das Plug-in (net48) ist nur die Hülle. Hash auf dem Server, gelesen aus `testvectors/plain-text-hash.json` | `dotnet test` auf `Ayonto.Mention.Core.Tests` mit Attrappen | P2 |
| P4 | **Einfügen und URL-Prüfung** | Einfügen aus Word und Outlook, erlaubte Adressen. Aus M3 vorgezogen, weil ohne Abhängigkeit | `npm test` | — |
| P5 | **Editor-Schale** | CodeMirror 6 mit Live-Vorschau auf dem Parser aus P1, Bindung an die Spalte, Modi, echter Schreibschutz, Längengrenze | `npm test`, PCF-Test-Harness | P1 |
| P6 | **Anbindung** | Entwurf nach 300 ms und beim Verlassen, Übernahme nach dem Speichern und beim Öffnen, Laden mit Abgleich und Hinweis. Dataverse hinter einer Schnittstelle, in Tests eine Attrappe | `npm test` | P1, P2 |
| P7 | **Zusammenführen** | Pakete auf einen Branch, Paketbau der Lösung, unabhängige Prüfung, PR auf `main` | alle Prüfungen aus §4, `pac`-Paket aus der CI | P1–P6 |

**Reihenfolge:** P1, P2 und P4 zuerst und nebeneinander, dann P3, P5 und P6, zuletzt P7.

**Stand:** P1 ist umgesetzt. P2 und P4 sind vergeben und in Arbeit; dieser Plan führt sie nur auf und plant sie nicht ein zweites Mal. P3, P5, P6 und P7 sind offen.

**Lieferung:** Das Repo liefert über `main` nichts aus, also gibt es kein `tst`. Die Pakete werden lokal zusammengeführt und gehen als ein PR auf `main`. Abgenommen wird trotzdem jedes Paket einzeln.

**Gemeinsame Dateien:** `pcf/package.json` und das Lockfile ändert nur P1 (Parser) und danach P5 (CodeMirror). Alle anderen Pakete lassen sie unberührt.

**Dateigrenzen:** Nie schreiben zwei Pakete in dieselbe Datei.

| Paket | Besitzt |
|---|---|
| P1 | Die Module des Klartext-Kerns unter `pcf/src/domain` mit ihren Tests, `testvectors/plain-text-*.json`, `testvectors/outside-changes.json`, `testvectors/plain-text.md`, diesen Plan |
| P2 | `powerplatform/**`, `tools/powerplatform/**`, `.github/scripts/**`, `.github/workflows/ci.yml`, `docs/v2-data-contract.de.md`, `docs/ZIELUMGEBUNG-PRUEFLISTE.md` |
| P4 | `pcf/src/domain/urlPolicy.ts`, `pcf/src/domain/pasteToMarkdown.ts`, `pcf/src/domain/paste/` mit ihren Tests, `testvectors/url-policy.json`, `testvectors/paste-html.json`, `testvectors/README.md` |

**Testvektoren:** Sie liegen als JSON unter `testvectors/`, eine Datei je Thema. Die `README.md` dort gehört P4; P1 beschreibt seine Dateien in `testvectors/plain-text.md`.

## 2. Was P1 festlegt

| Thema | Festlegung |
|---|---|
| Parser | `@lezer/markdown` 1.8.3, der Parser unter CodeMirror 6. Fußnoten und Markierung sind eigene Erweiterungen. **Ein** Syntaxbaum für Editor und Klartext, damit beide nie verschieden lesen. |
| Klartext | Das Markdown ohne seine Auszeichnung, kein gerenderter Text. Eine Zeile Markdown ist eine Zeile Klartext. Nur reine Auszeichnungszeilen entfallen (Code-Zaun, Trennzeile der Tabelle, Unterstreichung einer Überschrift). Fußnoten stehen am Ende. |
| Überschrift | „Eigener Absatz“ heißt eigene Zeile. Leerzeilen kommen aus dem Markdown, es werden keine erfunden. |
| Zeichen und Wörter | Fest und deutsch („Hinweis“, „Bild“, „•“). Sie folgen nicht der Sprache des Lesers, sonst hätte derselbe Text zwei Hashes. |
| Nichts verschwindet | Was jemand als Inhalt geschrieben hat, bleibt sichtbar, auch eine Link-Definition oder ein HTML-Kommentar. |
| Hash | SHA-256 als 64 Hex-Zeichen über UTF-8. Vorher: Zeilenenden zu `\n`, einzelne Surrogate zu U+FFFD, dann NFC. |
| Server | Rendert kein Markdown. Er normalisiert und hasht nur. Die Klartext-Regeln gibt es damit genau einmal. |
| Änderungen von außen | Der Klartext ist die Wahrheit: Das Ergebnis hat immer genau den Klartext der Spalte, jeder Schritt wird daran geprüft. |
| Stufen | 1. Änderung an derselben Stelle im Markdown. 2. Die betroffenen Blöcke geben ihre Formatierung ab, wenn nötig auch ihre Nachbarn. 3. Der ganze Text. Fußnoten haben eine eigene Stufe: Sie werden zu Text, der Rest bleibt formatiert. |
| Meldung | `unchanged`, `carried`, `partly` oder `replaced`, dazu die Stellen ohne Formatierung. Daraus macht P6 den Hinweis. |
| Neuer Text | Ist Text. Eine angehängte Zeile „• drei“ wird kein Listenpunkt, weil der Klartext das nicht sagt. Einzige Ausnahme: ☐ und ☑ haken die Aufgabe im Markdown ab. |
| Testvektoren | Vier JSON-Dateien unter `testvectors/`, beschrieben in `testvectors/plain-text.md`. Die Hash-Datei ist reines ASCII und mit Nodes eigenem SHA-256 gegengerechnet. |

## 3. Bekannte Grenzen

| Fall | Folge |
|---|---|
| Fußnote über mehrere Zeilen | Nicht unterstützt. Eine Definition ist eine Zeile. |
| Adresse eines Links im Klartext gelöscht | Der Absatz verliert seine Formatierung, mit Hinweis. |
| Zeile hinter der Fußnotenliste angehängt | Die Fußnoten werden zu Text, mit Hinweis. |
| Mehr als 64 Änderungen, die sich nicht zuordnen lassen, oder sehr großer Text | Der ganze Text verliert die Formatierung, mit Hinweis. Die Prüfarbeit ist begrenzt (Zeichen und 3 Sekunden), damit das Formular nicht hängt. Änderungen, die sich zuordnen lassen, kosten auch zu Zehntausenden nur einen Durchlauf. |
| `<` und `>` von außen eingegeben | Der Klartext führt `‹` und `›`. P6 schreibt diese Form in die Spalte zurück. |
| Markdown mit `\r\n` | Nicht vorgesehen. Der Editor hält `\n`. |
| Verschachtelung tiefer als 200 Ebenen | Bleibt wie getippt. So etwas schreibt niemand; ohne die Grenze bräche das Lesen ab. |
| Verweis-Links mit sehr langer Adresse, sehr oft verwendet | Die Adressen fügen dem Klartext höchstens 100.000 Zeichen hinzu, bei längeren Texten so viel wie der Text lang ist. Weitere Verweise bleiben wie getippt. |
| Markdown, das nicht lesbar ist | Beim Laden gilt der Klartext der Spalte, die Formatierung entfällt, mit Hinweis. Der Datensatz bleibt zu öffnen. |
| Markdown, das auf Langsamkeit gebaut ist | Der Parser selbst wird langsam, und derselbe Parser liest im Editor. Gemessen: 40.000 Zeichen verschachtelter Listen 1,7 s, 80.000 Zeichen ineinander geschachtelter Auszeichnungen 6,5 s, 200.000 Zeichen verschachtelter Listen 44 s. Dagegen hilft nur die Längengrenze (§5). |

## 4. Abnahme je Paket

- Im Ordner `pcf`: `npm run build`, `npm run lint`, `npm run typecheck`, `npm test`, `npm audit --omit=dev`.
- Im Repo: `python3 .github/scripts/check-solution-source.py`, Drift-Prüfung der Generatoren, `python3 -m unittest discover -s .github/scripts -p 'test_*.py'`.
- Server: `dotnet test server/Ayonto.Mention.Core.Tests/Ayonto.Mention.Core.Tests.csproj -c Release`.
- **Gegenprobe:** Jede neue Regel wird einmal absichtlich gebrochen. Schlägt kein Test an, fehlt ein Test.
- Kein Push vor der lokalen Abnahme.

## 5. Offen

| Punkt | Lösung | Entscheidet |
|---|---|---|
| **Aufräumen:** Das Konzept (§4) nennt wiederkehrende Bulk-Delete-Jobs der Lösung. Solche Jobs sind nach heutigem Kenntnisstand keine Lösungskomponenten. Sie müssten zur Laufzeit angelegt werden und blieben bei der Deinstallation zurück. | In P3 gegen die Microsoft-Dokumentation prüfen. Bestätigt es sich: Das Anfrage-Plug-in räumt selbst und löscht bei jeder Anfrage die abgelaufenen Anfragen und Entwürfe des Aufrufers. Kein Job, kein Rückstand. | Marc, weil es vom Konzept abweicht |
| **`main` und 1.x:** P1 ändert das ausgelieferte Control nicht, es lädt nichts vom neuen Code. Sobald es den neuen Editor lädt (frühestens P5), ist `main` ein Vorabstand von 2.0. | Korrekturen an 1.x danach von einem Branch `release/1.x` ab dem letzten 1.x-Tag. Releases entstehen nur per Tag. | Dirigent |
| **Längengrenze für das Markdown:** Sie ist der einzige Schutz gegen Markdown, das den Parser bremst (§3). Schreiben kann so etwas nur, wer das Feld bearbeiten darf; es trifft jeden, der den Datensatz öffnet. | P5 legt die Grenze fest und misst die Ladezeit im Editor mit den Fällen aus §3. Aus den Messungen: Bis etwa 30.000 Zeichen bleibt auch der ungünstigste Fall unter einer Sekunde, bei 100.000 sind es rund zehn. | Dirigent mit P5 |
| **NFC in JavaScript und .NET:** Für vergebene Zeichen garantiert Unicode dasselbe Ergebnis. | Die Hash-Vektoren laufen auf beiden Seiten. Weicht eine ab, schlägt P3 an. | — |
