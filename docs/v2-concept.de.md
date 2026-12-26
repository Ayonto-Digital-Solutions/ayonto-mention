# Konzept: Ayonto Mention 2.0 – Markdown und Erwähnungen

Stand: 22.12.2026 · Fassung 7, abgenommen: alles in der verwalteten Lösung, Deinstallation ohne Rückstände. Am 24.12.2026 an die Entscheidungen zu M2 angepasst (§11)

## 1. Kurzfassung

- **Ein Control:** ayonto-mention in einer neuen Hauptversion. Name, Repo und Konstruktor bleiben.
- **Der Text liegt zweimal vor:**

  | Fassung | Wo | Wer liest sie |
  |---|---|---|
  | **Klartext** | in der vorhandenen Textspalte des Datensatzes, ganz normal gespeichert | Ansichten, Excel, Flows, Suche, **„Export to PDF“ (ohne Formatierung, aber ohne Code)** |
  | **Markdown** (formatiert) | in der Tool-Tabelle `ayonto_text` der Lösung | nur das Control. Es überlagert im Formular den Klartext. |

- **Alles Zusätzliche liegt in der verwalteten Lösung:** formatierter Text, Erwähnungen, Einstellungen. Nur Bilder nicht: Sie liegen in `msdyn_richtextfile`, der Tabelle des Rich-Text-Editors der Plattform. Wie bei PCF-mention gibt es eine Tabelle, in der jede Erwähnung festgehalten wird.
- **In den Host-Tabellen entsteht nichts:** keine Spalte, kein Plug-in-Step, keine Notiz, keine Zeitleisten-Einträge.
- **Deinstallation ohne Rückstände, außer bei Bildern (§5).** In den Host-Tabellen bleibt nur der Klartext, also der eigentliche Inhalt, lesbar ohne das Tool. Eingefügte Bilder bleiben in der Tabelle der Plattform.
- `Sahib-Sawhney-WH/Live-Markdown-Editor-PCF` dient nur als Ideenquelle. Ich übernehme keinen Code.

## 2. Ablauf

**Wie das Control mit dem Tool spricht:**
- Ein PCF-Control kann über `context.webAPI` nur Zeilen lesen, anlegen, ändern und löschen. Custom APIs kann es nicht aufrufen, und rohes `fetch` ist bei Ayonto ausgeschlossen.
- **Ausnahme:** Die Einrichtungsseite (ab 2.0.1) ist kein Control. Sie läuft als Webressource in einem eigenen Tab und hat dort weder `context.webAPI` noch `Xrm`. Sie ruft deshalb mit `fetch` die Web-API auf, und zwar nur die der eigenen Umgebung (`/api/data/v9.2/`), in der Anmeldung des Benutzers. Einstellungen liest und schreibt auch sie nur über Anfragezeilen. Für das Control gilt der Ausschluss weiter.
- Deshalb legt das Control **Anfragezeilen** in `ayonto_text` an: Entwurf speichern, Lesen, Übernehmen, Erwähnung anmelden. Bilder gehen nicht diesen Weg: Das Control legt sie selbst in `msdyn_richtextfile` an (ab 2.2.1).
- Ein **synchrones Plug-in auf `ayonto_text`** (Teil der Lösung) prüft die Rechte des Aufrufers, erledigt die Anfrage und schreibt das Ergebnis in die Zeile. Das Control liest es und löscht die Anfrage.

**Bearbeiten:**
1. Das Control bearbeitet Markdown, mit Live-Vorschau in CodeMirror 6.
2. Bei jeder Änderung erzeugt es daraus den Klartext und gibt ihn an die gebundene Spalte. Das Formular speichert ihn wie jeden anderen Wert.
3. Parallel legt es das Markdown als **Entwurf** ab: 300 ms nach der letzten Änderung und beim Verlassen des Felds. Gespeichert werden Markdown, der Hash des Klartexts und der Bearbeiter.

**Übernehmen:** Ein Entwurf wird zur gültigen Fassung, wenn der **gespeicherte Klartext genau zum Hash passt** und er von der Person stammt, die gespeichert hat (`modifiedby`). Das geschieht:
- sobald das Control das erfolgreiche Speichern sieht,
- spätestens beim nächsten Öffnen des Datensatzes, z. B. nach Speichern und Schließen.

**Laden:**
- Passt der Klartext zur gültigen Fassung, wird formatiert angezeigt.
- Wurde der Klartext außerhalb geändert (Ansicht, Flow, API, Formular ohne Control), werden die Änderungen per Textvergleich ins Markdown übertragen.
- Nur wo das nicht eindeutig geht, gilt der Klartext, mit Hinweis.

**Neuer Datensatz:** Der Entwurf läuft zunächst mit einer `draftId` und wird nach dem Speichern über den Hash eindeutig zugeordnet.

**Erwähnungen:** Der Ablauf folgt PCF-mention.
1. Die Auswahl schreibt `@Name` in den Text.
2. Nach der Karenzzeit, beim Speichern oder beim Verlassen des Felds meldet das Control die Erwähnung an. Gemeldet wird nur, wer in dieser Sitzung ausgewählt wurde, nie beim Laden.
3. Ein asynchroner Schritt auf `ayonto_text` stellt zu, per In-App und E-Mail, später auch per Teams (eigenes Release).

**Zwei Schalter je Spalte (ab 2.1):** Formatierung und Erwähnungen lassen sich einzeln ein- und ausschalten. Ohne Formatierung ist das Feld reiner Text, mit oder ohne Erwähnungen.

Verbesserungen gegenüber PCF-mention:
- Doppelte Nachrichten werden in der Tabelle verhindert, nicht nur im offenen Formular.
- Es gibt Grenzen gegen Massenerwähnungen.
- Wer gemeint ist, merkt sich das Verzeichnis auch über das Neuladen hinaus.

## 3. Klartext-Regeln

| Markdown | Klartext |
|---|---|
| Überschrift | eigener Absatz, H1 in GROSSBUCHSTABEN, ab H3 mit „▸ “ |
| fett, kursiv, durchgestrichen, markiert | nur der Text |
| Listen, Aufgaben | „•“, „◦“, „1.“, „☐“, „☑“ |
| Zitat, Hinweisblock | „│ “ bzw. „Hinweis: …“ |
| Code | unverändert, eingerückt |
| Tabelle | Zellen mit Tabs getrennt |
| Link | „Text (URL)“ |
| Bild | eigene „[Bild: Dateiname (GUID)]“, andere „[Bild: Alt-Text]“ |
| Fußnote | „[1]“ und eine Liste am Ende |
| `<` und `>` | werden zu `‹` und `›`, sonst entfernt der PDF-Export Text. Das Markdown behält das Original. |

In der Word-Vorlage muss beim Inhaltssteuerelement „Wagenrücklauf zulassen“ aktiv sein.

## 4. Tool-Tabelle `ayonto_text`

| Zeile | Inhalt | Wer sie sieht |
|---|---|---|
| Einstellung je Tabelle und Spalte | Formatierung, Erwähnungen und Bilder an/aus, Kanäle, Texte, App für den Link, Grenzen, Vorlagen | Verwaltung |
| Feldzustand je Datensatz und Spalte | gültige Markdown-Fassung, Klartext-Hash, Entwürfe je Bearbeiter, Erwähnungsverzeichnis | niemand direkt. Lesen nur über eine Anfrage, die die Host-Spalte **mit den Rechten des Aufrufers** liest. |
| Erwähnung je Person und Episode (**Verlauf aller Erwähnungen**) | Empfänger, Auslöser, Datensatz, Texte, Zustellstatus je Kanal, vergebene Freigabe | bis M3 nur, wer die ganze Tabelle lesen darf; dann die Verwaltung über eine Anfrage |
| Bild | keine Zeile in dieser Tabelle: Bilder liegen in `msdyn_richtextfile`, der Tabelle des Rich-Text-Editors der Plattform | jeder, der diese Tabelle lesen darf, auch ohne Zugriff auf den Datensatz |
| Anfrage | kurzlebig, gehört dem Anfragenden | nur der Anfragende |

**Rechte und Eigentum:**
- Die Tabelle gehört Benutzern bzw. Teams.
- Normale Benutzer dürfen nur **eigene** Zeilen anlegen und lesen, also ihre Anfragen.
- Alle anderen Zeilen gehören SYSTEM.
- Wird Hierarchiesicherheit eingesetzt, gehört die Tabelle in ihre Ausnahmeliste.

**Einbinden einer Spalte:** per Klick auf der Verwaltungsseite (ab 2.0.1: `ayonto_/mention/setup.html`). Dabei entsteht nur die Einstellungszeile, an der Host-Tabelle wird nichts registriert.

**Aufräumen:**
- Das Plug-in räumt selbst auf, angestoßen vom Control: abgelaufene Anfragen und Entwürfe, veraltete Fassungen und E-Mails, deren Versand bestätigt ist. Ein wiederkehrender Löschjob ist nicht nötig.
- Beendete Erwähnungen bleiben vorerst als Verlauf stehen. Ihre Frist folgt mit M3.
- Zeilen zu gelöschten Datensätzen entfernt später die Aktion „Aufräumen“ auf der Verwaltungsseite. Bis dahin liegen sie nur in `ayonto_text`, nie in den Host-Tabellen.

## 5. Deinstallation: ohne Rückstände, außer Bildern

| Was das Tool erzeugt | Wo es liegt | Nach der Deinstallation |
|---|---|---|
| Markdown, Verzeichnis, Erwähnungen, Einstellungen | `ayonto_text` (Lösung) | weg, die Tabelle wird samt Daten entfernt |
| Bilder | `msdyn_richtextfile` (Tabelle der Plattform) | **Bleiben.** Die Tabelle gehört nicht zur Lösung, und das Tool löscht keine eingefügten Bilder. |
| Plug-ins, Rollen, Ansichten, Verwaltungsseite | Lösung | weg |
| E-Mail-Benachrichtigungen | E-Mail-Aktivität **ohne Bezug**, Absender ist eine Warteschlange | schon vorher weg: Ist der Versand bestätigt, löscht das Plug-in die Aktivität. Vor der Deinstallation das Aufräumen laufen lassen, bis nichts mehr offen ist. Kein Eintrag in der Zeitleiste der Host-Datensätze. |
| In-App-Benachrichtigungen | `appnotification` mit Ablaufzeit | verschwinden von selbst nach Ablauf (Vorgabe 14 Tage) |
| Lesezugriff für Erwähnte (falls eingeschaltet) | Freigabe auf dem Host-Datensatz | **Würde bleiben.** Deshalb wird jede Freigabe in der Erwähnungszeile protokolliert, und **„Freigaben zurücknehmen“** entzieht sie vor der Deinstallation: auf der Verwaltungsseite, als Notweg mit einem Skript aus der Anleitung. Die Anleitung nennt die Reihenfolge. |
| Klartext | Textspalte der Host-Tabelle | **bleibt**. Das ist der Inhalt selbst, nicht Rückstand. |
| Control auf Formularen | Formulare der Host-Tabelle | Dataverse verlangt, es vor der Deinstallation zu entfernen. Die Spalte zeigt danach wieder das Standardfeld mit dem Klartext. |

Teams-Benachrichtigungen kommen über einen Flow in einer **eigenen optionalen Solution** und werden mit dieser entfernt. Die Kernlösung braucht keine Verbindung.

## 6. Hürden und Lösungen

| Hürde | Lösung |
|---|---|
| **Die zwei Fassungen können auseinanderlaufen** | Übernahme nur bei passendem Hash und passendem Bearbeiter |
| **Änderungen von außen** (z. B. ein Flow, der eine Zeile anhängt) | Textvergleich überträgt sie ins Markdown, die Formatierung bleibt. Nur bei Unklarheit gewinnt der Klartext, mit Hinweis. |
| **Hash passt nicht trotz gleichem Text** (Zeilenenden, Unicode) | Hash über normalisierten Text |
| **Speichern und Schließen direkt nach der letzten Eingabe** | Der Klartext ist korrekt gespeichert. Das Übernehmen holt das nächste Öffnen nach, solange der Entwurf besteht (24 Stunden). Höchstens fehlt die Formatierung der allerletzten Eingabe, mit Hinweis. |
| **Speichern und neu** | Das Feld erfährt die Kennung des gespeicherten Datensatzes nicht. Sein Entwurf bleibt liegen, der nächste neue Datensatz bekommt einen eigenen, und das nächste Öffnen ordnet zu, wenn genau ein Entwurf zum Text passt. |
| **Formatierter Text liegt als Kopie vor** | Lesen nur mit den Rechten des Aufrufers, Feldsicherheit inklusive |
| **Verworfenes Formular** | Es kann trotzdem benachrichtigen, wie heute bei PCF-mention. Nur das Löschen der Erwähnung verhindert das. |
| **Tabellen im Klartext** | nur mit Tabs ausgerichtet, im PDF schlichter als im Formular |
| **Namensvettern im selben Feld** | nicht unterstützt, das Control weist die zweite Person ab |
| **Missbrauch über Benachrichtigungen** | Höchstzahl je Auslöser und Stunde und je Feld, Sperrfrist je Datensatz und Empfänger, kein Textauszug in Nachrichten. Den Namen des Datensatzes nennt sie nur, wer ihn lesen darf. Freigabe nur, wenn der Autor selbst teilen darf. |
| **ayonto-mention 1.x stellt noch nichts zu** | Die CI ist wieder grün (SDK-Fix #58). Die Zustellung kommt mit M2, aus der Tool-Tabelle statt aus der Begleitspalte. PR #47 ist deshalb geschlossen. |
| **Das alte Markdown-Control taugt nicht als Basis** | Neubau ohne jsPDF, mit echtem Schreibschutz, ohne `innerHTML` mit Daten, mit Lockfile und Audit in der CI |

## 7. Was dadurch wegfällt

- Eigener PDF-Befehl und undokumentierte Microsoft-Schnittstelle.
- OpenXML und Markdig im Server.
- Spalten, Plug-in-Steps und Notizen in den Host-Tabellen.
- Das Ingest aus v1 mit Steps auf Host-Tabellen. Wiederverwendet wird nur sein Leser für JSON. Empfängerprüfung und Grenzen sind nach dem Vertrag neu gebaut.

## 8. Funktionsumfang des Editors

- Markdown: CommonMark und GFM, dazu Fußnoten, Hinweisblöcke und Markierung.
- Bedienung:
  - Werkzeugleiste (ab 2.2), Tabellen-Raster, Suchen/Ersetzen, Vorlagen, Kopieren, HTML-Download.
  - Einfügen aus Word und Outlook.
  - Modi Bearbeiten, Quelltext und Lesen.
- Darstellung: Syntaxhervorhebung, Hell, Dunkel und Hoher Kontrast, Deutsch und Englisch, Tastatur und Screenreader.
- Übernommen aus v1: Benutzersuche, Schutz vor falschen Konflikten beim Tippen, Datensatzwechsel, Maskierung bei fehlendem Leserecht, Offline-Sperre.

## 9. Meilensteine

| | Inhalt |
|---|---|
| M0 | Basis grün: SDK-Fix und PRs. Lokale Werkzeugkette ohne Zielumgebung (§10) |
| M1 | `ayonto_text`, Anfrage-Plug-in, Editor-Kern, Klartext mit Positionszuordnung, Entwurf und Übernahme, Änderungen von außen, Schreibschutz |
| M2 (2.1) | Erwähnungen, Zustellung per In-App und E-Mail, Grenzen, Freigaben samt „Freigaben zurücknehmen“, Formatierung je Spalte abschaltbar. Teams danach als eigenes Release |
| 2.2 | Werkzeugleiste für die gängigen Formatierungen, Erwähnungen direkt neben Formatierzeichen. Aus M3 vorgezogen |
| 2.2.1 | Ein Feld zum Lesen und Schreiben, geführte Einrichtung, Bilder im Text. Die Bilder aus M3 vorgezogen |
| M3 | Tabellen, Vorlagen, Barrierefreiheit, Verlauf der Erwähnungen, Ausbau der Verwaltungsseite |
| M4 | Ablösung von PCF-mention, Übernahme des Erwähnungsverlaufs aus `ayonto_mention`, neues Zuhause für GroupDetailList |

## 10. Entwicklung ohne Zielumgebung

Gebaut und geprüft wird vollständig lokal und in der CI.

| Teil | Lokal geprüft durch |
|---|---|
| Control | `npm test` und den PCF-Test-Harness. Dataverse-Zugriffe laufen über Schnittstellen, für Harness und Tests gibt es In-Memory-Fakes. |
| Server-Logik | `Ayonto.Mention.Core` (netstandard2.0) kompiliert die Quellen ohne Dataverse-SDK ein zweites Mal, `Ayonto.Mention.Core.Tests` testet sie mit `dotnet test` auf jedem Rechner. Das Plug-in (net48) bleibt eine einzige Assembly. Neue Server-Logik für 2.0 entsteht ohne SDK-Abhängigkeit, das Plug-in wird damit zur dünnen Hülle. |
| Solution | Paket aus der CI über `pac`, ohne Umgebung und ohne Secrets |

**Prüfliste für die Zielumgebung:** Sie wird einmal beim Import abgearbeitet und blockiert weder Entwicklung noch Release.
- Der Klartext bleibt beim Speichern unverändert, und die Formatierung bleibt erhalten.
- Export to PDF zeigt die Absätze.
- Ein Benutzer ohne Feldrecht bekommt kein Markdown.
- **Probe-Deinstallation in einer Testumgebung:**
  - Nach „Freigaben zurücknehmen“ und dem Entfernen der Lösung gibt es keine Zeilen, E-Mails oder Freigaben des Tools mehr.
  - Die Textspalten enthalten den Klartext.

## 11. Stand

Abgenommen am 22.12.2026.

**M0, Stand 22.12.2026:**
- Erledigt:
  - SDK-Fix (#58), die offenen PRs #52, #54, #55 und #57 sowie das Sicherheits-Update der Entwicklungswerkzeuge (#60) sind gemergt.
  - Server-Tests ohne Windows: `Ayonto.Mention.Core` und `Ayonto.Mention.Core.Tests`, auch in der CI und in den Release-Prüfungen.
- PR #47 ist geschlossen: Er hätte die alte Begleitspalte ausgeliefert.

**M1, Stand 23.12.2026:** Editor, Klartext-Kern, Tooltabelle mit Rollen, Anfrage-Plug-in und Anbindung sind gebaut und lokal geprüft (Lösungsversion 2.0.0.0). In eine Umgebung importiert ist noch nichts; was nur dort zu sehen ist, steht in der [Prüfliste](ZIELUMGEBUNG-PRUEFLISTE.md). Abweichung von §4: Aufgeräumt wird ohne wiederkehrenden Löschjob, das Plug-in löscht Abgelaufenes selbst (Plan, §5).

**Einrichtungsseite, Stand 24.12.2026:** Die Verwaltungsseite kommt früher als geplant, in einer ersten Stufe mit der Lösungsversion 2.0.1.0: Stand der Installation, Spalten samt Übertragung der Einstellungen, Formulare, Zugriff und Hilfe. Geprüft ist sie gegen eine nachgebaute Web-API. Mit 2.1 kommen alle Einstellungen der Erwähnungen dazu, der Absender mit dem Zustand seines Postfachs, „Aufräumen“ und „Freigaben zurücknehmen“. Den Schalter für Bilder gibt es seit 2.2.1, den für Vorlagen erst, wenn er etwas bewirkt.

**M2, Stand 24.12.2026:** Erwähnungen, Zustellung und der Schalter für die Formatierung sind für 2.1 gebaut; Pakete und Entscheidungen stehen im [M2-Plan](v2-m2-plan.de.md). Entschieden hat der Auftraggeber:
- Die E-Mail wird nach dem Versand gelöscht. Sie hat keinen Bezug, auch nicht auf die Erwähnungszeile. In Dataverse lässt sie sich danach nicht mehr öffnen.
- Teams folgt nach 2.1 als eigenes Release.

2.0.0.0 ist in eine Entwicklungsumgebung importiert: Schritte und Schlüssel waren aktiv, ein Feld hat seine Formatierung gespeichert. Erwähnungen und Zustellung sind noch in keiner Umgebung gelaufen.

**2.2, Stand 25.12.2026:** Werkzeugleiste für die gängigen Formatierungen, aus M3 vorgezogen auf Wunsch des Auftraggebers. Erwähnungen stehen auch direkt neben Formatierzeichen (Vertrag §10.5, F89). Am Server ändert sich nichts. Geprüft im echten Browser gegen eine nachgebaute Plattform, in einer Umgebung noch nicht.
