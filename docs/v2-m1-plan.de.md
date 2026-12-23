# M1-Plan: Ayonto Mention 2.0

Stand: 23.12.2026 · Grundlage: [Konzept](v2-concept.de.md) §9, Meilenstein M1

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

**Stand:** P1 bis P6 sind umgesetzt und zusammengeführt. P7 schließt M1 ab: Paketbau, unabhängige Prüfung des Gesamtstands, ein PR auf `main`. Was nur eine echte Umgebung zeigen kann, steht in der [Prüfliste](ZIELUMGEBUNG-PRUEFLISTE.md).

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
| Klartext | Das Markdown ohne seine Auszeichnung, kein gerenderter Text. Eine Zeile Markdown ist eine Zeile Klartext. Nur reine Auszeichnungszeilen entfallen (Code-Zaun, Trennzeile der Tabelle, Unterstreichung einer Überschrift). Fußnoten stehen am Ende. Ein Zeilenumbruch in der Klammer hinter einem Link oder Bild (Adresse oder Titel in eigener Zeile) ist Auszeichnung und entfällt mit ihr. |
| Überschrift | „Eigener Absatz“ heißt eigene Zeile. Leerzeilen kommen aus dem Markdown, es werden keine erfunden. |
| Zeichen und Wörter | Fest und deutsch („Hinweis“, „Bild“, „•“). Sie folgen nicht der Sprache des Lesers, sonst hätte derselbe Text zwei Hashes. |
| Nichts verschwindet | Was jemand als Inhalt geschrieben hat, bleibt sichtbar, auch eine Link-Definition oder ein HTML-Kommentar. |
| Adresse eines Links | Steht hinter dem Text in Klammern. Sie entfällt, wenn der Linktext schon die Adresse ist: zeichengleich, oder es fehlt ihm nur `mailto:`, `http://` oder `https://` am Anfang, ein Schrägstrich am Ende oder beides. Verglichen wird, was im Klartext sichtbar ist: `[_info_@example.com](mailto:_info_@example.com)` zeigt `info@example.com`, also steht die Adresse daneben. Sieht der Linktext wie eine Mailadresse aus (ein `@` vor dem ersten `/`), darf nur `mailto:` fehlen. So schreiben Word und Outlook ihre Links. Eine Änderung von außen führt nie dazu, dass ein Link eine andere Adresse zeigt, als er öffnet. |
| Hash | SHA-256 als 64 Hex-Zeichen über UTF-8. Vorher: Zeilenenden zu `\n`, einzelne Surrogate zu U+FFFD. Keine Unicode-Normalisierung: Browser und Server haben verschiedene Unicode-Tabellen, ein neueres Zeichen ergäbe sonst zwei Hashes für denselben Text. „é“ als ein Zeichen und als zwei sind zwei Texte. |
| Kanonischer Klartext | Enthält nie: `\r`, `<` und `>` (werden `‹` und `›`), Zeichen, die XML nicht erlaubt (U+0000–U+0008, U+000B, U+000C, U+000E–U+001F, U+FFFE, U+FFFF, halbe Surrogatpaare; werden U+FFFD), und nichts, was wie eine Entity aussieht (`&name;`, `&#12;`, `&#x1F;`; das `&` wird `＆`, U+FF06). Jeder Tausch ist ein Zeichen gegen eines, Positionen verschieben sich nicht. Ein einzelnes `&`, Tab, U+00A0 und U+202F bleiben. Dieselbe Regel gilt für die Projektion und für Text von außen (`canonicalPlainText`). Das Markdown behält das Original. |
| Entities im Markdown | Dekodiert werden sechs Namen (`amp`, `lt`, `gt`, `quot`, `apos`, `nbsp`; als `DECODED_ENTITIES` exportiert) und Zahlen, die ein in XML erlaubtes Zeichen außer Zeilenvorschub und Wagenrücklauf benennen. Alles andere bleibt wie getippt. Eine Entity erzeugt nie eine Zeile. Ein dekodiertes Zeichen ist Text wie jeder andere: In der Überschrift 1 wird es mit großgeschrieben (`# caf&#233;` ergibt `CAFÉ`, `# stra&#223;e` ergibt `STRASSE`). `decodeCharacterReference` beantwortet das für eine einzelne Entity, Name oder Zahl; der Editor zeigt genau das als Zeichen, was sie dekodiert. Geliefert wird das Zeichen, für das die Entity steht (`<` für `&lt;`), nicht das, was der Klartext dafür führt (`‹`, in der Überschrift 1 der Großbuchstabe). `DECODED_ENTITIES` ist eine `ReadonlyMap` von Name auf Zeichen. |
| Längengrenze | Markdown und Klartext werden bis je 10.000 UTF-16-Einheiten gelesen (`MAX_TEXT_LENGTH`). Darüber wird nichts gelesen. **Eine Zählweise:** UTF-16-Einheiten nach dem Angleichen der Zeilenenden auf `\n`; ein `\r\n` aus der Spalte zählt als eins. `withinLengthLimit`, `readMarkdown` und `applyOutsideChange` zählen gleich, und so legen es auch Vertrag (P2) und Plug-in (P3) fest. **Beide Texte:** Ein Feld ist nur formatiert, wenn Markdown und abgeleiteter Klartext innerhalb der Grenze liegen. Der Klartext kann der längere sein (eingerückter Code, Bilder, Verweis-Links). Entschieden wird das an einer Stelle, in `readMarkdown`. Herleitung in §3. Durchgesetzt vom Plug-in (Vertrag, P2) und vom Control (P5). |
| Regelversion | `PLAIN_TEXT_RULES_VERSION`, Start 1. Sie steigt, sobald dasselbe Markdown einen anderen Klartext bekäme, durch eine Regel oder durch eine neue Parser-Version. |
| Editor | Läuft mit genau `markdownExtensions` (GFM, Fußnoten, Markierung), ohne Tief- und Hochstellung und ohne Emoji-Kürzel. |
| Sicheres Lesen | `readMarkdown` liefert `{ projection, failure: null }` oder `{ projection: null, failure }` mit dem Grund: `too-long` (das Markdown ist zu lang und wurde nicht angesehen, oder sein abgeleiteter Klartext ist zu lang) oder `unreadable`. Gefangen wird nur der Stapelüberlauf des Parsers; ein Programmierfehler bleibt ein Fehler, `readMarkdown` kann also werfen. P5 und P6 lesen Feldinhalt nur darüber. `projection.blocks` nennt nur die Blöcke der obersten Ebene, je mit `hint` für einen Hinweisblock. Jedes Lesen bringt die Zeilenenden zuerst auf `\n`, weil der Parser kein anderes kennt (mit `\r\n` wäre eine Tabelle keine). Positionen und die Längengrenze beziehen sich auf das Markdown in dieser Form (`canonicalMarkdown`). |
| Server | Rendert kein Markdown. Er normalisiert und hasht nur. Die Klartext-Regeln gibt es damit genau einmal. |
| Änderungen von außen | Der Klartext ist die Wahrheit: Das Ergebnis hat immer genau den Klartext der Spalte, jeder Schritt wird daran geprüft. |
| Stufen | 1. Änderung an derselben Stelle im Markdown. 2. Nur der Link, der nicht bleiben kann, wird zu Text; alles um ihn bleibt formatiert. 3. Die betroffenen Blöcke geben ihre Formatierung ab, wenn nötig auch ihre Nachbarn. 4. Der ganze Text. Fußnoten haben eine eigene Stufe zwischen 3 und 4: Sie werden zu Text, der Rest bleibt formatiert. Verglichen wird je Zeile, in einer Tabellenzeile je Zelle. Ein Link, dessen Text unverändert in der neuen Zeile steht, gehört nicht zur Änderung. |
| Meldung | `unchanged`, `carried`, `partly` oder `replaced`, dazu die Stellen ohne Formatierung. Auch Auszeichnung, die selbst nichts zeigt (`**`, ein Link), wird gemeldet, wenn neuer Text sie ersetzt; reines Löschen nicht. Bei `replaced` der Grund: `rewritten` (Text umgeschrieben, Ergebnis gegengelesen), `limit` (Arbeit, Zeit oder Länge erreicht, auch wenn das erst beim Schreiben des Ergebnisses geschah), `unreadable`, `too-long`. Dazu die Projektion des Ergebnisses und die Zeilen, die im Block davor gelandet sind (`joined`). Daraus macht P6 den Hinweis. `columnNeedsRewrite` sagt, ob die Spalte in kanonischer Form zurückzuschreiben ist. `projection === null` heißt nur „nicht gegengelesen“: `limit`, `too-long` und `unreadable` gibt es auch mit Projektion, `rewritten` nur mit. `unformatted` und `joined` sind Positionen in `result.plainText` (mit `\n`), nicht im Spaltenwert mit `\r\n`. Ein Feld ohne Markdown (`applyOutsideChange("", klartext)`) ergibt `carried` ohne Stellen: Das ist sein erstes Markdown. Liest sich das geschriebene Ergebnis als anderer Text, wirft der Aufruf, auch wenn vorher ein Zwischenschritt an seiner Länge gescheitert ist; das ist ein Fehler im Code und kein Ergebnis. |
| Klartext schreiben | `writePlainText` und `plainTextToMarkdown` arbeiten auf der kanonischen Form des Klartexts (`canonicalPlainText`); das Markdown hat genau diese Form als Klartext, und die Positionen der Projektion beziehen sich darauf. `writePlainText(text)` liefert `{ markdown, projection, readBack }`. `projection` kann `null` sein: wenn der Text oder sein Markdown über der Längengrenze liegt, wenn das Markdown nicht lesbar ist oder wenn das eingebaute Gegenlesen an einem Fehler scheitert. Dann ist das Markdown voll maskiert und nicht geprüft. `readBack` sagt, ob der letzte Versuch gelesen wurde: wahr ohne Projektion ist ein Fehler im Maskieren, falsch heißt „nicht geprüft“. Gelesen wird über `readMarkdown`, es gilt also dieselbe Grenze und dieselbe Zählweise. Ohne eigenen Leser wirft keine der beiden Funktionen; ein übergebener Leser wird aufgerufen, wie er ist. |
| Neuer Text | Ist Text. Eine angehängte Zeile „• drei“ wird kein Listenpunkt, weil der Klartext das nicht sagt. Einzige Ausnahme: ☐ und ☑ haken die Aufgabe im Markdown ab. |
| Testvektoren | Vier JSON-Dateien unter `testvectors/`, beschrieben in `testvectors/plain-text.md`. Die Hash-Datei ist reines ASCII und mit Nodes eigenem SHA-256 gegengerechnet. Dort steht auch, welche Erwartungen von Hand stammen und welche aus der Ausgabe der Implementierung aufgezeichnet und dann gegengelesen wurden. |

## 3. Bekannte Grenzen

| Fall | Folge |
|---|---|
| Fußnote über mehrere Zeilen | Nicht unterstützt. Eine Definition ist eine Zeile. |
| Adresse eines Links im Klartext gelöscht | Der Link wird zu Text, mit Hinweis. Der Rest des Absatzes, der Tabelle oder der Liste bleibt formatiert. |
| Adresse im Klartext geändert, die zugleich Linktext ist, auch durch Zeichen direkt davor oder dahinter | Der Link wird zu Text, mit Hinweis, der Rest bleibt formatiert. Eine Adresse setzen fort: Buchstaben, Ziffern, kombinierende Zeichen und `/ _ - = % & # + ~ @`; Satzzeichen nur, wenn danach eines davon folgt. Ein Gedankenstrich und ein Wort mit Doppelpunkt davor (`E-Mail:`, `Web:`) gehören nicht dazu. |
| Zwei Änderungen in einer Zeile außerhalb einer Tabelle | Zählen als eine, vom ersten bis zum letzten Unterschied. Formatierung dazwischen entfällt, mit Hinweis, außer an Links, deren Text gleich geblieben ist. |
| Zeile hinter der Fußnotenliste angehängt | Die Fußnoten werden zu Text, mit Hinweis. |
| Mehr als 64 Änderungen, die sich nicht zuordnen lassen | Der ganze Text verliert die Formatierung, Grund `limit`. Änderungen, die sich zuordnen lassen, kosten auch zu Tausenden nur zwei Lesevorgänge, mit geänderten Adressen vier. |
| Arbeit und Zeit der Übernahme | Ein Guthaben für den ganzen Aufruf: 1.500.000 gelesene Zeichen und 3 Sekunden, ab dem ersten Lesen des Markdowns. Ist es verbraucht, wird nichts mehr gelesen; der Klartext wird voll maskiert geschrieben, was kein Gegenlesen braucht. **Ungünstigster Fall:** die Zeitgrenze plus ein Lesevorgang an der Längengrenze, weil die Uhr vor jedem Lesen geprüft wird und nicht währenddessen. Gemessen sind das 3 s plus 0,25 s. Alle Grenzen und die Uhr sind Parameter von `applyOutsideChange`. |
| Text länger als die Längengrenze | Wird nicht gelesen. `readMarkdown` meldet `too-long`. `applyOutsideChange` schreibt den Klartext als Markdown und meldet `replaced` mit Grund `too-long`. |
| Markdown, dessen eigener Klartext länger ist als die Grenze | Das Feld gilt als zu lang, auch wenn das Markdown selbst kurz genug ist: Ein Codeblock mit 3.000 Zeilen `a` hat 6.007 Zeichen Markdown und 17.999 Zeichen Klartext. `readMarkdown` meldet `too-long`. `applyOutsideChange` vergleicht dann nicht, auch nicht mit dem eigenen Klartext des Markdowns, und meldet `replaced` mit `too-long`; liegt der Klartext der Spalte über der Grenze, ohne Projektion. Das Feld wird als reiner Text bearbeitet, das gelieferte Markdown wird nicht gespeichert. Ein Zwischenschritt der Übernahme, dessen Klartext zu lang ausfällt, ist ein gescheiterter Versuch wie jeder andere und kein Grund `limit`. |
| `<`, `>`, Entity-Folgen und Steuerzeichen von außen eingegeben | Der Klartext führt die kanonische Form (§2). P6 schreibt sie in die Spalte zurück, wenn `columnNeedsRewrite` es sagt. |
| Markdown mit `\r\n` | Wird vor jedem Lesen auf `\n` gebracht (`canonicalMarkdown`), auch von `projectMarkdown` und `readMarkdown` selbst. Das Ergebnis hat `\n`; das ist keine Änderung. Der Klartext enthält nie `\r`. Wer Positionen weiterverwendet, hält das Markdown in dieser Form. |
| Zeile unter Tabelle, Zitat, Hinweisblock oder Liste angehängt, oder die Leerzeile darunter entfernt oder beschrieben | Der Text stimmt, die Zeile gehört aber zum Block davor (vierte Tabellenzeile, Zitatzeile, Fortsetzung des letzten Listenpunkts). Die Übernahme gilt als `carried` und nennt in `joined` jede Zeile, die jetzt in einem solchen Block liegt und vorher nicht in einem Block derselben Art lag. Arten sind Tabelle, Zitat, Hinweisblock, Liste mit Zeichen und Liste mit Nummern. Gemeldet wird also auch der Wechsel: Aus `- a`, Leerzeile, `> b` wird mit dem Spaltenwert `• a`, `b` die Zeile `b` zur Fortsetzung des Listenpunkts und steht in `joined`. Wo eine Zeile vorher stand, entscheidet ihr erstes erhaltenes Zeichen. Eine geänderte Zeile des Blocks wird nicht gemeldet; wird eine Zeile durch mehrere ersetzt, gelten alle als hinzugekommen. |
| Durchgestrichener Text | Bleibt im Klartext „nur der Text“. |
| Verschachtelung tiefer als 200 Ebenen | Bleibt wie getippt. So etwas schreibt niemand; ohne die Grenze bräche das Lesen ab. |
| Verweis-Links mit sehr langer Adresse, sehr oft verwendet | Die Adressen fügen dem Klartext höchstens 100.000 Zeichen hinzu, bei längeren Texten so viel wie der Text lang ist. Weitere Verweise bleiben wie getippt. |
| Markdown, das nicht lesbar ist | Sehr tiefe Schachtelung von Auszeichnungen erschöpft im Parser den Aufrufstapel; wie tief, hängt vom Browser ab. `readMarkdown` meldet `unreadable`. Beim Laden gilt der Klartext der Spalte, die Formatierung entfällt, Grund `unreadable`. Der Datensatz bleibt zu öffnen. |
| Unicode-Stand des Browsers | Großschreibung (Überschrift 1) und Satzzeichenklassen (im Parser, für `*`, `_` und `==`) hängen am Unicode-Stand der Engine. Betroffen sind nur Zeichen, die es erst in neueren Tabellen gibt: Großbuchstaben junger Schriften, neue Satz- und Währungszeichen direkt neben `*` oder `_`. Zwei Clients mit verschiedenem Stand leiten dort aus demselben Markdown zwei Klartexte ab, und der zweite hält das für eine Änderung von außen. Der Kern ändert daran nichts; nicht gemessen, sehr selten. |
| Text, der auf Langsamkeit gebaut ist | Der Parser selbst wird langsam, und derselbe Parser liest im Editor. Es muss kein Markdown sein: Der ungünstigste Fall ist ein Spaltenwert aus Buchstaben, Punkten und Klammern. Dagegen hilft nur die Längengrenze. Messung unten. |

### Messung zur Längengrenze

Gemessen wurde ein einzelner Lesevorgang (`projectMarkdown`) in Millisekunden, bei Zeiten über 300 ms der schnellere von zwei Läufen, auf einem Apple M1 Pro (acht Kerne) mit Node 24 unter macOS. Jede Messung lief als einziger Testlauf in einem Prozess; die 1-Minuten-Last des Rechners lag vor und nach jeder Messung unter 4 (zwischen 1,4 und 3,4). 77 Texte, je einer für jeden bekannten langsamen Pfad des Parsers und der Projektion und für jede Blockart; 48 davon bleiben bei jeder Länge unter 60 ms und stehen nicht in der Tabelle.

| Text (n Zeichen) | 10.000 | 20.000 | 30.000 | 50.000 | 100.000 |
|---|---:|---:|---:|---:|---:|
| `www.a.b/` und n schließende Klammern | 242 | 971 | 2.181 | 6.047 | 24.268 |
| `www.`, n/2 Buchstaben, Punkt, n/2 Buchstaben, `.de/` | 117 | 467 | 1.050 | 2.920 | 11.657 |
| `- ` n-mal hintereinander | 105 | 476 | 751 | 2.792 | 7.959 |
| `*_` … `x` … `_*`, ineinander geschachtelt | 85 | 302 | 676 | 1.786 | 7.468 |
| `[a](` wiederholt | 51 | 195 | 435 | 1.193 | 3.983 |
| `[a](b` wiederholt | 39 | 154 | 335 | 924 | 3.626 |
| `_*a` wiederholt | 38 | 144 | 271 | 878 | 4.293 |
| `*a_` wiederholt | 37 | 143 | 320 | 837 | 4.277 |
| `1. ` n-mal hintereinander | 37 | 146 | 251 | 694 | 2.693 |
| `![a](` wiederholt | 34 | 128 | 286 | 780 | 2.478 |
| n/2 Sterne, `a`, n/2 Sterne | 24 | 64 | 146 | 350 ᵃ | 1.383 ᵃ |
| `[a][` wiederholt | 22 | 81 | 172 | 469 | 1.797 |
| `a*` wiederholt | 21 | 71 | 156 | 419 | 1.638 |
| n/2 öffnende, n/2 schließende eckige Klammern | 19 | 67 | 161 | 405 | 1.586 |
| `- a` je Zeile | 17 | 19 | 26 | 48 | 95 |
| `[a]` je Zeile | 12 | 42 | 91 | 241 | 935 |
| `# a` je Zeile | 12 | 13 | 22 | 37 | 74 |
| Zitatzeilen wachsender Tiefe | 11 | 22 | 34 | 71 | 158 |
| `~~a` wiederholt | 10 | 32 | 72 | 191 | 717 |
| `==a` wiederholt | 9 | 33 | 68 | 184 | 719 |
| Backtick-Folgen wachsender Länge | 9 | 24 | 38 | 80 | 219 |
| `> ` n-mal hintereinander | 7 | 11 | 25 | 35 | 82 |
| `[a][b] ` wiederholt, eine Definition | 7 | 21 | 36 | 91 | 321 |
| n Zeilen, dann `===` | 7 | 12 | 17 | 29 | 60 |
| `- [ ] a` je Zeile | 7 | 13 | 17 | 27 | 69 |
| `[a]: <` wiederholt | 6 | 20 | 44 | 113 | 426 |
| `a `, dann `<!-- ` wiederholt | 6 | 20 | 44 | 116 | 451 |
| `> [!NOTE]` je Zeile | 5 | 11 | 21 | 50 | 185 |
| n/5 öffnende Klammern, `a`, `](b)` n/5-mal | 4 | 12 | 26 | 68 | 261 |

ᵃ Der Parser bricht mit Stapelüberlauf ab; `readMarkdown` meldet das als `unreadable`.

**Einzelner Lesevorgang:** Der schlechteste Fall braucht bei 10.000 Zeichen 0,24 s und bei 20.000 Zeichen 0,97 bis 0,98 s (vier Messungen: 968, 971, 980 und 982 ms). Die Zeit wächst mit dem Quadrat der Länge. Dazwischen nachgemessen: 12.000 Zeichen 0,35 s, 15.000 Zeichen 0,55 s, 18.000 Zeichen 0,79 s. Gewöhnlicher Text dieser Länge ist in wenigen Millisekunden gelesen.

**Ganzer Aufruf:** Das Formular wartet nicht auf einen Lesevorgang, sondern auf `applyOutsideChange`, und der Aufruf liest im schlechtesten Fall zweimal: das gespeicherte Markdown und das Ergebnis. Gemessen mit dem schlechtesten Text 20 Zeichen unter der jeweiligen Längengrenze, je der schnellere von zwei Aufrufen und der größere Wert aus zwei Durchgängen:

| Längengrenze | 10.000 | 12.000 | 14.000 | 15.000 | 18.000 | 20.000 |
|---|---:|---:|---:|---:|---:|---:|
| Text als Spaltenwert in ein leeres Feld | 235 | 339 | 463 | 532 | 769 | 953 |
| Text ist das Markdown, eine Zeile angehängt | 469 | 677 | 927 | 1.065 | 1.542 | 1.909 |
| Text ist das Markdown, erstes Zeichen überschrieben | 236 | 339 | 464 | 533 | 776 | 951 |

Mit allen 77 Texten knapp unter 10.000 Zeichen braucht der Aufruf in den drei Fällen höchstens 245 ms, 487 ms und 301 ms. Die Zeitgrenze von 3 s greift erst, wenn sich viele Änderungen nicht zuordnen lassen und einzeln versucht werden.

**Ableitung:** 10.000 ist die größte Länge der Messreihe (10.000, 20.000, 30.000, 50.000, 100.000), bei der der ganze Aufruf im schlechtesten Fall unter einer Sekunde bleibt; das ist die Vorgabe. Bei 20.000 liegt schon der einzelne Lesevorgang auf diesem Gerät an der Sekunde und der ganze Aufruf bei 1,9 s. Zwischen den Längen der Messreihe bleibt der Aufruf bis 14.000 Zeichen unter einer Sekunde; die Vorgabe lässt damit rund den Faktor zwei für ein langsameres Gerät.

Ein langsameres Gerät braucht entsprechend länger; P5 misst im Editor nach und kann Längen- und Zeitgrenze senken, ohne dass sich am Kern etwas ändert.

## 4. Abnahme je Paket

- Im Ordner `pcf`: `npm run build`, `npm run lint`, `npm run typecheck`, `npm test`, `npm audit --omit=dev`.
- Im Repo: `python3 .github/scripts/check-solution-source.py`, Drift-Prüfung der Generatoren, `python3 -m unittest discover -s .github/scripts -p 'test_*.py'`.
- Server: `dotnet test server/Ayonto.Mention.Core.Tests/Ayonto.Mention.Core.Tests.csproj -c Release`.
- **Gegenprobe:** Jede neue Regel wird einmal absichtlich gebrochen. Schlägt kein Test an, fehlt ein Test.
- Kein Push vor der lokalen Abnahme.

## 5. Offen

| Punkt | Lösung | Entscheidet |
|---|---|---|
| **Aufräumen:** Das Konzept (§4) nennt wiederkehrende Bulk-Delete-Jobs der Lösung. Solche Jobs lassen sich inzwischen in eine Lösung aufnehmen. Nicht dokumentiert ist aber, was bei der Deinstallation mit ihnen geschieht und wie sie in handgeschriebener Lösungsquelle aussehen; außerdem startet ein importierter Job sofort. | Arbeitsannahme: Aufräumen ohne Bulk-Delete-Job. Das Anfrage-Plug-in räumt selbst und löscht bei jeder Anfrage die abgelaufenen Anfragen und Entwürfe des Aufrufers. Kein Job, kein Rückstand. | Auftraggeber, weil es vom Konzept abweicht |
| **`main` und 1.x:** Das Control auf `main` lädt den neuen Editor. Damit ist `main` ein Vorabstand von 2.0, und Erwähnungen fehlen dort bis M2. | Entschieden: Korrekturen an 1.x kommen von einem Branch `release/1.x`, der bei der ersten Korrektur vom letzten 1.x-Tag abzweigt. Releases entstehen nur per Tag; ein Merge auf `main` liefert nichts aus. | — |
| **Längengrenze:** Sie ist der einzige Schutz gegen Text, der den Parser bremst (§3), und gilt für Markdown und Klartext. Schreiben kann so etwas, wer das Feld oder die Spalte ändern darf; es trifft jeden, der den Datensatz öffnet. | Entschieden: Vorgabe 10.000 Zeichen aus der Messung in §3. Das Plug-in setzt sie durch (Vertrag, P2), das Control ebenfalls (P5). P5 misst die Ladezeit im Editor auf einem langsameren Gerät nach. | Dirigent |
| **Hash ohne NFC:** Entschieden (§2). | Die Hash-Vektoren laufen auf beiden Seiten, darunter derselbe Text in NFC und NFD mit zwei Hashes. Weicht eine Seite ab, schlägt P3 an. | — |
