# Datenvertrag: Tool-Tabelle `ayonto_text`

Stand: 24.12.2026 · Fassung 1 · gehört zum [Konzept](v2-concept.de.md), Fassung 7

Dieser Vertrag legt verbindlich fest, was in `ayonto_text` steht und wie das Control mit dem Plug-in spricht. Control, Plug-in und Verwaltungsseite bauen darauf.

- Dieselben Namen und Werte stehen maschinenlesbar in [`powerplatform/contract/ayonto_text.contract.json`](../powerplatform/contract/ayonto_text.contract.json).
- Der Test `.github/scripts/test_text_contract.py` hält Dokument und JSON gleich.
- Aus der JSON-Datei entstehen die Tabellenquelle der Lösung (`tools/powerplatform/generate-text-entity.py`) und die Registrierung des Plug-ins (`tools/powerplatform/generate-plugin-registration.py`).
- Was über das Konzept hinaus festgelegt wurde oder ihm widerspricht, steht gesammelt in §13.

**Begriffe:**
- **Host-Datensatz, Host-Spalte:** der Datensatz und die Textspalte, in denen der Klartext steht.
- **Aufrufer:** der Benutzer, in dessen Namen eine Anfragezeile angelegt wird. **Abrufender:** der Benutzer, der sie liest.
- **Bearbeiter:** der Benutzer, der einen Entwurf geschrieben hat.
- **Dienstzeile:** jede Zeile, die keine Anfrage ist.
- **Echt, untergeschoben:** Eine Zeile unter dem Schlüssel einer Dienstzeile ist echt, wenn Eigentümer und Anleger SYSTEM sind. Jede andere ist untergeschoben (§6.4).
- **Plug-in-Zeit:** die eine Uhr dieses Vertrags (§6.13).
- **Fassung:** das gültige Markdown eines Felds. Ein **Entwurf** wird durch **Übernehmen** zur Fassung.
- **Fassung ohne Formatierung (ab M2):** eine Fassung ohne Markdown. Sie führt nur, wer im Text erwähnt ist (§6.14).
- **Tot:** Eine Zeile ist tot, wenn ihr Ablauf erreicht ist. Tot heißt nicht gelöscht (§8).
- **Passt:** Ein Markdown, ein Entwurf oder ein Feldzustand passt zu einem Klartext, wenn sein `ayonto_plainhash` der Hash dieses Klartexts ist (§11). Etwas anderes bedeutet „passt“ in diesem Vertrag nicht.
- **Längengrenze:** `markdownMaxLength` (§9.1). Sie gilt für das Markdown und für den Klartext eines Felds. Gezählt wird nach dem Angleichen der Zeilenenden (§11).
- **Zeichen:** Wo dieser Vertrag eine Länge in Zeichen nennt, zählt er UTF-16-Einheiten.
- **Anleitung:** die Hinweise für Administratoren in [`powerplatform/README.md`](../powerplatform/README.md), Abschnitt „Notes for administrators“.
- **M1, M2, M3:** die Ausbaustufen. M1 liefert formatierten Text, M2 Erwähnungen, M3 den Ausbau der Verwaltungsseite, die es in einer ersten Stufe seit 2.0.1 gibt. M3 sollte auch Bilder in `ayonto_text` bringen. Sie kommen mit 2.2.1 anders: Sie liegen in einer Tabelle von Microsoft (§5.5). M1 ist als Version 2.0 veröffentlicht, M2 wird 2.1. Was M2 zu bestehenden Listen dazugibt, steht gesammelt in §15.

## 1. Grundsätze

1. **Eine Tabelle, acht Zeilenarten.** `ayonto_kind` sagt, welche Spalten einer Zeile gelten.
2. **Controls legen nur Anfragezeilen an.** Dienstzeilen schreibt allein das Plug-in der Lösung, als SYSTEM.
3. **Niemand liest fremde Inhalte.** Benutzer sehen nur ihre eigenen Anfragen, und Anfragezeilen enthalten keinen Inhalt. Auch die Verwaltung arbeitet über Anfragen.
4. **Rechte am Host-Datensatz prüft das Plug-in bei jeder Anfrage und bei jedem Abruf neu,** mit den Rechten dessen, der fragt. Keine Rechteentscheidung und kein Leseergebnis wird gespeichert. Die eine Ausnahme ist `ayonto_sharestatus` = `denied`: Ob der Auslöser teilen darf, hält die Erwähnungszeile fest, weil die Zustellung später ohne ihn läuft (§13, F16).
5. **Jede Zeile hat einen eindeutigen Schlüssel.** Doppelte Zeilen verhindert die Tabelle, nicht das Control.
6. **In den Host-Tabellen entsteht nichts.** `ayonto_text` nennt Tabelle, Datensatz und Spalte als Text, nicht über Beziehungen.
7. **Der Vertrag hat eine Fassung** (`ayonto_schemaversion`, derzeit `1`). Neue Spalten, neue Auswahlwerte, neue Einstellungen, neue Fehlercodes und neue Felder im Ergebnis ändern sie nicht; Control und Plug-in übergehen, was sie nicht kennen. Auch eine neue Anfrageart ändert sie nicht: Ein älteres Plug-in lehnt sie mit `PROTOCOL_KIND` ab, und nichts ist geschehen. Eine neue Eingabe einer bestehenden Anfrageart ändert sie: Der Wächter lehnt Spalten ab, die er nicht kennt. Jede andere Änderung erhöht sie.

## 2. Tabelle

<!-- contract:table -->
| Eigenschaft | Wert |
|---|---|
| Schemaname | `ayonto_Text` |
| Logischer Name | `ayonto_text` |
| Name der Entitätsmenge (Web-API) | `ayonto_texts` |
| Anzeigename | Ayonto Text Row / Ayonto Text Rows |
| Eigentum | `UserOwned` |
| Primärschlüssel | `ayonto_textid` |
| Primärname | `ayonto_name` |
| Alternativschlüssel | `ayonto_text_ak_key` über `ayonto_key` |

- Die Tabelle gehört Benutzern. Nur so greifen Rechte auf Benutzerebene.
- Überwachung (Audit) ist für die Tabelle und jede ihrer Spalten aus, auch für die Systemspalten wie Besitzer und Status. Lesezugriffe werden ebenfalls nicht protokolliert. Der externe Suchindex und die Änderungsnachverfolgung sind ebenfalls aus.
- Alle drei lassen sich in der Zielumgebung nicht einschalten: Die verwalteten Eigenschaften der Tabelle lassen es nicht zu. Je Spalte ist die Überwachung ebenfalls aus. Eine eigene Sperre je Spalte kennt die Lösungsquelle nicht. Dataverse überwacht eine Spalte aber nur, wenn auch ihre Tabelle überwacht wird, und die Tabelle ist gesperrt. Ob sich die Überwachung einer einzelnen Spalte in der Zielumgebung einschalten lässt, zeigt die Prüfliste. Inhalte gelangen so weder ins Audit-Protokoll noch in die Suche. Der Preis steht in §13 (F34).
- Es gibt keine Notizen, keine Aktivitäten und keine Beziehungen zu Host-Tabellen.
- Die vorhandenen Tabellen `ayonto_mention` und `ayonto_mentionevent` bleiben unverändert daneben bestehen.

## 3. Spalten

<!-- contract:columns -->
| Spalte | Typ | Länge | Pflicht | Bedeutung |
|---|---|---|---|---|
| `ayonto_textid` | Primärschlüssel | – | ja | Primärschlüssel der Zeile. |
| `ayonto_name` | Text | 400 | ja | Primärname. Immer derselbe Wert wie `ayonto_key`. |
| `ayonto_kind` | Auswahl (`ayonto_kind`) | – | ja | Zeilenart. Sie entscheidet, welche weiteren Spalten gelten. |
| `ayonto_key` | Text | 400 | ja | Eindeutiger Schlüssel der Zeile. Format je Zeilenart (§5). Alternativschlüssel. |
| `ayonto_schemaversion` | Ganzzahl | – | ja | Fassung dieses Vertrags, mit der die Zeile geschrieben wurde. Derzeit `1`. |
| `ayonto_recordtable` | Text | 128 | nein | Logischer Name der Host-Tabelle. |
| `ayonto_recordid` | Text | 36 | nein | Id des Host-Datensatzes. |
| `ayonto_sourcefield` | Text | 128 | nein | Logischer Name der Host-Spalte mit dem Klartext. |
| `ayonto_draftid` | Text | 36 | nein | Vom Control erzeugte Id, die einen noch nicht gespeicherten Datensatz vertritt. |
| `ayonto_actoruserid` | Text | 36 | nein | Benutzer, der den Inhalt geschrieben oder die Erwähnung ausgelöst hat. |
| `ayonto_recipientuserid` | Text | 36 | nein | Erwähnte Person. |
| `ayonto_eventid` | Text | 36 | nein | Deterministische Id einer Erwähnungsepisode (§10). |
| `ayonto_episode` | Ganzzahl | – | nein | Laufende Nummer der Episode für diese Person und dieses Feld, ab 1. |
| `ayonto_episodeopen` | Ja/Nein | – | nein | Ja, solange die Person in der gültigen Fassung des Felds erwähnt ist. |
| `ayonto_markdown` | Mehrzeiliger Text | 1048576 | nein | Formatierter Text als Markdown. Leer: Die Fassung hat keine Formatierung. Ob ihr Text leer ist, sagt der Hash. |
| `ayonto_plainhash` | Text | 64 | nein | SHA-256 des normalisierten Klartexts, zu dem das Markdown gehört (§11). |
| `ayonto_version` | Ganzzahl | – | nein | Nummer der gültigen Fassung; sie steigt mit jeder Übernahme um 1. Im Entwurf und in der Anfrage: die Version, auf der der Entwurf beruht. |
| `ayonto_sequence` | Ganzzahl | – | nein | Folgenummer der Speichervorgänge eines Entwurfs (§6.10). |
| `ayonto_rulesversion` | Ganzzahl | – | nein | Regelversion des Klartext-Kerns, mit der das Markdown geschrieben wurde (§11). |
| `ayonto_data` | Mehrzeiliger Text | 1048576 | nein | Strukturierte Daten der Zeile als JSON-Objekt. Aufbau je Zeilenart (§5) und Anfrageart (§6.8). |
| `ayonto_content` | Mehrzeiliger Text | 1048576 | nein | Bilddatei als Base64. |
| `ayonto_contenthash` | Text | 64 | nein | SHA-256 der Bilddatei, 64 Hex-Zeichen, klein geschrieben. Das ist die Bild-Id. |
| `ayonto_size` | Ganzzahl | – | nein | Größe in Bytes: der Bilddatei in einer Bildzeile, von Markdown und Verzeichnis in einem Entwurf, des Tagesverbrauchs in einer Verbrauchszeile. |
| `ayonto_expireson` | Datum und Uhrzeit | – | nein | Ab diesem Zeitpunkt ist die Zeile tot und darf gelöscht werden (§8). Leer: läuft nicht ab. |
| `ayonto_savedon` | Datum und Uhrzeit | – | nein | Plug-in-Zeit (§6.13), zu der das Plug-in den Inhalt der Zeile zuletzt geschrieben hat. |
| `ayonto_stalesince` | Datum und Uhrzeit | – | nein | Plug-in-Zeit, seit der die gültige Fassung nicht mehr zum Klartext passt. Leer, solange sie passt. |
| `ayonto_requestkind` | Auswahl (`ayonto_requestkind`) | – | nein | Anfrageart. |
| `ayonto_requeststatus` | Auswahl (`ayonto_requeststatus`) | – | nein | Ausgang einer Anfrage. Setzt nur das Plug-in. |
| `ayonto_errorcode` | Text | 64 | nein | Grund einer Ablehnung (§6.12). |
| `ayonto_result` | Mehrzeiliger Text | 1048576 | nein | Ergebnis einer Anfrage als JSON-Objekt. Setzt nur das Plug-in. Bei lesenden Anfragen entsteht es erst beim Abruf und wird nie gespeichert (§6.1). |
| `ayonto_inappstatus` | Auswahl (`ayonto_channelstatus`) | – | nein | Zustellstatus der In-App-Benachrichtigung. |
| `ayonto_emailstatus` | Auswahl (`ayonto_channelstatus`) | – | nein | Zustellstatus der E-Mail. |
| `ayonto_teamsstatus` | Auswahl (`ayonto_channelstatus`) | – | nein | Zustellstatus der Teams-Nachricht. |
| `ayonto_sharestatus` | Auswahl (`ayonto_sharestatus`) | – | nein | Ob die Erwähnung Lesezugriff auf den Host-Datensatz vergeben hat. |
| `ayonto_deliveryrequestedon` | Datum und Uhrzeit | – | nein | Plug-in-Zeit, zu der die Zustellung einer Erwähnung angefordert wurde. Wer sie schreibt, löst den Schritt `delivery` aus (§10.2). |

Pflicht auf Tabellenebene sind nur die Spalten, die jede Zeile hat. Was eine Zeilenart darüber hinaus braucht, steht in §5 und §6. Das Plug-in setzt es durch.

**Formregeln für alle Zeilen:**
- Tabellen- und Spaltennamen: logischer Name, klein geschrieben, `^[a-z][a-z0-9_]{0,127}$`.
- Ids: UUID, klein geschrieben, mit Bindestrichen, ohne Klammern (36 Zeichen).
- Hashes: 64 Hex-Zeichen, klein geschrieben.
- `ayonto_data` und `ayonto_result`: genau ein JSON-Objekt, Feldnamen in camelCase.
- Zeitpunkte im JSON: UTC nach ISO 8601, z. B. `2026-12-22T19:30:00Z`.
- Auswahlwerte im JSON: der Name aus §4, z. B. `"delivered"`, nicht die Zahl.

## 4. Auswahlwerte

<!-- contract:says option base -->
Jeder Wert ist `141440000` plus laufende Nummer. Vorhandene Werte ändern ihre Bedeutung nie, neue kommen hinten dazu.

### 4.1 `ayonto_kind`: Zeilenart

<!-- contract:choice ayonto_kind -->
| Wert | Name | Bedeutung |
|---|---|---|
| 141440001 | `settings` | Einstellung einer Host-Tabelle und -Spalte. |
| 141440002 | `fieldstate` | Gültige Markdown-Fassung eines Felds eines Datensatzes. |
| 141440003 | `draft` | Noch nicht übernommenes Markdown eines Bearbeiters. |
| 141440004 | `mention` | Eine Erwähnungsepisode einer Person. |
| 141440005 | `image` | Eine Bilddatei eines Felds. |
| 141440006 | `request` | Kurzlebige Anfrage eines Controls. Gehört dem Aufrufer. |
| 141440007 | `maintenance` | Stand des Aufräumens. Es gibt genau eine solche Zeile. |
| 141440008 | `usage` | Was ein Benutzer an einem Tag abgelegt hat, und seine Erwähnungen der laufenden Stunde. Zählt gegen die Grenzen. |

### 4.2 `ayonto_requestkind`: Anfrageart

<!-- contract:choice ayonto_requestkind -->
| Wert | Name | Bedeutung |
|---|---|---|
| 141440001 | `settings.read` | Einstellungen lesen |
| 141440002 | `field.read` | Feld lesen |
| 141440003 | `draft.save` | Entwurf speichern |
| 141440004 | `draft.commit` | Übernehmen |
| 141440005 | `draft.bind` | Entwurf binden |
| 141440006 | `mention.register` | Erwähnung anmelden |
| 141440007 | `mention.list` | Erwähnungen des Felds lesen |
| 141440008 | `image.upload` | Bild hochladen |
| 141440009 | `image.read` | Bild lesen |
| 141440010 | `settings.save` | Einstellungen speichern (Verwaltung) |
| 141440011 | `cleanup.run` | Aufräumen |
| 141440013 | `shares.revoke` | Freigaben zurücknehmen (Verwaltung) |

Ein Wert bleibt für immer frei. Ein Plug-in antwortet auf ihn mit `PROTOCOL_KIND`, gleich wie alt es ist. Mit ihm prüfen die gemeinsamen Szenarien (§6.13), was auf eine unbekannte Anfrageart folgt:

<!-- contract:never assigned -->
| Auswahl | Wert |
|---|---|
| `ayonto_requestkind` | `141440012` |

### 4.3 `ayonto_requeststatus`: Ausgang einer Anfrage

<!-- contract:choice ayonto_requeststatus -->
| Wert | Name | Bedeutung |
|---|---|---|
| 141440001 | `pending` | Vorgesehen für spätere, länger laufende Anfragen. Fassung 1 setzt diesen Wert nie; eine Zeile, die das Plug-in nicht gesehen hat, hat keinen Status. |
| 141440002 | `done` | Erledigt. Bei lesenden Anfragen entsteht das Ergebnis beim Abruf. |
| 141440003 | `rejected` | Abgelehnt. `ayonto_errorcode` nennt den Grund. |

### 4.4 `ayonto_channelstatus`: Zustellstatus je Kanal

Gilt für `ayonto_inappstatus`, `ayonto_emailstatus` und `ayonto_teamsstatus`.

<!-- contract:choice ayonto_channelstatus -->
| Wert | Name | Bedeutung |
|---|---|---|
| 141440001 | `notrequested` | Der Kanal ist für die Spalte ausgeschaltet. |
| 141440002 | `pending` | Die Zustellung steht aus. |
| 141440003 | `delivered` | Die Benachrichtigung wurde übergeben. |
| 141440004 | `failed` | Die Zustellung ist endgültig gescheitert. |
| 141440005 | `skipped` | Absichtlich nicht zugestellt, z. B. weil die Erwähnung vorher zurückgenommen oder Erwähnungen abgeschaltet wurden. |
| 141440006 | `sending` | Wird der Plattform übergeben oder ist es schon, der Versand ist noch nicht bestätigt. Nur der Kanal E-Mail verwendet den Wert. |

### 4.5 `ayonto_sharestatus`: Freigabe

<!-- contract:choice ayonto_sharestatus -->
| Wert | Name | Bedeutung |
|---|---|---|
| 141440001 | `none` | Die Freigabe ist für die Spalte ausgeschaltet, oder die Erwähnung endete vor ihrer Zustellung. Nichts vergeben. |
| 141440002 | `pending` | Wird bei der Zustellung entschieden. |
| 141440003 | `existing` | Die Person konnte den Datensatz schon lesen oder hatte schon eine eigene Freigabe, oder jemand hat die Freigabe seitdem erweitert. Es gibt nichts, was das Tool zurücknimmt. |
| 141440004 | `granted` | Lesezugriff wurde durch diese Erwähnung vergeben und besteht noch, oder er wird gerade vergeben. Der Status steht vor der Freigabe da (§10.2), damit `shares.revoke` jede findet. |
| 141440005 | `revoked` | Der vergebene Lesezugriff wurde zurückgenommen. |
| 141440006 | `denied` | Der Auslöser darf den Datensatz nicht teilen. Nichts vergeben. |
| 141440007 | `failed` | Die Vergabe ist gescheitert, oder sie wirkte nicht und wurde zurückgenommen. Durch das Tool besteht keine Freigabe. |

## 5. Zeilenarten

<!-- contract:rowkinds -->
| Zeilenart | Name | Eigentümer | Schlüssel | Tot |
|---|---|---|---|---|
| Einstellung | `settings` | SYSTEM | `s\|{table}\|{field}` | nie |
| Feldzustand | `fieldstate` | SYSTEM | `f\|{table}\|{recordId}\|{field}` | nie |
| Entwurf | `draft` | SYSTEM | `d\|{table}\|{recordId}\|{field}\|{userId}` oder `dn\|{userId}\|{table}\|{draftId}\|{field}` | 24 h nach dem letzten Speichern |
| Erwähnung | `mention` | SYSTEM | `m\|{table}\|{recordId}\|{field}\|{recipientUserId}\|{episode}` | in der Vorgabe nie; mit eingestellter Aufbewahrungsfrist nach Ende der Episode und Frist |
| Bild | `image` | SYSTEM | `i\|{table}\|{recordId}\|{field}\|{sha256}` oder `in\|{table}\|{draftId}\|{field}\|{sha256}` | 24 h ohne Verweis aus der gültigen Fassung |
| Anfrage | `request` | Aufrufer | `r\|{requestId}` | 10 Minuten nach dem Anlegen |
| Aufräumstand | `maintenance` | SYSTEM | `x\|cleanup` | nie |
| Verbrauch | `usage` | SYSTEM | `u\|{userId}\|{day}` | 48 h nach Beginn des Tages |

<!-- contract:says keys -->
**Schlüssel:**
- Die Bestandteile stehen in fester Reihenfolge, getrennt durch `|`.
- Erlaubt sind nur Kleinbuchstaben, Ziffern, `_`, `-` und `|`. Damit ist der Schlüssel unabhängig von Groß- und Kleinschreibung eindeutig und enthält keines der Zeichen, die Dataverse in Schlüsselwerten nicht verträgt.
- `{userId}` ist der Bearbeiter, in der Verbrauchszeile der Benutzer, dessen Verbrauch sie zählt. `{sha256}` ist die Bild-Id, `{day}` der Tag in UTC als `jjjjmmtt`, `{requestId}` eine vom Control erzeugte UUID und zugleich der Primärschlüssel der Anfragezeile. `{recipientUserId}` ist die erwähnte Person, `{episode}` die Nummer der Episode ohne führende Nullen.
- Der längste Schlüssel hat 362 Zeichen, der längste einer Erwähnung 344. Die Spalte fasst 400, der Index bleibt damit unter der Grenze von 900 Bytes.
- `ayonto_name` trägt denselben Wert wie `ayonto_key`.

Jede Zeile hat außerdem `ayonto_name`, `ayonto_kind`, `ayonto_key` und `ayonto_schemaversion`. Die folgenden Tabellen nennen, was dazukommt.

### 5.1 Einstellung (`settings`)

Eine Zeile je Host-Tabelle und Host-Spalte. Fehlt sie oder steht darin `enabled: false`, lehnt das Plug-in jede Anfrage zu dieser Spalte mit `COLUMN_NOT_ENABLED` ab.

<!-- contract:rowkind settings -->
| Spalte | Pflicht | Inhalt |
|---|---|---|
| `ayonto_recordtable` | ja | Host-Tabelle. |
| `ayonto_sourcefield` | ja | Host-Spalte. |
| `ayonto_data` | ja | Einstellungen (§9.2). |
| `ayonto_version` | ja | Zähler der Änderungen, ab 1. |
| `ayonto_actoruserid` | ja | Wer die Einstellungen zuletzt gespeichert hat. Pflicht, weil die Tabelle nicht überwacht wird (§13, F34). |
| `ayonto_savedon` | ja | Zeitpunkt des letzten Schreibens durch das Plug-in. |

### 5.2 Feldzustand (`fieldstate`)

Die gültige Fassung eines Felds eines Datensatzes. Höchstens eine Zeile je Datensatz und Spalte.

<!-- contract:rowkind fieldstate -->
| Spalte | Pflicht | Inhalt |
|---|---|---|
| `ayonto_recordtable` | ja | Host-Tabelle. |
| `ayonto_recordid` | ja | Host-Datensatz. |
| `ayonto_sourcefield` | ja | Host-Spalte. |
| `ayonto_plainhash` | ja | Hash des Klartexts dieser Fassung. |
| `ayonto_version` | ja | Nummer der Fassung, ab 1. |
| `ayonto_rulesversion` | ja | Regelversion, mit der die Fassung geschrieben wurde. |
| `ayonto_actoruserid` | ja | Wer die Fassung geschrieben hat: der Bearbeiter des übernommenen Entwurfs. |
| `ayonto_data` | ja | `{"directory": […]}`: Erwähnungsverzeichnis (§5.3). |
| `ayonto_savedon` | ja | Zeitpunkt der letzten Übernahme. |
| `ayonto_markdown` | nein | Gültige Fassung. Leer bei leerem Text und bei einer Fassung ohne Formatierung (§6.14). |
| `ayonto_stalesince` | nein | Seit wann die Fassung nicht mehr zum Klartext passt (§8). Leer, solange sie passt. |

### 5.3 Entwurf (`draft`)

Noch nicht übernommenes Markdown. Höchstens eine Zeile je Datensatz, Spalte und Bearbeiter.

<!-- contract:rowkind draft -->
| Spalte | Pflicht | Inhalt |
|---|---|---|
| `ayonto_recordtable` | ja | Host-Tabelle. |
| `ayonto_sourcefield` | ja | Host-Spalte. |
| `ayonto_actoruserid` | ja | Bearbeiter. |
| `ayonto_plainhash` | ja | Hash des Klartexts, den das Control zu diesem Markdown an die Spalte gegeben hat. |
| `ayonto_sequence` | ja | Folgenummer des letzten Speicherns. |
| `ayonto_rulesversion` | ja | Regelversion, mit der das Control das Markdown geschrieben hat. |
| `ayonto_data` | ja | `{"directory": […]}`: Erwähnungsverzeichnis (§5.3). |
| `ayonto_size` | ja | Größe von Markdown und `ayonto_data` in Bytes, wie die Tagesmenge sie zählt (§9.3). |
| `ayonto_savedon` | ja | Plug-in-Zeit des letzten `draft.save`. Maßgeblich für die Übernahmeregel (§6.6). |
| `ayonto_expireson` | ja | Letztes Speichern + 24 h. |
| `ayonto_recordid` | nein | Gespeicherter Datensatz. Genau eine der beiden Spalten `ayonto_recordid` und `ayonto_draftid` ist gesetzt. |
| `ayonto_draftid` | nein | Neuer, noch nicht gespeicherter Datensatz. |
| `ayonto_markdown` | nein | Markdown des Entwurfs. Leer bei leerem Text und bei einem Entwurf ohne Formatierung (§6.14). |
| `ayonto_version` | nein | Version des Feldzustands, auf der der Entwurf beruht. Leer: keine. |

**Erwähnungsverzeichnis.** Feldzustand und Entwurf führen in `ayonto_data`, wer mit welchem `@Name` gemeint ist:

```json
{ "directory": [ { "name": "Erika Muster", "userId": "22222222-2222-4222-8222-222222222222" } ] }
```

<!-- contract:says directory -->
- `name` ist der Text hinter dem `@`, 1 bis 200 UTF-16-Einheiten: der Name, wie er im Klartext steht. Im Markdown ist er maskiert, wo er Zeichen enthält, die dort etwas bedeuten; im Verzeichnis steht er nie maskiert.
- Höchstens 200 Einträge, sonst `PROTOCOL_FIELDS`.
- `ayonto_data` einer `draft.save`-Anfrage ist höchstens 65536 Zeichen lang (`draftDataMaxLength`), sonst `PROTOCOL_FIELDS`. Ein volles Verzeichnis ohne Sonderzeichen hat rund 52000 Zeichen.
- Zwei Einträge mit gleichem Namen (ohne Rücksicht auf Groß- und Kleinschreibung) und verschiedener `userId` sind unzulässig (`NAME_CONFLICT`). Verglichen wird Zeichen für Zeichen: `Weiß` und `Weiss` sind hier zwei Namen. So weit kommt es ab M2 nicht: Die Auswahl des Controls lehnt die zweite Person ab (§10.5).
- Ab M2 sendet das Control nur Personen, deren `@Name` im Text steht. Wann er dort steht, sagt die Leseregel in §10.5.
- Ob eine Person noch erwähnt ist, entscheidet das Plug-in allein am Verzeichnis. Den Text wertet es dafür nie aus.

### 5.4 Erwähnung (`mention`)

Eine Zeile je Person und Episode (§10). Zusammen sind diese Zeilen der Verlauf aller Erwähnungen. In der Vorgabe läuft keine von ihnen ab (§13, F36), und in M2 gar keine: Den Ablauf setzt erst M3 (§8.2).

<!-- contract:rowkind mention -->
| Spalte | Pflicht | Inhalt |
|---|---|---|
| `ayonto_recordtable` | ja | Host-Tabelle. |
| `ayonto_recordid` | ja | Host-Datensatz. |
| `ayonto_sourcefield` | ja | Host-Spalte. |
| `ayonto_actoruserid` | ja | Auslöser. |
| `ayonto_recipientuserid` | ja | Erwähnte Person. |
| `ayonto_eventid` | ja | Id der Episode (§10). |
| `ayonto_episode` | ja | Nummer der Episode. |
| `ayonto_episodeopen` | ja | Ob die Episode noch läuft. |
| `ayonto_inappstatus` | ja | Kanalstatus In-App. |
| `ayonto_emailstatus` | ja | Kanalstatus E-Mail. |
| `ayonto_teamsstatus` | ja | Kanalstatus Teams. |
| `ayonto_sharestatus` | ja | Stand der Freigabe. |
| `ayonto_data` | ja | `texts` (verschickte Texte) und `delivery` (Zustelldetails), siehe §10.2. Beim Anlegen `{"texts":{},"delivery":{}}`. |
| `ayonto_deliveryrequestedon` | nein | Plug-in-Zeit des Anmeldens. `mention.register` setzt sie mit einem eigenen Schreibzugriff nach dem Anlegen; er löst die Zustellung aus (§10.2). An ihr hängen Sperrfrist und Fristen. Ihr Wert ändert sich danach nie: Das Aufräumen schreibt denselben noch einmal, um den Schritt erneut anzustoßen (§8.1). |
| `ayonto_expireson` | nein | In M2 und in der Vorgabe immer leer: Erwähnungen laufen nicht ab. Ab M3 mit eingestellter Aufbewahrungsfrist: leer, solange die Episode offen oder eine Freigabe vergeben ist, sonst Ende der Episode + Frist. |

### 5.5 Bild (`image`)

**Nicht verwendet.** Bilder liegen seit 2.2.1 nicht in `ayonto_text`, sondern in der Tabelle `msdyn_richtextfile` (unten, „Bilder in der Tabelle von Microsoft“). Zeilen dieser Art legt niemand an, und das Plug-in beantwortet `image.upload` und `image.read` weiter mit `NOT_AVAILABLE`. Die Beschreibung bleibt stehen, damit Auswahlwerte, Schlüssel und Verweis nie etwas anderes bedeuten.

Eine Zeile je Bilddatei und Feld. Dieselbe Datei wird je Feld nur einmal abgelegt.

<!-- contract:rowkind image -->
| Spalte | Pflicht | Inhalt |
|---|---|---|
| `ayonto_recordtable` | ja | Host-Tabelle. |
| `ayonto_sourcefield` | ja | Host-Spalte. |
| `ayonto_actoruserid` | ja | Wer das Bild hochgeladen hat. |
| `ayonto_content` | ja | Die Datei. |
| `ayonto_contenthash` | ja | Bild-Id. |
| `ayonto_size` | ja | Größe in Bytes. |
| `ayonto_data` | ja | `{"mimeType": "image/png"}`. |
| `ayonto_recordid` | nein | Gespeicherter Datensatz. Genau eine der beiden Spalten `ayonto_recordid` und `ayonto_draftid` ist gesetzt. |
| `ayonto_draftid` | nein | Neuer, noch nicht gespeicherter Datensatz. |
| `ayonto_expireson` | nein | Leer, solange die gültige Fassung auf das Bild verweist. Sonst Zeitpunkt + 24 h (§8). |

**Bildverweis auf die Tool-Tabelle (nicht verwendet).** So hätte das Markdown auf ein Bild der Tool-Tabelle verwiesen. Die Form steht in `contract.json` (`imageReference`). Geschrieben hat sie nie jemand. Geblieben ist nur das Schema; dahinter steht heute eine andere Id (unten), und die URL-Prüfung lehnt die Form mit 64 Hex-Zeichen ab:

<!-- contract:imagereference -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `scheme` | `ayonto-image:` | So beginnt im Markdown der Verweis auf ein Bild der Tool-Tabelle. |
| `pattern` | `^ayonto-image:[0-9a-f]{64}$` | Der ganze Verweis: das Schema und die Bild-Id, 64 Hex-Zeichen, klein geschrieben. Großbuchstaben gelten nicht, auch nicht im Schema. |
| `idColumn` | `ayonto_contenthash` | Die Spalte, die dieselbe Id führt. |

**Bilder in der Tabelle von Microsoft (ab 2.2.1).** Ein Bild im Text ist eine Zeile in `msdyn_richtextfile`. In diese Tabelle legt auch der Rich-Text-Editor von Microsoft seine Bilder. Sie gehört nicht zu dieser Lösung; ohne sie gibt es keine Bilder. Im Markdown steht nur der Verweis:

```
![Besuch.jpg](ayonto-image:0f8fad5b-d9cb-469f-a165-70867728950e)
```

Im Klartext der Host-Spalte stehen Name und Id der Zeile, damit sich das Bild auch von dort aus finden lässt. So lesen es Ansichten, Export, PDF und Suche:

```
[Bild: Besuch.jpg (0f8fad5b-d9cb-469f-a165-70867728950e)]
```

<!-- contract:imagereference richtextfile -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `since` | `2.2.1.0` | Ab dieser Version schreibt und zeigt das Control solche Verweise. Ein älteres Control zeigt an ihrer Stelle den Namen des Bilds. |
| `scheme` | `ayonto-image:` | So beginnt der Verweis. Er sagt nicht, wo das Bild liegt. |
| `pattern` | `^ayonto-image:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$` | Der ganze Verweis: das Schema und die Id der Zeile, klein geschrieben, mit Bindestrichen, ohne Klammern. Eine andere Schreibweise gilt nicht. Der Verweis hängt allein an der Id, nie an Größe, Bildart oder Prüfsumme der Datei. |
| `table` | `msdyn_richtextfile` | Die Tabelle. |
| `columns.image` | `msdyn_imageblob` | Das Bild, als Base64. Das Control legt zuerst die Zeile an und trägt das Bild danach ein (ab 2.2.1.1, F91). |
| `columns.name` | `msdyn_name` | Der Dateiname, ohne Steuerzeichen und auf die Länge der Spalte gekürzt. Er steht auch im Text. |
| `columns.parentId` | `msdyn_parentid` | Der Datensatz. Ist er noch nicht gespeichert, bleibt die Spalte leer, und das Control trägt ihn nach dem ersten Speichern nach. |
| `columns.parentEntity` | `msdyn_parententityname` | Seine Tabelle. |
| `columns.parentColumn` | `msdyn_parententity_fieldname` | Die Host-Spalte. |
| `textColumnLength` | `100` | So viele Zeichen fassen die vier Textspalten. Ist die Angabe zum Datensatz länger, bleibt ihre Spalte leer. |
| `maxBytes` | `10485760` | Größte Datei: 10240 KB, die Grenze der Bildspalte. |
| `types` | `image/png`, `image/jpeg`, `image/gif` | Erlaubte Dateien, erkannt an den ersten Bytes. SVG nie. |
| `address` | `/api/data/v9.2/msdyn_richtextfiles(<imageId>)/msdyn_imageblob/$value?size=full` | Von hier lädt der Browser das Bild. Die Adresse beginnt an der Wurzel der Seite, führt also immer in dieselbe Umgebung, und entsteht nur aus einer geprüften Id. Im Text steht sie nie. |
| `switch` | `images.enabled` | Diese Einstellung der Spalte schaltet das Einfügen ein (§9.2). Bilder, die schon im Text stehen, zeigt das Control auch ohne sie. |
| `writtenBy` | `control` | Das Control legt die Zeile selbst an und füllt sie, über `context.webAPI` und mit den Rechten der Person. Das Plug-in ist nicht beteiligt und liest keine Verweise. |
| `deletedWithReference` | `false` | Wer ein Bild aus dem Text nimmt, löscht die Zeile nicht. |
| `deletedOnUninstall` | `false` | Nach der Deinstallation bleiben die Zeilen. |
| `notUsed` | `imageReference/pattern`, `imageReference/idColumn`, `rowKinds/image`, `requestKinds/image.upload`, `requestKinds/image.read`, `settings/images.maxBytes`, `settings/images.maxPerField`, `settings/images.allowedHosts`, `limits/imageMaxBytes`, `limits/unboundImagesPerUser`, `limits/unboundImageTtlHours` | Diese Teile des Vertrags galten Bildern in `ayonto_text`. Sie bleiben, und nichts richtet sich nach ihnen. |

- **Rechte:** Es gelten die Rechte der Person an `msdyn_richtextfile`, wie beim Editor von Microsoft: Einfügen braucht Anlegen, Lesen und Schreiben, Ansehen braucht Lesen. Die Rollen dieser Lösung geben keine. Wer den Text lesen darf, aber nicht die Zeile, sieht an der Stelle des Bilds den Namen und den Grund.
- **Die Datei bleibt, wie sie ist.** Das Control verkleinert und wandelt nichts um. Ein Ablauf der Umgebung darf das Bild in seiner Zeile ersetzen, auch durch ein kleineres oder eines anderer Art. Verweis und Klartext bleiben dieselben, auch der Dateiname. Das Control hält keine Fassung des Bilds fest: Gezeigt wird, was die Adresse beim Öffnen des Datensatzes liefert.
- **Erst nachsehen, dann verweisen:** Nach dem Eintragen liest das Control `msdyn_imageblob_url`. Ist die Spalte leer, sieht es nach zwei Sekunden noch einmal nach. Ist sie dann immer noch leer, hat die Zeile kein Bild: Das Control meldet, dass das Bild nicht hochgeladen wurde, und schreibt keinen Verweis. Ohne Antwort innerhalb von 30 s gilt das Bild als gespeichert.
- **Eine Ausnahme beim Löschen:** Kommt nach einem Abbruch, nach Ablauf der Zeit, weil die Zeile kein Bild bekommen hat oder weil das Bild am Ende nicht in den Text passt, kein Verweis zustande, versucht das Control, die eben selbst angelegte Zeile wieder zu löschen. Auf sie hat noch kein Text verwiesen.

### 5.6 Anfrage (`request`)

Kurzlebig, gehört dem Aufrufer. Aufbau und Ablauf stehen in §6. Gespeichert werden nur Parameter, Status und ein Ergebnis ohne Inhalt (§6.3).

<!-- contract:rowkind request -->
| Spalte | Pflicht | Inhalt |
|---|---|---|
| `ayonto_requestkind` | ja | Anfrageart. Setzt das Control. |
| `ayonto_requeststatus` | ja | Setzt das Plug-in. |
| `ayonto_expireson` | ja | Anlegen + 10 Minuten. Setzt das Plug-in. |
| `ayonto_recordtable` | nein | Eingabe je nach Anfrageart (§6.8). Bleibt als Parameter in der Zeile. |
| `ayonto_recordid` | nein | Eingabe je nach Anfrageart (§6.8). Bleibt als Parameter in der Zeile. |
| `ayonto_sourcefield` | nein | Eingabe je nach Anfrageart (§6.8). Bleibt als Parameter in der Zeile. |
| `ayonto_draftid` | nein | Eingabe je nach Anfrageart (§6.8). Bleibt als Parameter in der Zeile. |
| `ayonto_recipientuserid` | nein | Eingabe je nach Anfrageart (§6.8). Bleibt als Parameter in der Zeile. |
| `ayonto_markdown` | nein | Eingabe von `draft.save`. Wird nie gespeichert. Beim Abruf von `field.read` die Ausgabe. |
| `ayonto_plainhash` | nein | Eingabe von `draft.save`. Wird nie gespeichert. |
| `ayonto_version` | nein | Eingabe je nach Anfrageart (§6.8). Bleibt als Parameter in der Zeile. |
| `ayonto_sequence` | nein | Eingabe je nach Anfrageart (§6.8). Bleibt als Parameter in der Zeile. |
| `ayonto_rulesversion` | nein | Eingabe je nach Anfrageart (§6.8). Bleibt als Parameter in der Zeile. |
| `ayonto_data` | nein | Eingabe von `draft.save` und `settings.save`. Wird nie gespeichert. |
| `ayonto_content` | nein | Eingabe von `image.upload`. Wird nie gespeichert. Beim Abruf von `image.read` die Ausgabe. |
| `ayonto_contenthash` | nein | Eingabe je nach Anfrageart (§6.8). Bleibt als Parameter in der Zeile. |
| `ayonto_errorcode` | nein | Setzt das Plug-in. |
| `ayonto_result` | nein | Setzt das Plug-in. Gespeichert nur bei schreibenden Anfragen (§6.1). |

### 5.7 Aufräumstand (`maintenance`)

Genau eine Zeile. Sie führt den Stand des Aufräumens und dient ihm als Sperre (§8.1).

<!-- contract:rowkind maintenance -->
| Spalte | Pflicht | Inhalt |
|---|---|---|
| `ayonto_data` | ja | Stand des Aufräumens als JSON-Objekt. Die Felder stehen in §8.1. |
| `ayonto_savedon` | ja | Letzter Schreibzugriff eines `cleanup.run`. Mit ihm sperrt der Aufruf die Zeile. |

### 5.8 Verbrauch (`usage`)

Eine Zeile je Benutzer und Tag (UTC). Sie zählt, was der Benutzer an diesem Tag mit `draft.save` und, ab M3, mit `image.upload` zusätzlich abgelegt hat, und ab M2 seine Erwähnungen der laufenden Stunde (§9.3).

<!-- contract:rowkind usage -->
| Spalte | Pflicht | Inhalt |
|---|---|---|
| `ayonto_actoruserid` | ja | Der Benutzer, dessen Verbrauch die Zeile zählt. |
| `ayonto_size` | ja | Summe der gezählten Bytes dieses Tages. Legt `mention.register` die Zeile an, steht hier `0`. |
| `ayonto_savedon` | ja | Letzter Schreibzugriff. |
| `ayonto_expireson` | ja | Beginn des Tages (UTC) + 48 h. |
| `ayonto_data` | nein | Ab M2: `{"mentions":{"hour":13,"count":4}}`. `hour` ist die volle Stunde in UTC, 0 bis 23, `count` die Zahl der Erwähnungen, die der Benutzer in ihr angemeldet hat. `draft.save` fasst die Spalte nicht an. |

## 6. Anfrage-Protokoll

Ein PCF-Control kann über `context.webAPI` nur Zeilen anlegen, lesen, ändern und löschen. Jede Anfrage ist deshalb eine Zeile.

`context.webAPI` gibt es in modellgesteuerten Apps, nicht in Canvas-Apps, und sein Verhalten ohne Verbindung ist nicht beschrieben. Das Tool setzt deshalb eine modellgesteuerte App mit Verbindung voraus. Überall sonst zeigt das Control den Klartext.

### 6.1 Ablauf einer Anfrage

1. Das Control erzeugt eine `requestId` (UUID) und legt die Anfragezeile an: `context.webAPI.createRecord("ayonto_text", …)`. Die `requestId` ist der Primärschlüssel der Zeile (`ayonto_textid`). Eigentümer ist der Aufrufer.
2. **Wächter** (Create, Stufe 10): prüft Aufrufer und Form der Zeile (§6.4). Bei einem Verstoß bricht das Anlegen mit einer Ausnahme ab, es entsteht keine Zeile.
3. **Bearbeitung** (Create, Stufe 20, in der Transaktion, bevor die Zeile geschrieben wird): prüft in der Reihenfolge der Anfrageart (§6.8), erledigt schreibende Anfragen, schreibt Dienstzeilen als SYSTEM und trägt Status, Fehlercode und Ablauf in die Anfragezeile ein. Die Inhaltsspalten leert sie (§6.3).
4. Das Control liest die Zeile: `context.webAPI.retrieveRecord("ayonto_text", requestId, "?$select=ayonto_requeststatus,ayonto_errorcode,ayonto_result")`. Bei `field.read` kommt `ayonto_markdown` dazu, bei `image.read` `ayonto_content`.
5. **Ergebnis** (Retrieve, Stufe 40): Bei lesenden Anfragen berechnet dieser Schritt das Ergebnis im Moment des Abrufs und setzt es in die Antwort. Gespeichert wird es nicht.
6. Das Control löscht die Zeile mit `deleteRecord` und wartet nicht auf die Antwort. Die Ids seiner offenen Anfragen hält es nur im Speicher der Instanz (siehe „Offene Anfragen“).

**Die erste Anfrage je Feld ist `settings.read`.** Erst wenn sie beantwortet ist und `enabled` wahr ist, sendet das Control Anfragen mit Inhalt (`draft.save`, `image.upload`). Scheitert sie, wird sie abgelehnt oder ist ihr Ergebnis unvollständig – etwa weil dem Benutzer die Rolle fehlt –, ist `settings.read` nicht verfügbar: Das Control zeigt den Klartext, meldet „nicht verfügbar“ und sendet für dieses Feld nichts weiter, bis das Formular neu geladen wird (Feld aus, siehe „Reaktion des Controls“). Andere Felder und andere Formulare sind nicht betroffen; das nächste Laden fragt neu. So verlässt kein Inhalt den Browser, bevor feststeht, dass die Spalte eingebunden ist und das Plug-in antwortet.

**Die `requestId` ist kein Geheimnis.** Sie steht in der Adresse des Abrufs und damit in Protokollen und Telemetrie der Plattform. Sie ist eine Zufallszahl und trägt keinen Inhalt.

**Zwei Arten von Anfragen** (Spalte „Ergebnis“ in §6.7):

- **Schreibende Anfragen** (`gespeichert`): Wirkung und Ergebnis entstehen beim Anlegen. Das Ergebnis steht in der Zeile. Es enthält nur Versionsnummern, Zähler, Größen, Zeitpunkte, Ja/Nein-Werte, feste Kennwörter (`state`, `outcome`, `mimeType`) und Kennungen, die das Plug-in errechnet (`eventId`, `imageId`). Es enthält nie Inhalte des Host-Datensatzes und nie Namen.
- **Lesende Anfragen** (`beim Abruf`): Beim Anlegen prüft die Bearbeitung die Rechte; `field.read` holt dabei Übernahmen nach. Das Ergebnis entsteht erst beim Abruf. In der Zeile stehen nur die Parameter; `ayonto_result` bleibt dort leer.

**Regeln des Ergebnis-Schritts.** Er rechnet nur, wenn alle sechs Bedingungen zutreffen:

<!-- contract:resultstep -->
| Bedingung | Trifft zu, wenn |
|---|---|
| `request` | Die Zeile ist eine Anfrage. |
| `done` | Ihr Status ist `done`. |
| `computed` | Ihre Anfrageart ist lesend (§6.7). |
| `createdByCaller` | Der Abrufende hat sie selbst angelegt: `createdby` ist seine `UserId`. |
| `sameUser` | `UserId` und `InitiatingUserId` sind gleich. |
| `notExpired` | Sie ist nicht tot: `ayonto_expireson` liegt in der Zukunft. |

- Trifft eine nicht zu, liefert die Plattform nur die gespeicherte Zeile, also Parameter und Status. Das gilt für Vorgesetzte über Hierarchiesicherheit, für fremde Rollen mit breitem Leserecht, für Empfänger nach Zuweisen oder Freigeben und für Administratoren.
- **Eine tote Anfragezeile wird nicht berechnet.** Nach 10 Minuten ist sie kein Lesegriff mehr, auch wenn das Aufräumen sie noch nicht gelöscht hat.
- **Er arbeitet auf der gelieferten Zeile.** Ob der Abruf die Zeile über ihre Id oder über den Alternativschlüssel anspricht, ist gleich: Die Id nimmt der Schritt aus der gelieferten Zeile.
- Die Parameter liest er per Abfrage als SYSTEM aus der gespeicherten Zeile; die Spaltenauswahl des Abrufs muss sie nicht enthalten.
- Er prüft die Rechte des Abrufenden neu, in derselben Reihenfolge wie beim Anlegen, und rechnet dann. Die gespeicherte Zeile bleibt in jedem Fall, wie sie ist.
- Er setzt nur Spalten, die der Abruf verlangt. Ein Abruf ohne Spaltenauswahl verlangt alle; dann setzt er alle. Das Control nennt die Ergebnisspalten trotzdem immer ausdrücklich in `$select`.
- Er schreibt nichts. Jeder Abruf rechnet neu, mit dem Stand in diesem Moment.
- Auf RetrieveMultiple ist kein Schritt registriert. Eine Abfrage mehrerer Zeilen liefert nie ein berechnetes Ergebnis, und das Control verwendet `retrieveMultipleRecords` nicht.

**Ablehnung im Abruf.** Besteht der Abrufende die Prüfung nicht mehr, trägt die Antwort Status, Code und ein leeres Ergebnis:

<!-- contract:resultstep rejection -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `onRejection.status` | `rejected` | Status in der Antwort. |
| `onRejection.result` | `empty` | `ayonto_result` in der Antwort ist leer, ebenso jede Ausgabespalte. |

**Ausweichweg, nur beschrieben und nicht gebaut.** Dass ein Schritt auf Retrieve die Antwort ändern darf, ist belegt. Nicht dokumentiert ist, dass die Web API dabei Werte ausliefert, die nicht gespeichert sind (Prüfliste). Liefert sie sie nicht, ruft die Bearbeitung dieselbe Berechnung schon beim Anlegen auf und speichert das Ergebnis in der Anfragezeile. Die Zeile lebt dann höchstens 5 Minuten. Für das Control ändert sich nichts: Es liest dieselben Spalten mit demselben Abruf. Die Berechnung ist deshalb eine Funktion, die nicht weiß, aus welchem Schritt sie gerufen wird.

<!-- contract:says call timeout -->
**Zeitgrenze.** Ein Aufruf ist ein `createRecord`, `retrieveRecord` oder `deleteRecord`. Das Control wartet auf jeden Aufruf höchstens 30 s (`callTimeoutSeconds`, §9.1). Danach gilt der Aufruf als gescheitert, und eine spätere Antwort verwirft das Control. `context.webAPI` kennt keinen Abbruch: Auf dem Server läuft der Aufruf weiter.

**Was das Control an einem Fehler auswertet.** Nur den Code des Plug-ins. Es sucht im Text des Fehlers nach `AYONTO_TEXT|<CODE>|`, an beliebiger Stelle (§6.12). Fehlercodes der Plattform wertet es nicht aus. Daraus folgen drei Arten:

- **Transportfehler:** keine Antwort innerhalb der Zeitgrenze, oder der Aufruf kam nicht an.
- **Unbekannter Fehler:** ein Fehler ohne Code des Plug-ins.
- **Fehler mit Code:** `INTERNAL` und `CONCURRENT_UPDATE` heißen, es ist nichts geschehen; bei `CONCURRENT_UPDATE` war eine andere Anfrage schneller (§6.10). Jeder andere Code ist eine fachliche Ablehnung, auch einer, den das Control nicht kennt.

**Wiederholung.** Das Control wiederholt nur nach Transportfehler, `INTERNAL`, `CONCURRENT_UPDATE` oder unbekanntem Fehler, nie nach einer fachlichen Ablehnung, und je Anfrage höchstens einmal:

<!-- contract:client -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `storage` | `memory` | Offene Anfragen merkt sich das Control nur im Speicher der Instanz. |
| `retryAfter` | `transport`, `INTERNAL`, `CONCURRENT_UPDATE`, `unknown` | Nur danach wiederholt das Control: Transportfehler, `INTERNAL`, `CONCURRENT_UPDATE`, unbekannter Fehler. |
| `neverRetried` | `cleanup.run` | Diese Anfrageart wird nie wiederholt. |
| `incompleteResult` | `unavailable` | Fehlt in einem Ergebnis mit `done` ein Pflichtfeld, gilt „nicht verfügbar“. Pflicht ist, was es seit M1 gibt; fehlt ein Feld aus M2, ist das Plug-in älter (§6.14). |
| `cleanupSequence.remembered` | `startOfLastSequence` | Das Control merkt sich den Beginn seiner letzten Folge von `cleanup.run` (§8.1). |
| `cleanupSequence.keptIn` | `module` | Im Speicher des Moduls, den sich die Instanzen einer Seite teilen. Nicht im Speicher des Browsers. |
| `cleanupSequence.startsWhen` | `due`, `intervalPassed` | Eine neue Folge beginnt nur, wenn `settings.read` `due` meldet und seit dem Beginn der letzten der Abstand vergangen ist. |
| `cleanupSequence.interval` | `cleanupIntervalMinutes` | Die Grenze, die diesen Abstand nennt (§9.1). |
| `cleanupSequence.needsEnabledColumn` | `false` | `cleanup.run` hängt allein an `due`, nicht daran, ob die Spalte eingebunden ist. |
| `overdue` | `notEvaluatedBeforeM3` | `overdue` wertet das Control vor M3 nicht aus (§8.1). |

- Keine Wiederholung in diesem Sinn ist die eine Anfrage, die das Control nach dem erneuten Lesen noch einmal sendet (siehe „Nach dem erneuten Lesen“). Sie ist eine neue Anfrage mit neuer `requestId` und folgt auf ein Lesen, das zeigt, dass die erste nicht gewirkt hat. Es gibt sie nur nach einer gescheiterten ersten Anfrage; nach einer Ablehnung sendet das Control dieselbe Anfrageart nicht noch einmal, und beim Ablegen beim Laden gibt es sie nie (§6.8).

**Ablauf im Control:**

1. **Anlegen** (`createRecord`).
   - Erfolg: weiter mit 2. Von jetzt an legt das Control diese Anfrage nie wieder an.
   - `INTERNAL` oder `CONCURRENT_UPDATE`: Das Control legt einmal neu an.
   - Anderer Code des Plug-ins: Die Anfrage ist abgelehnt. Keine Wiederholung.
   - Transportfehler oder unbekannter Fehler: Das Control weiß nicht, ob die Zeile entstanden ist. Es liest einmal. Findet es die Zeile, weiter mit 3. Sonst legt es einmal neu an, mit derselben `requestId`.
   - Scheitert das zweite Anlegen, gleich womit – auch mit einem Code des Plug-ins wie `LIMIT_REQUESTS` –, liest das Control noch einmal: Die Zeile kann aus dem ersten Anlegen stammen. Findet es sie, weiter mit 3. Sonst gilt, was das zweite Anlegen gemeldet hat: Ein Code des Plug-ins außer `INTERNAL` und `CONCURRENT_UPDATE` ist eine Ablehnung, alles andere heißt gescheitert. Ein drittes Anlegen gibt es nicht (`createAttempts`).
2. **Lesen** (`retrieveRecord`). Scheitert der Abruf, gleich warum – auch durch eine Ausnahme im Ergebnis-Schritt –, liest das Control genau einmal erneut (`retrieveAttempts`). Scheitert auch das, ist die Anfrage gescheitert. Neu angelegt wird nicht.
3. **Auswerten** der gelesenen Zeile:
   - Ohne `ayonto_requeststatus`: Das Plug-in ist nicht aktiv (siehe unten).
   - `rejected`: abgelehnt, mit dem Code in `ayonto_errorcode`. Keine Wiederholung.
   - `done`: Das Ergebnis muss alle Pflichtfelder der Anfrageart enthalten (§6.8). Fehlt eines, ist `ayonto_result` leer oder kein JSON-Objekt, gilt „nicht verfügbar“ – nie „nicht eingebunden“. Ausgenommen ist `markdown` in `settings.read`: Ein Plug-in von 2.0 nennt es nicht, und das Control arbeitet dann wie mit 2.0 (§6.14). Das trifft die Fälle, in denen der Ergebnis-Schritt fehlt, die Web-API berechnete Werte nicht ausliefert oder die Zeile beim Abruf schon tot war.
   - Jeder andere Status: „nicht verfügbar“.
4. **Löschen** (`deleteRecord`), ohne auf die Antwort zu warten. Das Control löscht auch die Zeile einer gescheiterten Anfrage, wenn sie entstanden sein kann.

- Ein Abruf, der in Schritt 1 scheitert, zählt als „nicht gefunden“. Gibt es die Zeile doch, scheitert das zweite Anlegen am Schlüssel, und das Lesen danach findet sie.
- Dieselbe `requestId` wirkt höchstens einmal. Primärschlüssel und Alternativschlüssel lassen keine zweite Zeile zu, und eine Anfragezeile löscht nur die Instanz, die sie angelegt hat.
- **`cleanup.run` ist die Ausnahme: Es wird nie wiederholt.** Bleibt der Erfolg von `createRecord` aus, gleich warum, tut das Control für das Aufräumen nichts weiter – kein Lesen, kein neues Anlegen. Nach gelungenem Anlegen liest es wie bei jeder Anfrage.
- **Gescheitert** heißt: Diese eine Anfrage hat kein Ergebnis. Was das Control dann tut, steht unter „Reaktion des Controls“.
- **„Nicht verfügbar“** heißt in diesem Ablauf dasselbe: Die Anfrage ist gescheitert, und es gilt die Zeile ihrer Anfrageart in der Tabelle „Gescheitert ist“.

**Reaktion des Controls.** Was das Control nach einer gescheiterten und nach einer abgelehnten Anfrage tut, ist festgelegt. Es steht auch in `contract.json` (`client.reactions`).

<!-- contract:reactions -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `failedMeans` | `thisRequestOnly` | „Gescheitert“ gilt für die eine Anfrage, nie dauerhaft für das Feld. |
| `effectAfterFailed` | `unknown` | Ob eine gescheiterte Anfrage gewirkt hat, weiß das Control nicht. |
| `markdownOfSession.rule` | `kept` | Das Markdown der Sitzung behält das Control, auch nach einer gescheiterten Anfrage. |
| `markdownOfSession.replacedOnlyBy` | `foreignVersion` | Ersetzt wird es nur hier: Nach dem erneuten Lesen ersetzt die neuere Fassung eines anderen das Markdown der Sitzung (siehe „Nach dem erneuten Lesen“). |
| `markdownOfSession.asPlainTextBy` | `oversize`, `MARKDOWN_TOO_LONG` | Dem Klartext weicht es in diesen beiden Fällen: Ein Lesen meldet `oversize`, beim Laden wie beim erneuten Lesen (§6.8), oder eine Anfrage endet mit `MARKDOWN_TOO_LONG` (Klasse `plainText`). Ausnahme beim erneuten Lesen desselben Felds (`opened`): Hat der Nutzer das Markdown inzwischen gekürzt, liegt es innerhalb der Längengrenze und hält das Formular genau seinen Text, geht es damit weiter, gleich ob er vor oder nach der Antwort gekürzt hat. Der nächste Entwurf nennt dann keine Basisversion. |
| `markdownOfSession.sendAgainWith` | `userChange`, `formSaved`, `fieldLeft` | Nach einem gescheiterten `draft.save` sendet das Control seinen Stand bei jedem dieser Anlässe höchstens einmal erneut: Der Benutzer ändert etwas, das Formular wird gespeichert, oder der Benutzer verlässt das Feld. |
| `kinds` | `settings.read`, `field.read`, `draft.save`, `draft.commit`, `draft.bind`, `mention.register`, `cleanup.run` | Die Anfragearten, die das Control sendet; `mention.register` ab M2. Für sie gelten die Klassen und die Abweichungen. |
| `notSentInM1` | `settings.save` | Sendet das Control in M1 nicht. Für diese Anfrageart gilt hier nur die Zeile nach „gescheitert“; alles Weitere legt die Verwaltungsseite selbst fest. |
| `pageOff` | `pluginInactive`, `KEY_INDEX_INACTIVE`, `PROTOCOL_VERSION` | Nur in diesen Fällen sendet das Control auf der ganzen Seite nichts weiter. |
| `lasts.pageOff` | `untilPageReload` | „Seite aus“ gilt, bis die Seite im Browser neu geladen wird. |
| `lasts.fieldOff` | `untilFormReload` | „Feld aus“ gilt für das eine Feld, bis das Formular neu geladen wird. |
| `lasts.noDraft` | `untilFormReload` | „Kein Entwurf“ gilt für das eine Feld, bis das Formular neu geladen wird. |
| `laterAfter` | `retryLaterSeconds` | Die Grenze, die die Wartezeit der Klasse `later` nennt (§9.1). |
| `default` | `keepAndHint` | Reaktion auf jeden Code, den keine Klasse nennt. |
| `notSentInM2` | `settings.save`, `shares.revoke` | Sendet das Control in M2 nicht. Auch für `shares.revoke` gilt hier nur die Zeile nach „gescheitert“. |

- **„Gescheitert“ gilt für die eine Anfrage, nie dauerhaft für das Feld.** Das Control verwirft das Markdown der Sitzung nicht, weil eine Anfrage gescheitert ist. Der Nutzer arbeitet mit Formatierung weiter, und das Control zeigt den Hinweis, dass die Formatierung gerade nicht gespeichert wird. Ersetzt wird das Markdown der Sitzung nur an einer Stelle: wenn das erneute Lesen eine neuere Fassung findet, die nicht die der Sitzung ist (`foreignVersion`, siehe „Nach dem erneuten Lesen“). Text des Benutzers geht auch dort nie verloren. Dem Klartext weicht es in zwei Fällen (`asPlainTextBy`): wenn ein Lesen `oversize` meldet und nach `MARKDOWN_TOO_LONG`.
- **Für welche Anfragearten das gilt.** Klassen und Abweichungen gelten für die sieben Anfragearten, die das Control sendet (`kinds`); in M1 sind es sechs, `mention.register` kommt mit M2 dazu. `settings.save` und `shares.revoke` sendet es nicht: Dafür steht hier nur die Zeile nach „gescheitert“, und alles Weitere legt die Verwaltungsseite selbst fest.
- **„Gescheitert“ sagt nichts über die Wirkung.** Nach der Zeitgrenze läuft der Aufruf auf dem Server weiter; ein `draft.commit` kann also gewirkt haben. Deshalb steht je Anfrageart fest, was folgt:

<!-- contract:reactions failed -->
| Gescheitert ist | Reaktion | Was das Control tut |
|---|---|---|
| `settings.read` | `fieldOff` | Feld aus: `settings.read` ist nicht verfügbar. Das Control zeigt den Klartext und sendet für dieses Feld nichts weiter, bis das Formular neu geladen wird. Andere Felder und andere Formulare sind nicht betroffen. |
| `field.read` | `plainTextUntilReload` | Klartext für dieses Feld und ein Hinweis. Erneut liest das Control erst mit dem nächsten Laden. |
| `draft.save` | `keepAndSendWithNextChange` | Das Control behält seinen Stand und sendet ihn beim nächsten Anlass erneut: Änderung des Benutzers, Speichern des Formulars oder Verlassen des Felds (`markdownOfSession.sendAgainWith`). |
| `draft.commit` | `rereadOnce` | Nicht wiederholen: Die Anfrage kann gewirkt haben. Das Control liest einmal mit `field.read` neu; was dann gilt, steht unter „Nach dem erneuten Lesen“. |
| `draft.bind` | `rereadOnce` | Nicht wiederholen: Die Anfrage kann gewirkt haben. Das Control liest einmal mit `field.read` neu; was dann gilt, steht unter „Nach dem erneuten Lesen“. |
| `settings.save` | `rereadSettingsOnce` | Nicht wiederholen. Die Verwaltung liest einmal mit `settings.read` neu; `version` zeigt, ob gespeichert wurde. Das Control sendet `settings.save` in M1 nicht. |
| `cleanup.run` | `nothing` | Nichts. `cleanup.run` wird nie wiederholt. |
| `mention.register` | `registerAgain` | Das Control meldet die Person beim nächsten Anlass erneut an, wenn ihr Name dann noch im Text steht (§10.5). Hat die erste Anfrage doch gewirkt, antwortet das Plug-in `duplicate`, und niemand wird zweimal benachrichtigt; die seltene Ausnahme steht in §10.1. Ohne Hinweis. |
| `shares.revoke` | `sendAgainByHand` | Die Verwaltung sendet die Anfrage noch einmal. Zurückgenommene Freigaben kommen kein zweites Mal an die Reihe. |

- **Wann ein gescheitertes `draft.save` erneut gesendet wird** (`markdownOfSession.sendAgainWith`). Die Reaktion heißt `keepAndSendWithNextChange`, sie wartet aber nicht nur auf eine Änderung. Das Control sendet seinen Stand beim nächsten dieser Anlässe: Der Benutzer ändert etwas, das Formular wird gespeichert, oder der Benutzer verlässt das Feld. Je Anlass sendet es höchstens einmal. Sonst ginge die letzte Formatierung verloren, wenn der Benutzer nach dem Scheitern nichts mehr tippt, sondern speichert und schließt. Es sendet nicht, wenn „Feld aus“, „Seite aus“ oder „Kein Entwurf“ gilt, solange die Wartezeit der Klasse `later` läuft und wenn das Feld nur lesbar ist.
- **Nach einer Ablehnung entscheidet der Code.** Die Klassen:

<!-- contract:reactions classes -->
| Klasse | Codes | Was das Control tut |
|---|---|---|
| `fieldOff` | `COLUMN_NOT_ENABLED`, `COLUMN_NOT_SUPPORTED`, `HOST_NOT_READABLE` | **Feld aus.** Das Control zeigt den Klartext und sendet für dieses Feld nichts weiter, bis das Formular neu geladen wird. |
| `noDraft` | `HOST_NOT_WRITABLE`, `HOST_CREATE_DENIED` | **Kein Entwurf.** Das Feld bleibt nutzbar. Das Control sendet für dieses Feld kein weiteres `draft.save` und zeigt den Hinweis, dass die Formatierung nicht gespeichert wird. |
| `later` | `LIMIT_DRAFTS`, `LIMIT_REQUESTS`, `LIMIT_DAILY_BYTES` | **Später wieder.** Das Control behält seinen Stand und sendet frühestens nach 60 s erneut, und nur mit einer neuen Änderung. |
| `rereadOnce` | `COMMIT_DENIED`, `BIND_DENIED`, `VERSION_CONFLICT`, `HASH_MISMATCH`, `DRAFT_NOT_FOUND` | **Nicht wiederholen, neu lesen.** Das Control liest einmal mit `field.read`; was dann gilt, steht unter „Nach dem erneuten Lesen“. |
| `pageOff` | `KEY_INDEX_INACTIVE`, `PROTOCOL_VERSION` | **Seite aus.** Das Control zeigt den Klartext und sendet auf dieser Seite nichts weiter, für kein Feld, bis sie neu geladen wird. |
| `resendOnce` | `DRAFT_OUTDATED` | **Einmal neu senden.** Eine andere Sitzung desselben Benutzers hat gespeichert. Das Control sendet seinen Stand einmal erneut, mit der gemeldeten Folgenummer + 1 (§6.8). Beim Ablegen beim Laden gilt diese Klasse nicht (`client.storeOnLoad.notApplied`, §6.8 `field.read`). |
| `plainText` | `MARKDOWN_TOO_LONG` | **Als Klartext.** Das Control bearbeitet das Feld als Klartext (§11). |
| `retryOnce` | `INTERNAL`, `CONCURRENT_UPDATE` | **Einmal wiederholen.** Es ist nichts geschehen. Das Control wiederholt die Anfrage einmal (siehe „Wiederholung“); scheitert auch das, ist sie gescheitert. |
| `notNotified` | `RECIPIENT_INVALID`, `LIMIT_COOLDOWN`, `LIMIT_RECIPIENTS_FIELD`, `LIMIT_INITIATOR_HOUR` | **Nicht benachrichtigt.** Die Erwähnung bleibt im Text und im Verzeichnis. Das Control zeigt den Hinweis, dass die Person nicht benachrichtigt wurde, und meldet sie erst wieder an, wenn der Benutzer sie neu auswählt. |
| `mentionsOff` | `NOT_AVAILABLE`, `MENTIONS_DISABLED` | **Erwähnungen aus.** Das Control bietet für dieses Feld keine Auswahl mehr an und meldet nichts an, bis das Formular neu geladen wird. Das Verzeichnis führt es weiter. |

- **Vorgabe für jeden anderen Code** (`keepAndHint`), auch für einen, den das Control nicht kennt: Anfrage nicht wiederholen, Stand behalten, Hinweis „nicht verfügbar“; die nächste Änderung sendet wieder.
- **Vier Anfragearten weichen ab.** Für sie gilt statt der genannten Klassen die genannte Reaktion; `default` steht für die Vorgabe:

<!-- contract:reactions overrides -->
| Anfrageart | Statt der Klassen | Reaktion | Warum |
|---|---|---|---|
| `settings.read` | `noDraft`, `later`, `rereadOnce`, `resendOnce`, `plainText`, `notNotified`, `mentionsOff`, `default` | `fieldOff` | `settings.read` ist die erste Anfrage des Felds: Es gibt noch keinen Stand, den das Control behalten könnte. Jede Ablehnung heißt hier „nicht verfügbar“ und schaltet das Feld aus. Die eine Wiederholung nach `INTERNAL` und `CONCURRENT_UPDATE` bleibt, und „Seite aus“ gilt auch hier. |
| `field.read` | `later`, `default` | `plainTextUntilReload` | Ein Lesen hat keinen Stand, den das Control behalten und später senden könnte. Es gilt die Zeile für das gescheiterte `field.read`. |
| `cleanup.run` | `fieldOff`, `noDraft`, `later`, `rereadOnce`, `resendOnce`, `plainText`, `retryOnce`, `notNotified`, `mentionsOff`, `default` | `nothing` | Das Aufräumen wird nie wiederholt und zeigt keinen Hinweis. Nur „Seite aus“ gilt auch hier. |
| `mention.register` | `later` | `registerAgain` | Eine Anmeldung ist kein Stand des Felds, den eine Änderung noch einmal senden könnte. Sie wartet auf den nächsten Anlass (§10.5), frühestens nach der Wartezeit der Klasse `later`. |

- **„Seite aus“** gibt es nur in den drei Fällen unter `pageOff`: Das Plug-in ist nicht aktiv (`pluginInactive`), oder eine Anfrage endet mit `KEY_INDEX_INACTIVE` oder `PROTOCOL_VERSION`. Alle drei sind feste Zustände der Umgebung, an denen ein neuer Versuch nichts ändert. Das Control zeigt dann in jedem Feld den Klartext und sendet nichts weiter, auch kein `cleanup.run`, bis die Seite im Browser neu geladen wird. Den Merker dafür teilen sich die Instanzen im Speicher des Moduls (Prüfliste 7.25).
- **`settings.read` nicht verfügbar** heißt „Feld aus“, nicht „Seite aus“. Nicht verfügbar ist es, wenn die Anfrage gescheitert ist – auch nach der einen Wiederholung –, wenn ihr Ergebnis unvollständig ist oder wenn sie abgelehnt wurde, gleich mit welchem Code außer den beiden unter `pageOff`. Das Control zeigt für dieses Feld den Klartext und sendet dafür nichts weiter, bis das Formular neu geladen wird. Andere Felder und andere Formulare sind nicht betroffen; das nächste Laden fragt neu. Weil `settings.read` die erste Anfrage des Felds ist, gibt es dann noch kein Markdown der Sitzung. Eine einzelne überschrittene Zeitgrenze schaltet so nie mehr ab als ein Feld.
- **„Feld aus“ und „Kein Entwurf“** gelten für das eine Feld, bis das Formular neu geladen wird (`lasts`).
- **`oversize`** ist keine Ablehnung und führt zu keinem erneuten Lesen (§6.8, `field.read`).

**Nach dem erneuten Lesen.** Nach einem gescheiterten `draft.commit` oder `draft.bind` und nach den Codes der Klasse `rereadOnce` liest das Control einmal mit `field.read`. Was dann gilt, entscheidet das Ergebnis; es steht auch in `contract.json` (`client.reactions.afterReread`). B ist die Version, auf der der Entwurf der Sitzung beruht (`0`, wenn er auf keiner beruht). n ist seine Folgenummer. Das Markdown der Sitzung ist in Zeile 1 das, das sie mit dem Entwurf n gespeichert hat, verglichen Zeichen für Zeichen (`sessionMarkdown`). Gemerkt hat sie sich alles seit B: das Markdown, das sie mit Version B gelesen hat, und das jedes Entwurfs, den sie seitdem gesendet hat, gleich wie die Anfrage ausging. Sie behält es, bis ein Lesen eine Version über B zeigt oder das Formular neu lädt (`remembered`). Die erste Zeile, die zutrifft, entscheidet; die Reihenfolge der Zeilen ist verbindlich (`decides`).

Nach `draft.commit`:

<!-- contract:reactions reread draft.commit -->
| Nr. | Ausgang | `field.read` liefert | Das heißt | Markdown der Sitzung | Danach | Hinweis |
|---|---|---|---|---|---|---|
| 1 | `ownAdopted` | `state` ist `current` und `version` ist größer als B und das gelieferte Markdown gleicht dem der Sitzung | Die gelesene Fassung ist die dieser Sitzung: Die eigene Übernahme hat gewirkt, oder jemand anderes hat dasselbe Markdown abgelegt. | behalten | Der nächste Entwurf beruht auf der gelesenen Version. | – |
| 2 | `ownEarlierAdopted` | `state` ist `current` und `version` ist größer als B und das gelieferte Markdown gleicht einem, das sich die Sitzung gemerkt hat | Die gelesene Fassung ist ein Stand, den diese Sitzung schon hatte: Ihre eigene frühere Übernahme hat gewirkt, oder ein anderes Fenster hat denselben Stand abgelegt. | behalten | Die gelesene Version wird die Basis. Das Control sendet seinen Stand **einmal** erneut mit `draft.save` auf dieser Basis und übernimmt nach der üblichen Regel. | – |
| 3 | `foreignVersion` | `state` ist `current` und `version` ist größer als B | Es gibt eine neuere Fassung, und sie ist nicht die dieser Sitzung. | **ersetzt** durch die gelesene Fassung | Die gelesene Fassung gilt: Das Control zeigt sie, und der nächste Entwurf beruht auf ihrer Version. Die Formatierung dieser Sitzung ist nicht übernommen; der Nutzer formatiert erneut. | Inzwischen wurde eine neuere Fassung gespeichert. Das Feld zeigt deren Formatierung; die dieser Sitzung ist nicht übernommen. |
| 4 | `notAdopted` | `state` ist `current` und `version` ist gleich B und `draftSequence` ist gleich n | Die Übernahme hat nicht gewirkt; der eigene Entwurf liegt noch da. | behalten | War die erste Anfrage gescheitert: Das Control sendet dieselbe Anfrageart **einmal** erneut, als neue Anfrage. War sie abgelehnt: Die nächste Änderung sendet wieder `draft.save`. | Nach einer gescheiterten ersten Anfrage: –. Nach einer abgelehnten: Die Formatierung ist nicht gespeichert. |
| 5 | `noOwnDraft` | `state` ist `current` und `version` ist gleich B | Die Fassung ist die alte, und es gibt keinen eigenen Entwurf mit der Nummer n. | behalten | Die nächste Änderung sendet wieder `draft.save`. | Die Formatierung ist nicht gespeichert. |
| 6 | `oversize` | `state` ist `oversize` | Der Klartext ist inzwischen länger als die Längengrenze. | weicht dem **Klartext** | Wie `oversize` beim Laden (§6.8): Das Control bearbeitet das Feld als Klartext und sendet weder `draft.save` noch `draft.commit`. Kürzt der Nutzer den Text unter die Längengrenze, geht es weiter wie beim Zustand `none`; Basis bleibt aber B, und die Folgenummer zählt weiter. Die Ausnahme aus `markdownOfSession.asPlainTextBy` gilt hier nicht. | Wie bei `oversize` beim Laden (§6.8). |
| 7 | `otherState` | alles andere | Jeder andere Zustand. | behalten | Die nächste Änderung sendet wieder `draft.save`. | Die Formatierung ist nicht gespeichert. |

Nach `draft.bind`:

<!-- contract:reactions reread draft.bind -->
| Nr. | Ausgang | `field.read` liefert | Das heißt | Markdown der Sitzung | Danach | Hinweis |
|---|---|---|---|---|---|---|
| 1 | `ownAdopted` | `state` ist `current` und `version` ist größer als B und das gelieferte Markdown gleicht dem der Sitzung | Die gelesene Fassung ist die dieser Sitzung: Die eigene Übernahme hat gewirkt, oder jemand anderes hat dasselbe Markdown abgelegt. | behalten | Der nächste Entwurf beruht auf der gelesenen Version. | – |
| 2 | `ownEarlierAdopted` | `state` ist `current` und `version` ist größer als B und das gelieferte Markdown gleicht einem, das sich die Sitzung gemerkt hat | Die gelesene Fassung ist ein Stand, den diese Sitzung schon hatte: Ihre eigene frühere Übernahme hat gewirkt, oder ein anderes Fenster hat denselben Stand abgelegt. | behalten | Die gelesene Version wird die Basis. Das Control sendet seinen Stand **einmal** erneut mit `draft.save` auf dieser Basis und übernimmt nach der üblichen Regel. | – |
| 3 | `foreignVersion` | `state` ist `current` und `version` ist größer als B | Es gibt eine neuere Fassung, und sie ist nicht die dieser Sitzung. | **ersetzt** durch die gelesene Fassung | Die gelesene Fassung gilt: Das Control zeigt sie, und der nächste Entwurf beruht auf ihrer Version. Die Formatierung dieser Sitzung ist nicht übernommen; der Nutzer formatiert erneut. | Inzwischen wurde eine neuere Fassung gespeichert. Das Feld zeigt deren Formatierung; die dieser Sitzung ist nicht übernommen. |
| 4 | `bound` | `draftSequence` ist gleich n | Der Entwurf hängt am Datensatz, ist aber nicht übernommen. | behalten | Die nächste Änderung sendet wieder `draft.save`. | Die Formatierung ist nicht gespeichert. |
| 5 | `notBound` | das Ergebnis nennt `draftSequence`, und sie ist nicht n | Der Entwurf hängt nicht am Datensatz. | behalten | War die erste Anfrage gescheitert: Das Control sendet dieselbe Anfrageart **einmal** erneut, als neue Anfrage. War sie abgelehnt: Die nächste Änderung sendet wieder `draft.save`. | Nach einer gescheiterten ersten Anfrage: –. Nach einer abgelehnten: Die Formatierung ist nicht gespeichert. |
| 6 | `oversize` | `state` ist `oversize` | Der Klartext ist inzwischen länger als die Längengrenze. | weicht dem **Klartext** | Wie `oversize` beim Laden (§6.8): Das Control bearbeitet das Feld als Klartext und sendet weder `draft.save` noch `draft.commit`. Kürzt der Nutzer den Text unter die Längengrenze, geht es weiter wie beim Zustand `none`; Basis bleibt aber B, und die Folgenummer zählt weiter. Die Ausnahme aus `markdownOfSession.asPlainTextBy` gilt hier nicht. | Wie bei `oversize` beim Laden (§6.8). |
| 7 | `otherState` | alles andere | Jeder andere Zustand. | behalten | Die nächste Änderung sendet wieder `draft.save`. | Die Formatierung ist nicht gespeichert. |

Für beide gilt:

<!-- contract:reactions reread -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `decides` | `firstLineThatApplies` | Die erste Zeile, die zutrifft, entscheidet. Die Reihenfolge der Zeilen ist verbindlich. |
| `sessionMarkdown` | `ofDraftN` | `markdownIsTheSessions` vergleicht mit dem Markdown des Entwurfs n. Was der Benutzer danach getippt hat, geht als gewöhnliche Änderung weiter. |
| `remembered.what` | `markdownAsRead`, `everyDraftSent` | Die Sitzung merkt sich das Markdown, das sie gelesen hat, und das jedes Entwurfs, den sie gesendet hat, gleich wie die Anfrage ausging. Damit vergleicht `markdownIsRemembered`, Zeichen für Zeichen. |
| `remembered.since` | `baseVersion` | Ab hier: das Markdown, das zur Version B gehört, und alles danach. |
| `remembered.until` | `readShowsVersionAboveBase`, `formReload` | So lange merkt sie es sich: bis ein Lesen eine Version über B zeigt oder das Formular neu lädt. |
| `userText.rule` | `neverLost` | Text des Benutzers geht nie verloren, auch nicht bei `foreignVersion`. |
| `userText.ifPlainTextDiffers` | `carriedOntoReadVersion` | Gleicht der Klartext der Sitzung nicht dem der gelesenen Fassung, überträgt das Control ihn auf die gelesene Fassung: Sie ist die Grundlage, der Klartext der Sitzung das Ziel. |
| `userText.with` | `textComparisonOfLoad` | Mit dem Textvergleich des Ladens (§6.8), derselben Funktion wie bei Änderungen von außen. |
| `userText.ifPlainTextUnknown.markdown` | `kept` | Lässt sich der Klartext der Sitzung nicht bestimmen, weil ihr Markdown über der Längengrenze liegt oder nicht lesbar ist, ersetzt das Control nichts: Das Markdown der Sitzung bleibt. |
| `userText.ifPlainTextUnknown.then` | `saveWithNextChange` | Die gelesene Version wird auch dann die Basis (`base`), und die nächste Änderung sendet wieder `draft.save`. |
| `userText.ifPlainTextUnknown.hint` | `notSaved` | Dazu dieser Hinweis statt `changedByOther`: Die Formatierung ist nicht gespeichert. |
| `base.ifNamed` | `versionOfResult` | Nennt das Ergebnis des erneuten Lesens `version`, beruht der nächste Entwurf auf ihr. Das gilt für jede Zeile. |
| `base.otherwise` | `unchanged` | Nennt es keine, etwa bei `oversize`, bleibt B die Basis. |
| `sequence` | `goesOn` | Die Folgenummer zählt nach dem erneuten Lesen weiter, gleich welche Zeile gilt. Sie beginnt nicht wieder bei 1 wie beim Laden. |
| `onceMore.times` | `1` | So oft sendet das Control nach dem erneuten Lesen dieselbe Anfrageart noch einmal. |
| `onceMore.onlyAfter` | `failed` | Die zweite Anfrage gibt es nur, wenn die erste so endete: gescheitert. Nie nach einer Ablehnung (F41). |
| `onceMore.afterRejection.then` | `saveWithNextChange` | War die erste Anfrage abgelehnt, gilt in den Zeilen mit einer zweiten Anfrage stattdessen: Markdown behalten; die nächste Änderung sendet wieder `draft.save`. |
| `onceMore.afterRejection.hint` | `notSaved` | Dazu dieser Hinweis: Die Formatierung ist nicht gespeichert. |
| `onceMore.thenReread` | `false` | Danach liest es nicht noch einmal, gleich wie die zweite Anfrage ausgeht. |
| `onceMore.ifItFails` | `keepAndHint` | Scheitert die zweite Anfrage oder wird sie abgelehnt, gilt die Vorgabe: Markdown behalten, Hinweis; die nächste Änderung sendet wieder `draft.save`. |
| `afterDraftSave.lines` | `draft.commit` | Endete ein `draft.save` mit einem Code der Klasse `rereadOnce`, gälte nach dem erneuten Lesen diese Tabelle. Die Ablehnungsliste von `draft.save` kennt keinen solchen Code. |
| `afterDraftSave.onceMore` | `false` | Eine zweite Anfrage gibt es dabei nicht. |
| `rereadFailed` | `keepAndHint` | Scheitert das erneute Lesen oder wird es abgelehnt, gilt die Vorgabe: Markdown behalten, Hinweis. Kein Klartext. |
| `pluginInactive` | `pageOff` | Eine gelesene Anfragezeile ohne `ayonto_requeststatus` heißt auch beim erneuten Lesen und bei der zweiten Anfrage „Seite aus“. `rereadFailed` gilt dafür nicht. |
| `classesThatApply` | `fieldOff`, `pageOff`, `retryOnce` | Nur diese Klassen gelten für das erneute Lesen und für die zweite Anfrage weiter. Jede andere Ablehnung fällt unter die Vorgabe. |
| `automaticMerge` | `notInM1` | Das Control überträgt die Formatierung der Sitzung nicht selbst auf eine fremde Fassung. |

- **Basis und Folgenummer.** Nennt das Ergebnis `version`, beruht der nächste Entwurf auf ihr, gleich welche Zeile gilt; nennt es keine, etwa bei `oversize`, bleibt B die Basis (`base`). Die Folgenummer zählt in jedem Fall weiter (`sequence`), auch nach `foreignVersion`: Der eigene Entwurf bleibt dort auf dem Server liegen.
- **Was der Benutzer nach dem Entwurf n getippt hat,** berührt Zeile 1 nicht. Trifft sie zu, geht es als gewöhnliche Änderung weiter: Das nächste `draft.save` beruht auf der gelesenen Version.
- **Warum `ownAdopted` den Bearbeiter nicht prüft.** Maßgeblich ist das Markdown. Steht in der neueren Fassung Zeichen für Zeichen das der Sitzung, ist für sie nichts verloren, gleich wer es abgelegt hat: die eigene Übernahme, deren Antwort ausblieb, oder jemand anderes, etwa ein Ablegen beim Laden (§6.8). Der Hinweis, die eigene Formatierung sei nicht übernommen, wäre dann falsch.
- **Warum `ownEarlierAdopted`.** Scheitert ein `draft.commit`, das doch gewirkt hat, und scheitert auch das erneute Lesen, arbeitet der Nutzer weiter. Das nächste `draft.commit` trifft dann auf die Version, die die Sitzung selbst geschrieben hat, und das Lesen danach liefert ihr eigenes älteres Markdown. Ohne diese Zeile ersetzte `foreignVersion` den neueren Stand der Sitzung durch ihren älteren und meldete eine fremde Änderung. Stattdessen behält das Control sein Markdown, nimmt die gelesene Version als Basis und sendet seinen Stand einmal erneut mit `draft.save`; die Übernahme folgt nach der üblichen Regel. Dasselbe gilt für zwei Fenster, die denselben Datensatz öffnen und beim Laden denselben Stand ablegen (§6.8): Das eine kommt zuerst, und das andere, in dem der Benutzer inzwischen formatiert hat, liest eine neuere Fassung mit dem Stand, von dem es selbst ausging. Deshalb merkt sich die Sitzung jeden Stand seit B, auch den gelesenen und auch den eines Entwurfs, dessen Übernahme abgelehnt wurde. Merkte sie sich nur Entwürfe mit offenem Ausgang, verlöre das zweite Fenster die eben gemachte Formatierung. Scheitert eine der beiden Anfragen oder wird sie abgelehnt, gilt, was für sie immer gilt, nicht die Einschränkung der zweiten Anfrage. Auch diese Zeile prüft den Bearbeiter nicht. Eine andere Sitzung desselben Benutzers bleibt fremd, wenn ihr Markdown keines dieser Sitzung ist. Bei `draft.bind` ist die Zeile nur erreichbar, wenn auf ein `draft.bind` mit offenem Ausgang wieder eines folgt.
- **Warum `notAdopted`.** Scheitert das `draft.commit` einer reinen Formatierungsänderung, ohne gewirkt zu haben, bliebe die Formatierung der Sitzung sonst liegen: Der Klartext ist derselbe, das Lesen liefert `current` mit der alten Version, und die gelesene Fassung ist die alte. Der eigene Entwurf mit der Nummer n zeigt, dass die Übernahme noch aussteht.
- **Die zweite Anfrage** ist eine neue Anfrage mit neuer `requestId`. Es gibt sie je erneutem Lesen einmal, und nur, wenn die erste Anfrage gescheitert ist (`onceMore.onlyAfter`): Dann zeigt das Lesen, dass sie nicht gewirkt hat. Sie trägt denselben Entwurf n, nicht einen neueren Stand der Sitzung. War die erste mit einem Code abgelehnt, sendet das Control sie nicht noch einmal, denn dieselbe Anfrage würde wieder abgelehnt (F41): Markdown behalten, Hinweis „nicht gespeichert“, die nächste Änderung sendet wieder `draft.save`. Scheitert die zweite Anfrage oder wird sie abgelehnt, liest das Control nicht noch einmal: Markdown behalten, Hinweis, die nächste Änderung sendet wieder `draft.save`.
- **Fremde neuere Fassung.** Nur hier ersetzt das Control das Markdown der Sitzung. Es zeigt die gelesene Fassung und den Hinweis, dass inzwischen eine neuere Fassung gespeichert wurde und die Formatierung dieser Sitzung nicht übernommen ist. Er sagt nicht, von wem sie stammt, und nichts über den eigenen Text: Das Formular kann den fremden Text übernommen haben. In M1 überträgt es keine Formatierung selbst; der Nutzer formatiert erneut. Dieselbe Zeile gilt, wenn die neuere Fassung aus einer anderen Sitzung desselben Benutzers stammt: Maßgeblich ist, dass ihr Markdown keines dieser Sitzung ist, weder das des Entwurfs n noch eines, das sie seit B gelesen oder gesendet hat.
- **Text des Benutzers geht nie verloren** (`userText`). Gleicht der Klartext der Sitzung dem der gelesenen Fassung, ersetzt das Control wie beschrieben. Sonst hat der Benutzer weitergeschrieben: Das Control überträgt den aktuellen Klartext der Sitzung mit dem Textvergleich des Ladens (§6.8, dieselbe Funktion wie bei Änderungen von außen) auf die gelesene Fassung. Die gelesene Fassung ist die Grundlage, der Klartext der Sitzung das Ziel. Das Ergebnis ist das Markdown der Sitzung, die gelesene Version die Basis, der Hinweis derselbe; danach geht es weiter wie nach jeder Änderung des Benutzers. Ergibt der Vergleich `replaced`, steht der Text ohne Formatierung da, wie beim Laden. Das widerspricht `automaticMerge` nicht: Übertragen wird Text, keine Formatierung der Sitzung. Lässt sich der Klartext der Sitzung nicht bestimmen, weil ihr Markdown über der Längengrenze liegt oder nicht lesbar ist, ersetzt das Control nichts (`ifPlainTextUnknown`): Das Markdown der Sitzung bleibt, die gelesene Version wird die Basis, der Hinweis lautet „nicht gespeichert“.
- **`draft.bind`.** Ob der Entwurf am Datensatz hängt, liest das Control an `draftSequence`: Sie nennt die Folgenummer des eigenen Entwurfs zu diesem Datensatz. Ist sie n, ist der Entwurf gebunden, aber nicht übernommen; er bleibt liegen, bis eine Übernahme ihn trifft oder er abläuft (§6.8). Nennt das Ergebnis eine andere Zahl, hängt er nicht am Datensatz. Ob es ihn unter der `draftId` noch gibt, zeigt `field.read` nicht. War das erste `draft.bind` gescheitert, sagt es das zweite: Gibt es ihn nicht mehr, antwortet es mit `DRAFT_NOT_FOUND`. War das erste abgelehnt, hat sein Code es schon gesagt, und es gibt kein zweites. Das erneute Lesen kann Bindung und Übernahme auch selbst nachholen (§6.9 Nr. 4); dann gilt `ownAdopted`.
- **`oversize` und zurückgehaltene Fassung.** Beide Ergebnisse nennen `draftSequence` nicht. Für `oversize` gilt die eigene Zeile, wie `oversize` beim Laden (§6.8): Das Control bearbeitet das Feld als Klartext und sendet weder `draft.save` noch `draft.commit`; kürzt der Nutzer den Text unter die Längengrenze, geht es weiter wie beim Zustand `none`. Anders als beim Laden bleibt dabei B die Basis, und die Folgenummer zählt weiter statt ab 1. Das Markdown der Sitzung weicht hier dem Klartext (`markdownOfSession.asPlainTextBy`). Eine zurückgehaltene Fassung bleibt `otherState`.
- **`draft.save` mit einem Code der Klasse `rereadOnce`** (`afterDraftSave`). Die Ablehnungsliste von `draft.save` kennt keinen solchen Code (§6.8), die Klassen gelten aber je Code. Käme doch einer, liest das Control einmal, es gilt die Tabelle von `draft.commit`, und eine zweite Anfrage gibt es nicht: In der Zeile `notAdopted` geht es weiter wie nach einer Ablehnung (`onceMore.afterRejection`).
- **Scheitert das erneute Lesen** oder wird es abgelehnt, behält das Control das Markdown der Sitzung und zeigt den Hinweis. Es zeigt keinen Klartext: Die Zeile `field.read` → `plainTextUntilReload` gilt nur für das Lesen beim Laden des Felds. Von den Klassen gelten nur die unter `classesThatApply` weiter: „Feld aus“ und „Seite aus“, dazu die eine Wiederholung nach `INTERNAL` und `CONCURRENT_UPDATE`, die zum Ablauf jeder Anfrage gehört.
- **Plug-in nicht aktiv beim erneuten Lesen.** Eine gelesene Anfragezeile ohne `ayonto_requeststatus` heißt auch beim erneuten Lesen und bei der zweiten Anfrage „Seite aus“ (`pluginInactive`). Das ist keine gescheiterte Anfrage: `rereadFailed` gilt dafür nicht.

**Plug-in nicht aktiv.** Eine gelesene Anfragezeile ohne `ayonto_requeststatus` wurde nicht bearbeitet; ihre Eingaben stehen ungeleert darin. Das Control löscht die Zeile, zeigt den Klartext, meldet „nicht verfügbar“ und sendet auf dieser Seite nichts weiter (Seite aus). Weil `settings.read` die erste Anfrage ist und keinen Inhalt trägt, hat bis dahin kein Inhalt den Browser verlassen.

**Offene Anfragen.** Die Ids seiner offenen Anfragen hält das Control nur im Speicher der Instanz. Es verwendet weder `sessionStorage` noch `localStorage`. Was liegen bleibt – etwa weil das Formular geschlossen wurde, bevor die Antwort kam –, ist nach 10 Minuten tot und fällt dem Aufräumen zu (§8). Keine Instanz löscht Zeilen einer anderen.

### 6.2 Schritte des Plug-ins

<!-- contract:steps -->
| Schritt | Name | Nachricht | Stufe | Modus | Ab | Im Paket | Aufgabe |
|---|---|---|---|---|---|---|---|
| Wächter | `guard` | Create | PreValidation (10) | synchron | M1 | ja | Aufrufer und Form der Zeile prüfen (§6.4) |
| Bearbeitung | `processing` | Create | PreOperation (20) | synchron | M1 | ja | in der Reihenfolge der Anfrageart prüfen, Anfrage erledigen, Status und gespeichertes Ergebnis in die Anfragezeile eintragen |
| Schreibschutz | `writeProtection` | Update | PreValidation (10) | synchron | M1 | ja | Änderungen nur durch das Plug-in zulassen |
| Löschschutz | `deleteProtection` | Delete | PreValidation (10) | synchron | M1 | ja | Löschen nur für eigene Anfragen, tote Zeilen und das Plug-in zulassen |
| Sperre | `restoreBlock` | Restore | PreValidation (10) | synchron | M1 | **noch nicht** | jede Wiederherstellung ablehnen |
| Ergebnis | `result` | Retrieve | PostOperation (40) | synchron | M1 | ja | Leseergebnisse beim Abruf für den Abrufenden berechnen |
| Zustellung | `delivery` | Update | PostOperation (40) | asynchron | M2 | ja | angemeldete Erwähnungen zustellen (§10.2) |

<!-- contract:says plugin -->
- Alle Schritte sind auf `ayonto_text` registriert. Dieselbe Liste steht in `contract.json` unter `steps`. Daraus registriert das Plug-in-Paket jeden Schritt, der dort nicht `packaged` gleich `false` trägt.
- Das Plug-in liegt in der Assembly `Ayonto.Mention.Ingest`: .NET Framework 4.8, signiert. Das Plug-in der Lösung bleibt eine einzige Assembly (Konzept §10); eine zweite gibt es nicht. Ein einziger Plug-in-Typ behandelt alle Schritte auf `ayonto_text`: `Ayonto.Mention.Ingest.TextRequestPlugin`. Beide Namen stehen in `contract.json` unter `plugin`.
- Registriert ist die Assembly unter ihrem vollen Namen: `Ayonto.Mention.Ingest, Version=1.0.0.0, Culture=neutral, PublicKeyToken=0e66244ba4f12435`. Version und Token stehen in `contract.json` als `version` und `publicKeyToken`. Die Version ist die der Assembly und nicht die der Lösung; sie bleibt von Release zu Release gleich, damit ein Update dieselbe Assembly trifft und keine zweite daneben anlegt. **Annahme:** Das Update ersetzt dabei auch den Inhalt, obwohl die Version der Assembly gleich bleibt. Belegt ist das nicht; es zeigt die Prüfliste (9.5). Das Token folgt aus dem Schlüssel, mit dem sie signiert ist.
- Die Registrierung von Assembly, Typ und Schritten erzeugt `tools/powerplatform/generate-plugin-registration.py` aus diesen Angaben. Die Assembly selbst wird mit jedem Paket gebaut und liegt nie im Repository.
- **Die Sperre (`restoreBlock`) ist noch nicht im Paket.** Ein Schritt braucht einen Nachrichtenfilter für seine Nachricht und seine Tabelle. Ob es ihn für `Restore` und eine neue eigene Tabelle schon gibt, während die Lösung importiert wird, die diese Tabelle mitbringt, ist nicht dokumentiert. Fehlt er, kann der ganze Import scheitern. Das wiegt schwerer als die Lücke. **Was ohne die Sperre offen ist:** Wer in der Umgebung wiederherstellen darf, kann gelöschte Zeilen der Tool-Tabelle zurückholen. Angezeigt wird weiter nur, was zum Klartext passt, und liegt unter dem Schlüssel schon eine neue Zeile, scheitert das Wiederherstellen. Nach der ersten Installation zeigt eine Abfrage der Tabelle `sdkmessagefilters`, ob es den Filter gibt (Prüfliste 11.1). Dann kommt der Schritt mit dem nächsten Paket. Im Vertrag bleibt er, und das Plug-in beantwortet ihn schon.
- Der Paketprüfer liest Assembly, Typ und Schritte aus `contract.json` und sucht sie im Paket. Fehlt etwas davon, gilt der Wächter als nicht im Paket, und ein Paket mit den Rollen wird nicht veröffentlicht. Einen Schalter dafür gibt es nicht. Einen Schritt, der noch nicht ins Paket gehört, verlangt er nicht; steht er trotzdem darin, lehnt er das Paket ab.
- Die Schritte laufen im Kontext des aufrufenden Benutzers. Dienstzeilen schreibt das Plug-in über einen eigenen SYSTEM-Zugang.
- Stufe 10 läuft vor der Rechteprüfung der Plattform, also auch für Benutzer ohne Rolle, und bei direkten Aufrufen außerhalb der Transaktion. Bei einem Aufruf aus fremder Logik oder in einem Änderungssatz von `$batch` läuft sie innerhalb einer Transaktion. Der Wächter verlässt sich auf keines davon.
- **Die Zustellung (`delivery`, ab M2)** ist der eine asynchrone Schritt.
  - Er ist auf `ayonto_deliveryrequestedon` gefiltert, in `contract.json` als `filter`. Diese Spalte schreiben nur `mention.register` und das Aufräumen (§8.1). Keine andere Änderung löst ihn aus, auch nicht sein eigener Schreibzugriff.
  - Erledigte Systemaufträge löscht die Plattform (`asyncAutoDelete`). Bilder der Zeile (Pre-Image, Post-Image) registriert er nicht. Der Systemauftrag trägt damit nur die Id der Zeile und diesen Zeitpunkt, keinen Inhalt.
  - Die übrigen Schritte haben keinen Filter. Ein Wächter, der nur bei bestimmten Spalten läuft, ist keiner.
  - **Solange die Zustellung nicht eingebaut ist,** tut der Schritt nichts und endet erfolgreich. Die Erwähnung bleibt auf `pending`. Ist die Zustellung eingebaut, fordert das Aufräumen sie noch einmal an, und der Schritt setzt sie auf `failed` (§10.2).

### 6.3 Regeln für jede Anfragezeile

**Das Control setzt:**

<!-- contract:requestrow client -->
| Spalte | Wert |
|---|---|
| `ayonto_textid` | die `requestId` |
| `ayonto_key` | `r\|<requestId>` |
| `ayonto_name` | derselbe Wert wie `ayonto_key` |
| `ayonto_kind` | `request` |
| `ayonto_schemaversion` | `1` |
| `ayonto_requestkind` | die Anfrageart |

- Dazu kommen genau die Eingabespalten der Anfrageart (§6.8).
- `ownerid` fehlt oder nennt den Aufrufer.
- **Das ist eine Positivliste.** Jedes weitere Attribut im Anlegeauftrag ist ein Verstoß (`PROTOCOL_FIELDS`). Das gilt für die Spalten, die das Plug-in setzt, und für alle Systemspalten, darunter `overriddencreatedon`, `statecode`, `statuscode`, `importsequencenumber`, `owningbusinessunit`, `owninguser`, `owningteam`, `createdby` und `createdonbehalfby`.
- **Hingenommene Vorgabewerte.** Ob die Plattform die Vorgabe einer Ja/Nein-Spalte schon einträgt, bevor Stufe 10 läuft, ist nicht belegt (Prüfliste 7.17). Eine Spalte dieser Liste gilt mit dem genannten Wert deshalb als nicht gesendet. Mit jedem anderen Wert ist sie ein Verstoß wie jede andere:

<!-- contract:requestrow tolerated -->
| Spalte | Wert, der als nicht gesendet gilt | Was es ist |
|---|---|---|
| `ayonto_episodeopen` | `false` | Vorgabe der Ja/Nein-Spalte |

**Das Plug-in setzt:**

<!-- contract:requestrow plugin -->
| Spalte | Wert |
|---|---|
| `ayonto_requeststatus` | `done` oder `rejected` |
| `ayonto_errorcode` | bei `rejected` der Code, sonst leer |
| `ayonto_result` | bei schreibenden Anfragen mit `done` das JSON-Objekt mit den Ergebnisfeldern der Anfrageart. Sonst leer, mit einer Ausnahme (siehe unten). Nie Inhalte des Host-Datensatzes. |
| `ayonto_expireson` | Plug-in-Zeit beim Anlegen + 10 Minuten |

**`ayonto_result` in der gespeicherten Zeile:**

<!-- contract:requestrow result -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `stored` | `fields` | Schreibende Anfrage mit `done`: das JSON-Objekt mit den Ergebnisfeldern (§6.8). |
| `computed` | `empty` | Lesende Anfrage: leer, nicht `{}`. Das Ergebnis entsteht beim Abruf und wird nie gespeichert. |
| `rejected` | `empty` | Ablehnung: leer. |
| `rejectedWith.DRAFT_OUTDATED` | `sequence` | Die eine Ausnahme: Hier steht die gespeicherte Folgenummer, `{"sequence": 7}`. |

**Was in der gespeicherten Zeile steht:**

- die Parameter: Tabelle, Datensatz, Spalte, `draftId`, Empfänger, Bild-Id, Version, Folgenummer, Regelversion,
- Status, Fehlercode und Ablauf,
- bei schreibenden Anfragen das Ergebnis ohne Inhalt (§6.1).

**Was nie darin steht:** Markdown, Klartext-Hash, Verzeichnis, Einstellungen, Bild. Die Bearbeitung leert diese Inhaltsspalten, bevor die Zeile geschrieben wird:

<!-- contract:requestrow content -->
`ayonto_markdown`, `ayonto_plainhash`, `ayonto_data`, `ayonto_content`

### 6.4 Wächter und Schutzschritte

**Aufrufer** ist der Benutzer, in dessen Namen die Zeile angelegt wird: `UserId` des Ausführungskontexts.

**Eigene Schreibvorgänge.** Dienstzeilen schreibt das Plug-in selbst, und dabei laufen seine Schritte erneut. Ein Schreibvorgang gilt nur dann als eigener, wenn **beides** zutrifft:

<!-- contract:says own writes -->
1. `UserId` ist der SYSTEM-Benutzer. Dessen Id ermittelt das Plug-in mit `WhoAmI` über seinen SYSTEM-Zugang.
2. Einer der übergeordneten Kontexte (`ParentContext`) gehört zu einem Schritt auf `ayonto_text`, der in den gemeinsamen Variablen (`SharedVariables`) die Markierung `ayonto_text.own_write` gesetzt hat. Gesucht wird vom nächsten Kontext aufwärts und nur, solange die Kontexte zu `ayonto_text` gehören. Der erste Kontext auf einer anderen Tabelle beendet die Suche.

<!-- contract:ownwrites -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `user` | `SYSTEM` | `UserId` eines eigenen Schreibvorgangs. |
| `sharedVariable` | `ayonto_text.own_write` | Die Markierung in den gemeinsamen Variablen. |
| `markedIn` | `guard`, `processing`, `delivery` | Diese Schritte setzen sie, jeder in seinem eigenen Kontext (§6.2). |

- Trifft eines nicht zu, gilt der Vorgang als fremd.
- **Wer die Markierung setzt:** der Wächter, nachdem er eine Anfrage durchgelassen hat und nur, wenn deren Aufrufer nicht SYSTEM ist, und die Bearbeitung, bevor sie schreibt. Ab M2 setzt sie auch die Zustellung vor jedem Schreibzugriff auf die Erwähnung; sie läuft für sich, ohne Wächter und Bearbeitung über ihr. Wächter und Bearbeitung setzen sie beide, weil nicht belegt ist, ob ein übergeordneter Kontext eine Variable schon zeigt, während der Schritt, der sie gesetzt hat, noch läuft (Prüfliste 7.3).
- **Warum die Kette dort endet:** Zwischen einem Schreibvorgang des Plug-ins und dem Schritt, der ihn ausgelöst hat, kann ein Kontext der Plattform auf derselben Tabelle liegen; der unmittelbar übergeordnete allein reicht nicht. Hinter einer anderen Tabelle beginnt dagegen fremde Logik. Eine Markierung, die weiter oben steht, macht deren Schreibvorgänge nicht zu eigenen.
- Die Tiefe (`Depth`) wertet das Plug-in nie aus.
- **Schutzziel sind Rolleninhaber.** Wer selbst Plug-ins registrieren darf – Administratoren und Anpasser –, kann beide Merkmale nachbilden. Gegen ihn schützt dieser Vertrag nicht.

**Echte und untergeschobene Dienstzeilen.** Der Schlüssel allein macht keine Dienstzeile. Eine Zeile unter einem Dienstschlüssel ist nur **echt**, wenn ihr Eigentümer **und** ihr Anleger (`createdby`) der SYSTEM-Benutzer sind. Jede andere ist **untergeschoben**:

<!-- contract:servicerows -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `genuine.owner` | `SYSTEM` | Eigentümer einer echten Dienstzeile. |
| `genuine.createdBy` | `SYSTEM` | Anleger (`createdby`) einer echten Dienstzeile. |
| `planted.whenRead` | `absent` | Eine untergeschobene Zeile gilt beim Lesen als nicht vorhanden. |
| `planted.whenWritten` | `deleteAndCreate` | Beim Schreiben wird sie gelöscht und im selben Vorgang als SYSTEM neu angelegt. |
| `idAssignedBy` | `server` | Die Id einer Dienstzeile vergibt immer der Server. |
| `writtenLocking` | `maintenance`, `usage` | Diese Zeilenarten schreibt das Plug-in sperrend: erst schreiben, ohne Versionsprüfung, dann lesen (§6.10). |
| `usageWrittenWhen` | `growth` | Die Verbrauchszeile fasst nur eine Anfrage an, die zusätzlich etwas ablegt (§9.3). |
| `writeOrder` | `maintenance`, `usage`, `settings`, `fieldstate`, `draft`, `image`, `mention`, `request` | In dieser Reihenfolge der Zeilenarten schreibt jede Anfrage (§6.10). |
| `withinKind` | `ascendingKey` | Mehrere Zeilen einer Art: erst nach Schlüsselbereich, dann aufsteigend nach `ayonto_key` (§6.10). |
| `usageAlsoWrittenWhen` | `newMention` | Ab M2 fasst sie auch ein `mention.register` an, das bis zur letzten Prüfung kommt (§9.3). |

**Schreibroutine für Dienstzeilen.** Jeder Schreibzugriff des Plug-ins auf eine Dienstzeile läuft so:

1. Abfrage nach dem Schlüssel, als SYSTEM. Sie liest auch `ownerid`, `createdby` und die Zeilenversion.
2. Keine Zeile: anlegen, als SYSTEM und ohne Id. Die Id vergibt der Server.
3. Echte Zeile: ändern, mit Versionsprüfung der Zeile (§6.10).
4. Untergeschobene Zeile: löschen und im selben Vorgang neu anlegen wie in 2. Das Plug-in liest nichts aus ihr, übernimmt nichts von ihr und weist sie nie zu.

<!-- contract:says planted rows -->
- Beim Lesen gilt eine untergeschobene Zeile als nicht vorhanden. Ein lesender Zugriff löscht sie nicht.
- Schritt 4 ist die eine Ausnahme von „Fachliche Anfragen löschen nichts nebenbei“ (§8). Ohne sie bliebe die fremde Zeile unter dem Schlüssel liegen, und der Alternativschlüssel ließe keine echte daneben zu.
- Das gilt für jede Dienstzeile, auch für Einstellungen (`s|…`) und für die Sperrzeile `x|cleanup`.
- **Sperrend geschriebene Zeilen.** Die Sperrzeile des Aufräumens und die Verbrauchszeile schreibt das Plug-in ohne Versionsprüfung und vor dem Lesen: Der Schreibzugriff ist die Sperre (§6.10, §8.1, §9.3). Schritt 1 sucht die Zeile auch hier zuerst, liest ihren Inhalt aber erst nach dem Schreibzugriff.
- **Erwähnungen (ab M2).** Zwei Schreibzugriffe prüfen die Zeilenversion ebenfalls nicht: der, mit dem das Aufräumen eine Zustellung noch einmal anfordert (§8.1), und die eines Laufs, der zustellt (§10.2).
- **Löschen einer Dienstzeile** prüft die Zeilenversion wie Schritt 3. Ist die Zeile inzwischen gelöscht, scheitert der Aufruf, und die Anfrage endet mit `CONCURRENT_UPDATE`: Eine andere Anfrage war schneller. Das gilt auch für die Sperrzeile, wenn zwei Aufrufe zugleich eine untergeschobene ersetzen (§8.1).
- **Warum nicht zuweisen:** Dass sich eine Zeile dem SYSTEM-Benutzer zuweisen lässt, ist nicht dokumentiert, und der frühere Eigentümer kann dabei eine Freigabe behalten. Nach Löschen und Neuanlegen hat er keinen Zugriff: Die neue Zeile hat eine andere Id, und Freigaben hingen an der gelöschten.
- **Warum auch der Anleger zählt:** Ob ein Rolleninhaber ohne Wächter eine Zeile mit Eigentümer SYSTEM anlegen kann, ist nicht belegt (Prüfliste). `createdby` setzt die Plattform; ein Rolleninhaber kann es nicht vorgeben.

**Wächter (Create, Stufe 10).** Eigene Schreibvorgänge lässt er durch. Alles andere prüft er in dieser Reihenfolge. Der erste Verstoß bestimmt den Code:

<!-- contract:guardorder -->
| Nr. | Verstoß | Code |
|---|---|---|
| 1 | Der Index des Alternativschlüssels ist nicht aktiv. Den Zustand liest der Wächter aus den Metadaten und merkt ihn sich höchstens 5 Minuten. Ohne Index wäre kein Schlüssel eindeutig. | `KEY_INDEX_INACTIVE` |
| 2 | `UserId` und `InitiatingUserId` weichen ab. Das trifft fremde Logik, die im Namen eines anderen läuft. | `PROTOCOL_CALLER` |
| 3 | `ayonto_schemaversion` fehlt oder ist nicht `1`. | `PROTOCOL_VERSION` |
| 4 | `ayonto_kind` fehlt oder ist nicht `request`, oder die Anfrageart fehlt oder ist unbekannt. | `PROTOCOL_KIND` |
| 5 | Positivliste, Pflichtspalten, Formate, Längen oder Wertebereiche (§3, §5.3, §6.3) sind verletzt, oder `ayonto_textid`, `ayonto_key` und `ayonto_name` nennen nicht dieselbe `requestId`. Wertebereiche: `ayonto_sequence` und `ayonto_version` sind, wenn gesetzt, mindestens `1`; sonst gelten die Grenzen der Spalte (§3). Ein Attribut mit dem Wert `null` gilt als nicht gesetzt: Es verletzt die Positivliste nicht und erfüllt keine Pflicht. Ebenso eine Spalte mit ihrem hingenommenen Vorgabewert (§6.3). | `PROTOCOL_FIELDS` |
| 6 | `ownerid` nennt jemand anderen als den Aufrufer. | `PROTOCOL_OWNER` |
| 7 | Der Aufrufer hat schon 50 nicht abgelaufene Anfragezeilen. | `LIMIT_REQUESTS` |

- **Identitätswechsel:** Welche Werte `UserId` und `InitiatingUserId` tragen, wenn jemand über die Web API im Namen eines anderen handelt, ist nicht dokumentiert (Prüfliste). Der Vertrag stützt sich nicht darauf, dass Nr. 2 diesen Fall trifft: Auch dann prüft das Plug-in nur die Rechte des Benutzers, in dessen Namen die Anfrage läuft.

**`LIMIT_REQUESTS` wird zweimal gezählt.** Der Wächter zählt vor der Transaktion. Die Bearbeitung zählt als Erstes noch einmal, in der Transaktion. **Annahme:** Dort sieht die Abfrage auch die Zeilen, die derselbe Aufruf schon eingefügt hat (`$batch` mit Änderungssatz, CreateMultiple). Dokumentiert ist das nicht; die Prüfliste prüft es (7.15). Ist die Grenze erreicht, endet die Anfrage mit derselben Ausnahme wie im Wächter, und alles, was in dieser Transaktion entstand, ist zurückgerollt.

<!-- contract:requestrow limit -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `name` | `openRequestsPerUser` | Die Grenze (§9.1). |
| `code` | `LIMIT_REQUESTS` | Der Code, wenn sie erreicht ist. |
| `countedIn` | `guard`, `processing` | Gezählt wird in beiden Schritten: im Wächter vor der Transaktion, in der Bearbeitung in ihr. |
| `counted` | `ownedByCallerNotExpired` | Gezählt werden Anfragezeilen, die dem Aufrufer gehören und nicht abgelaufen sind. Zeilen ohne Ablauf zählen nicht. |

- Zugriffsweg und Obergrenze der Zählung stehen in §6.5 (Suche `openRequestsOfCaller`).
- Die Grenze bleibt eine Bremse, keine harte Schranke: Anfragen in getrennten Transaktionen sehen einander nicht und können sie um wenige Zeilen überschreiten. Ein einzelner Aufruf mit vielen Zeilen kann es nicht, soweit die Annahme oben zutrifft (Prüfliste 7.15).
- Tote Zeilen zählen nicht. Wer Zeilen liegen lässt, sperrt sich höchstens 10 Minuten aus.
- **Pflichtspalten prüft der Wächter selbst.** Die Plattform erzwingt die Pflicht einer Spalte nur in Formularen, nicht über die Web API. Der Wächter verlangt deshalb, dass `ayonto_name`, `ayonto_kind`, `ayonto_key` und `ayonto_schemaversion` gesetzt und nicht leer sind. Ein leerer Schlüssel wäre sonst für den Alternativschlüssel kein Wert, und zwei solche Zeilen könnten nebeneinander bestehen.
- **Was der Wächter an `ayonto_data` prüft:** nur die Form, die sich an der Zeile allein entscheiden lässt. Der Wert ist ein JSON-Objekt und nicht länger als erlaubt. Bei `draft.save` enthält es genau `directory` – ohne den Namen, also auch als `{}`, ist es ein Verstoß –: eine Liste von höchstens 200 Einträgen, jeder mit genau `name` (1 bis 200 Zeichen) und `userId` (Id nach §3). Verstöße sind `PROTOCOL_FIELDS`. Was die Bedeutung betrifft, prüft die Bearbeitung: gleiche Namen für verschiedene Personen (`NAME_CONFLICT`) und den Inhalt von Einstellungen (`SETTINGS_INVALID`). Für `settings.save` heißt das: Der Wächter entscheidet nur, ob der Wert der Schreibweise nach ein JSON-Objekt ist; ist er es nicht, gilt `PROTOCOL_FIELDS`. Ein JSON-Objekt, das §9.2 nicht entspricht, ist `SETTINGS_INVALID`. Dazu gehören auch ein Name, der in einem Objekt doppelt vorkommt, ein Name mit einem Punkt und eine Verschachtelung, die tiefer ist, als das Plug-in liest.
- **Auch der Wächter verwendet nur Aufrufe, die nicht scheitern können** (§6.5). Läuft Stufe 10 in einer Transaktion, ist ein gescheiterter Dienstaufruf dort ebenso wenig abzufangen wie in Stufe 20.

**Bearbeitung (Create, Stufe 20).** Bei eigenen Schreibvorgängen und bei jeder Zeile, deren `ayonto_kind` nicht `request` ist, tut sie nichts. An einer Anfragezeile zählt sie zuerst (siehe oben) und arbeitet dann die Prüfreihenfolge der Anfrageart ab (§6.8).

**Schreibschutz (Update, Stufe 10).** Jede Änderung, die kein eigener Schreibvorgang ist, endet mit `PROTOCOL_WRITE`. Das gilt auch für Zuweisen und Statuswechsel. Wer beim Ausscheiden eines Benutzers dessen Datensätze neu zuweist, scheitert deshalb an dessen liegen gebliebenen Anfragezeilen. Sie sind nach 10 Minuten tot und lassen sich dann löschen (Anleitung, Prüfliste).

**Löschschutz (Delete, Stufe 10).** Erlaubt sind:

- eigene Schreibvorgänge,
- die eigene Anfragezeile: Zeilenart `request`, `createdby` ist der Aufrufer, `UserId` und `InitiatingUserId` sind gleich,
- tote Zeilen: `ayonto_expireson` liegt in der Vergangenheit.

Alles andere endet mit `PROTOCOL_DELETE`. Die Zeile liest der Schritt per Abfrage als SYSTEM. Die Rechteprüfung der Plattform gilt zusätzlich: Die Rollen der Lösung erlauben nur das Löschen eigener Zeilen.

**Sperre (Restore, Stufe 10).** Jede Wiederherstellung endet mit `PROTOCOL_RESTORE`, ohne Ausnahme. Eine wiederhergestellte Zeile brächte gelöschte Inhalte und einen alten Schlüssel zurück. Das Paket trägt diesen Schritt noch nicht (§6.2).

**Was die Schritte nicht aufhalten:**

- Wer eines der beiden Privilegien hat, mit denen sich eigene Geschäftslogik umgehen lässt – `prvBypassCustomBusinessLogic` oder das ältere `prvBypassCustomPlugins` –, umgeht alle synchronen Schritte und damit Wächter, Bearbeitung, Schreibschutz, Löschschutz und Sperre. Wer sie in einer Umgebung hat, zeigt die Prüfliste.
- Fehlen die Schritte oder sind sie deaktiviert, gilt §7 („Die Rollen brauchen den Wächter“).

### 6.5 Rechtebausteine

<!-- contract:checks -->
| Kürzel | Recht | Erfüllt, wenn | Verfahren |
|---|---|---|---|
| `E` | Spalte eingebunden | Die Einstellungszeile zu Tabelle und Spalte existiert, ist echt (Eigentümer und Anleger SYSTEM, §6.4) und hat `enabled: true`. | Abfrage der Einstellungszeile über ihren Schlüssel, als SYSTEM. Keine Zeile oder eine untergeschobene: nicht erfüllt. |
| `U` | Spalte unterstützt | Die Host-Tabelle ist eine Standardtabelle (weder virtuell noch elastisch) mit den Spalten `createdby`, `createdon`, `modifiedby` und `modifiedon`. Die Host-Spalte ist eine einzeilige oder mehrzeilige Textspalte ohne Rich-Text-Format und ohne Spaltensicherheit. | Metadatenabfrage mit Filter auf Tabellen- und Spaltenname, als SYSTEM. Leeres Ergebnis: nicht erfüllt. Auch eine Tabelle, die es nicht gibt, ergibt ein leeres Ergebnis und keinen Fehler (Prüfliste). Das Ergebnis gilt höchstens 5 Minuten. Bevor das Plug-in eine Dienstzeile wegen des Host-Werts ändert, fragt es ohne Zwischenspeicher neu; ebenso der Ergebnis-Schritt von `field.read` (§6.5). Weil `U` die vier Systemspalten verlangt, kann die Abfrage von `L` nicht an einer fehlenden Spalte scheitern. |
| `L` | Datensatz lesen | Der Aufrufer kann den Host-Datensatz lesen. | Erst die Privilegabfrage für den Aufrufer, als SYSTEM: Read auf der Host-Tabelle. Fehlt es: nicht erfüllt, und es wird nichts abgefragt. Dann eine Abfrage auf den Primärschlüssel mit der Identität des Aufrufers. Sie liest zugleich die Host-Spalte, `createdon`, `createdby`, `modifiedon` und `modifiedby`. Keine Zeile: nicht erfüllt. Nie ein Einzelabruf. |
| `S` | Datensatz schreiben | Der Aufrufer hat Schreibzugriff auf den Host-Datensatz. | Nur nach bestandenem `L`. Zugriffsabfrage für Aufrufer und Datensatz, als SYSTEM. Gehört die Host-Tabelle der Organisation: Privilegabfrage für den Aufrufer, als SYSTEM: Write auf der Host-Tabelle. |
| `A` | Datensatz anlegen | Der Aufrufer hat das Create-Privileg auf der Host-Tabelle. | Privilegabfrage für den Aufrufer, als SYSTEM. |
| `M` | Zuletzt gespeichert | `modifiedby` des Host-Datensatzes ist der Bearbeiter. | Aus der Zeile, die die Abfrage von `L` geliefert hat. |
| `C` | Angelegt | `createdby` des Host-Datensatzes ist der Bearbeiter. | Aus der Zeile, die die Abfrage von `L` geliefert hat. |
| `N` | Noch keine Fassung | Für Datensatz und Spalte gibt es keinen Feldzustand. | Abfrage des Feldzustands über seinen Schlüssel, als SYSTEM. |
| `K` | Keine Fassung dieses Texts | Für Datensatz und Spalte gibt es keinen Feldzustand, oder sein Hash ist nicht der Hash des Klartexts in der Host-Spalte. | Abfrage des Feldzustands über seinen Schlüssel, als SYSTEM. Den Klartext nennt die Zeile, die die Abfrage von `L` geliefert hat. |
| `O` | Eigenes Bild | `ayonto_actoruserid` der Bildzeile ist der Aufrufer. | Aus der Bildzeile. |
| `V` | Verwaltung | Der Aufrufer hat das Write-Privileg auf `ayonto_text` (§7). | Privilegabfrage für den Aufrufer, als SYSTEM. |

- **Privilegabfrage** ist `RetrieveUserPrivilegeByPrivilegeName`. Sie schließt Privilegien aus Teams ein. **Zugriffsabfrage** ist `RetrievePrincipalAccess`.
- **Zwei Auskünfte ab M2.** Sie lehnen keine Anfrage ab, sondern entscheiden über die Freigabe und über den Namen in einer Nachricht (§10.2, §10.3). Beide fragt das Plug-in als SYSTEM:
  - **Der Auslöser darf teilen:** Sein Konto ist aktiv, und die Zugriffsabfrage für ihn und den Datensatz nennt Lesen und Teilen. Niemand gibt weiter, was er selbst nicht lesen darf. Datensätze einer Tabelle der Organisation lassen sich nicht teilen: nicht erfüllt.
  - **Die Person kann lesen:** Die Zugriffsabfrage für sie und den Datensatz nennt Lesen. Gehört die Host-Tabelle der Organisation: Privilegabfrage für die Person, Read auf der Host-Tabelle.
- **Wessen Rechte:** `L`, `S`, `A`, `O` und `V` gelten für den Aufrufer, im Ergebnis-Schritt für den Abrufenden. In der Übernahmeregel gelten `S`, `M` und `C` für den Bearbeiter des Entwurfs (§6.6). `N` und `K` fragen nach dem Feldzustand, nicht nach einem Benutzer.
- **Host-Spalte:** Den Klartext liest das Plug-in mit der Identität des Aufrufers, in der Abfrage von `L`. Als SYSTEM liest es ihn nur beim Aufräumen, wo es ohne Aufrufer handelt (§8).
- **Kein eingeschränkter Blick:** `U` schließt Spalten mit Spaltensicherheit aus, und Maskierung setzt Spaltensicherheit voraus. Jeder, der `L` besteht, sieht deshalb den vollständigen Wert. Markdown gibt es nur, wenn der Hash über den Wert, den der Aufrufer sieht, zum Feldzustand passt.
- Voraussetzung für jede Anfrage ist die Rolle „Ayonto Text – Benutzer“ (§7). Ohne sie lässt die Plattform das Anlegen der Anfragezeile nicht zu.
- **Tabellen der Organisation und Aktivitätstabellen** sind als Host zugelassen. Bei Tabellen der Organisation (`OrganizationOwned`) entscheidet das Privileg über `S` (siehe Tabelle), bei jeder anderen Besitzart die Zugriffsabfrage. Ob sie auch für seltene Besitzarten wie `BusinessOwned` antwortet, steht in der Prüfliste (7.4). Ob die Zugriffsabfrage für Aktivitätstabellen antwortet wie für andere, steht in der Prüfliste.

**Kein Verfahren wirft.** Abfragen liefern eine leere Menge, Privileg- und Zugriffsabfragen eine Antwort. Das Plug-in steuert seinen Ablauf nie über gefangene Fehler von Dienstaufrufen.

**Ein gescheiterter Dienstaufruf in Stufe 20 beendet die Anfrage als Ausnahme,** auch wenn der Code den Fehler fängt. Die Transaktion ist danach verloren, die Plattform rollt alles zurück, und es entsteht keine Zeile. Eine Ablehnung als Zeile gibt es nur, wenn kein Dienstaufruf gescheitert ist.

Was Attrappen davon nachbilden, steht in §6.13.

**`U` mit und ohne Zwischenspeicher.** Das Ergebnis von `U` merkt sich das Plug-in höchstens 5 Minuten. Diese Anfragearten fragen `U` trotzdem immer neu, ohne Zwischenspeicher, weil sie wegen des Host-Werts oder der Einstellungen eine Dienstzeile ändern:

<!-- contract:uncached -->
`field.read`, `draft.commit`, `draft.bind`, `settings.save`, `cleanup.run`

- Die Nachfrage ist der Schritt `U` ihrer Prüfreihenfolge, keine zweite Prüfung. Ist `U` nicht erfüllt, lehnen sie mit `COLUMN_NOT_SUPPORTED` ab und ändern nichts.
- `settings.save` fragt `U` nur, wenn die Spalte nach dem Speichern eingebunden ist (`enabled: true`). Abschalten geht immer, auch wenn die Spalte `U` nicht mehr erfüllt (§6.8).
- `cleanup.run` hat keine Prüfreihenfolge. Es fragt je Tabelle und Spalte, bevor es einen Feldzustand anfasst (§8.1).
- Alle anderen Anfragearten fragen mit Zwischenspeicher. `draft.save` gehört dazu: Der Entwurf gehört dem Aufrufer allein. Nur bevor es den Entwurf übernimmt, den es ersetzt (§6.8), fragt es noch einmal ohne Zwischenspeicher. Ist `U` dann nicht erfüllt, übernimmt es nichts und speichert wie sonst.

Auch der Ergebnis-Schritt fragt `U` für diese Anfrageart ohne Zwischenspeicher:

<!-- contract:resultstep uncached -->
`field.read`

- **Warum:** Eine eben geschützte Spalte kommt für einen Benutzer ohne Recht darauf leer zurück, nicht als Fehler. Fragte der Schritt mit Zwischenspeicher, hielte er die Spalte noch bis zu 5 Minuten für ungeschützt. Er vergliche dann den leeren Wert mit dem Feldzustand, meldete `stale` und gäbe das Markdown des geschützten Texts jedem heraus, der den Datensatz ändern darf.
- Für jede andere Anfrageart fragt der Ergebnis-Schritt mit Zwischenspeicher.

**Suchen ohne vollen Schlüssel.** Fast jede Zeile findet das Plug-in über ihren ganzen Schlüssel. Acht Suchen kennen ihn nicht, vier davon kommen mit M2 dazu. Für jede liegen Zugriffsweg und Obergrenze fest:

<!-- contract:searches -->
| Suche | Für | Zugriffsweg | Filter | Reihenfolge | Höchstens | Wozu |
|---|---|---|---|---|---|---|
| `draftsOfField` | `field.read` | `keyPrefix` `d\|{table}\|{recordId}\|{field}\|` | `genuine`, `plainHash`, `notExpired` | `savedOnDescending` | `adoptionCandidates` | Entwürfe aller Bearbeiter zu einem Feld, für die nachgeholte Übernahme (§6.9 Nr. 3). |
| `unboundDraftsOfCreator` | `field.read` | `keyPrefix` `dn\|{userId}\|{table}\|` | `genuine`, `field`, `plainHash`, `notExpired` | `none` | `2` | Entwürfe mit `draftId`, die der Anleger des Datensatzes für diese Tabelle gespeichert hat (§6.9 Nr. 4). `{userId}` ist hier `createdby` des Host-Datensatzes. Der zweite Treffer zeigt nur, dass es mehr als einen gibt. |
| `unboundDraftsOfCaller` | `draft.save` | `keyPrefix` `dn\|{userId}\|` | `genuine`, `notExpired` | `none` | `unboundDraftsPerUser` | Entwürfe des Aufrufers für noch nicht gespeicherte Datensätze, für `draftsWithinLimit`. |
| `openRequestsOfCaller` | `guard`, `processing` | `owner` | `kindRequest`, `notExpired` | `none` | `openRequestsPerUser` | Nicht abgelaufene Anfragezeilen des Aufrufers, für `LIMIT_REQUESTS` (§6.4). |
| `lastEpisodeOfRecipient` | `mention.register` | `keyPrefix` `m\|{table}\|{recordId}\|{field}\|{recipientUserId}\|` | `genuine` | `episodeDescending` | `1` | Die letzte Episode der Person in diesem Feld: Ist sie offen und nicht vorbei, endet die Anfrage mit `duplicate`; sonst folgt auf sie die nächste Nummer (§10.1). |
| `recentMentionsOfRecipient` | `mention.register` | `keyPrefix` `m\|{table}\|{recordId}\|` | `genuine`, `recipient`, `withinCooldown` | `none` | `1` | Ob die Person an diesem Datensatz, gleich in welcher Spalte, innerhalb der Sperrfrist angemeldet wurde, für `cooldownOver`. |
| `openMentionsOfField` | `field.read`, `draft.save`, `draft.commit`, `draft.bind`, `mention.register` | `keyPrefix` `m\|{table}\|{recordId}\|{field}\|` | `genuine`, `episodeOpen` | `keyAscending` | `openMentionsSeen` | Offene Episoden des Felds: beim Übernehmen, um sie zu schließen (§8.2), beim Anmelden für `recipientsWithinLimit`. |
| `grantedShares` | `shares.revoke` | `keyPrefix` `m\|` | `genuine`, `shareGranted` | `keyAscending` | `sharesPerCall` | Erwähnungen, deren Freigabe noch besteht, über alle Tabellen und Spalten. |

| Wort | Bedeutung |
|---|---|
| `keyPrefix` | Index des Alternativschlüssels: `ayonto_key` beginnt mit dem angegebenen Anfang. |
| `owner` | Index des Eigentümers: `ownerid` ist der Aufrufer. |
| `genuine` | Eigentümer und Anleger sind SYSTEM (§6.4). |
| `plainHash` | `ayonto_plainhash` ist der Hash des Klartexts. |
| `notExpired` | `ayonto_expireson` liegt in der Zukunft. |
| `recipient` | `ayonto_recipientuserid` ist die Person, die angemeldet wird. |
| `withinCooldown` | `ayonto_deliveryrequestedon` liegt später als jetzt minus `mentions.cooldownMinutes` (§9.2). |
| `episodeOpen` | `ayonto_episodeopen` ist Ja. |
| `shareGranted` | `ayonto_sharestatus` ist `granted`. |
| `field` | `ayonto_sourcefield` ist die Spalte. |
| `kindRequest` | `ayonto_kind` ist `request`. |
| `savedOnDescending` | `ayonto_savedon` absteigend: die zuletzt gespeicherten zuerst. |
| `episodeDescending` | `ayonto_episode` absteigend: die höchste Nummer zuerst. Nach dem Schlüssel lässt sich nicht ordnen; als Text käme `10` vor `9`. |
| `keyAscending` | `ayonto_key` aufsteigend, wie der Index des Alternativschlüssels ordnet (§6.10). |
| `none` | Keine Reihenfolge verlangt: Die Suche zählt nur oder fragt, ob es einen Treffer gibt. |

- **Schlüsselanfang:** Bedingung „beginnt mit“ auf `ayonto_key`; sie nutzt den Index des Alternativschlüssels. Im Alphabet der Schlüssel (§3) hat nur `_` in einem Suchmuster eine Sonderbedeutung. Das Plug-in schreibt es als `[_]` und prüft jeden Treffer noch einmal selbst: Der Schlüssel beginnt Zeichen für Zeichen mit dem gesuchten Anfang (Prüfliste).
- **Obergrenze:** „Höchstens“ nennt eine Grenze aus §9.1 oder eine Zahl. Die Abfrage verlangt nie mehr Zeilen. Mehr sieht das Plug-in nicht an.
- **Echt:** Alle Suchen nach Dienstzeilen verlangen schon in der Abfrage Eigentümer und Anleger SYSTEM. Untergeschobene Zeilen zählen so nicht mit und verdrängen keinen Treffer.
- Alle laufen als SYSTEM. Gibt es nichts, liefern sie eine leere Menge.
- **Zählen:** `unboundDraftsOfCaller` und `openRequestsOfCaller` zählen. Liefert die Suche so viele Zeilen wie ihre Obergrenze, ist die Grenze erreicht.
- **Erwähnungen laufen nicht ab,** deshalb fragt keine ihrer Suchen nach dem Ablauf. `lastEpisodeOfRecipient` lässt ihn mit Absicht aus: Auch die letzte, längst beendete Episode zählt, sonst begänne die Nummer wieder bei 1.
- `recentMentionsOfRecipient` braucht nur einen Treffer. Ist `mentions.cooldownMinutes` `0`, entfällt die Suche.
- `openMentionsOfField` zählt beim Anmelden: Das Feld hat so viele offene Erwähnungen, wie sie liefert. `openMentionsSeen` ist so groß wie der höchste Wert von `mentions.maxRecipientsPerField`; an der Obergrenze ist die Grenze also immer erreicht. Beim Übernehmen kommen die ersten nach dem Schlüssel an die Reihe; was darüber liegt, bleibt der nächsten Übernahme.
- `grantedShares` braucht keinen Merker: Eine bearbeitete Zeile ist nicht mehr `granted` und fällt aus der nächsten Suche.
- `openRequestsOfCaller`: Einem Benutzer gehören nur Anfragezeilen, Dienstzeilen gehören SYSTEM. Zeilen ohne Ablauf zählen nicht: Sie sind ohne Plug-in entstanden und fallen dem Aufräumen zu (§8.1). Dass die Plattform nach dem Eigentümer über einen Index sucht, ist eine Annahme (Prüfliste).

**Weitere Prüfungen.** Die Prüfreihenfolgen in §6.8 nennen neben den Bausteinen diese Bedingungen:

<!-- contract:conditions -->
| Name | Erfüllt, wenn |
|---|---|
| `available` | Die installierte Fassung des Plug-ins beantwortet die Anfrageart schon (§6.7). |
| `lengthAllowed` | Das Markdown ist nicht länger als `markdownMaxLength` (§9.1), gezählt nach `plainText.lengthCounted` (§11). |
| `plainLengthAllowed` | Vorbedingung der Übernahmeregel (§6.6): Der Klartext in der Host-Spalte ist nicht länger als `markdownMaxLength`, gezählt nach `plainText.lengthCounted` (§11). |
| `directoryUnambiguous` | Das Verzeichnis nennt keine zwei verschiedenen Personen mit demselben Namen (§5.3). |
| `sequenceNewer` | Es gibt noch keinen Entwurf, oder die Folgenummer ist größer als die gespeicherte. |
| `draftsWithinLimit` | Den Entwurf gibt es schon, oder der Aufrufer hat weniger als 20 nicht abgelaufene Entwürfe für noch nicht gespeicherte Datensätze (Suche `unboundDraftsOfCaller`, §6.5). |
| `dailyBytesWithinLimit` | Mit dem, was diese Anfrage zusätzlich ablegt, bleibt der Aufrufer an diesem Tag innerhalb von `dailyBytesPerUser` (§9.3). |
| `draftExists` | Der Aufrufer hat für das Feld einen Entwurf, der nicht abgelaufen ist. Bei `draft.bind`: unter der genannten `draftId`. |
| `sequenceExpected` | Die Anfrage nennt keine Folgenummer, oder sie nennt die des gespeicherten Entwurfs. |
| `baseVersionSame` | Anfrage und Entwurf nennen dieselbe Basisversion (`ayonto_version`). Fehlt sie, heißt das auf beiden Seiten: kein Feldzustand bekannt. |
| `hashMatches` | Bedingung 1 der Übernahmeregel (§6.6): Der Entwurf passt zum Klartext in der Host-Spalte. |
| `adoptionRight` | Bedingung 2 der Übernahmeregel: Der Bearbeiter erfüllt eine der Möglichkeiten (a), (b) oder (c). |
| `versionCurrent` | Bedingung 3 der Übernahmeregel: Der Feldzustand passt nicht zum Klartext, oder er hat die Version, auf der der Entwurf beruht. |
| `settingsValid` | Die Einstellungen entsprechen §9.2. Sind die Spalte, ihre Erwähnungen und deren E-Mail eingeschaltet, nennen sie die Warteschlange, die sendet. |
| `settingsVersionExpected` | Die Anfrage nennt keine Version, oder sie nennt den Zähler der Einstellungszeile. |
| `mentionsEnabled` | Erwähnungen sind für die Host-Spalte eingeschaltet. |
| `recipientValid` | Den Empfänger gibt es, er ist aktiv und für den Aufrufer lesbar. Er ist kein Anwendungsbenutzer, kein Support-Benutzer, kein nicht interaktives Konto und nicht der Aufrufer selbst. |
| `initiatorWithinLimit` | Der Aufrufer hat in der laufenden vollen Stunde (UTC) weniger Erwähnungen angemeldet als erlaubt, über alle Spalten gezählt (§9.3). |
| `cooldownOver` | Für diese Person wurde an diesem Datensatz, gleich in welcher Spalte, innerhalb der Sperrfrist keine Erwähnung angemeldet. |
| `recipientsWithinLimit` | Das Feld hat weniger offene Erwähnungen als erlaubt. |
| `imagesEnabled` | Bilder sind für die Host-Spalte eingeschaltet. |
| `imageValid` | Der Inhalt ist gültiges Base64 und nicht leer. |
| `imageTypeAllowed` | Die Datei ist ein PNG, JPEG, GIF oder WebP. |
| `imageSizeAllowed` | Die Datei ist nicht größer als erlaubt. |
| `imagesWithinLimit` | Das Feld hat weniger Bilder als erlaubt. |
| `draftImagesWithinLimit` | Der Aufrufer hat weniger als 40 Bilder für noch nicht gespeicherte Datensätze. |
| `imageExists` | Das Feld hat dieses Bild, und es ist nicht abgelaufen. |

### 6.6 Übernahmeregel

**Übernehmen** heißt: Ein Entwurf wird zur gültigen Fassung des Felds. Dafür gibt es genau eine Regel. Vier Wege wenden sie an: `draft.commit`, `draft.bind`, `draft.save` auf den Entwurf, den es ersetzt (§6.8), und die nachgeholte Übernahme (§6.9). Keiner der vier Wege hat eine eigene Regel dafür, wann ein Entwurf gültig wird. `draft.commit` prüft vorher zusätzlich, ob die Anfrage den gespeicherten Entwurf meint (Folgenummer und Basisversion, §6.8). Das ist eine Prüfung der Anfrage, keine vierte Bedingung.

**Vorbedingung: die Längengrenze.** Ist der Klartext in der Host-Spalte länger als die Längengrenze, wird nichts übernommen. Über der Grenze gibt es kein Markdown (§11). `draft.commit` lehnt dann mit `MARKDOWN_TOO_LONG` ab, `draft.bind` bindet und `draft.save` speichert, ohne zu übernehmen, und die nachgeholte Übernahme tut nichts.

Vorbedingung und Bedingungen stehen unter diesen Namen in `contract.json` (`adoption`), in der Reihenfolge, in der `draft.commit` sie prüft:

<!-- contract:adoption rule -->
| Schritt | Bedingung | Kurz |
|---|---|---|
| Vorbedingung | `plainLengthAllowed` | Der Klartext in der Host-Spalte ist nicht länger als die Längengrenze. |
| 1 | `hashMatches` | Der Entwurf passt. |
| 2 | `adoptionRight` | Der Bearbeiter darf. |
| 3 | `versionCurrent` | Die Version stimmt. |

Ein Entwurf wird übernommen, wenn alle drei Bedingungen gelten:

1. **Der Entwurf passt.** `ayonto_plainhash` des Entwurfs ist der Hash des Klartexts in der Host-Spalte.
2. **Der Bearbeiter darf.** Der Bearbeiter des Entwurfs (`ayonto_actoruserid`) erfüllt eine dieser Möglichkeiten:

<!-- contract:adoption -->
| Möglichkeit | Bausteine | Zeitbezug |
|---|---|---|
| `a` | `S` | keiner |
| `b` | `M` und `K` | Entwurf spätestens 120 s nach `modifiedon` gespeichert |
| `c` | `N` und `C` | Entwurf spätestens 120 s nach `createdon` gespeichert |

3. **Die Version stimmt.** Der Feldzustand passt nicht zum Klartext, oder er hat die Version, auf der der Entwurf beruht. Gibt es keinen Feldzustand, stimmt sie immer. Beruht der Entwurf auf keiner Version – die Basisversion fehlt, kein Feldzustand war bekannt – und gibt es inzwischen einen Feldzustand, der zum Klartext passt, stimmt sie nicht.

**Lesart:**

- „Gespeichert“ ist `ayonto_savedon` des Entwurfs: die Plug-in-Zeit (§6.13), die das Plug-in beim letzten `draft.save` einträgt. `modifiedon` und `createdon` sind die Zeiten, die die Datenbank am Host-Datensatz führt. Beide Uhren können um wenige Sekunden abweichen; die Frist verträgt das. Zeiten des Controls zählen nicht.
- Die 120 s sind die Grenze `adoptionGraceSeconds` (§9.1). Sie decken den Fall, dass das letzte `draft.save` kurz nach dem Speichern des Formulars ankommt.
- (b) und (c) haben einen Zeitbezug, weil `modifiedby` und `createdby` sonst für immer gälten.
- **(b) und (c) ersetzen keine Fassung, die zum Klartext passt.** (b) verlangt, dass es zu diesem Klartext noch keine gibt (`K`), (c), dass das Feld noch gar keinen Feldzustand hat (`N`). Wurde die Spalte neu gespeichert, passt der alte Feldzustand nicht mehr, und (b) gilt für den Speichernden. Ohne `K` könnte, wer einen Datensatz anlegen, aber nicht ändern darf, als sein letzter Speichernder die Formatierung eines Berechtigten durch die eigene ersetzen. Eine passende Fassung ersetzt nur, wer den Datensatz ändern darf (a).
- `S` wird für den Bearbeiter geprüft, im Moment der Übernahme.
- **Kommt ein Berechtigter dem Anleger zuvor:** Darf der Anleger den Datensatz nicht ändern und hat jemand mit Schreibrecht zum selben Text schon eine Fassung abgelegt, endet sein `draft.bind` mit `BIND_DENIED`. Die gültige Fassung bleibt, und sein Entwurf läuft unter der `draftId` ab.
- **Nimmt das Speichern selbst das Schreibrecht,** etwa weil es den Datensatz einem anderen zuweist, und hat der Benutzer nur die Formatierung geändert, endet sein `draft.commit` mit `COMMIT_DENIED`. Auch dann bleibt die gültige Fassung.
- Bedingung 3 trifft zwei Bearbeiter, die denselben Klartext gleichzeitig formatieren: Der spätere verliert und erfährt es. Wurde die Spalte dagegen neu gespeichert, passt der alte Feldzustand nicht mehr, und allein der Hash entscheidet.

**Was die Übernahme tut:**

- Sie ersetzt den Feldzustand: Markdown, Hash, Verzeichnis, Regelversion und Bearbeiter aus dem Entwurf, Version + 1 (die erste Fassung hat 1), `ayonto_savedon` = jetzt, `ayonto_stalesince` leer.
- Sie löscht den Entwurf. Bei `draft.save` wird er nicht gelöscht: Der neue Entwurf überschreibt ihn. Immer in dieser Reihenfolge: erst der Feldzustand, dann der Entwurf (§6.10).
- Ab M2 schließt sie Episoden, ab M3 ordnet sie Bilder zu (§8.2). In M1 fasst sie beides nicht an.
- Das gilt für jeden der vier Wege und auch für eine Fassung ohne Formatierung (§6.14). Eine Übernahme ohne Markdown ersetzt eine formatierte Fassung wie jede andere.

**Beispiele:**

| Fall | Ausgang |
|---|---|
| Jemand mit Schreibrecht setzt ein Wort fett. Der Klartext ändert sich nicht, das Formular speichert nichts. | Übernommen nach (a). |
| „Speichern und Schließen“: Das Formular speichert den neuen Text, das Control kommt nicht mehr zu `draft.commit`. Später öffnet jemand den Datensatz. | Nachgeholt nach (a) oder (b): Der Speichernde ist `modifiedby`, und sein Entwurf entstand vor dem Speichern. |
| Das Formular speichert den neuen Text. Der Benutzer tippt weiter, bevor das Control `draft.commit` senden konnte, und schließt, ohne noch einmal zu speichern. | `draft.save` übernimmt den Entwurf zum gespeicherten Text nach (a) oder (b), bevor es ihn ersetzt. Der gespeicherte Text behält seine Formatierung; der neue Entwurf läuft ab. |
| „Speichern und Schließen“ wie oben, aber inzwischen hat jemand anderes eine andere Spalte gespeichert, und der Bearbeiter darf den Datensatz nicht mehr ändern. | Keine Fassung. (a) scheitert an `S`, (b) an `M`. Das Feld zeigt Klartext, bis jemand mit Schreibrecht es bearbeitet. |
| Neuer Datensatz. Der Anleger darf anlegen, aber nicht ändern. Nach dem ersten Speichern folgt `draft.bind`. | Gebunden und übernommen nach (c). |
| Wie zuvor, aber bevor `draft.bind` ankommt, legt jemand mit Schreibrecht zum selben Text eine Fassung ab. | `BIND_DENIED`. (a) scheitert an `S`, (b) an `K`, (c) an `N`. Die Fassung bleibt, der Entwurf läuft unter der `draftId` ab. |
| Altdatensatz ohne Fassung. Der Anleger von damals darf nur noch lesen. Er speichert unter einer `draftId` einen Entwurf mit dem Hash des heutigen Klartexts und sendet `draft.bind` oder `field.read`. | Keine Fassung. (a) scheitert an `S`, (b) an `M` oder an der Frist, (c) an der Frist: Der Entwurf entstand lange nach `createdon`. `draft.bind` antwortet `BIND_DENIED`, `field.read` übernimmt nichts. |
| Zwei Bearbeiter öffnen Fassung 5 und formatieren verschiedene Wörter. A übernimmt zuerst, es entsteht Fassung 6. | B erhält `VERSION_CONFLICT`. Sein Control liest neu, zeigt Fassung 6 und den Hinweis, dass inzwischen eine neuere Fassung gespeichert wurde und seine Formatierung nicht übernommen ist. B formatiert erneut (§6.1, „Nach dem erneuten Lesen“). |
| Zwei Bearbeiter öffnen Fassung 5. A ändert den Text und speichert das Formular. B formatiert noch den alten Text. | B erhält `HASH_MISMATCH`: Sein Entwurf gehört zu einem Klartext, den es nicht mehr gibt. |

### 6.7 Anfragearten im Überblick

<!-- contract:requests -->
| Anfrageart | Wert | Zweck | Ergebnis | Ab |
|---|---|---|---|---|
| `settings.read` | 141440001 | Einstellungen lesen | beim Abruf | M1 |
| `field.read` | 141440002 | Feld lesen | beim Abruf | M1 |
| `draft.save` | 141440003 | Entwurf speichern | gespeichert | M1 |
| `draft.commit` | 141440004 | Übernehmen | gespeichert | M1 |
| `draft.bind` | 141440005 | Entwurf binden | gespeichert | M1 |
| `mention.register` | 141440006 | Erwähnung anmelden | gespeichert | M2 |
| `mention.list` | 141440007 | Erwähnungen des Felds lesen | beim Abruf | M3 |
| `image.upload` | 141440008 | Bild hochladen | gespeichert | M3 |
| `image.read` | 141440009 | Bild lesen | beim Abruf | M3 |
| `settings.save` | 141440010 | Einstellungen speichern (Verwaltung) | gespeichert | M1 |
| `cleanup.run` | 141440011 | Aufräumen | gespeichert | M1 |
| `shares.revoke` | 141440013 | Freigaben zurücknehmen (Verwaltung) | gespeichert | M2 |

- **Ergebnis** `gespeichert`: schreibende Anfrage. `beim Abruf`: lesende Anfrage (§6.1).
- **Ab** nennt die Ausbaustufe, ab der das Plug-in die Anfrageart beantwortet. Bis dahin lehnt es sie mit `NOT_AVAILABLE` ab. Der Wächter kennt alle Anfragearten von Anfang an; ihre Eingabespalten sind erlaubt.
- Was geprüft wird, steht je Anfrageart in §6.8, in der Reihenfolge der Prüfung.

### 6.8 Die Anfragearten im Einzelnen

- Richtung „Eingabe“ ist eine Spalte, die das Control setzt. „Ausgabespalte“ ist eine Spalte, die der Ergebnis-Schritt in die Antwort setzt. „Ergebnis“ ist ein Feld im JSON-Objekt in `ayonto_result`.
- Die Ablehnungen einer Anfrageart stehen in der Reihenfolge ihrer Prüfung.
- Lesende Anfragen prüfen beim Anlegen und beim Abruf dieselbe Reihenfolge.
- **Pflichtfelder:** Ein Ergebnis mit `done` enthält alle Ergebnisfelder der Anfrageart. Wo das vom Fall abhängt, steht eine Tabelle „Pflichtfelder“. Ein Feld, das ein Fall nicht nennt, fehlt im Ergebnis; es steht nicht mit einem Leerwert darin.

#### 6.8.1 `settings.read` – Einstellungen lesen

Das Control fragt beim Laden, ob und wie die Spalte das Tool nutzt. Es ist die erste Anfrage je Feld (§6.1).

<!-- contract:request settings.read -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Ergebnis | `enabled` | – | Ob die Spalte das Tool nutzt: `E` und `U` sind erfüllt. |
| Ergebnis | `version` | – | Zähler der Einstellungszeile. Ohne echte Zeile `0`. Die Verwaltung sendet ihn mit `settings.save` als erwartete Version zurück. |
| Ergebnis | `markdown` | – | Ab M2: `enabled`. Ob die Spalte mit Formatierung arbeitet. Fehlt das Feld, ist das Plug-in älter als M2: Formatierung ja, Erwähnungen nein, gleich was `mentions` sagt (§6.14). |
| Ergebnis | `mentions` | – | `enabled`, `graceSeconds`, `maxRecipientsPerField`. |
| Ergebnis | `images` | – | `enabled`, `maxBytes`, `maxPerField`, `allowedHosts`. |
| Ergebnis | `templates` | – | Vorlagen mit `id`, `name`, `markdown`. |
| Ergebnis | `limits` | – | `markdownMaxLength`, `draftDataMaxLength`, `directoryMaxEntries`, `imageMaxBytes` aus §9.1. |
| Ergebnis | `cleanup` | – | `lastRunOn` (Beginn des letzten Aufräumlaufs oder `null`) und `due`. Für die Verwaltung zusätzlich `overdue` (§8.1). Das Control wertet `overdue` vor M3 nicht aus. |
| Ergebnis | `admin` | – | Ob der Abrufende das Verwaltungsrecht (`V`) hat. |
| Ergebnis | `settings` | – | Die gespeicherten Einstellungen (§9.2) ohne `templates`. Die Vorlagen stehen im selben Ergebnis unter `templates`, also nur einmal. Nur wenn `admin` wahr ist. |

<!-- contract:order settings.read -->
**Prüfreihenfolge.** Es wird nichts geprüft.

**Pflichtfelder.** Ein Ergebnis mit `done` enthält je Fall genau diese Felder. Den Fall erkennt das Control an den Feldern der ersten Spalte.

<!-- contract:cases settings.read -->
| Fall | Felder in `ayonto_result` | Ausgabespalten |
|---|---|---|
| `admin` = `false` | `enabled`, `version`, `markdown`, `mentions`, `images`, `templates`, `limits`, `cleanup`, `admin` | – |
| `admin` = `true` | `enabled`, `version`, `markdown`, `mentions`, `images`, `templates`, `limits`, `cleanup`, `admin`, `settings` | – |

<!-- contract:rejections settings.read -->
Ablehnungen: keine.

<!-- contract:on create settings.read -->
**Beim Anlegen:**
- Prüft nichts und schreibt nur die Anfragezeile. Es wird kein Datensatz genannt, also braucht es kein Recht an einem Host-Datensatz.

<!-- contract:on retrieve settings.read -->
**Beim Abruf:**
- Liest Einstellungszeile und Aufräumstand und berechnet das Ergebnis für den Abrufenden.
- **Ohne echte Einstellungszeile** – die Spalte wurde nie eingebunden, oder unter ihrem Schlüssel liegt nur eine untergeschobene Zeile – liefert es dieselben Felder: `enabled` falsch, `version` `0`, in `markdown`, `mentions`, `images`, `templates` und, für die Verwaltung, `settings` die Vorgaben aus §9.2, `limits` und `cleanup` wie sonst. Kein Feld fehlt. Sonst hielte das Control die Spalte für „nicht verfügbar“ statt für „nicht eingebunden“ (§6.1).
- Das Ergebnis passt immer in `ayonto_result`, und dafür sorgen Grenzen. Die gespeicherten Einstellungen sind höchstens 1000000 Zeichen lang (`settingsMaxLength`, §9.1); die Vorlagen stehen nur einmal im Ergebnis. Zweimal steht für die Verwaltung nur die Liste der Bild-Hosts darin: höchstens 50 Einträge zu je 253 Zeichen, die JSON nicht maskiert, samt Trennzeichen 12800 Zeichen (§9.2). Alles Übrige im Ergebnis ist kürzer als 2000 Zeichen. Zusammen bleibt das unter den 1048576 Zeichen der Spalte. Dafür schreibt das Plug-in Einstellungszeile und Ergebnis in derselben JSON-Schreibweise: dieselbe Maskierung, kein Leerraum zwischen den Zeichen.
- Benachrichtigungstexte, App-Id und Missbrauchsgrenzen gehen nur an die Verwaltung.
- Vorlagen, Bild-Hosts und Grenzen gehen an jeden Rolleninhaber, gleich welche Rechte er an der Host-Tabelle hat. Vorlagen dürfen deshalb nichts Vertrauliches enthalten.

#### 6.8.2 `field.read` – Feld lesen

Das Control holt die formatierte Fassung zum Klartext, den es in der gebundenen Spalte sieht.

<!-- contract:request field.read -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | ja | Host-Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Ausgabespalte | `ayonto_markdown` | – | Markdown der gültigen Fassung. Leer, wenn `state` weder `current` noch `stale` ist und wenn `withheld` wahr ist. |
| Ergebnis | `state` | – | `current`: Die gültige Fassung passt zum Klartext, den der Abrufende sieht. `stale`: Es gibt eine Fassung, sie passt aber nicht; der Klartext wurde außerhalb geändert. `plain` (ab M2): Es gibt eine Fassung ohne Formatierung, die Personen nennt; geliefert wird ihr Verzeichnis, kein Markdown (§6.14). `none`: Es gibt keine Fassung, die Fassung ist leer und passt nicht, sie hat keine Formatierung und nennt niemanden, oder sie ist seit mehr als sieben Tagen veraltet und wird deshalb nicht mehr geliefert (§8.1). `oversize`: Der Klartext ist länger als die Längengrenze; dann steht im Ergebnis nur `state`. Welcher Zustand gilt, wenn mehrere zutreffen, steht unter „Beim Abruf“. Einen Wert, den es nicht kennt, behandelt das Control wie `none`. |
| Ergebnis | `version` | – | Nummer des Feldzustands. Ohne Feldzustand `0`. Auf ihr beruht der nächste Entwurf. |
| Ergebnis | `rulesVersion` | – | Regelversion des Klartext-Kerns, mit der die Fassung geschrieben wurde. Steht nur im Ergebnis, wenn auch das Markdown geliefert wird, und bei `plain`. |
| Ergebnis | `storedHash` | – | Hash des Klartexts, den der Abrufende jetzt in der Host-Spalte sieht. |
| Ergebnis | `actorUserId` | – | Wer die Fassung geschrieben hat. Bei `plain` und bei `none` fehlt das Feld: Auch wenn es einen Feldzustand gibt, nennt das Ergebnis niemanden, denn geliefert wird keine Fassung. |
| Ergebnis | `modifiedOn` | – | Zeitpunkt der letzten Übernahme. |
| Ergebnis | `directory` | – | Erwähnungsverzeichnis der Fassung. |
| Ergebnis | `withheld` | – | `true`, wenn bei `stale` Markdown und Verzeichnis zurückgehalten werden, weil der Abrufende nicht schreiben darf. Dann stehen im Ergebnis nur `state`, `storedHash` und `withheld`. |
| Ergebnis | `draftSequence` | – | Folgenummer des eigenen, nicht abgelaufenen Entwurfs zu diesem Feld. Ohne Entwurf `0`. |

**Prüfreihenfolge.** Der erste nicht erfüllte Schritt bestimmt den Code.

<!-- contract:order field.read -->
| Nr. | Gilt | Prüfung | Ablehnung |
|---|---|---|---|
| 1 | immer | `E` Spalte eingebunden | `COLUMN_NOT_ENABLED` |
| 2 | immer | `U` Spalte unterstützt | `COLUMN_NOT_SUPPORTED` |
| 3 | immer | `L` Datensatz lesen | `HOST_NOT_READABLE` |

**Pflichtfelder.** Ein Ergebnis mit `done` enthält je Fall genau diese Felder. Den Fall erkennt das Control an den Feldern der ersten Spalte.

<!-- contract:cases field.read -->
| Fall | Felder in `ayonto_result` | Ausgabespalten |
|---|---|---|
| `state` = `current` | `state`, `version`, `rulesVersion`, `storedHash`, `actorUserId`, `modifiedOn`, `directory`, `withheld`, `draftSequence` | `ayonto_markdown` |
| `state` = `stale`, `withheld` = `false` | `state`, `version`, `rulesVersion`, `storedHash`, `actorUserId`, `modifiedOn`, `directory`, `withheld`, `draftSequence` | `ayonto_markdown` |
| `state` = `stale`, `withheld` = `true` | `state`, `storedHash`, `withheld` | – |
| `state` = `plain` | `state`, `version`, `rulesVersion`, `storedHash`, `modifiedOn`, `directory`, `draftSequence` | – |
| `state` = `none` | `state`, `version`, `storedHash`, `draftSequence` | – |
| `state` = `oversize` | `state` | – |

<!-- contract:rejections field.read -->
Ablehnungen: `COLUMN_NOT_ENABLED`, `COLUMN_NOT_SUPPORTED`, `HOST_NOT_READABLE`.

<!-- contract:on create field.read -->
**Beim Anlegen:**
- Fragt `U` ohne Zwischenspeicher (§6.5). Ist `U` nicht erfüllt, lehnt es mit `COLUMN_NOT_SUPPORTED` ab und ändert nichts.
- Holt eine ausstehende Übernahme nach (§6.9).
- Führt Buch über veraltete Fassungen: Passt ein Feldzustand mit Markdown nicht zum Klartext, trägt das Plug-in den Zeitpunkt in `ayonto_stalesince` ein, wenn dort noch keiner steht. Passt er wieder, leert es die Spalte. Ein Feldzustand ohne Markdown ist nie veraltet; `ayonto_stalesince` bleibt bei ihm leer.
- Ist der Klartext länger als die Längengrenze, holt es nichts nach. Einen Feldzustand mit Markdown behandelt es dann wie eine veraltete Fassung, auch wenn er passt: Es trägt `ayonto_stalesince` ein, wenn dort noch nichts steht.
- Speichert kein Ergebnis: `ayonto_result` bleibt leer (§6.3).

<!-- contract:on retrieve field.read -->
**Beim Abruf:**
- Prüft den Abrufenden in derselben Reihenfolge neu und liest den Klartext mit seiner Identität. `U` fragt es auch hier ohne Zwischenspeicher (§6.5).
- Liefert das Markdown bei `current`. Bei `stale` liefert es Markdown und Verzeichnis nur, wenn der Abrufende auch `S` erfüllt. Das alte Markdown kann Text enthalten, der inzwischen aus dem Feld entfernt wurde; wer nur lesen darf, hat darauf kein Recht.
- Bei `oversize` liefert es weder Markdown noch Verzeichnis.
- Bei `plain` liefert es das Verzeichnis, wenn der Hash passt, jedem, der lesen darf: Die Namen stehen im Text, den er sieht. Passt der Hash nicht, liefert es das Verzeichnis nur, wenn der Abrufende auch `S` erfüllt; sonst ist der Zustand `none`. Es kann Personen nennen, die inzwischen aus dem Feld entfernt wurden.
- Eine Fassung, die seit mehr als sieben Tagen veraltet ist, liefert es niemandem mehr, auch wenn das Aufräumen sie noch nicht geleert hat. `state` ist dann `none`; `version` nennt weiter die Nummer des Feldzustands.
- Schreibt nichts.

**Welcher Zustand gilt.** Die erste Zeile, die zutrifft, entscheidet:

<!-- contract:fieldstaterank -->
| Nr. | Trifft zu, wenn | Name | Zustand |
|---|---|---|---|
| 1 | Der Klartext ist länger als die Längengrenze. | `plainTooLong` | `oversize` |
| 2 | Es gibt keinen echten Feldzustand. | `noFieldState` | `none` |
| 3 | Der Feldzustand hat kein Markdown und passt, sein Verzeichnis nennt jemanden, und der Klartext ist nicht leer. | `unformattedFits` | `plain` |
| 4 | Der Feldzustand hat kein Markdown und passt, sein Verzeichnis ist leer, und der Klartext ist nicht leer. | `unformattedWithoutPeople` | `none` |
| 5 | Der Hash des Feldzustands passt zum Klartext, den der Abrufende sieht. Das gilt auch für einen leeren Feldzustand bei leerem Klartext. | `matches` | `current` |
| 6 | Der Feldzustand hat kein Markdown und passt nicht, sein Verzeichnis nennt jemanden, der Klartext ist nicht leer, und der Abrufende erfüllt `S`. | `unformattedForWriter` | `plain` |
| 7 | Der Feldzustand hat kein Markdown und passt nicht. | `emptyFieldState` | `none` |
| 8 | `ayonto_stalesince` ist älter als 7 Tage. | `staleTooLong` | `none` |
| 9 | Sonst: Der Feldzustand hat Markdown und passt nicht. | `otherwise` | `stale` |

- Die Zeilen 3, 4 und 6 gelten ab M2. Ein Plug-in von M1 kennt nur die übrigen, in derselben Reihenfolge.
- Zeilen 3 und 4: Eine Fassung ohne Formatierung zu einem Text, der nicht leer ist, ist nie `current`. Ein Control von 2.0 zeigte sonst ein leeres Feld an, denn es läse das fehlende Markdown als leeren Text. `plain` kennt es nicht und behandelt es wie `none`: Es zeigt den Klartext.
- Zeile 6: Ohne Schreibrecht gilt Zeile 7, also `none`.
- Zeile 7: Ein Feldzustand ohne Markdown ist nie veraltet. Er entsteht, wenn der Klartext geleert wurde (§6.9), das Aufräumen die Fassung geleert hat (§8.1) oder ein Entwurf ohne Formatierung übernommen wurde (§6.14). `version` nennt dann seine Nummer, und der nächste Entwurf beruht auf ihr.
- Beim Anlegen gilt dieselbe Reihenfolge, nach der nachgeholten Übernahme (§6.9). In Zeile 1 holt das Plug-in nichts nach und trägt `ayonto_stalesince` ein, wenn der Feldzustand Markdown hat und dort noch nichts steht. In Zeile 5 leert es `ayonto_stalesince`. In Zeile 9 trägt es `ayonto_stalesince` ein, wenn dort noch nichts steht. In allen anderen Zeilen ändert es nichts.

**Für das Control:**
- Wer bei `stale` das Markdown erhält, überträgt die Änderungen von außen per Textvergleich hinein (Konzept §2). Wann das Control das Ergebnis von sich aus ablegt, steht unter „Ablegen beim Laden“.
- Das Control zeigt das Markdown erst formatiert an, wenn der daraus erzeugte Klartext denselben Hash hat wie der Wert der gebundenen Spalte (§11).
- Bei `oversize` bearbeitet das Control das Feld als Klartext und sendet weder `draft.save` noch `draft.commit`. Es liest deshalb auch nicht erneut. Kürzt der Nutzer den Text unter die Längengrenze, geht es weiter wie beim Zustand `none`. Weil das Ergebnis bei `oversize` nur `state` trägt, nennt der erste Entwurf danach keine Basisversion, und das Control zählt die Folgenummer ab 1; eine höhere gespeicherte meldet `DRAFT_OUTDATED` (siehe `draft.save`). Dasselbe gilt, wenn der Klartext innerhalb der Grenze liegt, sein Markdown aber länger wäre (§11).
- Weicht `rulesVersion` von der Regelversion des Controls ab, erzeugt es den Klartext aus dem Markdown neu, statt das Markdown an den Klartext anzugleichen.

**Ablegen beim Laden.** Das übertragene Ergebnis legt das Control beim Laden von sich aus mit `draft.save` und `draft.commit` ab, genau dann, wenn alle sieben Bedingungen gelten:

1. `field.read` meldet `stale` und hat das Markdown geliefert: `withheld` ist falsch (`staleWithMarkdown`).
2. Der Kern meldet für das Übertragen `carried` oder `partly` (`carriedOrPartly`).
3. Die Spalte muss nicht zurückgeschrieben werden: Ihr Wert ist kanonisch, `columnNeedsRewrite` des Klartext-Kerns sagt nein (§11). Über Bedingung 4 hinaus prüft das genau einen Fall: ein halbes Surrogatpaar in der Spalte, das der Hash wie U+FFFD rechnet (`columnNeedsNoRewrite`).
4. Drei Werte sind derselbe Hash (§11): `storedHash` aus dem Ergebnis, der Hash der Spalte, wie das Control sie sieht, und der Hash des Klartexts des übertragenen Markdowns. Über Bedingung 3 hinaus prüft das zweierlei: Der gespeicherte Wert ist der, den das Formular zeigt, und der Klartext des übertragenen Markdowns ist der der Spalte. Weicht der Wert im Formular schon beim Laden vom gespeicherten ab, legt das Control nicht ab (`hashesAgree`).
5. Das Feld ist beschreibbar (`fieldWritable`).
6. `settings.read` ist beantwortet, und `enabled` ist wahr (`settingsEnabled`).
7. `draftSequence` aus dem `field.read` dieses Ladens ist `0`: Der Benutzer hat für das Feld keinen eigenen, nicht abgelaufenen Entwurf (`noLivingOwnDraft`).

<!-- contract:client storeonload -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `requests` | `draft.save`, `draft.commit` | Mit diesen beiden Anfragen legt das Control ab, in dieser Reihenfolge. |
| `when` | `staleWithMarkdown`, `carriedOrPartly`, `columnNeedsNoRewrite`, `hashesAgree`, `fieldWritable`, `settingsEnabled`, `noLivingOwnDraft` | Alle sieben Bedingungen gelten (siehe oben). |
| `hashes` | `storedHash`, `columnAsSeen`, `plainTextOfResult` | Bei `hashesAgree` sind diese drei derselbe Hash: `storedHash` aus dem Ergebnis, der Hash der Spalte, wie das Control sie sieht, und der Hash des Klartexts des übertragenen Markdowns. |
| `ownDraft.field` | `draftSequence` | Bei `noLivingOwnDraft` entscheidet dieses Feld aus dem Ergebnis des `field.read` dieses Ladens. |
| `ownDraft.is` | `0` | Mit diesem Wert gilt die Bedingung: Der Benutzer hat für das Feld keinen eigenen, nicht abgelaufenen Entwurf. |
| `coreOutcomes.stored` | `carried`, `partly` | Nur bei diesen Meldungen des Kerns legt das Control von sich aus ab. |
| `coreOutcomes.neverWithoutUserChange` | `replaced`, `unchanged` | Bei diesen Meldungen nie, bevor der Benutzer etwas geändert hat. |
| `atMost` | `oneAttemptPerFormLoadAndField` | Höchstens ein Versuch je Laden des Formulars und Feld. |
| `commitFollows.after` | `draft.save` | `draft.commit` folgt nur auf diese Anfrage des Ladens, und nur, wenn sie beantwortet ist. |
| `commitFollows.resultField` | `matchesStored` | Dieses Feld ihres Ergebnisses entscheidet. |
| `commitFollows.is` | `true` | Nur mit diesem Wert folgt `draft.commit`: Der Hash passt zum gespeicherten Klartext. Sonst entfällt es, und die Fassung bleibt veraltet. |
| `attempt.eachRequest` | `1` | Ein Versuch ist ein `draft.save` und ein `draft.commit`: jede der beiden Anfragen so oft. |
| `attempt.repeatedBy` | `retryAfter` | Dazu je Anfrage die eine Wiederholung derselben Anfrage mit derselben `requestId` (§6.1), sonst nichts. |
| `notApplied` | `resendOnce`, `onceMore` | Beides gilt beim Ablegen beim Laden nicht: kein erneutes Senden mit höherer Folgenummer (`resendOnce`) und keine zweite Anfrage nach dem erneuten Lesen (`onceMore`). |
| `instead` | `givesUpThisState` | Nach `DRAFT_OUTDATED` gibt das Control diesen Stand stattdessen auf. |
| `stillApplied` | `retryAfter`, `rereadOnce`, `afterReread` | Unverändert gelten: die eine Wiederholung derselben Anfrage (`retryAfter`), das eine erneute Lesen nach einem abgelehnten `draft.commit` und was danach gilt (§6.1). |
| `withoutUserChange.until` | `firstUserChange` | Die Regeln unter `withoutUserChange` gelten bis zur ersten Änderung des Benutzers in diesem Laden. Danach gelten die Hinweise wie sonst. |
| `withoutUserChange.hintsOfUnsavedFormatting` | `none` | Bis dahin zeigt das Control beim Ablegen beim Laden keinen Hinweis, der eine nicht gespeicherte oder nicht übernommene Formatierung meldet. |
| `withoutUserChange.silences` | `afterReread`, `rereadFailed`, `later`, `noDraft`, `keepAndSendWithNextChange`, `keepAndHint` | Das betrifft die Hinweise aus der Tabelle nach dem erneuten Lesen und aus `rereadFailed`, dazu die aus der Reaktion auf `draft.save` und `draft.commit`: diese Klassen, die Reaktion auf ein gescheitertes `draft.save` und die Vorgabe (§6.1). |
| `withoutUserChange.effectOfReactions` | `asAlways` | Die Wirkung der Reaktion gilt weiter; es schweigt nur der Hinweis. |
| `withoutUserChange.statesOfField` | `shownAsAlways` | Zustände des Felds zeigt das Control wie immer: Feld aus, Seite aus, Plug-in nicht aktiv, nur lesbar. |
| `withoutUserChange.readCounts` | `asOnLoad` | Nach dem erneuten Lesen gilt der gelesene Zustand wie bei einem Laden. |
| `withoutUserChange.storesAgain` | `false` | Ein zweites Ablegen gibt es dabei nicht. |
| `otherwise` | `versionStaysStale` | Legt das Control nicht ab, bleibt die Fassung veraltet, bis der Benutzer etwas ändert. |
| `staleLimit` | `staleVersionDays` | Für eine Fassung, die deshalb veraltet bleibt, gilt weiter diese Frist (§9.1). |

- **Kein eigener Entwurf (Bedingung 7).** Ein eigener Entwurf kann aus einem anderen Fenster desselben Benutzers stammen, dessen Formular noch nicht gespeichert ist. Legte das Control hier ab, ersetzte sein `draft.save` diesen Entwurf, und sein `draft.commit` löschte ihn; das andere Fenster erhielte beim Übernehmen `DRAFT_NOT_FOUND`. Wer einen liegengebliebenen eigenen Entwurf hat, legt deshalb bis zu dessen Ablauf beim Laden nicht ab; jeder andere Schreibberechtigte tut es.
- **Nie ohne Änderung des Benutzers** legt das Control ab, wenn der Kern `replaced` meldet, gleich aus welchem Grund, oder `unchanged`. Was der Benutzer nicht ausgelöst hat, darf Formatierung erhalten, aber nie ersetzen. Ein solches Ergebnis hält und zeigt das Control mit einem Hinweis; abgelegt wird es mit der nächsten Änderung des Benutzers. Die Fassung bleibt bis dahin veraltet, und für sie gilt weiter die Frist von sieben Tagen (`staleVersionDays`, §8.1): Danach liefert `field.read` sie niemandem mehr.
- **Höchstens ein Versuch je Laden des Formulars und Feld.** „Laden“ ist das Laden des Formulars. Ein erneutes Lesen im selben Formular legt nur ab, wenn in diesem Laden noch kein Versuch lief. `draft.commit` folgt nur, wenn `draft.save` beantwortet ist und `matchesStored` wahr meldet (`commitFollows`). Ein Versuch ist damit ein `draft.save` und ein `draft.commit`, je mit der einen Wiederholung derselben Anfrage (§6.1, „Wiederholung“; `attempt`). Wird eine der beiden Anfragen abgelehnt oder scheitert sie, gilt die Reaktion aus §6.1 für den Code, aber es gibt keinen neuen Versuch aus eigenem Antrieb. Bleibt danach der eigene Entwurf liegen, legt dieser Benutzer bis zu dessen Ablauf nicht noch einmal von sich aus ab (Bedingung 7); seine nächste Änderung oder das Laden eines anderen Benutzers legt ab. Eine Änderung des Benutzers geht vor und folgt in derselben Reihe: Was vom Ablegen noch nicht gesendet ist, entfällt; ihr `draft.save` folgt auf die Antwort dessen, was schon unterwegs ist, und beruht auf der Version, die danach gilt.
- **Kein Nachschieben.** Beim Ablegen beim Laden gilt `resendOnce` nicht. Nach `DRAFT_OUTDATED`, auf `draft.save` wie auf `draft.commit`, gibt das Control diesen Stand auf, statt mit höherer Folgenummer neu zu senden: Der gespeicherte Entwurf ist dann der neuere eigene einer anderen Sitzung, und ein erneutes Senden überschriebe ihn. Auch eine zweite Anfrage nach dem erneuten Lesen (`onceMore`) gibt es hier nicht, gleich ob das erste `draft.commit` gescheitert oder abgelehnt ist. Hat es nicht gewirkt, liefert das Lesen ohnehin `stale`, nicht `current`, und `notAdopted` trifft nicht zu; träfe die Zeile doch zu, geht es weiter wie nach einer Ablehnung. Unverändert gelten die eine Wiederholung derselben Anfrage mit derselben `requestId` (§6.1), das eine erneute Lesen nach einem abgelehnten oder gescheiterten `draft.commit` und, bis auf die zweite Anfrage, was danach gilt (§6.1, „Nach dem erneuten Lesen“).
- **Kein Hinweis ohne Änderung des Benutzers** (`withoutUserChange`). Solange der Benutzer in diesem Laden nichts geändert hat, zeigt das Control beim Ablegen beim Laden keinen Hinweis, der eine nicht gespeicherte oder nicht übernommene Formatierung meldet: weder nach dem erneuten Lesen (Tabelle in §6.1, `rereadFailed`) noch aus der Reaktion auf `draft.save` oder `draft.commit` (`later`, `noDraft`, `keepAndSendWithNextChange`, die Vorgabe `keepAndHint`). Wer nichts getan hat, bekommt keine Meldung, dass etwas von ihm verloren ging. Die Wirkung der Reaktion gilt weiter, und Zustände des Felds zeigt das Control wie immer: Feld aus, Seite aus, Plug-in nicht aktiv, nur lesbar. Nach dem erneuten Lesen gilt der gelesene Zustand wie bei einem Laden, nur ohne zweites Ablegen: Eine neuere fremde Fassung zeigt das Control einfach; bleibt die Fassung veraltet, hält und zeigt es das abgeglichene Markdown weiter, für den Editor übernommen, aber noch nicht gesichert. Mit der ersten Änderung des Benutzers gelten Tabelle, Reaktionen und Hinweise wie sonst.
- **Speichert ein anderes Fenster desselben Benutzers dazwischen,** nachdem dieses Laden `draftSequence` `0` gelesen hat, geht der Entwurf des anderen Fensters nicht verloren. Vor dem `draft.save` des Ladens: Schritt 8 (`sequenceNewer`) lehnt es ab, weil die Folgenummer 1 nicht größer ist als die gespeicherte. Zwischen `draft.save` und `draft.commit`: Der Entwurf des anderen Fensters ersetzt den des Ladens, bei gleicher Folgenummer nach dem einen erneuten Senden, das dort gilt; Schritt 6 (`sequenceExpected`) lehnt dann das `draft.commit` des Ladens ab. Nach dem `draft.commit`: Es liegt kein Entwurf mehr, der spätere wird gespeichert; übernommen wird er, sobald das Formular gespeichert ist, weil der Feldzustand dann nicht mehr zum Klartext passt (§6.6, Bedingung 3). Ändert das andere Fenster danach nur die Formatierung desselben Klartexts, erhält es `VERSION_CONFLICT` wie bei zwei Bearbeitern (§6.6): Es liest neu, und der Benutzer formatiert einmal erneut. Das ist kein Fehler, sondern der Ausgang von §6.6 (die zuerst gespeicherte Fassung gilt, kein Zusammenführen in M1): Das Ablegen einer anderen Sitzung kann einen Formatierschritt kosten, nie einen Entwurf und nie Text.
- Gelingt beides, sehen wieder alle die formatierte Fassung: Das nächste `field.read` meldet `current`. Die gemeinsamen Szenarien enthalten diese Kette (§6.13, `staleToCurrentChain`).
- Die Meldungen `unchanged`, `carried`, `partly` und `replaced` sind die des Kerns für das Übertragen (`applyOutsideChange`). Was sie bedeuten, legt der Kern fest, nicht dieser Vertrag.

#### 6.8.3 `draft.save` – Entwurf speichern

Das Control legt das Markdown ab: 300 ms nach der letzten Änderung und beim Verlassen des Felds.

<!-- contract:request draft.save -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | eines von beiden | Gespeicherter Datensatz. |
| Eingabe | `ayonto_draftid` | eines von beiden | Neuer, noch nicht gespeicherter Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Eingabe | `ayonto_plainhash` | ja | Hash des Klartexts, den das Control aus diesem Markdown erzeugt und an die Spalte gegeben hat. Ohne Formatierung: Hash des Klartexts, den es an die Spalte gegeben hat. |
| Eingabe | `ayonto_sequence` | ja | Folgenummer dieses Speicherns. Das Control zählt je Feld aufwärts, beginnend mit `draftSequence` + 1 aus `field.read`, bei neuen Datensätzen mit 1. Nach einer Übernahme zählt es weiter und beginnt nicht neu. |
| Eingabe | `ayonto_rulesversion` | ja | Regelversion des Klartext-Kerns, mit der das Control das Markdown geschrieben hat. Derzeit `1` (§11). |
| Eingabe | `ayonto_version` | nein | Basisversion: die Version des Feldzustands, auf der der Entwurf beruht (`version` aus `field.read`). Ist `version` dort `0`, lässt das Control die Spalte weg; `0` lässt sich nicht senden. Weglassen heißt: kein Feldzustand bekannt. |
| Eingabe | `ayonto_markdown` | nein | Das Markdown, höchstens `markdownMaxLength` lang. Fehlt es, hat der Entwurf keine Formatierung: Entweder ist der Text leer, oder die Spalte arbeitet ohne Formatierung (§6.14). Welches von beiden gilt, sagt der Hash; das Plug-in lehnt keines ab. |
| Eingabe | `ayonto_data` | nein | `{"directory": […]}` (§5.3), höchstens `draftDataMaxLength` lang. Fehlt die Spalte, ist das Verzeichnis leer. Ist sie gesetzt, muss sie `directory` nennen und nichts sonst: `{}` ist `PROTOCOL_FIELDS`. |
| Ergebnis | `matchesStored` | – | Ob der Hash zum gespeicherten Klartext passt. Dann kann sofort `draft.commit` folgen. Mit `ayonto_draftid` immer `false`. |
| Ergebnis | `expiresOn` | – | Ablauf des Entwurfs. |
| Ergebnis | `sequence` | – | Die gespeicherte Folgenummer. |

**Prüfreihenfolge.** Der erste nicht erfüllte Schritt bestimmt den Code.

<!-- contract:order draft.save -->
| Nr. | Gilt | Prüfung | Ablehnung |
|---|---|---|---|
| 1 | immer | `E` Spalte eingebunden | `COLUMN_NOT_ENABLED` |
| 2 | immer | `U` Spalte unterstützt | `COLUMN_NOT_SUPPORTED` |
| 3 | mit `ayonto_recordid` | `L` Datensatz lesen | `HOST_NOT_READABLE` |
| 4 | mit `ayonto_recordid` | `S` Datensatz schreiben | `HOST_NOT_WRITABLE` |
| 5 | mit `ayonto_draftid` | `A` Datensatz anlegen | `HOST_CREATE_DENIED` |
| 6 | immer | `lengthAllowed` | `MARKDOWN_TOO_LONG` |
| 7 | immer | `directoryUnambiguous` | `NAME_CONFLICT` |
| 8 | immer | `sequenceNewer` | `DRAFT_OUTDATED` |
| 9 | mit `ayonto_draftid` | `draftsWithinLimit` | `LIMIT_DRAFTS` |
| 10 | immer | `dailyBytesWithinLimit` | `LIMIT_DAILY_BYTES` |

<!-- contract:rejections draft.save -->
Ablehnungen: `COLUMN_NOT_ENABLED`, `COLUMN_NOT_SUPPORTED`, `HOST_NOT_READABLE`, `HOST_NOT_WRITABLE`, `HOST_CREATE_DENIED`, `MARKDOWN_TOO_LONG`, `NAME_CONFLICT`, `DRAFT_OUTDATED`, `LIMIT_DRAFTS`, `LIMIT_DAILY_BYTES`.

<!-- contract:on create draft.save -->
**Beim Anlegen:**
- Legt den Entwurf des Aufrufers an oder ersetzt ihn vollständig. Es gibt einen Entwurf je Datensatz, Spalte und Bearbeiter.
- **Übernimmt vorher den Entwurf, den es ersetzt, wenn der zum gespeicherten Text gehört und der neue nicht.** Das gilt nur mit `ayonto_recordid`. Passt der Hash des neuen Entwurfs nicht zum Klartext in der Host-Spalte, wendet es die Übernahmeregel (§6.6) auf den lebenden Entwurf an, der unter dem Schlüssel liegt, samt Vorbedingung. Erfüllt er sie, wird er zur neuen Fassung, und der neue Entwurf überschreibt ihn. Sonst ersetzt es ihn nur.
  - Warum: Das Formular hat gespeichert, und der Benutzer tippt weiter, bevor `draft.commit` hinausging. Ohne diese Übernahme verlöre der gespeicherte Text seine Formatierung, wenn der Benutzer danach schließt, ohne noch einmal zu speichern.
  - Passt auch der neue, übernimmt es nichts: Dann folgt `draft.commit` und nimmt den neueren.
  - Es übernimmt erst, wenn alle Schritte der Prüfreihenfolge bestanden sind. Eine abgelehnte Anfrage übernimmt nichts.
  - Den Feldzustand liest es nur, wenn der Hash des neuen Entwurfs nicht passt, der des alten passt und der Klartext nicht länger ist als die Längengrenze. Beim gewöhnlichen Tippen kommt kein Aufruf dazu.
  - Der neue Entwurf behält die Basisversion, die die Anfrage nennt. Das Ergebnis nennt die Übernahme nicht.
- Ein toter Entwurf unter demselben Schlüssel gilt als nicht vorhanden und wird überschrieben.
- Trägt die Plug-in-Zeit (§6.13) in `ayonto_savedon` ein und setzt den Ablauf auf jetzt + 24 h.
- `U` fragt es mit Zwischenspeicher (§6.5). Bevor es den ersetzten Entwurf übernimmt, fragt es noch einmal ohne; ist `U` dann nicht erfüllt, übernimmt es nichts.
- Trägt die Größe in `ayonto_size` ein und zählt, was der Entwurf zusätzlich belegt, in der Verbrauchszeile des Aufrufers. Wächst nichts, fasst es die Verbrauchszeile nicht an. Eine Übernahme zählt nicht zur Tagesmenge, auch hier nicht.
- Reihenfolge der Schreibzugriffe (§6.10): erst die Verbrauchszeile (§9.3), dann der Feldzustand, wenn übernommen wird, zuletzt der Entwurf.
- Wegen der Länge des Klartexts in der Host-Spalte lehnt es nicht ab: Der neue Entwurf kann zu einem Text gehören, den das Formular erst noch speichert. Diese Länge prüft die Übernahme.
- Bei `DRAFT_OUTDATED` bleibt der gespeicherte Entwurf, wie er ist. `ayonto_result` nennt dann die gespeicherte Folgenummer: `{"sequence": 7}`.
- Entwürfe anderer Bearbeiter bleiben unberührt.

**Für das Control:**
- Erhält das Control `DRAFT_OUTDATED` für seinen jüngsten Stand, hat eine andere Sitzung desselben Benutzers gespeichert. Es sendet seinen Stand einmal erneut, mit der gemeldeten Folgenummer + 1. Wird auch das abgelehnt, gibt es diesen Stand auf und versucht es mit der nächsten Änderung wieder. Beim Ablegen beim Laden (siehe `field.read`) sendet es nach `DRAFT_OUTDATED` nicht erneut und gibt den Stand sofort auf.
- Nach `MARKDOWN_TOO_LONG` bearbeitet das Control das Feld als Klartext (§11). Nach `LIMIT_DAILY_BYTES`, `LIMIT_DRAFTS` und `LIMIT_REQUESTS` behält es seinen Stand, zeigt einen Hinweis und sendet frühestens nach 60 s und nur mit einer neuen Änderung erneut (§6.1); der Klartext bleibt bearbeitbar.
- **Ein Entwurf wird nie zurückgegeben.** Keine Anfrageart liefert das Markdown eines Entwurfs. Das ist gewollt: Ein Entwurf gehört zu einem Klartext, den bis zum Speichern nur das Formular kennt. Ohne gespeicherten Klartext ist er wertlos, und mit gespeichertem Klartext wird er übernommen (§6.9). `draftSequence` aus `field.read` zeigt nur, dass es einen gibt, damit das Control weiterzählen kann. Wer das Formular schließt, ohne zu speichern, verliert die Formatierung seit dem letzten Speichern.
- **Vom Übernehmen des ersetzten Entwurfs muss das Control nichts wissen.** Speichert das Formular den neuen Text, passt der Feldzustand nicht mehr zum Klartext, und `draft.commit` gelingt mit der alten Basisversion. Kehrt der Benutzer zum gespeicherten Text zurück, endet `draft.commit` mit `VERSION_CONFLICT`. Das erneute Lesen liefert dann das Markdown, das die Sitzung selbst gesendet hat: Es gilt `ownAdopted` oder `ownEarlierAdopted` (§6.1). Stammt der ersetzte Entwurf aus einem anderen Fenster desselben Benutzers, gilt `foreignVersion`, als hätte jenes Fenster selbst übernommen.
- Scheitert das Speichern des Formulars, bleibt der Entwurf liegen und ist nach 24 h tot. Übernommen wird er nicht: Er passt nicht zum gespeicherten Klartext.

#### 6.8.4 `draft.commit` – Übernehmen

Der Entwurf des Aufrufers wird zur gültigen Fassung. Das Control ruft es auf, sobald es das erfolgreiche Speichern sieht, und bei reinen Formatierungsänderungen sofort.

<!-- contract:request draft.commit -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | ja | Host-Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Eingabe | `ayonto_version` | nein | Basisversion: dieselbe Angabe wie beim letzten `draft.save`. Fehlt sie, heißt das: kein Feldzustand bekannt. Weicht sie von der des Entwurfs ab, gilt `VERSION_CONFLICT` (Schritt 7). |
| Eingabe | `ayonto_sequence` | nein | Folgenummer des `draft.save`, das übernommen werden soll. Ist sie gesetzt und weicht von der gespeicherten ab, gilt `DRAFT_OUTDATED` (Schritt 6). Fehlt sie, wird der gespeicherte Entwurf übernommen, gleich aus welchem Speichern er stammt. Das Control sendet sie immer. |
| Ergebnis | `version` | – | Nummer der neuen Fassung. |

**Prüfreihenfolge.** Der erste nicht erfüllte Schritt bestimmt den Code.

<!-- contract:order draft.commit -->
| Nr. | Gilt | Prüfung | Ablehnung |
|---|---|---|---|
| 1 | immer | `E` Spalte eingebunden | `COLUMN_NOT_ENABLED` |
| 2 | immer | `U` Spalte unterstützt | `COLUMN_NOT_SUPPORTED` |
| 3 | immer | `L` Datensatz lesen | `HOST_NOT_READABLE` |
| 4 | immer | `plainLengthAllowed` | `MARKDOWN_TOO_LONG` |
| 5 | immer | `draftExists` | `DRAFT_NOT_FOUND` |
| 6 | immer | `sequenceExpected` | `DRAFT_OUTDATED` |
| 7 | immer | `baseVersionSame` | `VERSION_CONFLICT` |
| 8 | immer | `hashMatches` | `HASH_MISMATCH` |
| 9 | immer | `adoptionRight` | `COMMIT_DENIED` |
| 10 | immer | `versionCurrent` | `VERSION_CONFLICT` |

<!-- contract:rejections draft.commit -->
Ablehnungen: `COLUMN_NOT_ENABLED`, `COLUMN_NOT_SUPPORTED`, `HOST_NOT_READABLE`, `MARKDOWN_TOO_LONG`, `DRAFT_NOT_FOUND`, `DRAFT_OUTDATED`, `VERSION_CONFLICT`, `HASH_MISMATCH`, `COMMIT_DENIED`.

<!-- contract:on create draft.commit -->
**Beim Anlegen:**
- Fragt `U` ohne Zwischenspeicher (§6.5).
- Die Schritte 6 und 7 prüfen die Anfrage, nicht den Text: Meint sie den Entwurf, der gespeichert ist – dasselbe Speichern, dieselbe Basisversion? Sie gelten immer, auch wenn der Feldzustand nicht zum Klartext passt.
- Danach wendet es die Übernahmeregel (§6.6) auf den Entwurf des Aufrufers an. Schritt 4 ist ihre Vorbedingung, die Schritte 8 bis 10 sind ihre drei Bedingungen.
- Übernimmt: neuer Feldzustand mit Version + 1, der Entwurf wird gelöscht – in dieser Reihenfolge (§6.10).
- Bei `DRAFT_OUTDATED` nennt `ayonto_result` die gespeicherte Folgenummer, wie bei `draft.save`.

**Für das Control:**
- Nach `DRAFT_OUTDATED` hat eine andere Sitzung desselben Benutzers später gespeichert. Das Control sendet seinen Stand einmal erneut mit `draft.save` (gemeldete Folgenummer + 1) und danach `draft.commit`. Wird das wieder abgelehnt, gibt es diesen Stand auf und versucht es mit der nächsten Änderung wieder. Beim Ablegen beim Laden (siehe `field.read`) sendet es nach `DRAFT_OUTDATED` nicht erneut und gibt den Stand sofort auf.
- `MARKDOWN_TOO_LONG` heißt hier: Der gespeicherte Klartext ist länger als die Längengrenze. Das Control bearbeitet das Feld als Klartext.
- Nach `DRAFT_NOT_FOUND`, `HASH_MISMATCH`, `VERSION_CONFLICT` und `COMMIT_DENIED` wiederholt das Control nicht und liest einmal mit `field.read` neu. Was danach gilt, steht in §6.1 unter „Nach dem erneuten Lesen“. `DRAFT_NOT_FOUND` heißt oft nur: Ein Lesen hat den Entwurf schon übernommen (§6.9).

#### 6.8.5 `draft.bind` – Entwurf binden

Nach dem ersten Speichern eines neuen Datensatzes hängt das Control Entwurf und Bilder von der `draftId` an den Datensatz.

<!-- contract:request draft.bind -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | ja | Host-Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Eingabe | `ayonto_draftid` | ja | Die `draftId`, unter der Entwurf und Bilder bisher liefen. |
| Ergebnis | `bound` | – | Immer `true`. |
| Ergebnis | `committed` | – | Ob der Entwurf dabei übernommen wurde. |
| Ergebnis | `version` | – | Nummer der Fassung, wenn übernommen. Sonst `0`. |
| Ergebnis | `images` | – | Zahl der umgehängten Bilder. Bis M3 immer `0`. |

**Prüfreihenfolge.** Der erste nicht erfüllte Schritt bestimmt den Code.

<!-- contract:order draft.bind -->
| Nr. | Gilt | Prüfung | Ablehnung |
|---|---|---|---|
| 1 | immer | `E` Spalte eingebunden | `COLUMN_NOT_ENABLED` |
| 2 | immer | `U` Spalte unterstützt | `COLUMN_NOT_SUPPORTED` |
| 3 | immer | `L` Datensatz lesen | `HOST_NOT_READABLE` |
| 4 | immer | `draftExists` | `DRAFT_NOT_FOUND` |
| 5 | immer | `adoptionRight` | `BIND_DENIED` |

<!-- contract:rejections draft.bind -->
Ablehnungen: `COLUMN_NOT_ENABLED`, `COLUMN_NOT_SUPPORTED`, `HOST_NOT_READABLE`, `DRAFT_NOT_FOUND`, `BIND_DENIED`.

<!-- contract:on create draft.bind -->
**Beim Anlegen:**
- Schritt 5 ist Bedingung 2 der Übernahmeregel (§6.6), geprüft für den Aufrufer und seinen Entwurf mit dieser `draftId`.
- Fragt `U` ohne Zwischenspeicher (§6.5).
- Der Entwurf wird zum Entwurf des Datensatzes: `ayonto_recordid` statt `ayonto_draftid`, neuer Schlüssel. Alles andere bleibt, wie es ist: Markdown, Hash, Verzeichnis, Regelversion, Folgenummer, Basisversion, Größe, `ayonto_savedon` und Ablauf. Binden ist kein Speichern und zählt nicht zur Tagesmenge.
- Ein dort vorhandener Entwurf des Aufrufers wird gelöscht, gleich welche Folgenummer er hat.
- Gelten auch die Vorbedingung und die Bedingungen 1 und 3 der Regel, wird er sofort übernommen (`committed` = `true`). Sonst bleibt er als Entwurf des Datensatzes liegen und läuft ab, wenn ihn keine spätere Übernahme trifft.
- Ab M3 gehören auch die Bilder des Aufrufers mit dieser `draftId` zum Datensatz, soweit `images.maxPerField` es zulässt. Die übrigen bleiben zurück und laufen ab.
- Reihenfolge der Schreibzugriffe (§6.10): erst der Feldzustand, wenn übernommen wird, dann die Entwürfe – der des Datensatzes (`d|…`) vor dem mit `draftId` (`dn|…`).

**Für das Control:**
- Nach `BIND_DENIED` und `DRAFT_NOT_FOUND` wiederholt das Control nicht und liest einmal mit `field.read` neu. Was danach gilt, steht in §6.1 unter „Nach dem erneuten Lesen“.

#### 6.8.6 `mention.register` – Erwähnung anmelden

Das Control meldet eine Person an, die der Benutzer in dieser Sitzung ausgewählt hat. Wann es das tut, steht in §10.5, was eine Episode ist, in §10.

**Ab M2.** Bis dahin antwortet das Plug-in mit `NOT_AVAILABLE`; alles Weitere gilt ab dann.

<!-- contract:request mention.register -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | ja | Host-Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Eingabe | `ayonto_recipientuserid` | ja | Erwähnte Person. |
| Ergebnis | `eventId` | – | Id der Episode. |
| Ergebnis | `episode` | – | Nummer der Episode. |
| Ergebnis | `outcome` | – | `created`: Die Erwähnung wurde angelegt, und ihre Zustellung ist angefordert. Das gilt auch, wenn kein Kanal eingeschaltet ist. `duplicate`: Für die Person gibt es in diesem Feld schon eine offene Episode, die nicht vorbei ist (§10.1); es wird nichts erneut zugestellt. |

**Prüfreihenfolge.** Der erste nicht erfüllte Schritt bestimmt den Code.

<!-- contract:order mention.register -->
| Nr. | Gilt | Prüfung | Ablehnung |
|---|---|---|---|
| 1 | immer | `available` | `NOT_AVAILABLE` |
| 2 | immer | `E` Spalte eingebunden | `COLUMN_NOT_ENABLED` |
| 3 | immer | `U` Spalte unterstützt | `COLUMN_NOT_SUPPORTED` |
| 4 | immer | `L` Datensatz lesen | `HOST_NOT_READABLE` |
| 5 | immer | `S` Datensatz schreiben | `HOST_NOT_WRITABLE` |
| 6 | immer | `mentionsEnabled` | `MENTIONS_DISABLED` |
| 7 | immer | `recipientValid` | `RECIPIENT_INVALID` |
| 8 | immer | `cooldownOver` | `LIMIT_COOLDOWN` |
| 9 | immer | `recipientsWithinLimit` | `LIMIT_RECIPIENTS_FIELD` |
| 10 | immer | `initiatorWithinLimit` | `LIMIT_INITIATOR_HOUR` |

<!-- contract:rejections mention.register -->
Ablehnungen: `NOT_AVAILABLE`, `COLUMN_NOT_ENABLED`, `COLUMN_NOT_SUPPORTED`, `HOST_NOT_READABLE`, `HOST_NOT_WRITABLE`, `MENTIONS_DISABLED`, `RECIPIENT_INVALID`, `LIMIT_COOLDOWN`, `LIMIT_RECIPIENTS_FIELD`, `LIMIT_INITIATOR_HOUR`.

<!-- contract:on create mention.register -->
**Beim Anlegen:**
- **Zwischen Schritt 7 und 8 sucht es die letzte Episode der Person** in diesem Feld (Suche `lastEpisodeOfRecipient`). Ist sie offen, liest es den Feldzustand und prüft, ob sie trotzdem vorbei ist (§10.1). Ist sie es nicht, endet die Anfrage mit `done`, `outcome` = `duplicate` und deren `eventId` und Nummer. Es schreibt nichts und prüft keine Grenze: Wer schon angemeldet ist, verbraucht nichts.
- **Was bei Schritt 7 offen bleibt, zählt gegen die Anmeldung.** Darf der Aufrufer Benutzer nicht lesen (Privileg `prvReadUser`), endet die Anfrage mit `RECIPIENT_INVALID`. Das Plug-in fragt danach, bevor es die Person sucht: Ohne das Privileg scheiterte die Suche und mit ihr die ganze Anfrage. Auch wenn sich `isdisabled` oder `accessmode` der Person nicht feststellen lässt, endet sie mit `RECIPIENT_INVALID`.
- Schritt 10 ist der letzte, weil nur er schreibt: Er sperrt die Verbrauchszeile des Aufrufers (§9.3). Eine Anfrage, die vorher scheitert, fasst sie nicht an.
- Danach schreibt es in dieser Reihenfolge: die Verbrauchszeile mit der neuen Zahl, dann die Erwähnungszeile mit einem Create und einem Update. Das Create trägt alles außer `ayonto_deliveryrequestedon`; das Update setzt nur diese Spalte, auf die Plug-in-Zeit. Es löst die Zustellung aus (§10.2). Ein Create löst sie nicht aus. War die letzte Episode offen, aber vorbei, beendet es auch deren Zeile, in der Ordnung der Schlüssel (§10.1).
- **Eine echte Zeile unter dem Schlüssel der neuen Episode überschreibt es nie.** Eine andere Anfrage hat sie angelegt, seit diese hier die letzte Episode gesucht hat. Die Anfrage endet mit `CONCURRENT_UPDATE`, alles ist zurückgerollt, auch die Verbrauchszeile, und das Control wiederholt einmal.
- `ayonto_deliveryrequestedon` ist immer gesetzt, auch ohne eingeschalteten Kanal: An der Spalte misst die Sperrfrist.
- `ayonto_expireson` bleibt leer.
- Verlangt einen gespeicherten Datensatz, aber keine gespeicherte Fassung des Texts: Auch ein später verworfenes Formular kann benachrichtigen (Konzept §6).
- Ob der Name der Person im Text steht, prüft es nicht. Das ist Sache des Controls (§10.5).

#### 6.8.7 `mention.list` – Erwähnungen des Felds lesen

Liefert, wer in einem Feld gerade erwähnt ist.

**Ab M3.** Bis dahin antwortet das Plug-in mit `NOT_AVAILABLE`; alles Weitere gilt ab dann. Das Control von M2 braucht die Anfrage nicht: Es meldet nur an, wen der Benutzer in dieser Sitzung ausgewählt hat, und das Plug-in erkennt eine offene Episode selbst (`duplicate`).

<!-- contract:request mention.list -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | ja | Host-Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Ergebnis | `mentions` | – | Offene Episoden des Felds. Jeder Eintrag nennt nur `recipientUserId`: Wer den Datensatz lesen kann, soll nicht erfahren, wer wen erwähnt hat und was zugestellt wurde. |
| Ergebnis | `truncated` | – | `true`, wenn es mehr als 200 gibt. |

**Prüfreihenfolge.** Der erste nicht erfüllte Schritt bestimmt den Code.

<!-- contract:order mention.list -->
| Nr. | Gilt | Prüfung | Ablehnung |
|---|---|---|---|
| 1 | immer | `available` | `NOT_AVAILABLE` |
| 2 | immer | `E` Spalte eingebunden | `COLUMN_NOT_ENABLED` |
| 3 | immer | `U` Spalte unterstützt | `COLUMN_NOT_SUPPORTED` |
| 4 | immer | `L` Datensatz lesen | `HOST_NOT_READABLE` |

<!-- contract:rejections mention.list -->
Ablehnungen: `NOT_AVAILABLE`, `COLUMN_NOT_ENABLED`, `COLUMN_NOT_SUPPORTED`, `HOST_NOT_READABLE`.

<!-- contract:on create mention.list -->
**Beim Anlegen:**
- Schreibt nur die Anfragezeile.

<!-- contract:on retrieve mention.list -->
**Beim Abruf:**
- Prüft den Abrufenden neu und liest die offenen Episoden des Felds.

#### 6.8.8 `image.upload` – Bild hochladen

**Nicht verwendet:** Bilder liegen in `msdyn_richtextfile` (§5.5).

Das Control legt ein eingefügtes Bild ab und verweist im Markdown mit `ayonto-image:<imageId>` darauf.

**Ab M3.** Bis dahin antwortet das Plug-in mit `NOT_AVAILABLE`; alles Weitere gilt ab dann.

<!-- contract:request image.upload -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | eines von beiden | Gespeicherter Datensatz. |
| Eingabe | `ayonto_draftid` | eines von beiden | Neuer, noch nicht gespeicherter Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Eingabe | `ayonto_content` | ja | Die Bilddatei als Base64, ohne `data:`-Vorspann. |
| Ergebnis | `imageId` | – | SHA-256 der Datei: 64 Hex-Zeichen, klein geschrieben. |
| Ergebnis | `size` | – | Größe in Bytes. |
| Ergebnis | `mimeType` | – | Vom Plug-in an den ersten Bytes erkannt: `image/png`, `image/jpeg`, `image/gif` oder `image/webp`. |
| Ergebnis | `outcome` | – | `created`, oder `existing`, wenn dieselbe Datei für das Feld schon vorliegt. |

**Prüfreihenfolge.** Der erste nicht erfüllte Schritt bestimmt den Code.

<!-- contract:order image.upload -->
| Nr. | Gilt | Prüfung | Ablehnung |
|---|---|---|---|
| 1 | immer | `available` | `NOT_AVAILABLE` |
| 2 | immer | `E` Spalte eingebunden | `COLUMN_NOT_ENABLED` |
| 3 | immer | `U` Spalte unterstützt | `COLUMN_NOT_SUPPORTED` |
| 4 | mit `ayonto_recordid` | `L` Datensatz lesen | `HOST_NOT_READABLE` |
| 5 | mit `ayonto_recordid` | `S` Datensatz schreiben | `HOST_NOT_WRITABLE` |
| 6 | mit `ayonto_draftid` | `A` Datensatz anlegen | `HOST_CREATE_DENIED` |
| 7 | immer | `imagesEnabled` | `IMAGES_DISABLED` |
| 8 | immer | `imageValid` | `IMAGE_INVALID` |
| 9 | immer | `imageTypeAllowed` | `IMAGE_TYPE_NOT_ALLOWED` |
| 10 | immer | `imageSizeAllowed` | `IMAGE_TOO_LARGE` |
| 11 | immer | `imagesWithinLimit` | `LIMIT_IMAGES` |
| 12 | mit `ayonto_draftid` | `draftImagesWithinLimit` | `LIMIT_DRAFT_IMAGES` |
| 13 | immer | `dailyBytesWithinLimit` | `LIMIT_DAILY_BYTES` |

<!-- contract:rejections image.upload -->
Ablehnungen: `NOT_AVAILABLE`, `COLUMN_NOT_ENABLED`, `COLUMN_NOT_SUPPORTED`, `HOST_NOT_READABLE`, `HOST_NOT_WRITABLE`, `HOST_CREATE_DENIED`, `IMAGES_DISABLED`, `IMAGE_INVALID`, `IMAGE_TYPE_NOT_ALLOWED`, `IMAGE_TOO_LARGE`, `LIMIT_IMAGES`, `LIMIT_DRAFT_IMAGES`, `LIMIT_DAILY_BYTES`.

<!-- contract:on create image.upload -->
**Beim Anlegen:**
- Legt eine Bildzeile mit Ablauf in 24 h an. Der Ablauf entfällt, sobald eine gültige Fassung auf das Bild verweist (§8).
- Mit `ayonto_recordid` zählt `LIMIT_IMAGES` die Bilder des Felds. Mit `ayonto_draftid` zählt es die Bilder dieser `draftId` und Spalte, und `LIMIT_DRAFT_IMAGES` begrenzt zusätzlich alle Bilder des Aufrufers für noch nicht gespeicherte Datensätze.
- SVG und alle anderen Formate sind ausgeschlossen.
- Zählt die Größe eines neu angelegten Bilds in der Verbrauchszeile des Aufrufers (§9.3).

#### 6.8.9 `image.read` – Bild lesen

**Nicht verwendet:** Bilder liegen in `msdyn_richtextfile` (§5.5).

Das Control lädt ein Bild, auf das das Markdown verweist.

**Ab M3.** Bis dahin antwortet das Plug-in mit `NOT_AVAILABLE`; alles Weitere gilt ab dann.

<!-- contract:request image.read -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | eines von beiden | Gespeicherter Datensatz. |
| Eingabe | `ayonto_draftid` | eines von beiden | Neuer, noch nicht gespeicherter Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Eingabe | `ayonto_contenthash` | ja | Die Bild-Id. |
| Ausgabespalte | `ayonto_content` | – | Die Bilddatei als Base64. |
| Ergebnis | `imageId` | – | Die Bild-Id. |
| Ergebnis | `size` | – | Größe in Bytes. |
| Ergebnis | `mimeType` | – | Bildtyp. |

**Prüfreihenfolge.** Der erste nicht erfüllte Schritt bestimmt den Code.

<!-- contract:order image.read -->
| Nr. | Gilt | Prüfung | Ablehnung |
|---|---|---|---|
| 1 | immer | `available` | `NOT_AVAILABLE` |
| 2 | immer | `E` Spalte eingebunden | `COLUMN_NOT_ENABLED` |
| 3 | immer | `U` Spalte unterstützt | `COLUMN_NOT_SUPPORTED` |
| 4 | mit `ayonto_recordid` | `L` Datensatz lesen | `HOST_NOT_READABLE` |
| 5 | immer | `imageExists` | `IMAGE_NOT_FOUND` |
| 6 | mit `ayonto_draftid` | `O` Eigenes Bild | `IMAGE_NOT_FOUND` |

<!-- contract:rejections image.read -->
Ablehnungen: `NOT_AVAILABLE`, `COLUMN_NOT_ENABLED`, `COLUMN_NOT_SUPPORTED`, `HOST_NOT_READABLE`, `IMAGE_NOT_FOUND`.

<!-- contract:on create image.read -->
**Beim Anlegen:**
- Schreibt nur die Anfragezeile.

<!-- contract:on retrieve image.read -->
**Beim Abruf:**
- Prüft den Abrufenden neu und liefert das Bild. Bilder eines Datensatzes liest, wer den Datensatz lesen darf. Bilder unter einer `draftId` liest nur, wer sie hochgeladen hat.
- Vorhandene Bilder bleiben lesbar, auch wenn Bilder für die Spalte inzwischen ausgeschaltet sind.

#### 6.8.10 `settings.save` – Einstellungen speichern

Die Verwaltung bindet eine Spalte ein oder ändert ihre Einstellungen: seit 2.0.1 über die Verwaltungsseite, sonst von Hand (Rezept in der Anleitung).

<!-- contract:request settings.save -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Eingabe | `ayonto_data` | ja | Die vollständigen Einstellungen (§9.2), kein Teilupdate. Fehlende Werte erhalten die Vorgabe. Ist der Wert kein JSON-Objekt, lehnt schon der Wächter ab (`PROTOCOL_FIELDS`, §6.4). Alles andere, was §9.2 nicht entspricht, ist `SETTINGS_INVALID`, auch ein Name, der doppelt vorkommt oder einen Punkt enthält, und eine zu tiefe Verschachtelung. |
| Eingabe | `ayonto_version` | nein | Erwartete Version: `version` aus dem `settings.read`, auf dem die Änderung beruht. Ist sie gesetzt und weicht vom Zähler der Zeile ab, gilt `VERSION_CONFLICT`. Fehlt sie, wird nicht verglichen. Ohne Zeile ist der Zähler `0`; `0` lässt sich nicht senden, die Verwaltungsseite lässt die Spalte dann weg. |
| Ergebnis | `version` | – | Neuer Zähler der Einstellungszeile. |

**Prüfreihenfolge.** Der erste nicht erfüllte Schritt bestimmt den Code.

<!-- contract:order settings.save -->
| Nr. | Gilt | Prüfung | Ablehnung |
|---|---|---|---|
| 1 | immer | `V` Verwaltung | `ADMIN_REQUIRED` |
| 2 | mit `enabled: true` | `U` Spalte unterstützt | `COLUMN_NOT_SUPPORTED` |
| 3 | immer | `settingsValid` | `SETTINGS_INVALID` |
| 4 | immer | `settingsVersionExpected` | `VERSION_CONFLICT` |

<!-- contract:rejections settings.save -->
Ablehnungen: `ADMIN_REQUIRED`, `COLUMN_NOT_SUPPORTED`, `SETTINGS_INVALID`, `VERSION_CONFLICT`.

<!-- contract:on create settings.save -->
**Beim Anlegen:**
- Prüft die Host-Spalte (`U`), ohne Zwischenspeicher – aber nur, wenn die Spalte nach dem Speichern eingebunden ist, die Einstellungen also `enabled: true` nennen. Spalten mit Spaltensicherheit lassen sich nicht einbinden. Abschalten geht immer, auch wenn die Spalte `U` nicht mehr erfüllt.
- Ob `enabled` wahr ist, liest das Plug-in aus der Anfrage. Fehlt der Wert, gilt die Vorgabe `false`. Ist er kein Wahrheitswert, fragt es `U` nicht, und Schritt 3 lehnt mit `SETTINGS_INVALID` ab.
- Legt die Einstellungszeile an oder ersetzt ihren Inhalt und trägt den Aufrufer in `ayonto_actoruserid` ein. `enabled: false` schaltet die Spalte ab, ohne Daten zu löschen.
- Gespeichert werden die vollständigen Einstellungen: Was in der Anfrage fehlte, steht mit seiner Vorgabe in der Zeile.
- Sind die vollständigen Einstellungen länger als 1000000 Zeichen (`settingsMaxLength`), gilt `SETTINGS_INVALID`. Gemessen wird die Zeichenkette, die das Plug-in in `ayonto_data` der Einstellungszeile schreibt, in UTF-16-Einheiten. Zusammen mit den Grenzen der Bild-Hosts passt das Ergebnis von `settings.read` so immer in `ayonto_result` (siehe dort).
- Der Zähler steigt bei jedem erfolgreichen Speichern um 1, auch bei unverändertem Inhalt. Die erste Fassung hat 1.
- Sind nach dem Speichern `enabled`, `mentions.enabled` und `mentions.email.enabled` wahr und ist `mentions.email.senderQueueId` leer, gilt `SETTINGS_INVALID` (ab M2). Ist einer der drei Schalter aus, geht keine E-Mail hinaus, und die Warteschlange darf fehlen: Eine Zeile aus 2.0 mit eingeschalteter E-Mail lässt sich so immer abschalten. Ob es die Warteschlange gibt und ihr Postfach genehmigt ist, prüft es nicht; das zeigt erst der Versand (§10.2).
- An der Host-Tabelle wird nichts registriert.
- Tabellen der Organisation und Aktivitätstabellen lassen sich einbinden (§6.5).
- Die gespeicherten Einstellungen liest die Verwaltung mit `settings.read`.

**Für das Control:**
- Nach `VERSION_CONFLICT` liest die Verwaltungsseite mit `settings.read` neu und zeigt die Änderung des anderen, bevor sie wieder speichert.
- **Die Verwaltungsseite gibt es seit 2.0.1.** Ohne sie bindet eine Spalte ein, wer das Verwaltungsrecht hat und die Anfrage von Hand sendet. Das Rezept mit vollständigen Beispielen steht in der Anleitung, Abschnitt „Sending a request by hand“.

#### 6.8.11 `cleanup.run` – Aufräumen

Entfernt einen Teil der Zeilen, die nach diesem Vertrag tot sind. Das Control sendet es im Hintergrund, wenn `settings.read` einen fälligen Lauf meldet – allein deshalb, auch wenn die Spalte nicht eingebunden ist. Ablauf und Grenzen stehen in §8.

<!-- contract:request cleanup.run -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Ergebnis | `state` | – | `running`: Der Lauf ist nicht fertig, ein weiterer Aufruf setzt ihn fort. `finished`: Dieser Aufruf hat den Lauf beendet. `skipped`: Es war kein Lauf fällig, oder ein anderer Aufruf hat gerade gearbeitet; das Control sendet dann nichts weiter. |
| Ergebnis | `deleted` | – | Zahl der in diesem Aufruf gelöschten Zeilen. |
| Ergebnis | `emptied` | – | Zahl der in diesem Aufruf geleerten veralteten Fassungen. |

<!-- contract:order cleanup.run -->
**Prüfreihenfolge.** Es wird nichts geprüft.

<!-- contract:rejections cleanup.run -->
Ablehnungen: keine.

<!-- contract:on create cleanup.run -->
**Beim Anlegen:**
- Braucht kein Recht an einem Host-Datensatz und keine Einstellungszeile: Gelöscht wird nur, was tot ist. Jeder Rolleninhaber darf es senden.
- Läuft in den fünf Schritten des Sperrprotokolls (§8.1).
- Scheitert der Aufruf, ist nichts geschehen. Das Control wiederholt ihn nie, gleich aus welchem Grund. Das ist die eine Ausnahme von der Wiederholung in §6.1.

#### 6.8.12 `shares.revoke` – Freigaben zurücknehmen

Nimmt den Lesezugriff zurück, den Erwähnungen vergeben haben, über alle Tabellen und Spalten. Die Verwaltung sendet es vor einer Deinstallation (§8.3): über die Verwaltungsseite, sonst von Hand (Rezept in der Anleitung).

**Ab M2.** Bis dahin antwortet das Plug-in mit `PROTOCOL_KIND`: Die Anfrageart kommt erst mit M2 in den Vertrag.

<!-- contract:request shares.revoke -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Ergebnis | `state` | – | `running`: Es kann weitere Freigaben geben, ein weiterer Aufruf setzt fort. `done`: Keine Erwähnung hat mehr eine vergebene Freigabe. |
| Ergebnis | `revoked` | – | Zahl der Freigaben, die dieser Aufruf zurückgenommen hat oder die es schon nicht mehr gab. |
| Ergebnis | `kept` | – | Zahl der Freigaben, die dieser Aufruf stehen ließ, weil jemand sie seitdem erweitert hat. |

**Prüfreihenfolge.** Der erste nicht erfüllte Schritt bestimmt den Code.

<!-- contract:order shares.revoke -->
| Nr. | Gilt | Prüfung | Ablehnung |
|---|---|---|---|
| 1 | immer | `available` | `NOT_AVAILABLE` |
| 2 | immer | `V` Verwaltung | `ADMIN_REQUIRED` |

<!-- contract:rejections shares.revoke -->
Ablehnungen: `NOT_AVAILABLE`, `ADMIN_REQUIRED`.

<!-- contract:on create shares.revoke -->
**Beim Anlegen:**
- Bearbeitet höchstens 50 Freigaben (`sharesPerCall`, Suche `grantedShares`), aufsteigend nach `ayonto_key`. Fand die Suche weniger, ist `state` `done`, sonst `running`.
- Fragt für jede zuerst, ob es Tabelle, Datensatz und Person noch gibt: über die Metadaten und mit Abfragen, nie mit einem Einzelabruf. Ein gescheiterter Dienstaufruf rollte sonst den ganzen Aufruf zurück, und der nächste scheiterte an derselben Zeile. Fehlt eines, gibt es auch die Freigabe nicht mehr: Status `revoked`, gezählt unter `revoked`.
- Hat die Person über die Freigabe genau Lesezugriff, nimmt es ihn zurück: Status `revoked`.
- Hat sie mehr als Lesezugriff, hat jemand die Freigabe von Hand erweitert. Sie bleibt, wie sie ist: Status `existing`, gezählt unter `kept`.
- Gibt es keine Freigabe, setzt es nur den Status `revoked`: Jemand hat sie schon entfernt, oder die Zustellung brach ab, bevor sie entstand.
- Vergibt jemand nach der Erwähnung von Hand noch einmal genau Lesezugriff, ist das von der Freigabe des Tools nicht zu unterscheiden. Auch der wird zurückgenommen.
- Ändert an der Erwähnung nur `ayonto_sharestatus`. Eine offene Episode bleibt offen.
- Hängt nicht daran, ob die Spalte eingebunden ist oder Erwähnungen eingeschaltet sind.

### 6.9 Nachgeholte Übernahme

`field.read` holt beim Anlegen nach, was das Control des Speichernden nicht mehr geschafft hat, etwa nach „Speichern und Schließen“. Es findet nur Entwürfe, die noch da sind; was ein `draft.save` ersetzt, übernimmt deshalb schon dieses (§6.8). Es wendet dafür nur die Übernahmeregel (§6.6) an. Ist der Klartext länger als die Längengrenze, holt es nichts nach (Vorbedingung der Regel). Sonst gilt:

<!-- contract:says late adoption -->
1. Passt der Feldzustand zum Klartext, ist nichts zu tun.
2. Ist der Klartext leer und hat der Feldzustand Markdown oder, ab M2, ein Verzeichnis, das jemanden nennt, ersetzt das Plug-in ihn durch die leere Fassung: kein Markdown, leeres Verzeichnis, Hash des leeren Texts, Version + 1, Bearbeiter SYSTEM, die Regelversion des Plug-ins, `ayonto_savedon` = Plug-in-Zeit, `ayonto_stalesince` leer. Was aus dem Feld gelöscht wurde, bleibt so nicht als Kopie liegen. Auch das ist eine Übernahme: Ab M2 schließt sie die Episoden des Felds (§8.2).
3. Sonst sucht das Plug-in die nicht abgelaufenen Entwürfe zu diesem Datensatz und dieser Spalte, deren Hash passt: höchstens die 10 zuletzt gespeicherten (Suche `draftsOfField`, §6.5). Von denen, die die Übernahmeregel erfüllen, übernimmt es den zuletzt gespeicherten. Ältere Entwürfe sieht es nicht an.
4. Hat Nr. 3 keinen Entwurf übernommen und gibt es keinen Feldzustand, sucht es Entwürfe mit `draftId`, die der Anleger des Datensatzes (`createdby`) zu dieser Tabelle gespeichert hat, für diese Spalte und mit passendem Hash (Suche `unboundDraftsOfCreator`). Nur der Anleger kann Möglichkeit (c) erfüllen. Findet die Suche **genau einen** und erfüllt er Möglichkeit (c), bindet das Plug-in ihn an den Datensatz und übernimmt ihn. Bei zwei Treffern oder bei leerem Klartext geschieht nichts.

- **Was Nr. 4 aufhält:** nur ein Entwurf, den Nr. 3 übernommen hat. Einer, der passt, aber die Übernahmeregel nicht erfüllt, hält sie nicht auf. Sonst könnte der liegen gebliebene Entwurf eines Unbeteiligten verhindern, dass die Fassung des Anlegers gilt.
- **Wessen Rechte:** `S`, `M` und `C` gelten für den Bearbeiter des Entwurfs, nicht für den Lesenden. Der Lesende braucht nur `L`. Er löst die Übernahme aus, entscheidet sie aber nicht.
- **`S` für einen anderen:** Das Plug-in fragt den Zugriff des Bearbeiters als SYSTEM ab. Vorher stellt eine Abfrage als SYSTEM fest, dass es den Benutzer gibt und er aktiv ist. Sonst gilt `S` als nicht erfüllt. Ein eigenes `L` des Bearbeiters gibt es nicht: Dass es den Datensatz gibt, hat der Lesende mit `L` gezeigt. `S` gilt für den Bearbeiter als erfüllt, wenn die Zugriffsabfrage für ihn Lese- **und** Schreibzugriff meldet, bei Tabellen der Organisation beide Privilegien.
- **`M` und `C` für einen anderen:** aus der Zeile, die die Abfrage von `L` dem Lesenden geliefert hat.
- **`N` und `K`:** aus dem Feldzustand, den Nr. 1 gelesen hat. `K` ist ab Nr. 2 immer erfüllt: Passt der Feldzustand zum Klartext, ist schon bei Nr. 1 Schluss.
- **Leerer Feldzustand:** Ein Feldzustand ohne Markdown, der nicht zum Klartext passt, ist nicht veraltet. Beim Abruf gilt er als `none`, und `ayonto_stalesince` bleibt leer (§6.8, `field.read`).
- **`U` ohne Zwischenspeicher:** `field.read` fragt `U` beim Anlegen immer neu (§6.5), bevor es einen Feldzustand ändert. Ist `U` nicht erfüllt, lehnt es mit `COLUMN_NOT_SUPPORTED` ab und ändert nichts. Eine Entscheidung, die eine Dienstzeile ändert, stützt sich nie auf einen eingeschränkten Blick.

### 6.10 Gleichzeitige Anfragen

- **Je Feld nacheinander.** Das Control sendet zu einem Feld die nächste Anfrage erst, wenn die vorige beantwortet oder gescheitert ist.
- **Folgenummer** (`ayonto_sequence`): schützt vor einer verspäteten älteren Anfrage und vor zwei Sitzungen desselben Benutzers. `draft.save` mit einer Nummer, die nicht größer ist als die gespeicherte, ändert nichts (`DRAFT_OUTDATED`). `draft.commit` nennt die Nummer des Speicherns, das es meint; ist inzwischen ein anderes gespeichert, wird nichts übernommen (`DRAFT_OUTDATED`). Das Control zählt je Feld weiter, auch nach einer Übernahme.
- **Version** (`ayonto_version`): schützt vor zwei Bearbeitern, die denselben Klartext verschieden formatieren (`VERSION_CONFLICT`, §6.6). Für Einstellungen leistet das die erwartete Version von `settings.save`.
- **`cleanup.run` läuft daneben:** Es gehört zu keinem Feld und steht in keiner Warteschlange eines Felds (§8.1).
- **Dienstzeilen** ändert und löscht das Plug-in nur, wenn sie seit seinem Lesen unverändert sind (Versionsprüfung der Zeile). Kommt eine zweite Anfrage dazwischen, scheitert die spätere mit `CONCURRENT_UPDATE`: Alles ist zurückgerollt, das Control wiederholt einmal und trifft dann den neuen Stand. Der Code steht für den erwartbaren Konflikt; `INTERNAL` bleibt dem unerwarteten Fehler.
- **Die Sperrzeile des Aufräumens ist ausgenommen, die Verbrauchszeile auch.** Beide schreibt das Plug-in ohne Versionsprüfung und vor dem Lesen: Das Schreiben ist die Sperre (§8.1, §9.3). Gleichzeitige Anfragen werden so eingereiht, nicht abgelehnt.
- **Ausgenommen sind ab M2 auch zwei Schreibzugriffe auf Erwähnungen:** das erneute Anfordern einer Zustellung (§8.1) und was ein Lauf schreibt, der zustellt (§10.2).
- **Reihenfolge der Schreibzugriffe.** Jede Anfrage schreibt Zeilen verschiedener Art in derselben Reihenfolge (`serviceRows.writeOrder`, §6.4): Sperrzeile, Verbrauch, Einstellung, Feldzustand, Entwurf, Bild, Erwähnung, zuletzt Anfragezeilen anderer – die fasst nur das Aufräumen an. Mehrere Zeilen einer Art schreibt sie erst nach Schlüsselbereich in der Reihenfolge von §5 (bei Entwürfen `d` vor `dn`), im selben Bereich aufsteigend nach `ayonto_key`, wie der Index des Alternativschlüssels ordnet.
  - Erst liest und entscheidet die Anfrage, dann schreibt sie. Nur bei den beiden sperrend geschriebenen Zeilen kommt der Schreibzugriff vor dem Lesen der Zeile selbst. Das Aufräumen liest nach seiner Sperre abschnittsweise weiter; weil es in derselben Reihenfolge schreibt, bleibt die Regel gewahrt.
  - Ab M2 gibt es zwei weitere Ausnahmen. Eine Übernahme sucht die offenen Erwähnungen, die sie schließt, erst, wenn Feldzustand und Entwurf geschrieben sind. Und `mention.register` sucht den Schlüssel der neuen Erwähnung (Schritt 1 der Schreibroutine, §6.4) erst nach der Verbrauchszeile. Eine vorige Episode, die vorbei ist, beendet es davor oder danach, wie die Schlüssel es verlangen (§10.1). Auch hier bleibt die Reihenfolge der Schreibzugriffe dieselbe.
  - So warten zwei Anfragen nie über Kreuz aufeinander: `field.read` mit nachgeholter Übernahme, `draft.commit`, `draft.bind` und ein `draft.save`, das den ersetzten Entwurf übernimmt, schreiben alle erst den Feldzustand und dann den Entwurf.
  - `cleanup.run` hält dieselbe Reihenfolge ein: Seine Abschnitte stehen in ihr (§8.1).
  - Die eigene Anfragezeile zählt nicht dazu. Sie ist die Zeile, die die Plattform gerade anlegt.
- Dasselbe gilt, wenn zwei Anfragen dieselbe Dienstzeile anlegen wollen. Der Alternativschlüssel lässt nur eine zu; die andere endet mit `CONCURRENT_UPDATE`.
- Das trifft auch Leseanfragen: `field.read` kann eine Übernahme nachholen, während der Bearbeiter `draft.commit` sendet. Eine der beiden wiederholt.
- Und es trifft `draft.save`, wenn es den ersetzten Entwurf übernimmt: Legt jemand anderes zur selben Zeit eine Fassung ab, endet eine der beiden Anfragen mit `CONCURRENT_UPDATE`. Die Wiederholung trifft den neuen Stand.
- **Mehrere Zeilen in einem Aufruf** (`$batch`, CreateMultiple, Upsert) laufen je Zeile durch dieselben Schritte (Prüfliste).

### 6.11 Status einer Anfrage

- **leer:** nicht bearbeitet. Das Plug-in ist nicht aktiv.
- **`done`:** erledigt. Bei lesenden Anfragen entsteht das Ergebnis beim Abruf.
- **`rejected`:** abgelehnt, mit Code. Bei lesenden Anfragen kann auch erst der Abruf ablehnen; dann steht `rejected` nur in der Antwort, nicht in der gespeicherten Zeile.

Einen Status „Fehler“ gibt es nicht. Ein unerwarteter Fehler ist eine Ausnahme, und es entsteht keine Zeile.

### 6.12 Fehlercodes

Es gibt zwei Wege:

<!-- contract:says exception -->
- **Ablehnung:** ein erwartbarer Fall. Die Zeile entsteht mit `ayonto_requeststatus` = `rejected` und dem Code in `ayonto_errorcode`. Außer der Anfragezeile wurde nichts geschrieben, mit zwei Ausnahmen (siehe „Was eine Ablehnung geschrieben hat“).
- **Ausnahme:** ein Verstoß gegen das Protokoll oder ein unerwarteter Fehler. Der Aufruf schlägt fehl, es entsteht keine Zeile. Die Meldung des Plug-ins ist `AYONTO_TEXT|<CODE>|<detail>`.

Einen Code, den es nicht kennt, behandelt das Control wie jede andere Ablehnung: Die Anfrage hat nichts bewirkt. Neue Codes sind deshalb keine neue Fassung des Vertrags (§1 Nr. 7).

**Was eine Ablehnung geschrieben hat.** Eine Ablehnung rollt nichts zurück. Was das Plug-in vor ihr geschrieben hat, bleibt:

<!-- contract:requestrow rejectionwrites -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `otherwise` | `nothing` | Eine Ablehnung hat außer der Anfragezeile nichts geschrieben. |
| `exceptions.LIMIT_DAILY_BYTES.row` | `usage` | Die erste Ausnahme: Die Verbrauchszeile des Aufrufers ist angefasst. Ihr Sperrschreibzugriff liegt vor der Prüfung der Tagesmenge (§9.3). |
| `exceptions.LIMIT_DAILY_BYTES.columns` | `ayonto_savedon` | Nur diese Spalte ist geschrieben, mit der Plug-in-Zeit. Verbrauch und Ablauf bleiben, wie sie waren. |
| `exceptions.LIMIT_INITIATOR_HOUR.row` | `usage` | Die zweite, ab M2: Auch die Grenze je Auslöser wird unter der Sperre der Verbrauchszeile geprüft (§9.3). |
| `exceptions.LIMIT_INITIATOR_HOUR.columns` | `ayonto_savedon` | Nur diese Spalte ist geschrieben. Die Zahl der Erwähnungen bleibt, wie sie war. |

- **`LIMIT_DAILY_BYTES`:** Der Sperrschreibzugriff auf die Verbrauchszeile (§9.3, Schritt 2) liegt vor der Prüfung der Tagesmenge (Schritt 3). Bei dieser Ablehnung hat das Plug-in deshalb `ayonto_savedon` der Verbrauchszeile auf die Plug-in-Zeit gesetzt. Verbrauch (`ayonto_size`) und Ablauf bleiben, wie sie waren.
- **Der Ablauf der Verbrauchszeile ändert sich dadurch nicht.** Er hängt am Tag der Zeile – Beginn des Tages (UTC) + 48 h (§5.8) –, nicht an `ayonto_savedon`. Eine abgelehnte Anfrage hält die Zeile also nicht länger am Leben.
- **Angelegt oder ersetzt wird dabei nichts.** Ein einzelner Entwurf und ein einzelnes Bild sind kleiner als die Tagesmenge. Fehlt die Verbrauchszeile oder ist sie untergeschoben, beginnt der Verbrauch bei 0, und die Grenze greift nicht. Greift sie, gab es die echte Zeile schon. Für `LIMIT_INITIATOR_HOUR` gilt dasselbe: Mindestens eine Erwähnung je Stunde ist immer erlaubt.

**Form der Meldung:**

<!-- contract:says exception detail -->
- `<detail>` ist der feste englische Satz, den `contract.json` unter `errors` zu diesem Code führt (`description`). Bei `PROTOCOL_FIELDS` folgt in Klammern der logische Name der ersten Spalte, an der die Prüfung scheiterte. Sonst enthält die Meldung nichts Veränderliches: keinen Wert, keine Id, keinen Text einer gefangenen Ausnahme.
- Das Control zeigt `<detail>` niemandem und wertet es nicht aus. Es liest nur den Code, mit diesem Muster: `AYONTO_TEXT\|([A-Z][A-Z0-9_]*)\|`
- Die Plattform kann Text vor und hinter die Meldung setzen. In welchem Feld des Fehlers sie ankommt, zeigt die Prüfliste.
- Passt das Muster nicht, ist es ein Fehler ohne Code des Plug-ins (§6.1).

**Ablaufverfolgung.** Das Plug-in schreibt nie Inhalte in die Ablaufverfolgung (Trace): kein Markdown, keinen Klartext, keinen Hash, kein Verzeichnis, keine Einstellungen, kein Bild und keine Namen. Erlaubt sind Anfrageart, `requestId`, Code und Dauer, bei `INTERNAL` zusätzlich der Typname der Ausnahme, nie ihr Text.

**Was die Umgebung protokolliert,** bestimmt ihre Einstellung für das Plug-in-Ablaufprotokoll: aus, bei Ausnahmen oder immer. Bei „Ausnahmen“ entsteht ein Eintrag je Ausnahme, also für jeden Verstoß und jedes `INTERNAL`. Bei „Alle“ entsteht einer je Ausführung, auch für Ablehnungen. Einträge überstehen das Zurückrollen und bleiben rund 24 Stunden.

**Ausnahmen:**

<!-- contract:errors guard -->
| Code | Bedeutung | Bei Nachricht |
|---|---|---|
| `KEY_INDEX_INACTIVE` | Der Index des Alternativschlüssels ist nicht aktiv. Bis er es ist, wird nichts angenommen (§6.4). | `Create` |
| `PROTOCOL_CALLER` | `UserId` und `InitiatingUserId` weichen ab: Die Zeile wird im Namen eines anderen angelegt. | `Create` |
| `PROTOCOL_VERSION` | `ayonto_schemaversion` fehlt oder wird nicht unterstützt. | `Create` |
| `PROTOCOL_KIND` | Ein Client will eine Zeile anlegen, die keine Anfrage ist, oder die Anfrageart fehlt oder ist unbekannt. | `Create` |
| `PROTOCOL_FIELDS` | Eine Pflichtspalte fehlt oder ist leer, ein Attribut außerhalb der Positivliste ist gesetzt, oder ein Wert hat die falsche Form oder ist zu lang (§6.3). | `Create` |
| `PROTOCOL_OWNER` | Die Anfragezeile soll einem anderen als dem Aufrufer gehören. | `Create` |
| `PROTOCOL_WRITE` | Ein Client will eine Zeile ändern. | `Update` |
| `PROTOCOL_DELETE` | Ein Client will eine Zeile löschen, die weder seine eigene Anfrage noch tot ist. | `Delete` |
| `PROTOCOL_RESTORE` | Jemand will eine gelöschte Zeile wiederherstellen. | `Restore` |
| `LIMIT_REQUESTS` | Der Aufrufer hat zu viele nicht abgelaufene Anfragezeilen (§9.1). Gezählt wird im Wächter und noch einmal in der Bearbeitung (§6.4). | `Create` |
| `CONCURRENT_UPDATE` | Eine andere Anfrage hat dieselbe Dienstzeile zur selben Zeit geändert oder angelegt (§6.10). Alles, was die Anfrage getan hat, ist zurückgerollt. Das Control wiederholt einmal, außer bei `cleanup.run` (§6.1). | `Create` |
| `INTERNAL` | Unerwarteter Fehler. Alles, was die Anfrage getan hat, ist zurückgerollt. Das Control wiederholt einmal, außer bei `cleanup.run` (§6.1). | `Create`, `Update`, `Delete`, `Restore`, `Retrieve` |

**Ablehnungen:**

<!-- contract:errors rejection -->
| Code | Bedeutung |
|---|---|
| `NOT_AVAILABLE` | Die installierte Fassung beantwortet diese Anfrageart noch nicht (§6.7). |
| `COLUMN_NOT_ENABLED` | Die Host-Spalte ist nicht eingebunden (`E`). |
| `COLUMN_NOT_SUPPORTED` | Host-Tabelle oder Host-Spalte gibt es nicht, sie ist keine reine Textspalte einer Standardtabelle, oder sie ist durch Spaltensicherheit geschützt (`U`). |
| `HOST_NOT_READABLE` | Den Host-Datensatz gibt es nicht, oder der Aufrufer kann ihn nicht lesen (`L`). Beides ist nicht unterscheidbar. |
| `HOST_NOT_WRITABLE` | Der Aufrufer kann den Host-Datensatz nicht ändern (`S`). |
| `HOST_CREATE_DENIED` | Der Aufrufer darf in der Host-Tabelle nichts anlegen (`A`). |
| `MARKDOWN_TOO_LONG` | Das Markdown oder der Klartext in der Host-Spalte ist länger als `markdownMaxLength`. Das Feld wird als Klartext bearbeitet (§11). |
| `NAME_CONFLICT` | Das Verzeichnis nennt zwei verschiedene Personen mit demselben Namen. |
| `DRAFT_OUTDATED` | Bei `draft.save`: Ein Speichern mit derselben oder einer höheren Folgenummer ist schon abgelegt. Bei `draft.commit`: Der gespeicherte Entwurf stammt nicht aus dem Speichern, das die Anfrage nennt. Die Anfrage hat nichts geändert; `ayonto_result` nennt die gespeicherte Folgenummer. |
| `LIMIT_DRAFTS` | Der Aufrufer hat zu viele Entwürfe für noch nicht gespeicherte Datensätze (§9.1). |
| `LIMIT_DAILY_BYTES` | Der Aufrufer hat heute so viel abgelegt, wie ein Benutzer an einem Tag ablegen darf (§9.3). |
| `DRAFT_NOT_FOUND` | Der Aufrufer hat für dieses Feld keinen Entwurf. |
| `HASH_MISMATCH` | Der Entwurf passt nicht zum Klartext in der Host-Spalte. |
| `COMMIT_DENIED` | Der Aufrufer erfüllt keine Möglichkeit der Übernahmeregel (§6.6). Die gültige Fassung bleibt. |
| `VERSION_CONFLICT` | Jemand anderes war schneller. Bei `draft.commit`: Der Feldzustand passt zum Klartext, hat aber eine andere Version als die, auf der der Entwurf beruht, oder Anfrage und Entwurf nennen verschiedene Basisversionen. Bei `settings.save`: Die Einstellungszeile hat nicht die erwartete Version. |
| `BIND_DENIED` | Der Aufrufer erfüllt keine Möglichkeit der Übernahmeregel (§6.6). Die gültige Fassung bleibt, und der Entwurf bleibt ungebunden. |
| `MENTIONS_DISABLED` | Erwähnungen sind für die Host-Spalte ausgeschaltet. |
| `RECIPIENT_INVALID` | Den Empfänger gibt es nicht, er ist deaktiviert, für den Aufrufer nicht lesbar, kein Konto einer Person oder der Aufrufer selbst. |
| `LIMIT_INITIATOR_HOUR` | Der Aufrufer hat in der laufenden vollen Stunde (UTC) zu viele Erwähnungen angemeldet. |
| `LIMIT_COOLDOWN` | Die Person wurde an diesem Datensatz vor zu kurzer Zeit erwähnt (Sperrfrist). |
| `LIMIT_RECIPIENTS_FIELD` | Das Feld hat zu viele offene Erwähnungen. |
| `IMAGES_DISABLED` | Bilder sind für die Host-Spalte ausgeschaltet. |
| `IMAGE_INVALID` | Der Inhalt ist leer oder kein gültiges Base64. |
| `IMAGE_TYPE_NOT_ALLOWED` | Die Datei ist kein PNG, JPEG, GIF oder WebP. |
| `IMAGE_TOO_LARGE` | Die Datei ist größer als erlaubt. |
| `LIMIT_IMAGES` | Das Feld hat zu viele Bilder. |
| `LIMIT_DRAFT_IMAGES` | Der Aufrufer hat zu viele Bilder für noch nicht gespeicherte Datensätze (§9.1). |
| `IMAGE_NOT_FOUND` | Dieses Bild gibt es für das Feld nicht, oder es gehört nicht dem Aufrufer (`O`). |
| `ADMIN_REQUIRED` | Die Anfrage braucht das Verwaltungsrecht (`V`). |
| `SETTINGS_INVALID` | Die Einstellungen entsprechen nicht §9.2, oder sie sind samt Vorgaben länger als `settingsMaxLength`. |

### 6.13 Regeln für die Umsetzung und für Attrappen

**Eine Uhr.** Jede Zeit, die das Plug-in schreibt oder vergleicht, ist die **Plug-in-Zeit**:

<!-- contract:clock -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `source` | `pluginUtc` | Die UTC-Zeit des Plug-ins. |
| `toleratedSkewSeconds` | `5` | So viele Sekunden Abweichung zur Datenbankzeit vertragen die Fristen. |

- Das Plug-in liest sie je Schritt einmal. Alle Zeiten, die eine Anfrage schreibt, sind dieser eine Wert: `ayonto_savedon`, `ayonto_stalesince`, jeder Ablauf und „jetzt“ in jeder Frist.
- Der Kern erhält die Zeit als Parameter und liest selbst keine Uhr.
- `modifiedon` und `createdon` des Host-Datensatzes führt die Datenbank. Wie weit ihre Uhr von der des Plug-ins abweicht, zeigt die Prüfliste. Die kürzeste Frist, die beide Uhren vergleicht, ist die der Übernahmeregel (§6.6).
- Zeiten des Controls zählen nirgends.

**Werte aus dem Vertrag.** Reihenfolgen, Codes, Grenzen, Anfragearten, Zeilenarten und Spaltennamen werden entweder aus `contract.json` gelesen oder stehen als Konstanten im Code, und dann hält ein Test jede einzelne gegen `contract.json`. Das Plug-in liest zur Laufzeit keine Datei, und das Control nimmt den Vertrag nicht ins Bündel. Den Hash prüfen Kern, Plug-in und Control gegen die Testvektoren (§11).

**Regel für Attrappen.** Zwei Attrappen vertreten in Tests die Plattform: die des Organisationsdienstes, gegen die das Plug-in läuft (P3), und die der Web-API, gegen die das Control läuft (P6). Welche von beiden welchen Punkt nachbildet, steht in der Matrix nach der Liste.

1. **Gescheiterte Dienstaufrufe.** Nach dem ersten gescheiterten Dienstaufruf scheitert jeder weitere Aufruf derselben Anfrage. Die Anfrage endet als Ausnahme: `createRecord` meldet einen Fehler, es gibt keine Zeile und keine Wirkung. Der Code ist `CONCURRENT_UPDATE`, wenn eine Dienstzeile sich seit dem Lesen geändert hat, inzwischen gelöscht ist oder ihr Schlüssel inzwischen vergeben ist, sonst `INTERNAL`. Gescheiterte Aufrufe sind unter anderem: ein Einzelabruf auf einen fehlenden oder nicht lesbaren Datensatz (`INTERNAL`), das Löschen einer fehlenden Dienstzeile (`CONCURRENT_UPDATE`, auch bei der Sperrzeile), das Anlegen unter einem vergebenen Schlüssel und das Ändern einer Zeile, die sich seit dem Lesen geändert hat (beide `CONCURRENT_UPDATE`, §6.5). Das gilt für die Schritte innerhalb einer Transaktion. Der asynchrone Schritt `delivery` läuft außerhalb: Dort bleibt, was schon geschehen ist, und die Kanäle nach einem gescheiterten laufen weiter (§10.2).
2. **Einstellbare Uhr.** Kein Test liest die Systemuhr. Die Attrappe führt die Plug-in-Zeit und stellt sie auf Anweisung vor. So werden Abläufe, Fristen und die Zeitgrenze des Controls geprüft.
3. **Betriebsart „Plug-in nicht aktiv“.** `createRecord` speichert die Zeile, wie sie gesendet wurde: ohne Status, Eingaben ungeleert. `retrieveRecord` liefert sie so.
4. **Berechnung bei jedem Abruf und nur für den Anleger.** Eine lesende Anfrage rechnet die Attrappe bei jedem `retrieveRecord` neu, mit dem Stand in diesem Moment und nach den sechs Bedingungen aus §6.1. Ein anderer Benutzer und jeder Abruf einer toten Zeile erhalten die gespeicherte Zeile ohne Ergebnis. Die Attrappe der Web-API rechnet nicht selbst: „Bei jedem Abruf“ heißt für sie, dass sie das Ergebnis des Szenarios bei jedem Abruf liefert, nur dem Anleger und nur, solange die Zeile lebt.
5. **Zweites Anlegen derselben `requestId` scheitert,** als Fehler ohne Code des Plug-ins.
6. **`LIMIT_REQUESTS`.** Die Attrappe zählt die nicht abgelaufenen Anfragezeilen des Aufrufers und lehnt die nächste über der Grenze ab, als Ausnahme. Sie nimmt auch mehrere Zeilen in einem Aufruf an; die Zählung der Bearbeitung sieht dann die Zeilen desselben Aufrufs, und eine Ablehnung nimmt alle zurück (§6.4).
7. **Form der Fehlermeldung.** Eine Ausnahme des Plug-ins kommt als Fehler an, dessen Text `AYONTO_TEXT|<CODE>|<detail>` enthält, nicht notwendig am Anfang (§6.12). Ein Transportfehler trägt diesen Text nicht. Die Attrappe kann einen Aufruf auch unbeantwortet lassen oder verspätet beantworten.
8. **Host-Datensätze und Rechte.** Die Attrappe führt ein Modell: Tabellen mit Spalten (Typ, Spaltensicherheit), Datensätze mit Klartext, `createdby`, `createdon`, `modifiedby` und `modifiedon`, je Benutzer die Privilegien Create, Read und Write je Tabelle und den Lese- und Schreibzugriff je Datensatz, dazu aktive und deaktivierte Benutzer. Die Abfrage von `L` läuft mit der Identität des Aufrufers und liefert nichts, wenn er nicht lesen darf.
9. **Zeilen mit Eigentümer, Anleger und Freigaben.** Jede Zeile von `ayonto_text` hat in der Attrappe eine Id, einen Eigentümer, einen Anleger und Freigaben. Die Ids von Dienstzeilen vergibt die Attrappe, nicht der geprüfte Code. Pflichttest: Nach dem Schreiben unter einem Schlüssel mit fremdem Eigentümer hat der Vorbesitzer keinen Zugriff. Die alte Zeile ist gelöscht, die neue hat eine andere Id, gehört SYSTEM und wurde von SYSTEM angelegt, und keine Freigabe ist mitgewandert. Dasselbe gilt für `s|…` und `x|cleanup`.
10. **Suchen.** Die Attrappe beantwortet die Bedingung „beginnt mit“ auf dem Schlüssel und die Suche nach dem Eigentümer, mit Filtern, Reihenfolge und Obergrenze (§6.5). Sie behandelt `_` im Muster als Platzhalter, damit eine fehlende Maskierung auffällt. Pflichttest: Die Suche zu einer Tabelle mit `_` im Namen findet keine Zeile einer Tabelle, deren Name an dieser Stelle ein anderes Zeichen hat.
11. **`cleanup.run`.** Pflichttests: der erste Aufruf ohne Sperrzeile; ein zweiter Aufruf vor Ablauf des Abstands antwortet `skipped` und schreibt nichts; eine untergeschobene Sperrzeile wird ersetzt; eine Fassung zu einer Tabelle, die es im Modell nicht mehr gibt, und eine zu einer inzwischen geschützten Spalte werden geleert, ohne dass ein Dienstaufruf scheitert; ein Abschnitt mit mehr toten Zeilen als sein Kontingent hält die anderen Abschnitte nicht auf; ein Aufruf, der mitten in einem Abschnitt scheitert, lässt Stand und Merker, wie sie vor ihm waren, und der nächste Aufruf beginnt an derselben Stelle; scheitert schon der erste Aufruf jedes Mal, gibt es keine Sperrzeile, `settings.read` meldet `lastRunOn` = `null` und `due` wahr, und `overdue` wird wahr, sobald das Anlegen der Einstellungszeile der Spalte mindestens 7 Tage entfernt ist; ein Aufruf, dessen Plug-in-Zeit wenige Sekunden vor dem Beginn des vorigen liegt, antwortet `skipped` (§8.1, „Abstände“).
12. **`$select`.** `retrieveRecord` liefert nur die Spalten, die der Abruf nennt. Berechnete Werte (§6.1, Schritt 5) liefert die Attrappe nur, wenn der Abruf ihre Spalten nennt. Ein Control, das eine Spalte nicht anfordert, bekommt sie im Test nicht.
13. **Feld des Fehlerobjekts.** Den Text `AYONTO_TEXT|<CODE>|<detail>` trägt das Fehlerobjekt im Feld `message`, mit Text der Plattform davor und dahinter. Welches Feld die Plattform wirklich füllt, zeigt die Prüfliste (4.5); weicht es ab, folgt die Attrappe.
14. **Schreib- und Löschschutz.** `updateRecord` auf eine Zeile von `ayonto_text` endet mit `PROTOCOL_WRITE`. `deleteRecord` gelingt nur für Zeilen, die der Löschschutz zulässt (§6.4), sonst endet es mit `PROTOCOL_DELETE`.

**Matrix „Punkt × Attrappe“.**

<!-- contract:fakes -->
| Nr. | Punkt | Name | Organisationsdienst (P3) | Web-API (P6) |
|---|---|---|---|---|
| 1 | Gescheiterte Dienstaufrufe | `failedServiceCalls` | ja | nein |
| 2 | Einstellbare Uhr | `settableClock` | ja | ja |
| 3 | Betriebsart „Plug-in nicht aktiv“ | `pluginInactive` | ja | ja |
| 4 | Berechnung bei jedem Abruf, nur für den Anleger | `computedAtEveryRetrieve` | ja | ja |
| 5 | Zweites Anlegen derselben `requestId` scheitert | `secondCreateFails` | ja | ja |
| 6 | `LIMIT_REQUESTS` | `limitRequests` | ja | nur einzelne Zeilen |
| 7 | Form der Fehlermeldung | `errorForm` | ja | ja |
| 8 | Host-Datensätze und Rechte | `hostRecordsAndRights` | ja | nein |
| 9 | Zeilen mit Eigentümer, Anleger und Freigaben | `rowsWithOwnerCreatorShares` | ja | nein |
| 10 | Suchen | `searches` | ja | nein |
| 11 | `cleanup.run` und sein Sperrprotokoll | `cleanupRun` | ja | nein |
| 12 | `$select` beachten | `selectHonoured` | nein | ja |
| 13 | Feld des Fehlerobjekts | `errorObjectField` | nein | ja |
| 14 | Schreib- und Löschschutz | `writeAndDeleteGuard` | ja | ja |

- Die Attrappe des Organisationsdienstes bildet alles nach, was das Plug-in von der Plattform braucht. `$select` und das Fehlerobjekt gehören zur Web-API und damit nicht zu ihr.
- Die Attrappe der Web-API baut das Plug-in nicht nach: kein Rechtemodell, keine Suchen, kein Sperrprotokoll. Was das Plug-in antwortet, nimmt sie aus den gemeinsamen Szenarien.
- `LIMIT_REQUESTS` für mehrere Zeilen in einem Aufruf prüft nur die Attrappe des Organisationsdienstes.

**Gemeinsame Szenarien.** Die Datei `testvectors/text-protocol.json` beschreibt Anfragen mit Vorzustand und Erwartung. Die Tests des Plug-ins (P3) und die des Controls (P6) lassen dieselbe Datei laufen: P3 stellt den Vorzustand her, sendet die Anfrage an das Plug-in und vergleicht Zeile oder Fehler; P6 lässt seine Attrappe mit der erwarteten Zeile oder dem erwarteten Fehler antworten und prüft die Reaktion des Controls. So können beide Seiten nicht auseinanderlaufen, ohne dass ein Test es zeigt.

<!-- contract:scenario format -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `file` | `contract`, `schemaVersion`, `description`, `leftOut`, `scenarios` | Felder der Datei. `contract` und `schemaVersion` nennen diesen Vertrag. |
| `leftOut` | `item`, `reason` | Felder eines Eintrags der Liste dessen, was bewusst fehlt: was, und warum. |
| `scenario` | `id`, `runs`, `now`, `caller`, `request`, `before`, `expect` | Pflichtfelder eines Szenarios. |
| `scenarioOptional` | `note`, `transport`, `fault`, `follows`, `session`, `after` | Weitere Felder eines Szenarios. Andere gibt es nicht. |
| `runs` | `organizationService`, `webApi` | Welche Attrappe das Szenario ausführt. Was nur eine der beiden betrifft, nennt nur sie. Ein Szenario mit `transport`, `follows` oder `session` führt allein die Attrappe der Web-API aus, eines für `settings.save` allein die des Organisationsdienstes. |
| `caller` | `userId`, `admin`, `hostRead`, `hostWrite`, `hostCreate` | Der Aufrufer: seine Id, ob er das Verwaltungsrecht (`V`) hat, und seine Rechte am Host-Datensatz (`L`, `S`) und an der Host-Tabelle (`A`). |
| `request` | `kind`, `columns` | Die Anfrage: Anfrageart und die Spalten, die das Control über die sechs festen Spalten der Anfragezeile hinaus sendet (§6.3). |
| `requestMayOverride` | `ayonto_kind`, `ayonto_schemaversion`, `ayonto_requestkind`, `ownerid` | Nennt `request.columns` eine dieser Spalten, gilt der genannte Wert statt dessen, den der Ausführende selbst setzt. So entstehen die Verstöße gegen das Protokoll. |
| `before` | `columnSupported`, `hostRecord`, `rows` | Der Vorzustand: ob die Host-Spalten des Szenarios `U` erfüllen, der Host-Datensatz, den die Anfrage nennt, oder `null`, wenn es keinen gibt, und die Zeilen in `ayonto_text`. |
| `hostRecord` | `plainText`, `createdBy`, `createdOn`, `modifiedBy`, `modifiedOn` | Felder des Host-Datensatzes. |
| `row` | `kind`, `key`, `genuine`, `columns` | Felder einer Zeile im Vorzustand und in `after`. Bei einer Dienstzeile heißt `genuine` wahr: echt, also Eigentümer und Anleger SYSTEM; falsch heißt untergeschoben (§6.4). Eine Anfragezeile ist keine Dienstzeile und gehört ihrem Anleger; bei ihr steht immer `true`, und der Wert sagt nichts. In `after` zählen nur die genannten Spalten; `columns` und `genuine` gleich `null` heißt: Unter dem Schlüssel gibt es keine Zeile. |
| `expect` | `outcome`, `code`, `result`, `outputColumns`, `reaction` | Die erwartete Anfragezeile oder der erwartete Fehler, und die Reaktion des Controls nach `client.reactions`. |
| `expectWithSession` | `afterReread`, `then`, `hint` | Kommt in `expect` dazu, wenn das Szenario `session` trägt: die Zeile, die nach `client.reactions.afterReread` gilt, was das Control danach tut (`then`) und der Hinweis (`hint`). Beide gelten für die Zeile und für den Ausgang der ersten Anfrage (`onceMore`). Hat das Lesen kein Ergebnis, stehen alle drei auf `null`. |
| `outcomes` | `done`, `rejected`, `exception`, `failed`, `notSent` | `done` und `rejected` sind der Status der Zeile. `exception`: `createRecord` scheitert mit dem Code, und es gibt keine Zeile. `failed`: Das Control erhält kein Ergebnis. `notSent`: Das Control sendet die Anfrage nicht. |
| `transports` | `answerLost`, `unanswered`, `pluginInactive`, `retryFails` | Störungen, die nur die Attrappe der Web-API nachbildet: Die Antwort auf das erste Anlegen geht verloren; die Anfrage bleibt über die Zeitgrenze hinaus unbeantwortet; das Plug-in ist nicht aktiv; auch die eine Wiederholung nach `INTERNAL` oder `CONCURRENT_UPDATE` endet mit dem Code aus `fault`. |
| `faults.keyIndexInactive` | `KEY_INDEX_INACTIVE` | Der Index des Alternativschlüssels ist nicht aktiv. |
| `faults.otherInitiatingUser` | `PROTOCOL_CALLER` | `InitiatingUserId` nennt jemand anderen als `UserId`. |
| `faults.serviceCallFails` | `INTERNAL` | Ein Dienstaufruf der Bearbeitung scheitert (Punkt 1 der Regel für Attrappen). |
| `faults.rowChangedSinceRead` | `CONCURRENT_UPDATE` | Eine Dienstzeile hat sich seit dem Lesen geändert (Punkt 1). |
| `session` | `after`, `first`, `baseVersion`, `sequence`, `markdown`, `remembered` | Felder von `session`: die Anfrageart, nach der das Control erneut liest, wie diese erste Anfrage ausging (`first`), die Version B, auf der der Entwurf der Sitzung beruht (`0`: keine), seine Folgenummer n, sein Markdown und, was sie sich gemerkt hat (`remembered`): zuerst das Markdown, das sie mit Version B gelesen hat, dann die Markdowns ihrer früheren Entwürfe in der Reihenfolge, in der sie gesendet wurden. Die Sitzung eines Szenarios hat etwas geändert; was ohne Änderung des Benutzers gilt (`client.storeOnLoad.withoutUserChange`), ist kein Szenario. |
| `sessionFirst` | `failed`, `rejected` | Werte von `first`: Die erste Anfrage ist gescheitert, oder sie wurde mit einem Code abgelehnt. |
| `system` | `SYSTEM` | Dieses Wort steht überall dort, wo die Id des Benutzers SYSTEM stünde; sie ist in jeder Umgebung eine andere. Wer ein Szenario ausführt, setzt seine ein. |
| `covers` | `everyResultCaseOfM1`, `everyRejectionOfM1`, `withoutSettingsRow`, `answerLost`, `unanswered`, `pluginInactive`, `everyReactionClass`, `everyOverride`, `everyAfterFailed`, `everyPageOffCase`, `everyCodeOfCreate`, `everyRereadOutcome`, `onceMoreAfterEachFirstOutcome`, `rereadWithPluginInactive`, `staleToCurrentChain`, `nothingSentAfterPageOff`, `nothingSentAfterFieldOff`, `otherFieldStillSends` | Was die Datei mindestens enthält; ihr Test prüft es. |
| `addedInM2.file` | `contract`, `schemaVersion`, `description`, `replaces`, `leftOut`, `scenarios` | Felder von `testvectors/text-protocol-m2.json`. |
| `addedInM2.replaces` | `id`, `reason` | Felder eines Eintrags der Liste `replaces`: ein Szenario aus `text-protocol.json`, das ab M2 anders ausgeht, und warum. Sein Ersatz trägt dieselbe `id`. |
| `addedInM2.callerOptional` | `hostShare` | Ob der Aufrufer den Host-Datensatz teilen darf. Fehlt es: nein. |
| `addedInM2.beforeOptional` | `people`, `gone`, `shares` | Weiterer Vorzustand außerhalb von `ayonto_text`. |
| `addedInM2.person` | `userId`, `is` | Felder eines Eintrags von `people`: ein Benutzer, für den „es gibt ihn, und er ist aktiv“ nicht gilt. |
| `addedInM2.personIs` | `gone`, `disabled`, `notReadable`, `applicationUser`, `supportUser`, `nonInteractive` | Werte von `is`: Es gibt ihn nicht; er ist deaktiviert; der Aufrufer darf ihn nicht lesen; Anwendungs-, Support- oder nicht interaktives Konto. |
| `addedInM2.gone` | `table`, `recordId` | Felder eines Eintrags von `gone`: ein Host-Datensatz, den es nicht mehr gibt. `recordId` gleich `null` heißt: Die Tabelle gibt es nicht mehr. |
| `addedInM2.share` | `table`, `recordId`, `userId`, `rights` | Felder eines Eintrags von `shares`: was der Datensatz mit der Person teilt. Kein Eintrag heißt: nichts. |
| `addedInM2.rights` | `read`, `write`, `append`, `appendTo`, `delete`, `assign`, `share` | Werte von `rights`, in dieser Reihenfolge. |
| `addedInM2.scenarioOptional` | `outside` | Weiteres Feld eines Szenarios. |
| `addedInM2.outside` | `sharesRevoked`, `deliveriesRequested` | Was die Anfrage bewirkt und `after` nicht zeigt: zurückgenommene Freigaben (`table`, `recordId`, `userId`) und die Schlüssel der Erwähnungen, deren Zustellung das Aufräumen noch einmal anfordert, beides in der Reihenfolge der Schlüssel. Fehlt es, bewirkt sie nichts davon. Dass `mention.register` eine Zustellung anfordert, steht nicht darin: `after` zeigt es. |
| `addedInM2.after` | `everyChangedColumn` | In dieser Datei nennt `after` auch jede Spalte, die sich ändert, und keine Zeile, die gleich bleibt. |
| `addedInM2.covers` | `everyScenarioThatChanged`, `everySwitchCombination`, `everyResultCaseAddedInM2`, `everyRejectionAddedInM2`, `everyRegisterOutcome`, `everyInvalidRecipient`, `bothClosingRules`, `changeOfHour`, `everyConditionOfRequestingAgain`, `extendedShare`, `everyAfterFailedAddedInM2`, `everyClassAddedInM2`, `runLeftOpenByM1` | Was diese Datei mindestens enthält; ihr Test prüft es. |

- `expect.result` ist das Objekt aus `ayonto_result`, mit genau den Feldern des Ergebnisfalls (§6.8). Bei `rejected` ist es leer; nur `DRAFT_OUTDATED` nennt `sequence`. Bei `exception` und `failed` ist es `null`.
- `expect.outputColumns` nennt die Ausgabespalten der Zeile mit ihrem Wert, etwa `ayonto_markdown` bei `field.read`. Liefert die Zeile keine, ist es leer.
- `expect.reaction` ist bei `done` `null`, nach einem Code die Klasse aus §6.1 oder die Vorgabe `keepAndHint`, bei `failed` die Reaktion der Anfrageart. Die Abweichungen je Anfrageart gelten (§6.1): Für `settings.read` ist es nach jedem Scheitern und nach jedem Code `fieldOff`, außer nach denen der Klassen `pageOff` und `retryOnce`. Mit `transport` gleich `pluginInactive` ist es `pageOff`, gleich für welche Anfrageart. Szenarien für `settings.save` tragen `null`: Das Control sendet es in M1 nicht.
- **Mit `transport`** nennt `expect`, was das Control am Ende in der Hand hat. Bei `answerLost` ist das die Zeile, die das eine Lesen direkt nach dem Transportfehler findet (§6.1, Wiederholung), also `done` oder `rejected`; ein zweites Anlegen gibt es dabei nicht. Bei `unanswered` und `pluginInactive` ist es nichts: `failed`. Bei `retryFails` endet auch das zweite Anlegen mit dem Code aus `fault`, und die Anfrage ist gescheitert: `failed`.
- **`fault`** nennt, was auf dem Server geschieht und der Vorzustand nicht zeigt. Die Anfrage endet dann als Ausnahme mit dem Code, den `faults` dazu nennt. Welcher Dienstaufruf bei `serviceCallFails` scheitert und welche Zeile sich bei `rowChangedSinceRead` ändert, wählt, wer das Szenario ausführt; nach Punkt 1 ist das Ergebnis dasselbe. Zusammen mit `transport` steht `fault` nur bei `retryFails`. Eine Anfrage, die gestört oder nicht gesendet wird, hat sonst immer die Form, die der Wächter durchlässt; der Test der Datei prüft es.
- **Verstöße gegen das Protokoll** entstehen aus der Anfrage selbst: aus einer Spalte unter `requestMayOverride`, aus einer Spalte, die die Anfrageart nicht kennt, aus einer fehlenden Pflichtspalte oder aus einem Wert, der Form oder Wertebereich aus §3 nicht hat, etwa einem Wert unter `1` in `ayonto_sequence` oder `ayonto_version`. Der Test der Datei rechnet den Code nach der Reihenfolge des Wächters nach (§6.4): Wo zwei Verstöße zusammentreffen, gilt der frühere. Ein Szenario mit `PROTOCOL_FIELDS` bricht die Form also wirklich; sonst weist der Test es zurück. Nicht ausdrücken lässt sich der Verstoß, dass Id, `ayonto_key` und `ayonto_name` nicht dieselbe `requestId` nennen: Die wählt, wer das Szenario ausführt.
- **`follows`** nennt ein Szenario, das auf derselben Seite vorher lief. Hat es die Seite ausgeschaltet, sendet das Control die Anfrage nicht: `notSent`, mit der Reaktion `pageOff`. Hat es nur sein Feld ausgeschaltet, gilt das für dasselbe Feld; ein anderes Feld sendet wie sonst.
- **`session`** macht aus einem `field.read` das erneute Lesen nach der Anfrage, die `session.after` nennt. `session.first` sagt, wie diese Anfrage ausging, `session.markdown` nennt das Markdown des Entwurfs n, `session.remembered`, was sich die Sitzung seit Version B gemerkt hat: zuerst das Markdown, das sie mit B gelesen hat – es fehlt, wenn B `0` ist –, dann die Markdowns ihrer früheren Entwürfe in der Reihenfolge, in der sie gesendet wurden. `expect.afterReread` nennt die Zeile nach §6.1, `expect.then` und `expect.hint`, was das Control danach tut und zeigt: die Werte der Zeile, außer wo sie eine zweite Anfrage vorsieht und die erste abgelehnt war (`onceMore.afterRejection`). Hat das Lesen kein Ergebnis, sind alle drei `null`. `expect.reaction` folgt dann den Regeln für das erneute Lesen: die Vorgabe, außer für die Klassen unter `classesThatApply`; mit `transport` gleich `pluginInactive` ist es auch hier `pageOff`.
- **Wer ein Szenario ausführt,** setzt die sechs festen Spalten der Anfragezeile selbst (§6.3) und wählt die `requestId`. `request.columns` nennt nur, was dazukommt.
- **Werte.** `kind` nennt Anfrageart und Zeilenart mit ihrem Namen; in Spalten stehen Auswahlwerte als Zahl (§4). Zeiten sind UTC nach ISO 8601, `now` ist die Plug-in-Zeit der Anfrage. `ayonto_data` steht als JSON-Objekt, in der Anfrage wie in Zeilen. Wer das Szenario ausführt, schreibt es ohne Leerraum und in der Reihenfolge der Datei in die Spalte und vergleicht den Inhalt, nicht die Zeichenfolge. Die Szenarien verwenden darin nur ASCII-Zeichen, die kein JSON-Schreiber maskiert; so ist die Größe eines Entwurfs (§9.3) für beide Seiten dieselbe.
- **Leere Spalten.** Eine Spalte, die eine Zeile im Vorzustand nicht nennt, ist leer. In `after` heißt der Wert `null`: Die Spalte ist leer.
- **`after` ist vollständig für Zeilen.** Jede Zeile, die die Anfrage anlegt, ändert oder löscht, steht in `after`. Nicht genannte Zeilen sind unverändert; fehlt `after`, hat die Anfrage außer ihrer eigenen Zeile nichts geschrieben. Spalten, die eine genannte Zeile nicht nennt, sind ungeprüft. Die eigene Anfragezeile steht nie in `after`; für sie gilt `expect`.
- **Kein `after`** trägt ein Szenario, das als Ausnahme endet – alles ist zurückgerollt –, und eines, das nur die Attrappe der Web-API ausführt: Sie hat keinen Zustand, mit dem sie es vergliche. Bei `unanswered` weiß auch niemand, ob die Anfrage gewirkt hat.
- **Wem die Zeilen gehören.** Eine Dienstzeile mit `genuine` wahr gehört SYSTEM und wurde von SYSTEM angelegt. Eine untergeschobene gehört dem Aufrufer. Anfragezeilen im Vorzustand gehören dem Aufrufer. Sie sind bearbeitet und tragen Status und Ablauf, oder sie sind entstanden, als das Plug-in nicht aktiv war: Dann tragen sie keines von beiden und nennen `createdon` (§8.1, „ohne Ablauf“).
- **`createdon`** ist die eine Systemspalte in den Szenarien. Eine Einstellungszeile im Vorzustand nennt sie, weil an ihr `overdue` hängt (§8.1), und eine Anfragezeile ohne Status und Ablauf, weil das Aufräumen sie nach ihrem Alter löscht.
- **Andere Benutzer.** Jeden Benutzer, den ein Szenario nennt, gibt es, und er ist aktiv. Rechte am Host-Datensatz hat nur der Aufrufer, und nur die unter `caller` genannten. Für einen anderen Bearbeiter gilt `S` also als nicht erfüllt; `M` und `C` ergeben sich aus dem Host-Datensatz.
- **`cleanup.run`** nennt keinen Datensatz. `hostRecord` gleich `null` heißt dort: Die Datensätze, auf die Feldzustände zeigen, gibt es nicht mehr.
- **Markdown in den Szenarien.** Formatiert wird nur mit `*`, `~~` und Backtick; ohne diese Zeichen ist ein Markdown sein Klartext. So hält der Test der Datei jedes Markdown gegen den Hash, der daneben steht, ohne Markdown zu rechnen. Was ein Markdown sonst bedeutet, prüfen die Vektoren des Klartext-Kerns (§11).
- **Was bewusst fehlt,** steht in `leftOut`, je Eintrag mit Grund. Der Test der Datei verlangt für jede Klasse, die Vorgabe, jede Abweichung, jede Zeile nach „gescheitert“, jeden Fall von `pageOff`, jeden Ausgang des erneuten Lesens, jeden Ausgang der ersten Anfrage vor einer Zeile mit zweiter Anfrage, ein erneutes Lesen ohne aktives Plug-in, die drei Fälle von `follows` (nichts nach „Seite aus“, nichts nach „Feld aus“ im selben Feld, eine Anfrage in einem anderen) und jeden Code der Tabelle „Ausnahmen“ (§6.12) ein Szenario oder einen Eintrag in dieser Liste. Als Beleg für einen Code, eine Klasse, einen Prüfschritt oder einen Ergebnisfall zählt nur ein Szenario ohne `transport`. Fehlen darf nur, was keine Anfrage als Ausgang haben kann: ein Code, den der Wächter nicht beim Anlegen wirft (Spalte „Bei Nachricht“, §6.12), und die Zeile nach „gescheitert“ einer Anfrageart, die das Control in M1 nicht sendet. Jeden anderen Eintrag weist der Test zurück, auch einen, den der Vertrag nicht kennt. Die Liste ergibt sich damit ganz aus dem Vertrag.
- **Eine Reaktion, die eine weitere Anfrage sendet** (`retryOnce`, `resendOnce`, `rereadOnce`), prüft, wer ein Szenario ausführt, daran, dass genau diese eine Anfrage folgt. Was sie ergibt, ist ein anderes Szenario: `retryFails` für die Wiederholung, die ebenfalls scheitert, `session` für das erneute Lesen.
- **Die Kette von `stale` zu `current`** (`staleToCurrentChain`). Vier Szenarien, von denen jedes mit dem Zustand beginnt, den das vorige hinterlässt: Ein `field.read` meldet `stale`, liefert das Markdown und nennt `draftSequence` `0`, ein `draft.save` legt das übertragene Ergebnis mit der Folgenummer 1 ab, ein `draft.commit` übernimmt es, und ein `field.read` meldet `current` mit diesem Markdown (§6.8, „Ablegen beim Laden“). Der Test der Datei sucht die Kette und vergleicht die Zustände Zeile für Zeile. Dass das Control beim Ablegen beim Laden nach `DRAFT_OUTDATED` nicht erneut sendet, ist kein Szenario: Die Szenarien `draft-save-outdated` und `draft-commit-outdated` nennen die Reaktion der Klasse, die Ausnahme steht in `client.storeOnLoad`. Aus demselben Grund ist auch kein Szenario, was beim Ablegen beim Laden ohne Änderung des Benutzers anders ist (`withoutUserChange`, keine zweite Anfrage): `session` steht für eine Sitzung, in der der Benutzer etwas geändert hat.
- **Der Test der Datei** (`.github/scripts/test_text_protocol_scenarios.py`) hält sie gegen `contract.json`: Anfragearten, Spalten, Auswahlwerte, Codes, Pflichtfelder je Ergebnisfall, Reaktionen, Hashes, Größen und die Abdeckung unter `covers`. Aus dem Vorzustand rechnet er nach: das Ergebnis von `settings.read`; Zustand, Version und Bearbeiter von `field.read`, auch nach einer nachgeholten Übernahme (§6.9); ob der Bearbeiter eines Entwurfs nach der Übernahmeregel darf (§6.6); was aus dem Entwurf wird, den ein `draft.save` ersetzt (§6.8); die neue Version nach `draft.commit` und `settings.save`; den Code, mit dem das Anlegen endet; ob `cleanup.run` ruht, welche Zeilen es löscht und leert, wie weit es kommt und welchen Zustand es in der Sperrzeile hinterlässt; den Ausgang des erneuten Lesens, was darauf folgt und den Hinweis. Ob ein Abschnitt des Aufräumens durch ist, entscheidet er wie §8.1 („Wann ein Abschnitt durch ist“). An `after` prüft er, was eine Anfrage in anderen Zeilen hinterlässt: die Verbrauchszeile nach einem Entwurf, der wächst, den Vermerk `ayonto_stalesince` nach dem ersten Lesen einer veralteten Fassung, die Sperrzeile des Aufräumens, und dass eine Ablehnung außer in dem einen Fall aus §6.12 nichts geschrieben hat.

**Szenarien ab M2.** `testvectors/text-protocol.json` bleibt, wie 2.0 sie ausgeliefert hat: Sie sagt, was ein Plug-in von 2.0 antwortet. Was mit M2 dazukommt oder anders ausgeht, steht in `testvectors/text-protocol-m2.json`, mit demselben Format und den Nachträgen `addedInM2`.

- **Was ein Plug-in von M2 besteht:** alle Szenarien aus `text-protocol.json` außer denen, deren `id` unter `replaces` steht, und alle aus `text-protocol-m2.json`. Dasselbe gilt für ein Control von 2.1 und seine Attrappe. `follows` darf dabei ein Szenario der anderen Datei nennen.
- **Was ein Control von 2.1 dazu besteht:** die unter `replaces` genannten Szenarien in ihrer alten Fassung. So antwortet ihm ein Plug-in von 2.0 (§6.14).
- **Ein Ersatz ändert nur die Erwartung.** Aufrufer, Anfrage, Zeit und Vorzustand sind dieselben. Der Test der Datei prüft das und dass kein anderes Szenario aus M1 anders ausgeht: Eine Zeile oder ein Control aus 2.0 trifft sonst auf dasselbe Verhalten.
- **Der Test der Datei** (`.github/scripts/test_text_protocol_m2_scenarios.py`) rechnet jedes Szenario mit einem Modell nach, das nur `contract.json` und die Regeln dieses Dokuments kennt (`text_protocol_model.py`). Mit dem Vertrag von M1 muss dasselbe Modell genau das ergeben, was `text-protocol.json` sagt.
- **Freigaben** liegen nicht in `ayonto_text`. Die Attrappe des Organisationsdienstes stellt sie aus `shares` her und vergleicht danach mit `outside`. Die der Web-API braucht sie nicht.
- **Angeforderte Zustellungen** zeigt `after` nicht, weil sich kein Wert ändert. Die Attrappe merkt sich deshalb, in welche Erwähnungen `ayonto_deliveryrequestedon` geschrieben wurde, und vergleicht sie bei `cleanup.run` mit `outside`.

### 6.14 Spalten ohne Formatierung

**Ab M2.** Zwei Einstellungen bestimmen, was eine eingebundene Spalte kann: `markdown.enabled` (Vorgabe ja) und `mentions.enabled` (Vorgabe nein). Alle vier Verbindungen sind zulässig:

| `markdown.enabled` | `mentions.enabled` | Was das Feld ist |
|---|---|---|
| ja | nein | Formatierter Text, wie in M1. |
| ja | ja | Formatierter Text mit Erwähnungen. |
| nein | ja | Klartext mit Erwähnungen. |
| nein | nein | Ein einfaches Textfeld. Das Control sendet für das Feld nur `settings.read`, dazu `cleanup.run`, wenn ein Lauf fällig ist (§8.1). |

- **Bestehende Zeilen.** Fehlt `markdown.enabled` in einer Einstellungszeile, gilt ja. Eine Spalte aus 2.0 arbeitet nach dem Update weiter wie zuvor.
- **Ein Weg für das Verzeichnis.** Auch ohne Formatierung liegt das Verzeichnis im Feldzustand und kommt über `draft.save` und `draft.commit` dorthin. `ayonto_plainhash` ist der Hash des Klartexts, `ayonto_markdown` fehlt. Eine neue Eingabe oder eine neue Zeilenart gibt es dafür nicht.
- **Was ein fehlendes Markdown heißt:** Die Fassung hat keine Formatierung. Ob ihr Text leer ist, sagt der Hash. Ein Control von 2.0 lässt die Spalte nur bei leerem Text weg.
- **Das Plug-in fragt nicht nach `markdown.enabled`.** Es legt ab, was es bekommt, mit oder ohne Markdown. Was die Einstellung bewirkt, tut das Control.

<!-- contract:client withoutformatting -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `availableFrom` | `M2` | Ab dieser Ausbaustufe. |
| `text` | `canonicalPlainText` | Der Text ist Klartext in der kanonischen Form (§11). `**` bleibt `**`. Es gibt keine Formatierung und keine Ansichten, und Eingefügtes kommt als Klartext an. |
| `draftOnlyIf` | `textChanged`, `oldOrNewDirectoryNotEmpty` | Das Control sendet `draft.save` nur, wenn beides gilt: Der Benutzer hat den Text geändert, und das Verzeichnis der gelesenen oder das der neuen Fassung nennt jemanden. |
| `nothingToReadIf` | `mentionsOff` | Sind auch Erwähnungen aus, sendet es kein `field.read` und kein `draft.save`. |
| `notSavedHint` | `notShown` | Der Hinweis „Formatierung nicht gespeichert“ (`notSaved`, §6.1) erscheint hier nie, gleich welche Anfrage scheitert: Es gibt keine Formatierung, und der Text steht in der Spalte. |
| `afterReread.lines` | `none` | Nach dem erneuten Lesen gelten die Zeilen aus §6.1 nicht: Sie vergleichen Markdown. |
| `afterReread.text` | `kept` | Der Text der Sitzung bleibt, gleich was das Lesen liefert. |
| `afterReread.directory` | `session`, `read` | Bekannt sind danach die Personen der Sitzung und die der gelesenen Fassung. Tragen zwei denselben Namen, gilt die der Sitzung. |
| `afterReread.then` | `saveWithNextChange` | Das Control sendet nichts nach. Die nächste Änderung sendet wieder `draft.save`, nach `draftOnlyIf`. |
| `afterReread.hint` | `none` | Kein Hinweis. |
| `afterReread.oversize` | `asOnLoad` | Meldet das Lesen `oversize`, gilt dasselbe wie beim Laden (§6.8). |
| `settingsWithoutMarkdown.markdown` | `true` | Nennt das Ergebnis von `settings.read` `markdown` nicht, gilt: Formatierung ja. |
| `settingsWithoutMarkdown.mentions` | `false` | Und Erwähnungen nein, gleich was `mentions.enabled` sagt: Ein Plug-in ohne `markdown` beantwortet `mention.register` nicht. |

**Formatierung ausschalten.** Es wird nichts gelöscht. Hat das Feld eine formatierte Fassung und ist die Formatierung aus, gilt:

- `field.read` liefert sie weiter als `current` oder `stale`. Das Control zeigt den Klartext der Spalte und übernimmt aus dem Ergebnis nur Verzeichnis und Version.
- Wer nur liest oder nichts ändert, ersetzt sie nicht.
- Der erste Entwurf nach einer Textänderung ersetzt sie, und nur, wenn das alte oder das neue Verzeichnis jemanden nennt. Sonst bleibt sie liegen und wird mit der nächsten Änderung des Texts veraltet (§8.1).
- Ein geänderter Text ohne Personen braucht keinen Entwurf. War vorher jemand erwähnt und steht jetzt niemand mehr im Text, sendet das Control einen Entwurf mit leerem Verzeichnis: Seine Übernahme schließt die Episoden (§8.2).

**Erneutes Lesen ohne Formatierung.** Auf dem Spiel steht nur das Verzeichnis, nie der Text: Er steht in der Spalte, und die speichert das Formular.

- Basis und Folgenummer folgen §6.1: Nennt das Ergebnis `version`, beruht der nächste Entwurf auf ihr, und die Folgenummer zählt weiter.
- Hat ein gescheitertes `draft.commit` doch nicht gewirkt, holt schon dieses Lesen die Übernahme nach (§6.9): Der Entwurf passt zum gespeicherten Text, der alte Feldzustand nicht.
- Die Anmeldung einer Erwähnung hängt nicht am Ausgang von `draft.commit` (§6.8.6). Wer gerade erwähnt wurde, bekommt die Nachricht auch dann.

**Formatierung wieder einschalten.** Es gilt der gewöhnliche Weg: Passt der Hash, ist die formatierte Fassung wieder da. Passt er nicht, gilt der Weg für Änderungen von außen, solange die Fassung nicht länger als 7 Tage veraltet ist (§6.8, `field.read`). Meldet `field.read` `plain`, beginnt das Feld mit dem Klartext und behält das Verzeichnis.

**Erwähnungen ausschalten.** Das Control bietet keine Auswahl an und meldet nichts an. Ein vorhandenes Verzeichnis führt es in seinen Entwürfen weiter. Was noch auf `pending` steht, endet bei der Zustellung als `skipped` (§10.2). Offene Episoden schließt weiter die Übernahme.

**2.0 und 2.1 nebeneinander:**

| Fall | Was geschieht |
|---|---|
| Control von 2.0, Plug-in mit M2 | Das Control übergeht `markdown` in `settings.read`. `plain` kennt es nicht und behandelt es wie `none`: Es zeigt den Klartext, sein nächster Entwurf beruht auf der gemeldeten Version. Er nennt niemanden, seine Übernahme schließt also die Episoden des Felds. Bei einer formatierten Fassung führt es das gelesene Verzeichnis unverändert weiter; wen der Benutzer aus dem Text gelöscht hat, der gilt bis zum nächsten Entwurf eines Controls von 2.1 als erwähnt. |
| Control von 2.0 in einer Spalte ohne Formatierung | Es formatiert weiter, denn es kennt die Einstellung nicht. Seine Fassung ist gültig; das neue Control zeigt ihren Klartext. |
| Control von 2.1, Plug-in von 2.0 | `settings.read` nennt `markdown` nicht: Formatierung ja, Erwähnungen nein. Das Control sendet dann nichts, was das Plug-in nicht kennt. |
| Control von 2.1, Zeilen aus 2.0 | Fehlende Einstellungen haben ihre Vorgabe. Fassungen aus 2.0 haben Markdown oder gehören zu leerem Text; `plain` entsteht aus ihnen nie. Erwähnungszeilen gibt es aus 2.0 keine. |
| Plug-in von 2.0 nach einem Rückschritt, Zeilen aus 2.1 | Eine Einstellungszeile mit den neuen Einstellungen kann es nicht lesen. Es gelten die Vorgaben, die Spalte ist also ausgeschaltet, bis sie neu gespeichert wird (§9.2). Freigaben zurücknehmen und übergebene E-Mails bestätigen kann es nicht: Beides gehört **vor** den Rückschritt, wie vor eine Deinstallation (§8.3). |
## 7. Rollen und Sichtbarkeit

<!-- contract:roles -->
| Rolle | Create | Read | Write | Delete | Append | AppendTo | Assign | Share |
|---|---|---|---|---|---|---|---|---|
| `Ayonto Text – Benutzer` | Benutzer | Benutzer | – | Benutzer | – | – | – | – |
| `Ayonto Text – Verwaltung` | Benutzer | Benutzer | Benutzer | Benutzer | – | – | – | – |

- Tiefe „Benutzer“ heißt: nur eigene Zeilen.
- Beide Rollen ergänzen die übrigen Rollen eines Benutzers. Sie geben keinen Zugriff auf Host-Tabellen.
- Die Verwaltungsrolle unterscheidet sich nur durch das Write-Privileg. Es ist das Kennzeichen für das Verwaltungsrecht (`V`). Direkt ändern kann auch die Verwaltung nichts, der Schreibschutz lässt nur das Plug-in zu.
- Keine Rolle enthält Append, AppendTo, Assign oder Share.

**So bleiben fremde Inhalte unsichtbar:**

1. Lesen gilt nur auf Benutzerebene, also für eigene Zeilen.
2. Eigene Zeilen sind ausschließlich Anfragen. Der Wächter lässt Clients nichts anderes anlegen.
3. Dienstzeilen gehören SYSTEM. Keine Rolle der Lösung gibt Zugriff darauf.
4. Ohne Share und Assign kann kein Rolleninhaber eine Zeile weitergeben.
5. Keine Zeile gehört einem Team. Das leistet allein der Wächter: Eine Anfragezeile gehört dem Aufrufer (§6.4), Dienstzeilen gehören SYSTEM. Die Tabelle selbst ließe Teams als Eigentümer zu. Über Teammitgliedschaft wird so nichts sichtbar.
6. **Anfragezeilen enthalten keinen Inhalt.** Eine Anfragezeile verrät, wer wann zu welcher Tabelle, welchem Datensatz und welcher Spalte gefragt hat, dazu Versionsnummern, Zähler und, ab M2 und M3, Kennungen von Erwähnungen und Bildern (§6.1). Markdown, Verzeichnis, Erwähnungsliste, Bild und Einstellungen stehen nie darin. Leseergebnisse entstehen erst beim Abruf, und nur für den, der die Zeile angelegt hat (§6.1).
7. Überwachung ist aus und lässt sich nicht einschalten (§2). Inhalte tauchen nicht im Audit-Protokoll auf.
8. Der Primärname ist der Schlüssel. Ansichten und Suche zeigen keinen Inhalt.

**Wer Anfragezeilen anderer sieht:** Wo Hierarchiesicherheit eingeschaltet ist, sehen Vorgesetzte die Anfragezeilen ihrer Mitarbeiter, also die Angaben aus Nr. 6, aber keinen Inhalt. Dasselbe gilt für den Empfänger, wenn ein Administrator eine Anfragezeile zuweist oder freigibt. Direkte Vorgesetzte erhalten über die Hierarchiesicherheit auch Schreibzugriff auf diese Zeilen; ändern können sie trotzdem nichts, der Schreibschutz lässt nur das Plug-in zu (§6.4). Die Anleitung empfiehlt, `ayonto_text` von der Hierarchiesicherheit auszunehmen. Eine Sicherheitsvoraussetzung ist das nicht (§13, F11).

**Wer alles sieht:** Systemadministratoren und jede fremde Rolle mit organisationsweitem Leserecht auf `ayonto_text` lesen alle Zeilen, auch Dienstzeilen mit Markdown. Das lässt sich in Dataverse nicht verhindern und steht in der Anleitung.

**Wer eine Benachrichtigung außerhalb der Tabelle sieht (ab M2):** Bis ihr Versand bestätigt ist, liegt eine E-Mail als Aktivität in der Umgebung. Wer dort alle E-Mails lesen darf, sieht sie, mit dem Namen des Datensatzes im Betreff. Feldinhalt enthält sie nie. Wem das zu viel ist, der setzt einen eigenen Betreff und Text ohne `{{record}}`. Auch das steht in der Anleitung.

**Spaltensicherheit auf den Inhaltsspalten von `ayonto_text` gibt es bewusst nicht.** Sie verlangte für jeden Benutzer ein Feldsicherheitsprofil und stünde dem Ergebnis-Schritt im Weg, der das Markdown gerade in dieser Spalte ausliefert. Gegen Systemadministratoren hülfe sie nicht.

**Papierkorb:** Ist der Papierkorb der Umgebung eingeschaltet, liegen gelöschte Zeilen dort bis zu 30 Tage; maßgeblich ist die Frist, die in der Umgebung eingestellt ist. So lange zählen sie zum Speicher, und Systemadministratoren können sie dort einsehen, auch gelöschte Dienstzeilen mit Markdown. „Gelöscht“ heißt in diesem Vertrag deshalb nicht „aus der Umgebung entfernt“. Je Tabelle lässt sich der Papierkorb nicht abschalten. Wiederherstellen lehnt die Sperre ab (§6.4), sobald sie im Paket ist (§6.2). Bis dahin kann gelöschte Zeilen zurückholen, wer in der Umgebung wiederherstellen darf. Auch das steht in der Anleitung.

**Die Rollen brauchen den Wächter.** Beide Rollen geben Create, weil das Control seine Anfragen als Zeilen anlegt. Dass ein Rolleninhaber nichts anderes als eine Anfrage anlegen kann, leistet allein der Wächter. Ohne das Plug-in könnte er beliebige Zeilen schreiben, auch unter dem Schlüssel einer Einstellung oder eines Feldzustands. Dagegen gelten zwei Regeln:

- **Rollen nie ohne Wächter ausliefern.** Der Paketprüfer (`.github/scripts/check-release-package.py`) lehnt ein Release ab, das die Rollen enthält, aber den Wächter nicht. Probe-Pakete für eine Entwicklungsumgebung bleiben möglich und tragen eine Warnung.
- **Das Plug-in traut Eigentümer und Anleger, nicht dem Schlüssel.** Eine Zeile unter einem Dienstschlüssel ist nur echt, wenn Eigentümer und `createdby` SYSTEM sind (§6.4). Jede andere behandelt das Plug-in beim Lesen als nicht vorhanden. Schreibt es unter diesem Schlüssel, löscht es sie und legt im selben Vorgang eine neue an, als SYSTEM. Es übernimmt sie nie und weist sie nie zu. Eine vorab untergeschobene Zeile kann so weder gelesen werden noch einen Schlüssel blockieren, und ihr früherer Eigentümer behält keinen Zugriff auf das, was das Plug-in später schreibt. Das gilt auch für Einstellungen und für die Sperrzeile des Aufräumens. Untergeschobene Zeilen, unter deren Schlüssel das Plug-in nie schreibt, bleiben liegen, bis das Aufräumen ihren Schlüsselbereich erfasst. In M1 sind das die Bereiche `d`, `dn`, `f` und `u`, die übrigen folgen in M3 (§8.1).

## 8. Lebenszyklus und Aufräumen

| Zeilenart | entsteht durch | ändert sich durch | endet |
|---|---|---|---|
| Einstellung | `settings.save` | `settings.save` | mit der Lösung. `enabled: false` schaltet nur ab. |
| Feldzustand | die erste Übernahme | jede Übernahme (Version + 1); `field.read` trägt ein und nimmt zurück, seit wann die Fassung veraltet ist (`ayonto_stalesince`, §6.8), und leert sie bei leerem Klartext (§6.9); das Aufräumen leert veraltete Fassungen und Fassungen von Spalten, die nicht mehr unterstützt werden | durch das Aufräumen nach dem Löschen des Host-Datensatzes (M3), sonst mit der Lösung |
| Entwurf | `draft.save` | jedes `draft.save` desselben Bearbeiters, `draft.bind` | bei der Übernahme. Sonst ist er 24 h nach dem letzten Speichern tot. |
| Erwähnung | `mention.register` | Zustellung, Ende der Episode, Aufräumen (abgebrochene Zustellung, Bestätigung der E-Mail), `shares.revoke` | In der Vorgabe nie: Der Verlauf bleibt. In M2 gar nicht. Ab M3 mit eingestellter Aufbewahrungsfrist: Ende der Episode + Frist, aber nie, solange eine Freigabe vergeben ist, und nie die letzte Episode einer Person in einem Feld (§8.2). |
| Bild | `image.upload` | `draft.bind`, jede Übernahme | 24 h, nachdem keine gültige Fassung mehr darauf verweist |
| Anfrage | das Control | nichts | Das Control löscht sie sofort. Sonst ist sie nach 10 Minuten tot. |
| Aufräumstand | das erste `cleanup.run` | jedes `cleanup.run` | mit der Lösung |
| Verbrauch | die erste zählende Anfrage eines Benutzers an einem Tag | jede weitere zählende Anfrage desselben Benutzers an diesem Tag | 48 h nach Beginn des Tages ist sie tot. |

**Tot ist nicht gelöscht.**

- Eine Zeile, deren Ablauf (`ayonto_expireson`) erreicht ist, ist tot. Keine Anfrage liefert oder verwendet sie.
- Fachliche Anfragen löschen nichts nebenbei. Sie übergehen tote Zeilen. Schreiben sie unter demselben Schlüssel neu, überschreiben sie die tote Zeile. Die eine Ausnahme ist die untergeschobene Zeile unter einem Dienstschlüssel: Sie wird beim Schreiben gelöscht und neu angelegt (§6.4).
- Gelöscht wird eine tote Zeile erst vom Aufräumen. Das Aufräumen läuft nur, wenn ein Control es anstößt.
- Wo niemand mehr ein Formular mit dem Control öffnet, räumt niemand auf. Tote Zeilen bleiben dann liegen, bis ein Administrator sie löscht oder die Lösung deinstalliert wird.
- Es gibt ein einziges Kriterium für alle Zeilenarten: `ayonto_expireson` liegt in der Vergangenheit. Ein Administrator kann damit gefahrlos einen eigenen Löschauftrag betreiben; der Löschschutz lässt genau diese Zeilen zu (§6.4). Teil der Lösung ist ein solcher Auftrag nicht (§13, F10).

**Wer löscht was:**

1. **Das Control** löscht seine Anfragezeile, sobald es das Ergebnis gelesen hat. Die Ids seiner offenen Anfragen hält es nur im Speicher der Instanz, nicht im Speicher des Browsers (§6.1). Was liegen bleibt, ist nach 10 Minuten tot und fällt dem Aufräumen zu.
2. **Die Übernahme** löscht den übernommenen Entwurf (§6.6); bei `draft.save` überschreibt ihn der neue. Das ist Teil der Anfrage, kein Aufräumen.
3. **`cleanup.run`** löscht alles Übrige.
4. **Vor der Deinstallation:** siehe §8.3.

### 8.1 `cleanup.run`

**Anstoß.** `settings.read` meldet in `cleanup`, wie es um das Aufräumen steht:

<!-- contract:cleanup reported -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `all` | `lastRunOn`, `due` | Das erhält jeder Rolleninhaber in `cleanup` von `settings.read`. |
| `admin` | `overdue` | Das erhält zusätzlich, wer das Verwaltungsrecht (`V`) hat. |

<!-- contract:says cleanup due -->
- `lastRunOn` ist der Beginn des offenen oder des letzten Laufs (`runStartedOn`, siehe „Stand“). Gab es noch keinen Lauf oder fehlt die Sperrzeile, ist es `null`.
- `due` ist wahr, wenn es noch keinen Lauf gab, wenn ein Lauf offen ist oder wenn der Beginn des letzten mindestens 24 h entfernt ist.
- `overdue` ist wahr, wenn das Ende des letzten beendeten Laufs mindestens 7 Tage entfernt ist. Ist noch kein Lauf beendet – auch dann, wenn jeder Aufruf scheitert und es deshalb nicht einmal die Sperrzeile gibt –, zählt die echte Einstellungszeile der Spalte, nach der gefragt wird: `overdue` ist wahr, wenn ihr Anlegen mindestens 7 Tage entfernt ist. Das ist `createdon` der Zeile, verglichen mit der Plug-in-Zeit; die Einstellungszeile wird nach dem Anlegen nur noch geändert. Hat die Spalte keine echte Einstellungszeile und ist kein Lauf beendet, ist `overdue` falsch.

- **Abstände, nicht Alter.** `due`, `overdue` und beide Regeln für `skipped` messen, wie weit eine gespeicherte Zeit von der Plug-in-Zeit entfernt ist, in beide Richtungen. „Entfernt“ heißt in diesem Abschnitt immer das. Grund: Wer an der Sperre gewartet hat, hat seine Plug-in-Zeit vorher festgehalten. Danach liest er die Zeiten seines Vorgängers, und die liegen kurz in der Zukunft. Er muss trotzdem `skipped` antworten. Und eine Zeit, die eine falsch gestellte Uhr weit in die Zukunft gelegt hat, hält das Aufräumen so nicht auf Dauer auf.

<!-- contract:cleanup overdue -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `after` | `cleanupOverdueDays` | Die Grenze, die den Abstand nennt (§9.1). |
| `since` | `lastFinishedOn` | Gemessen wird ab dem Ende des letzten beendeten Laufs. |
| `withoutFinishedRun` | `settingsRowCreatedOn` | Ist noch kein Lauf beendet: ab dem Anlegen der echten Einstellungszeile der Spalte, nach der gefragt wird (`createdon` der Zeile). |
| `withoutSettingsRow` | `false` | Ist kein Lauf beendet und hat die Spalte keine echte Einstellungszeile, ist `overdue` falsch. |

<!-- contract:says cleanup calls -->
- **In M1 wertet das Control `overdue` nicht aus.** Die Verwaltung liest den Wert mit `settings.read` von Hand (Rezept in der Anleitung). Seit 2.0.1 zeigt ihn die Verwaltungsseite in ihrer Übersicht.
- Ist `due` wahr, sendet das Control `cleanup.run`, im Hintergrund und ohne Wirkung auf das Feld. Das hängt allein an `due`: Es sendet auch, wenn die Spalte nicht eingebunden ist oder keine Einstellungszeile hat. Meldet die Antwort `running`, wartet es 10 s und sendet den nächsten, höchstens 5 Aufrufe hintereinander. Nach `finished` oder `skipped` sendet es nichts mehr.
- **Je Seite, nicht je Instanz, und höchstens eine Folge in 60 Minuten.** Die Instanzen einer Seite teilen sich einen Merker im Speicher des Moduls, nicht im Speicher des Browsers: den Beginn der letzten Folge von Aufrufen. Eine neue Folge beginnt eine Instanz nur, wenn ihr `settings.read` `due` meldet und seit dem Beginn der letzten Folge mindestens 60 Minuten vergangen sind; sie trägt dann ihren Beginn ein, und die anderen senden nichts. Der Merker lebt so lange wie das Modul, in einer App aus einer Seite also über viele Formulare. Er wird nie zurückgesetzt, nur überschrieben. Die Zeit dafür ist die Uhr des Browsers; sie dient nur diesem Abstand.
- **Neben den Feldern.** `cleanup.run` steht in keiner Warteschlange eines Felds (§6.10) und hält keine fachliche Anfrage auf.
- **Nie wiederholt** (§6.1).

**Sperrprotokoll.** Den Stand führt die Sperrzeile `x|cleanup` (§5.7). Jeder Aufruf läuft in diesen fünf Schritten:

<!-- contract:cleanup protocol -->
| Nr. | Schritt | Name | Was geschieht |
|---|---|---|---|
| 1 | Lesen ohne Sperre | `readUnlocked` | Abfrage der Sperrzeile über ihren Schlüssel, als SYSTEM. Sie wartet auf keinen anderen Aufruf. Ist die Zeile echt und trifft eine der beiden Regeln für `skipped` zu, antwortet der Aufruf `skipped` und schreibt nichts. |
| 2 | Sperren | `lock` | Schreibzugriff auf die Sperrzeile, ohne Versionsprüfung: Fehlt sie, legt der Aufruf sie mit dem leeren Stand an. Ist sie echt, schreibt er `ayonto_savedon`. Ist sie untergeschoben, löscht er sie und legt sie neu an (§6.4). Ein zweiter Aufruf wartet an dieser Stelle, bis der erste abgeschlossen ist. |
| 3 | Stand lesen | `readState` | Abfrage der Sperrzeile, jetzt unter der Sperre. Der Aufruf prüft die beiden Regeln für `skipped` noch einmal an diesem Stand. Trifft jetzt eine zu, antwortet er `skipped`. Er hat dann nur `ayonto_savedon` geschrieben. |
| 4 | Arbeiten | `work` | Ist kein Lauf offen, beginnt der Aufruf einen. Dann geht er durch jeden Abschnitt, den der Lauf noch nicht beendet hat, jeweils bis zu dessen Kontingent (siehe „Stückelung und Kontingent“). |
| 5 | Stand schreiben | `writeState` | Der Aufruf schreibt den neuen Stand in die Sperrzeile und antwortet `running` oder `finished`. |

- **Regeln für `skipped`.** Der Aufruf antwortet `skipped`, wenn (a) kein Lauf offen ist und der Beginn des letzten weniger als 60 Minuten entfernt ist, oder (b) der Beginn des letzten Aufrufs, der gearbeitet hat, weniger als 10 s entfernt ist. Regel (b) hält viele gleichzeitig geöffnete Formulare davon ab, nacheinander dieselbe Arbeit zu versuchen.
- **Ohne Versionsprüfung.** Der Schreibzugriff in Schritt 2 prüft die Zeilenversion nicht: Er ist die Sperre, und auf ihn wartet der zweite Aufruf. Das ist die Ausnahme von §6.10. Weil Schritt 1 die Zeile vorher sucht, schreibt Schritt 2 in aller Regel auf eine Zeile, die es gibt. Die eine Ausnahme: Ersetzen zwei Aufrufe zugleich eine untergeschobene Sperrzeile, löscht der zweite eine Zeile, die der erste schon gelöscht hat. Sein Aufruf scheitert dann mit `CONCURRENT_UPDATE`, ohne Wirkung und, wie jedes `cleanup.run`, ohne Wiederholung.
- **Zwei Aufrufe legen die Sperrzeile zugleich an:** Der Alternativschlüssel lässt nur eine zu. Der andere Aufruf scheitert mit `CONCURRENT_UPDATE` und wird, wie jedes `cleanup.run`, nicht wiederholt.
- **Untergeschobene Sperrzeile:** Schritt 1 behandelt sie als nicht vorhanden, Schritt 2 ersetzt sie. Sie kann das Aufräumen so nicht blockieren.
- **Dauer der Sperre:** Sie hält bis zum Ende des Aufrufs. Ein zweiter Aufruf wartet so lange, wie der erste arbeitet. Warten mehrere, summiert sich das: Jeder wartet auf alle vor ihm. Wer danach an die Reihe kommt, antwortet `skipped`, wenn der Beginn des letzten arbeitenden Aufrufs weniger als 10 s entfernt ist (Regel b); sonst arbeitet er selbst. Die Dauer eines arbeitenden Aufrufs begrenzen die Kontingente, die Zahl der Wartenden die Grenze für offene Anfragen (§9.3) und der Merker des Controls.

**Stand.** Er steht als JSON-Objekt in `ayonto_data` der Sperrzeile:

<!-- contract:cleanup state -->
| Feld | Typ | `null` möglich | Bedeutung |
|---|---|---|---|
| `runStartedOn` | Zeitpunkt (UTC, ISO 8601) | ja | Beginn des offenen oder des letzten Laufs. `null`: Es gab noch keinen Lauf. |
| `runOpen` | Ja/Nein | nein | Ob ein Lauf offen ist. |
| `cursors` | Objekt | nein | Je Abschnitt, den der offene Lauf noch nicht beendet hat: der letzte bearbeitete Schlüssel, oder eine leere Zeichenkette, wenn der Abschnitt noch nicht begonnen hat. Leer (`{}`), wenn kein Lauf offen ist. |
| `lastCallOn` | Zeitpunkt (UTC, ISO 8601) | ja | Beginn des letzten Aufrufs, der gearbeitet hat. |
| `lastFinishedOn` | Zeitpunkt (UTC, ISO 8601) | ja | Zeitpunkt, zu dem der letzte Lauf durch alle Abschnitte war. `null`: Noch kein Lauf ist fertig geworden. |

```json
{ "runStartedOn": "2026-01-15T08:00:00Z", "runOpen": true, "cursors": { "stale": "f|account|…", "usage": "" }, "lastCallOn": "2026-01-15T08:00:20Z", "lastFinishedOn": "2026-01-14T07:59:41Z" }
```

- Zeitpunkte sind Plug-in-Zeit (§6.13) in UTC, ohne Sekundenbruchteile.
- **Leerer Stand:** alle Zeitpunkte `null`, `runOpen` falsch, `cursors` leer. So legt Schritt 2 die Zeile an.
- Ein Stand, der sich nicht lesen lässt oder dem ein Feld fehlt, gilt als leerer Stand. Der Aufruf schreibt ihn neu.

<!-- contract:says cleanup run -->
**Lauf.** Ein Lauf geht einmal durch alle Abschnitte. Einen neuen Lauf beginnt ein Aufruf nur, wenn keiner offen ist und der Beginn des letzten mindestens 60 Minuten entfernt ist.

- Beginn: `runStartedOn` ist jetzt, `runOpen` wahr, `cursors` nennt jeden Abschnitt mit leerem Merker.
- Ist ein Abschnitt durch, fällt er aus `cursors`.
- Ist `cursors` leer, ist der Lauf beendet: `runOpen` falsch, `lastFinishedOn` jetzt, Antwort `finished`. Sonst antwortet der Aufruf `running`.
- Jeder Aufruf, der gearbeitet hat, setzt `lastCallOn` auf seinen Beginn.

<!-- contract:says cleanup quota -->
**Stückelung und Kontingent.** Ein Aufruf sieht höchstens 5000 Zeilen an und löscht oder leert höchstens 200.

- Beides teilt er zu gleichen Teilen auf die Abschnitte auf, die der Lauf zu Beginn des Aufrufs noch nicht beendet hat, abgerundet. Bei fünf offenen Abschnitten erhält jeder ein Fünftel: 1000 Zeilen zum Ansehen, 40 zum Löschen und Leeren. In M1 sind es vier Abschnitte.
- Jeder dieser Abschnitte kommt in jedem Aufruf an die Reihe, in der Reihenfolge der Tabelle. Was ein Abschnitt nicht braucht, verfällt.
- **Wann ein Abschnitt durch ist.** Das hängt davon ab, welcher Anteil ausgeschöpft ist:
  - **Ansehen:** Liefert die Abfrage so viele Zeilen, wie der Abschnitt ansehen darf, ist er nicht durch, auch wenn dahinter keine Zeile mehr steht. Der Aufruf weiß das nicht und antwortet `running`; der nächste stellt das Ende fest.
  - **Löschen und Leeren:** Liefert die Abfrage weniger, kennt der Aufruf jede Zeile bis zum Ende des Abschnitts. Er hält dann erst an, wenn sein Anteil verbraucht ist und eine weitere Zeile zu löschen oder zu leeren wäre. Gibt es keine solche mehr, ist der Abschnitt durch, auch wenn der Anteil genau aufgebraucht ist.
- So hungert kein Abschnitt die anderen aus: Auch wenn jemand sehr viele Anfragezeilen angelegt hat, kommen Entwürfe und veraltete Fassungen in jedem Aufruf voran.

**Zugriffsweg.** `ayonto_expireson` hat keinen Index. Das Aufräumen geht deshalb über den Index des Alternativschlüssels: je Abschnitt der Schlüsselbereich einer Zeilenart, aufsteigend nach `ayonto_key`, ab dem Merker des Abschnitts (`cursors`, der letzte bearbeitete Schlüssel).

- Gelesen werden nur Schlüssel, Eigentümer, Anleger und Zeitspalten, im Abschnitt `stale` dazu Host-Tabelle, Host-Datensatz und Host-Spalte. Inhalte liest das Aufräumen nicht.
- Der Abschnitt `stale` fragt nur nach Feldzuständen, die etwas enthalten, und nach untergeschobenen Zeilen. Die Bedingung steht in der Abfrage: `ayonto_markdown` ist gesetzt, oder – ab M2 – `ayonto_plainhash` ist nicht der Hash des leeren Texts, oder Eigentümer oder Anleger ist nicht SYSTEM. Die zweite Bedingung findet Fassungen ohne Formatierung. Ein geleerter Feldzustand kommt so nicht wieder an die Reihe.
- „Ansehen“ heißt: Die Abfrage liefert die Zeile.
- Ob eine Zeile tot ist, entscheidet das Plug-in selbst. So bleibt die Arbeit je Aufruf begrenzt, auch wenn die Tabelle groß ist.

**Abschnitte:**

<!-- contract:cleanup phases -->
| Abschnitt | Name | Schlüsselbereich | Aktion | Ab | Wann | Was geschieht |
|---|---|---|---|---|---|---|
| Verbrauch | `usage` | `u` | löschen | M1 | `expired`, `planted` | Gelöscht wird, was tot ist, und jede untergeschobene Zeile (§6.4). |
| Veraltete Fassungen | `stale` | `f` | leeren | M1 | `columnNotSupported`, `staleTooLong`, `planted` | Geleert wird eine Fassung, deren Spalte `U` nicht mehr erfüllt – sofort, ohne die 7 Tage, und auch eine ohne Markdown –, und eine, deren `ayonto_stalesince` älter als 7 Tage ist. Gelöscht wird jede untergeschobene Zeile (§6.4). |
| Entwürfe | `draft` | `d`, `dn` | löschen | M1 | `expired`, `planted` | Gelöscht wird, was tot ist, und jede untergeschobene Zeile (§6.4). |
| Erwähnungen | `mention` | `m` | erneut anfordern | M2 | `pendingTooLong`, `emailSending`, `planted` | Fordert die Zustellung noch einmal an, wenn sie hängen blieb oder eine E-Mail auf ihre Bestätigung wartet (siehe „Zustellung noch einmal anfordern“). Gelöscht wird nur eine untergeschobene Zeile (§6.4). |
| Anfragen | `request` | `r` | löschen | M1 | `expired`, `noExpiryAndOld` | Gelöscht wird, was tot ist. Tot ist hier auch eine Zeile ohne Ablauf, die älter als 10 Minuten ist: Sie wurde ohne Plug-in angelegt. |

| Wann | Bedeutung |
|---|---|
| `expired` | Die Zeile ist tot: `ayonto_expireson` ist erreicht. |
| `planted` | Die Zeile ist untergeschoben (§6.4). |
| `columnNotSupported` | Die Spalte erfüllt `U` nicht mehr, ohne Zwischenspeicher gefragt. |
| `staleTooLong` | `ayonto_stalesince` ist älter als 7 Tage. |
| `noExpiryAndOld` | Die Zeile hat keinen Ablauf und wurde vor mehr als 10 Minuten angelegt. |
| `pendingTooLong` | Ein Kanal oder die Freigabe steht auf `pending`, und `ayonto_deliveryrequestedon` liegt mehr als 24 h zurück. |
| `emailSending` | `ayonto_emailstatus` ist `sending`. |

- Der Schlüsselbereich ist der Teil des Schlüssels vor dem ersten `|`.
- Die Abschnitte stehen in der Reihenfolge der Schreibzugriffe (§6.10). So hält auch das Aufräumen sie ein.
- Untergeschobene Zeilen löscht das Aufräumen in M1 nur in den Schlüsselbereichen `d`, `dn`, `f` und `u`, ab M2 auch in `m`. Die Sperrzeile ersetzt Schritt 2 des Sperrprotokolls. Eine untergeschobene Einstellung ersetzt das nächste `settings.save`; bis dahin gilt die Spalte als nicht eingebunden.
- **Ein Lauf, der beim Update offen ist,** kennt den Abschnitt `mention` nicht: Er endet ohne ihn, und der nächste Lauf nimmt ihn auf.
- Ab M3 kommen dazu: Bilder, Erwähnungen mit eingestellter Aufbewahrungsfrist (§8.2), Zeilen zu gelöschten Host-Datensätzen, Einstellungen zu gelöschten Tabellen oder Spalten und Zeilen außerhalb der bekannten Schlüsselbereiche. Bis dahin bleiben sie liegen.

**Zustellung noch einmal anfordern (ab M2).** Der Abschnitt `mention` fragt nur nach Zeilen, auf die eine der drei Bedingungen zutrifft; sie stehen in der Abfrage. Er bringt keine Zustellung selbst zu Ende. Er stößt den Schritt `delivery` noch einmal an, und der tut, was §10.2 sagt.

<!-- contract:says requesting again -->
- **Wann:** Die Zustellung wurde vor mehr als 24 h angefordert (`pendingDeliveryHours`), und ein Kanal oder die Freigabe steht noch auf `pending`. Oder die E-Mail steht auf `sending`. Trifft beides zu, genügt ein Schreibzugriff.
- **Wie:** Er schreibt `ayonto_deliveryrequestedon` mit dem Wert zurück, den die Spalte schon hat, und sonst nichts. Der Filter eines Schritts fragt, ob die Spalte im Schreibzugriff steht, nicht, ob sich ihr Wert ändert ([Microsoft Learn](https://learn.microsoft.com/power-apps/developer/data-platform/register-plug-in), „Filtering Attributes“). Der Wert bleibt derselbe, weil Sperrfrist und Fristen an ihm hängen. Eine Zeilenversion prüft er deshalb auch nicht.
- **Warum nicht selbst:** `cleanup.run` ist synchron, und ein Fehler rollt den ganzen Aufruf zurück. Ließe sich eine E-Mail-Aktivität nicht löschen, etwa weil ein Plug-in der Umgebung es verbietet, hinge der Lauf für immer an dieser Zeile. Im asynchronen Schritt bleibt so ein Fehler für sich.
- Jede angeforderte Zustellung verbraucht den Anteil des Abschnitts am Löschen und Leeren. Unter `deleted` und `emptied` zählt sie nicht. Unter `deleted` zählt nur eine gelöschte untergeschobene Zeile.
- `finished` heißt: Die Zustellungen sind angefordert, nicht zu Ende. Ob sie es sind, zeigt der Status der Erwähnung.

**Metadaten vor jedem Zugriff auf eine Host-Tabelle.** Bevor der Abschnitt `stale` eine Host-Tabelle abfragt, fragt er `U` für Tabelle und Spalte: ohne Zwischenspeicher, je Aufruf einmal je Tabelle und Spalte. Er wartet nie auf den Fehler einer Abfrage. Ein gescheiterter Dienstaufruf rollte den ganzen Aufruf zurück, auch den Merker, und der Lauf hinge für immer an derselben Zeile.

- **`U` nicht erfüllt:** Tabelle oder Spalte gibt es nicht mehr, oder die Spalte ist inzwischen geschützt oder hat ein anderes Format. Das Plug-in leert die Fassung sofort, ohne die sieben Tage und ohne die Host-Tabelle zu lesen.
- **Die Auskunft selbst scheitert:** Antwortet die Abfrage der Metadaten nicht oder mit einem Fehler, ist das kein „`U` nicht erfüllt“. Es wird nichts geleert; der Aufruf scheitert, und der nächste fragt neu. Leeren lässt sich nicht zurücknehmen und hängt deshalb nie an einer Auskunft, die fehlt.
- **`U` erfüllt, `ayonto_stalesince` älter als 7 Tage:** Das Plug-in liest den Klartext als SYSTEM, mit einer Abfrage auf den Primärschlüssel, nie mit einem Einzelabruf. Hier handelt es ohne Aufrufer. Liefert die Abfrage keine Zeile, gibt es den Datensatz nicht mehr, und es leert. Passt der Feldzustand wieder und ist der Klartext nicht länger als die Längengrenze, nimmt es nur die Markierung zurück; das verbraucht den Anteil des Abschnitts am Löschen und Leeren, zählt aber nicht als geleert. Sonst leert es.
- **`U` erfüllt, `ayonto_stalesince` leer oder jünger:** nichts.

**Nur, was seit der Abfrage unverändert ist.** Zwischen der Abfrage des Abschnitts und dem Schreibzugriff kann eine andere Anfrage denselben Feldzustand ersetzt haben. Vor dem Leeren liest das Plug-in ihn deshalb über seinen Schlüssel noch einmal. Gibt es ihn nicht mehr oder hat er eine andere Zeilenversion, überspringt das Aufräumen ihn: Es ändert nichts, zählt nichts und scheitert nicht. Eine Fassung, die eben erst entstanden ist, leert es so nie. Ist der Anteil des Abschnitts am Löschen und Leeren schon verbraucht, hält der Abschnitt vor dieser Zeile an und liest weder den Feldzustand noch einmal noch die Host-Tabelle.

**Leeren** heißt: kein Markdown, leeres Verzeichnis, Hash des leeren Texts, Version + 1, Bearbeiter SYSTEM, die Regelversion des Plug-ins, `ayonto_savedon` = Plug-in-Zeit, `ayonto_stalesince` leer.

- Ein geleerter Feldzustand, der nicht zum Klartext passt, gilt beim Lesen als `none` (§6.8) und kommt im Aufräumen nicht wieder an die Reihe.
- Die sieben Tage zählen ab dem ersten Lesen, das die Abweichung bemerkt (§6.8, `field.read`), nicht ab der Änderung von außen.

**Nachträglich geschützte Spalte.** Erhält eine eingebundene Spalte später Spaltensicherheit oder ein anderes Format, erfüllt sie `U` nicht mehr. Solange sie eingebunden ist, lehnen die Anfragen mit Datensatz dann mit `COLUMN_NOT_SUPPORTED` ab. Ist sie abgeschaltet – damit beginnt die Reihenfolge unten –, antworten sie mit `COLUMN_NOT_ENABLED`: `E` steht in jeder Prüfreihenfolge vor `U`. `settings.read` lehnt in keinem der beiden Fälle ab; es meldet `enabled` falsch. Kein `field.read` markiert die Fassungen der Spalte mehr als veraltet. Das Aufräumen leert sie deshalb selbst, im nächsten Lauf und ohne die sieben Tage, auch die ohne Markdown: Ihr Verzeichnis nennt, wer in dem jetzt geschützten Text erwähnt ist.

- Bis dieser Lauf durch den Abschnitt `stale` ist, liegen die Markdown-Kopien des jetzt geschützten Texts weiter in `ayonto_text`. **Dieses Zeitfenster wird hingenommen.** Die mitgelieferten Rollen lesen nur eigene Zeilen und sehen keine Dienstzeile. Betroffen ist allein, wer die Tool-Tabelle organisationsweit lesen darf (§7).
- Das Control stößt einen Lauf erst an, wenn der Beginn des letzten mindestens 24 h entfernt ist, in beide Richtungen gemessen (§8.1), und nur, wenn jemand ein Formular mit dem Control öffnet. So lange können die Kopien liegen. Von Hand gesendet beginnt `cleanup.run` einen Lauf schon, wenn der Beginn des letzten mindestens 60 Minuten entfernt ist.
- **Die Reihenfolge, die das Fenster klein hält:** erst die Spalte abschalten (`settings.save` mit `enabled: false`; danach entstehen keine neuen Fassungen und Entwürfe), dann die Spalte schützen, dann `cleanup.run` von Hand senden, bis die Antwort `finished` lautet. Das Rezept für beide Anfragen steht in der Anleitung.
- Abschalten allein leert nichts (§8), und ein Lauf unmittelbar vor dem Schützen hilft nicht: Er findet nichts zu leeren, und der nächste Lauf beginnt frühestens 60 Minuten nach ihm.
- Dass ein Lauf durch ist, zeigt `settings.read`: `lastRunOn` liegt nach dem Schützen, und `due` ist falsch. Wie lange es vom Schützen bis zum Leeren dauert, misst die Prüfliste (7.7).
- **Entwürfe bleiben bis zu 24 h.** Der Lauf leert Fassungen, keine Entwürfe: Ein Entwurf zu dieser Spalte lebt, bis sein Ablauf erreicht ist, höchstens 24 h nach dem letzten Speichern, und fällt erst danach einem weiteren Lauf zu. **Auch das wird hingenommen.** Ein Entwurf enthält, was sein Bearbeiter selbst geschrieben hat, und ist seiner: Sein Schlüssel nennt ihn, und keine Anfrageart gibt einen Entwurf zurück (§6.8). Nach dem Abschalten entstehen keine neuen. Wer auch die Entwürfe entfernt haben will, sendet `cleanup.run` nach Ablauf der 24 h noch einmal von Hand. Die Prüfliste prüft Fassungen und Entwürfe (7.7).

**Nach sieben Tagen wird eine veraltete Fassung nicht mehr geliefert.** Eine Fassung, deren `ayonto_stalesince` älter als 7 Tage ist, liefert `field.read` niemandem mehr, auch wenn das Aufräumen sie noch nicht geleert hat. Der Zustand ist dann `none`. „Tot“ heißt sie in diesem Vertrag nicht: Tot ist nur eine Zeile, deren Ablauf erreicht ist (§8), und ein Feldzustand hat keinen Ablauf. Dasselbe gilt für den Feldzustand eines Felds, dessen Klartext länger als die Längengrenze ist: `field.read` behandelt ihn wie eine veraltete Fassung (§6.8).

**Löschläufe.** Wer Text von außen aus einer Host-Spalte entfernt – per Import, Flow oder Massenänderung –, entfernt nicht die Markdown-Kopie in `ayonto_text`. Sie bleibt, bis jemand das Feld mit dem Control liest: Ein leerer Klartext leert die Fassung sofort (§6.9), jeder andere macht sie veraltet, und nach sieben Tagen liefert sie niemand mehr; das nächste Aufräumen leert sie. Eine Fassung ohne Formatierung altert dagegen nicht (F84): Sie enthält keinen Text, nur Namen und Ids der Erwähnten, und die nächste Übernahme ersetzt sie. Liest niemand, bleibt die Kopie. Ein Löschlauf, der sichergehen will, sendet deshalb für jeden betroffenen Datensatz ein `field.read` und zum Schluss `cleanup.run`. So steht es auch in der Anleitung.

**Fehler.** Scheitert ein Aufruf, ist alles zurückgerollt, auch der Stand. Damit steht das ganze Aufräumen, nicht nur der Abschnitt mit dem Fehler. Der nächste Aufruf macht an derselben Stelle weiter. Scheitert er dort wieder, hängt der Lauf: `due` bleibt wahr, und sobald das Ende des letzten beendeten Laufs mindestens 7 Tage entfernt ist, meldet `settings.read` der Verwaltung `overdue` – auch dann, wenn schon der erste Aufruf jedes Mal scheitert und es nie einen Lauf gab (siehe „Anstoß“). Das Control wartet nicht auf das Aufräumen, und keine fachliche Anfrage hängt davon ab.

- **Ursache finden:** Ein gescheiterter Aufruf ist eine Ausnahme. Steht das Plug-in-Ablaufprotokoll der Umgebung auf „Ausnahmen“ oder „Alle“, entsteht dafür ein Eintrag; er nennt den Code und, bei `INTERNAL`, den Typnamen der Ausnahme, nie Inhalt (§6.12).
- **Überbrücken:** Bis die Ursache behoben ist, kann ein Administrator die toten Zeilen mit einem eigenen Löschauftrag entfernen: Kriterium „`ayonto_expireson` liegt in der Vergangenheit“ (Prüfliste 5.1). Veraltete Fassungen und Fassungen geschützter Spalten leert so ein Auftrag nicht. Das kann nur `cleanup.run`.
- So steht es auch in der Anleitung.

**Missbrauch.** Jeder Rolleninhaber darf `cleanup.run` senden. Die Anfrage löscht nur, was tot ist. Ein Aufruf ohne fälligen Lauf kostet einen Lesezugriff auf die Sperrzeile, und zwischen zwei Aufrufen, die arbeiten, liegen mindestens 10 s.

### 8.2 Was jede Übernahme zusätzlich tut

<!-- contract:says closing -->
**Episoden schließen (ab M2).** Jede Übernahme liest höchstens 200 offene Episoden des Felds (`openMentionsSeen`, Suche `openMentionsOfField`) und schließt eine Episode, wenn die neue Fassung die Person nicht im Verzeichnis führt und eines davon gilt:
1. Die ersetzte Fassung führte die Person im Verzeichnis. Dann wurde sie aus dem Text entfernt.
2. Auch die ersetzte Fassung führte sie nicht, und die Erwähnung wurde vor mehr als 24 h angemeldet (`unlistedMentionHours`, gemessen an `ayonto_deliveryrequestedon`). Dann wurde das Formular meist verworfen, in dem sie erwähnt war: Ein Entwurf, der sie nennt, ist 24 h nach seinem letzten Speichern tot.

- **Warum nicht einfach jede, die fehlt:** Das Control meldet eine Person oft an, bevor das Formular gespeichert ist. Übernimmt in dieser Zeit jemand anderes eine Fassung, nennt sie die Person nicht. Ihre Episode bliebe sonst geschlossen, obwohl die nächste Fassung sie nennt, und eine zweite Anmeldung benachrichtigte sie doppelt.
- **Der Rest von Nr. 2:** Bleibt ein Formular länger als 24 h offen und wird darin weiter geschrieben, lebt sein Entwurf noch. Übernimmt inzwischen jemand anderes eine Fassung, schließt sie die Episode, obwohl der Entwurf die Person nennt. Benachrichtigt wird sie nur dann noch einmal, wenn sie danach jemand neu auswählt. Das wird hingenommen.
- **Auch wer die Person selbst angemeldet hat, schließt ihre Episode nicht früher.** Seine Fassung beweist nicht, dass er den Namen gelöscht hat: Das Formular speichert einen Text ohne sie, gleich danach wählt er sie aus und verlässt das Feld, und erst dann wird der Entwurf des gespeicherten Texts abgelegt und übernommen. Sie steht im Formular, und das Schließen verwürfe ihre Nachricht. Ob eine solche Episode vorbei ist, entscheidet erst die nächste Anmeldung der Person (§10.1).
- **Was das Schließen schreibt:** `ayonto_episodeopen` wird Nein, jeder Kanal mit `pending` wird `skipped`, eine Freigabe mit `pending` wird `none`. Eine E-Mail auf `sending` bleibt so: Es gibt sie vielleicht schon, und der Schritt muss sie bestätigen und löschen (§10.2). An `ayonto_data` ändert es nichts, auch keinen Code. Eine vergebene Freigabe bleibt: Zurück nimmt sie nur `shares.revoke`.
- Gab es keinen Feldzustand, war das ersetzte Verzeichnis leer.
- Maßgeblich ist die `userId`, nicht der Name.
- Es gilt auch, wenn Erwähnungen für die Spalte inzwischen ausgeschaltet sind.
- **Das Aufräumen übernimmt nichts.** Leert es eine Fassung (§8.1), schließt es keine Episode. Der geleerte Feldzustand nennt niemanden; die nächste Übernahme schließt dann nach Nr. 2.

**Aufbewahrungsfrist (ab M3).** In M2 setzt nichts den Ablauf einer Erwähnung, auch nicht mit `mentions.retentionDays` über `0`. Ab M3 gilt: Der Ablauf ist das Ende der Episode + Frist, aber leer, solange eine Freigabe vergeben ist. Gelöscht wird eine tote Erwähnung nur, wenn es für Person und Feld eine neuere Episode gibt. Die letzte bleibt, geleert bis auf Schlüssel, Nummer und die Spalten, die der Vertrag verlangt. So vergibt das Plug-in nie eine Nummer und damit nie eine `eventId` zweimal.

- **Bilder (nicht verwendet, §5.5):** Das Plug-in sucht im neuen Markdown nach `ayonto-image:<imageId>` (`imageReference`, §5.5). Bilder des Felds, auf die verwiesen wird, verlieren ihren Ablauf. Alle anderen erhalten einen Ablauf in 24 h, wenn sie noch keinen haben.

### 8.3 Was nach der Deinstallation bleibt

Die verwaltete Lösung entfernt, was sie mitgebracht hat. Alles andere bleibt, bis jemand es entfernt.

| Rückstand | verschwindet durch |
|---|---|
| Tabelle `ayonto_text` mit allen Zeilen: Markdown, Verzeichnisse, Erwähnungen, Bilder, Einstellungen | die Deinstallation |
| Plug-in und seine Schritte, Rollen, Ansicht, Verwaltungsseite (seit 2.0.1) | die Deinstallation |
| Bilder in `msdyn_richtextfile` (ab 2.2.1) | nichts. Die Tabelle gehört nicht zur Lösung, und ihre Zeilen bleiben (§5.5). Im Klartext der Host-Spalte stehen weiter Name und Id: `[Bild: Name (Id)]`. |
| Zuweisungen der Rollen an Benutzer und Teams | die Deinstallation mit den Rollen. Ob sie vorher entfernt werden müssen, zeigt die Prüfliste. |
| Gelöschte Zeilen im Papierkorb der Umgebung | den Ablauf der dort eingestellten Frist, bis zu 30 Tage. Ob die Deinstallation ihn leert, zeigt die Prüfliste. |
| Freigaben auf Host-Datensätze, die eine Erwähnung vergeben hat (M2) | Zurücknehmen **vor** der Deinstallation: erst die Erwähnungen in allen Spalten ausschalten und laufende Zustellungen abwarten, sonst entstehen dabei neue Freigaben. Dann `shares.revoke` (§6.8.12), bis die Antwort `done` lautet: über die Verwaltungsseite oder von Hand. Danach weiß niemand mehr, welche Freigaben vom Tool stammen; sie bleiben, bis jemand sie von Hand entfernt. |
| Von Hand erweiterte oder weitergegebene Freigaben | nichts. Das Tool kennt nur, was es selbst vergeben hat. |
| In-App-Benachrichtigungen (M2) | ihren Ablauf, in der Vorgabe nach 14 Tagen |
| Zugestellte E-Mails und Teams-Nachrichten (M2) | nichts. Sie liegen in Postfächern und Kanälen. |
| E-Mail-Aktivitäten (M2) | den Schritt `delivery`, sobald der Versand bestätigt oder gescheitert ist, spätestens beim ersten Aufräumen, das mehr als 72 h nach dem Anmelden läuft (§10.2). Angestoßen wird er nur von `cleanup.run`: Wo niemand mehr ein Formular öffnet, bleibt die Aktivität liegen. **Vor** der Deinstallation also `cleanup.run` senden, bis keine Erwähnung mehr auf `sending` steht. Ein neuer Lauf beginnt frühestens 60 Minuten nach dem letzten (§8.1). Zusammen dauert das höchstens gut 73 h, und die Erwähnungen dürfen schon ausgeschaltet sein. Wer nicht wartet, behält die letzten. Eine Aktivität, deren Löschen die Umgebung verweigert, bleibt immer: Sie gehört SYSTEM und hat keinen Bezug, und ein Administrator muss sie von Hand entfernen. |
| Systemaufträge: asynchrone Zustellläufe (M2; erledigte löscht die Plattform sofort), der Auftrag für den Index des Alternativschlüssels, ein Löschauftrag eines Administrators samt Verlauf | die Aufbewahrung der Umgebung für Systemaufträge. Einen eigenen Löschauftrag entfernt der Administrator. |
| Einträge im Plug-in-Ablaufprotokoll | von selbst nach rund 24 Stunden. Sie enthalten keinen Inhalt (§6.12). |
| Eintrag der Tabelle in der Ausnahmeliste der Hierarchiesicherheit | die Deinstallation mit der Tabelle. Ob ein Rest in der Einstellung bleibt, zeigt die Prüfliste. |
| Optionale Teams-Solution (nach 2.1) mit ihrer Tabelle `ayonto_teamsmessage` | ihre eigene Deinstallation |
| Bindung des Controls an Spalten auf Host-Formularen | Entfernen **vor** der Deinstallation. Sonst scheitert sie an der Abhängigkeit. |
| Was Kunden selbst auf `ayonto_text` gebaut haben: Ansichten, Flows, Berichte, Rollen mit Rechten an der Tabelle | Entfernen vor der Deinstallation. Abhängigkeiten halten sie sonst auf. |
| Der Klartext in den Host-Spalten | nichts. Er bleibt, und das ist der Zweck: Die Daten des Kunden sind ohne das Tool vollständig. |

## 9. Grenzen und Einstellungen

### 9.1 Feste Grenzen

<!-- contract:limits -->
| Grenze | Wert | Einheit | Bedeutung |
|---|---|---|---|
| `markdownMaxLength` | 10000 | Zeichen | Längengrenze: längstes Markdown und längster Klartext eines Felds. Gezählt werden UTF-16-Einheiten, nachdem `CRLF` und `CR` auf `LF` angeglichen sind (`plainText.lengthCounted`, §11). Den Wert legt der Klartext-Kern fest. |
| `jsonMaxLength` | 1048576 | Zeichen | Längstes JSON in `ayonto_data` und `ayonto_result`. |
| `draftDataMaxLength` | 65536 | Zeichen | Längstes `ayonto_data` einer `draft.save`-Anfrage (§5.3). |
| `imageMaxBytes` | 737280 | Bytes | Größte Bilddatei. Ihr Base64 lässt 65536 Zeichen der Inhaltsspalte frei (§12). |
| `keyMaxLength` | 400 | Zeichen | Längster Schlüssel. |
| `directoryMaxEntries` | 200 | Einträge | Höchstzahl der Personen in einem Verzeichnis. |
| `mentionListMaxEntries` | 200 | Einträge | Höchstzahl der Erwähnungen, die `mention.list` liefert. |
| `openRequestsPerUser` | 50 | Zeilen | Höchstzahl nicht abgelaufener Anfragezeilen je Benutzer. |
| `unboundDraftsPerUser` | 20 | Zeilen | Höchstzahl der Entwürfe je Benutzer für noch nicht gespeicherte Datensätze. |
| `unboundImagesPerUser` | 40 | Zeilen | Höchstzahl der Bilder je Benutzer für noch nicht gespeicherte Datensätze. |
| `dailyBytesPerUser` | 67108864 | Bytes | Tagesmenge: so viel darf ein Benutzer an einem Tag mit `draft.save` und `image.upload` zusammen zusätzlich ablegen (§9.3). |
| `usageRowTtlHours` | 48 | Stunden | Lebensdauer einer Verbrauchszeile, gerechnet ab Beginn ihres Tages. |
| `requestTtlMinutes` | 10 | Minuten | Lebensdauer einer Anfragezeile. |
| `callTimeoutSeconds` | 30 | Sekunden | Längste Zeit, die das Control auf einen Aufruf wartet. Eine spätere Antwort verwirft es (§6.1). |
| `createAttempts` | 2 | Aufrufe | So oft legt das Control die Zeile einer Anfrage höchstens an (§6.1). |
| `retrieveAttempts` | 2 | Aufrufe | So oft liest das Control die Zeile einer Anfrage höchstens, nachdem das Anlegen gelungen ist (§6.1). |
| `draftTtlHours` | 24 | Stunden | Lebensdauer eines Entwurfs nach dem letzten Speichern. |
| `unboundImageTtlHours` | 24 | Stunden | Lebensdauer eines Bilds, auf das keine gültige Fassung verweist. |
| `adoptionGraceSeconds` | 120 | Sekunden | So lange nach dem Speichern des Host-Datensatzes darf ein Entwurf noch gespeichert worden sein, um für den Speichernden zu zählen (§6.6). |
| `staleVersionDays` | 7 | Tage | So lange bleibt eine Fassung liegen, die nicht mehr zum Klartext passt (§8). |
| `metadataCacheMinutes` | 5 | Minuten | So lange merkt sich das Plug-in höchstens Spaltenmetadaten und den Zustand des Schlüsselindex. |
| `cleanupRowsPerCall` | 200 | Zeilen | So viele Zeilen löscht oder leert ein `cleanup.run` höchstens. |
| `cleanupScanRowsPerCall` | 5000 | Zeilen | So viele Zeilen sieht ein `cleanup.run` höchstens an. |
| `cleanupIntervalMinutes` | 60 | Minuten | Kleinster Abstand zwischen dem Beginn zweier Aufräumläufe, in beide Richtungen gemessen (§8.1). |
| `cleanupDueHours` | 24 | Stunden | So weit muss der Beginn des letzten Aufräumlaufs entfernt sein, in beide Richtungen gemessen, damit der nächste fällig ist und das Control ihn anstößt (§8.1). |
| `cleanupCallsInARow` | 5 | Aufrufe | So viele `cleanup.run` sendet ein Control höchstens hintereinander. |
| `cleanupCallGapSeconds` | 10 | Sekunden | Kleinster Abstand zwischen dem Beginn zweier Aufrufe, die arbeiten, in beide Richtungen gemessen (§8.1). Ein Aufruf, der näher liegt, wird übersprungen; so lange wartet das Control vor seinem nächsten. |
| `cleanupOverdueDays` | 7 | Tage | So weit muss das Ende des letzten beendeten Aufräumlaufs entfernt sein, in beide Richtungen gemessen, damit `settings.read` der Verwaltung `overdue` meldet. Solange kein Lauf beendet ist, zählt das Anlegen der Einstellungszeile (§8.1). |
| `adoptionCandidates` | 10 | Zeilen | So viele Entwürfe eines Felds sieht die nachgeholte Übernahme höchstens an. |
| `settingsMaxLength` | 1000000 | Zeichen | Größte Länge der vollständigen Einstellungen einer Spalte, samt Vorgaben, als JSON. |
| `templatesMaxEntries` | 50 | Einträge | Höchstzahl der Vorlagen je Einstellungszeile. |
| `allowedHostsMaxEntries` | 50 | Einträge | Höchstzahl der Bild-Hosts je Einstellungszeile. |
| `allowedHostMaxLength` | 253 | Zeichen | Längster Eintrag von `images.allowedHosts` (§9.2). |
| `retryLaterSeconds` | 60 | Sekunden | Wartezeit der Klasse `later`: So lange sendet das Control nach einer erreichten Grenze nicht erneut, und danach nur mit einer neuen Änderung (§6.1). |
| `openMentionsSeen` | 200 | Zeilen | So viele offene Erwähnungen eines Felds sieht eine Anfrage höchstens an (§6.5, §8.2). |
| `unlistedMentionHours` | 24 | Stunden | So lange bleibt eine Erwähnung offen, deren Empfänger in keiner Fassung steht (§8.2), und so lange gilt sie bei der nächsten Anmeldung nicht als vorbei (§10.1, Nr. 2). |
| `pendingDeliveryHours` | 24 | Stunden | So lange darf eine Zustellung oder eine Freigabe auf `pending` stehen. Danach stellt der Schritt nichts mehr zu und setzt sie auf `failed` (§10.2). |
| `emailConfirmationHours` | 72 | Stunden | So lange wartet eine übergebene E-Mail auf ihre Bestätigung, gemessen ab der Anforderung der Zustellung. Der erste Lauf danach beendet das Warten (§10.2). |
| `sharesPerCall` | 50 | Zeilen | So viele Freigaben sieht ein `shares.revoke` höchstens an. |
| `inAppTitleMaxLength` | 256 | Zeichen | Längster Titel einer In-App-Benachrichtigung nach dem Einsetzen der Platzhalter (§10.3). |
| `inAppBodyMaxLength` | 500 | Zeichen | Längster Text einer In-App-Benachrichtigung nach dem Einsetzen der Platzhalter. |
| `emailSubjectMaxLength` | 200 | Zeichen | Längster Betreff einer E-Mail nach dem Einsetzen der Platzhalter. |
| `teamsTitleMaxLength` | 200 | Zeichen | Längster Titel und längster Linktext einer Teams-Nachricht nach dem Einsetzen der Platzhalter. |
| `teamsBodyMaxLength` | 4000 | Zeichen | Längster Text einer Teams-Nachricht nach dem Einsetzen der Platzhalter. |

### 9.2 Einstellungen je Spalte

Sie stehen als JSON-Objekt in `ayonto_data` der Einstellungszeile. Ein Punkt im Namen trennt verschachtelte Objekte: `mentions.inApp.title` ist `{"mentions": {"inApp": {"title": …}}}`. „Max“ ist bei Texten die Länge in UTF-16-Einheiten, bei Listen die Zahl der Einträge.

<!-- contract:settings -->
| Einstellung | Typ | Vorgabe | Min | Max | Bedeutung |
|---|---|---|---|---|---|
| `enabled` | Ja/Nein | nein | – | – | Die Spalte nutzt das Tool. |
| `markdown.enabled` | Ja/Nein | ja | – | – | Die Spalte arbeitet mit Formatierung. Nein: Klartext, und Erwähnungen, wenn sie eingeschaltet sind (§6.14). Ab M2. |
| `mentions.enabled` | Ja/Nein | nein | – | – | Erwähnungen werden angemeldet und zugestellt. |
| `mentions.graceSeconds` | Ganzzahl | 5 | 0 | 60 | Karenzzeit, die das Control vor dem Anmelden wartet. |
| `mentions.appId` | Text | leer | – | 36 | Id der App, die der Link in der Nachricht öffnet. Leer: Standard-App. |
| `mentions.inApp.enabled` | Ja/Nein | ja | – | – | In-App-Benachrichtigung zustellen. |
| `mentions.inApp.title` | Text | leer | – | 200 | Titel der In-App-Benachrichtigung. |
| `mentions.inApp.body` | Text | leer | – | 1000 | Text der In-App-Benachrichtigung. |
| `mentions.inApp.expiryDays` | Ganzzahl | 14 | 1 | 90 | Tage, bis die In-App-Benachrichtigung verschwindet. |
| `mentions.email.enabled` | Ja/Nein | nein | – | – | E-Mail zustellen. |
| `mentions.email.senderQueueId` | Text | leer | – | 36 | Id der Warteschlange, die die E-Mail sendet. Ihr Postfach muss genehmigt sein. Pflicht, wenn die Spalte, ihre Erwähnungen und deren E-Mail eingeschaltet sind (§9.2). Ab M2. |
| `mentions.email.subject` | Text | leer | – | 200 | Betreff der E-Mail. |
| `mentions.email.body` | Text | leer | – | 4000 | Text der E-Mail. |
| `mentions.email.linkText` | Text | leer | – | 200 | Text des Links in der E-Mail. |
| `mentions.teams.enabled` | Ja/Nein | nein | – | – | Erwähnungen an die optionale Teams-Solution übergeben. |
| `mentions.teams.title` | Text | leer | – | 200 | Titel der Teams-Nachricht. |
| `mentions.teams.body` | Text | leer | – | 1000 | Text der Teams-Nachricht. |
| `mentions.teams.linkText` | Text | leer | – | 200 | Text des Links in der Teams-Nachricht. |
| `mentions.share.enabled` | Ja/Nein | nein | – | – | Der erwähnten Person Lesezugriff auf den Host-Datensatz geben. |
| `mentions.maxPerInitiatorPerHour` | Ganzzahl | 30 | 1 | 500 | Höchstzahl der Erwähnungen je Auslöser und voller Stunde (UTC), über alle Spalten gezählt. |
| `mentions.cooldownMinutes` | Ganzzahl | 60 | 0 | 10080 | Sperrfrist, bevor dieselbe Person am selben Datensatz erneut benachrichtigt wird. |
| `mentions.maxRecipientsPerField` | Ganzzahl | 20 | 1 | 200 | Höchstzahl offener Erwähnungen je Feld. |
| `mentions.retentionDays` | Ganzzahl | 0 | 0 | 3650 | Aufbewahrungsfrist beendeter Erwähnungen in Tagen. `0`: Sie laufen nicht ab. |
| `images.enabled` | Ja/Nein | nein | – | – | Bilder dürfen hochgeladen werden. Ab 2.2.1 für Bilder in `msdyn_richtextfile` (§5.5). |
| `images.maxBytes` | Ganzzahl | 737280 | 1024 | 737280 | Größte Bilddatei in Bytes. Nicht verwendet (§5.5). |
| `images.maxPerField` | Ganzzahl | 20 | 1 | 100 | Höchstzahl der Bilder je Feld. Nicht verwendet (§5.5). |
| `images.allowedHosts` | Liste | leer | – | 50 | Hosts, von denen externe Bilder geladen werden dürfen. Form der Einträge siehe unten. Nicht verwendet: Externe Bilder lädt das Control nie (§5.5). |
| `templates` | Liste | leer | – | 50 | Textvorlagen. |

<!-- contract:says settings values -->
- **Platzhalter in Texten:** `{{actor}}` (Name des Auslösers), `{{record}}` (Primärname des Datensatzes), `{{table}}` (Anzeigename der Tabelle), `{{field}}` (Anzeigename der Spalte). Kein Platzhalter liefert Text aus dem Feld. Einen leeren Text ersetzt die Zustellung durch den Standardtext, wie sie Platzhalter einsetzt und wo sie kürzt, steht in §10.3.
- **Absender der E-Mail (ab M2):** `mentions.email.senderQueueId` ist leer oder eine UUID, klein geschrieben und ohne Klammern; alles andere ist `SETTINGS_INVALID`. Sind die Spalte, ihre Erwähnungen und deren E-Mail eingeschaltet, darf sie nicht leer sein. Beim Lesen einer gespeicherten Zeile gilt diese zweite Regel nicht: Eine Zeile aus 2.0 mit eingeschalteter E-Mail und ohne Absender bleibt lesbar, und die Zustellung scheitert dann mit `SENDER_MISSING` (§10.2). Der Wert geht nur an die Verwaltung.
- **Obergrenzen werden nie gesenkt.** Eine gespeicherte Zeile, die das Plug-in nicht lesen kann – ein Wert über dem Max, ein unbekanntes Feld –, zählt wie die Vorgaben. Damit ist die Spalte ausgeschaltet. Ein kleineres Max schaltete also beim Update Spalten ab. Deshalb bleibt etwa `mentions.inApp.body` bei 1000, obwohl die Zustellung auf 500 kürzt.
- **Vorlagen:** `{"id": "<UUID>", "name": "…", "markdown": "…"}`. `name` hat 1 bis 100 UTF-16-Einheiten. `markdown` ist höchstens so lang wie die Längengrenze (§9.1), gezählt wie sie: nach dem Angleichen der Zeilenenden (§11). Vorlagen gehen an jeden Rolleninhaber (§6.8, `settings.read`) und dürfen nichts Vertrauliches enthalten.
- **Bild-Hosts:** Hostnamen klein geschrieben, ohne Schema, Port und Pfad. Je Eintrag 1 bis 253 Zeichen aus `a` bis `z`, `0` bis `9`, `-` und `.` (`allowedHostMaxLength`); internationale Namen stehen in ihrer ASCII-Form. Alles andere ist `SETTINGS_INVALID`. Die Liste ist nicht verwendet (§5.5): Externe Bilder lädt das Control nicht.
- Unbekannte Felder führen zu `SETTINGS_INVALID`. Ebenso ein Name, der im selben Objekt doppelt vorkommt, ein Name mit einem Punkt – `{"mentions.enabled": true}` ist nicht die verschachtelte Form – und JSON, das tiefer verschachtelt ist, als das Plug-in liest. Keiner dieser Fälle ist `PROTOCOL_FIELDS`: Der Schreibweise nach sind es JSON-Objekte (§6.4).

**Was `settings.read` liefert.** Die Teile des Ergebnisses und woher ihre Werte kommen (§6.8). Der Vertrag führt sie unter `resultParts` der Anfrageart:

<!-- contract:settingsread parts -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `mentions` | `enabled`, `graceSeconds`, `maxRecipientsPerField` | Diese Einstellungen unter `mentions` (§9.2). |
| `images` | `enabled`, `maxBytes`, `maxPerField`, `allowedHosts` | Diese Einstellungen unter `images` (§9.2). |
| `templates` | `stored` | Die gespeicherten Vorlagen, jede mit `id`, `name` und `markdown`. |
| `limits` | `markdownMaxLength`, `draftDataMaxLength`, `directoryMaxEntries`, `imageMaxBytes` | Diese Grenzen aus §9.1, jede mit ihrem Wert. |
| `cleanup` | `cleanup.reported` | Die Felder aus `cleanup.reported` (§8.1). |
| `settings` | `storedWithoutTemplates` | Die gespeicherten Einstellungen ohne `templates`. |
| `markdown` | `enabled` | Ab M2: diese Einstellung unter `markdown` (§9.2). |

**Ohne Einstellungszeile.** Für eine Spalte ohne echte Einstellungszeile gelten die Vorgaben der Tabelle, und `settings.read` liefert sie (§6.8):

<!-- contract:settingsread norow -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `enabled` | `false` | Die Spalte gilt als nicht eingebunden. |
| `version` | `0` | Der Zähler ohne Zeile. |
| `values` | `defaults` | `markdown`, `mentions`, `images`, `templates` und, für die Verwaltung, `settings` tragen die Vorgaben der Tabelle. |

### 9.3 Grenzen gegen Missbrauch

<!-- contract:says quotas -->
- **Anfragen:** höchstens 50 nicht abgelaufene Anfragezeilen je Benutzer (`LIMIT_REQUESTS`, §6.4).
- **Entwürfe für neue Datensätze:** höchstens 20 je Benutzer (`LIMIT_DRAFTS`).
- **Bilder für neue Datensätze:** höchstens 40 je Benutzer (`LIMIT_DRAFT_IMAGES`). Ohne diese Grenze könnte jeder, der in einer Host-Tabelle anlegen darf, unter immer neuen `draftId`s beliebig viel ablegen.
- **Tagesmenge:** höchstens 67108864 Bytes je Benutzer und Tag (UTC), für `draft.save` und, ab M3, `image.upload` zusammen (`LIMIT_DAILY_BYTES`). Entwürfe gibt es je Datensatz; ohne diese Grenze könnte jemand mit Schreibrecht an vielen Datensätzen die Datenbank füllen.
  - Gezählt wird, was eine Anfrage **zusätzlich** ablegt: bei einem neuen Entwurf seine Größe, bei einem ersetzten nur, was er größer geworden ist, bei einem neu angelegten Bild seine Größe. Ein toter Entwurf zählt als nicht vorhanden.
  - Größe ist die Zahl der UTF-16-Einheiten mal zwei: bei einem Entwurf von Markdown und `ayonto_data`, bei einem Bild vom Base64. So belegt Text die Datenbank. Die Größe eines Entwurfs steht in `ayonto_size`.
  - Gezählt wird, was in der Entwurfszeile steht. Das Plug-in legt `ayonto_data` der Anfrage unverändert ab, Zeichen für Zeichen, und zählt diese Zeichen. Fehlt `ayonto_data`, schreibt es `{"directory":[]}` und zählt dessen 16 Zeichen. So kommen Plug-in, Control und Attrappen für denselben Entwurf auf dieselbe Größe.
  - Den Stand führt die Verbrauchszeile (§5.8). Das Plug-in schreibt sie **sperrend**, wie die Sperrzeile des Aufräumens (§8.1), in vier Schritten: (1) Abfrage nach dem Schlüssel. (2) Schreibzugriff ohne Versionsprüfung: Fehlt die Zeile, legt es sie mit Verbrauch 0 an; ist sie untergeschoben, ersetzt es sie (§6.4); sonst schreibt es `ayonto_savedon`. Dieser Schreibzugriff ist die Sperre. (3) Erst danach liest es den Verbrauch und prüft die Grenze. (4) Es setzt den neuen Wert. Danach schreibt es den Entwurf (§6.10).
  - Gleichzeitige `draft.save` eines Benutzers, etwa aus drei Feldern eines Formulars, werden so eingereiht, nicht abgelehnt.
  - **Ohne Zuwachs kein Schreibzugriff.** Legt die Anfrage nichts zusätzlich ab, fasst das Plug-in die Verbrauchszeile nicht an und prüft die Grenze nicht. Solche Anfragen warten auf niemanden.
  - **Wettlauf beim ersten Anlegen am Tag:** Legen zwei Anfragen die Zeile zugleich an, lässt der Alternativschlüssel nur eine zu. Die andere endet mit `CONCURRENT_UPDATE`; die eine Wiederholung des Controls findet die Zeile dann vor (§6.10).
  - Die Grenze ist großzügig: Tippen lässt einen Entwurf nur um wenige Zeichen wachsen. Wer sie erreicht, kann den Klartext weiter bearbeiten. Was den Entwurf wachsen ließe, legt das Plug-in bis zum Tageswechsel (UTC) nicht mehr ab; das Control behält seinen Stand und sendet frühestens nach 60 s und nur mit einer neuen Änderung erneut (§6.1, Klasse `later`).
- **Verzeichnis:** `ayonto_data` einer `draft.save`-Anfrage ist auf 65536 Zeichen begrenzt (§5.3). Die Spalte fasst sechzehnmal so viel.
- **Erwähnungen (ab M2):** Sperrfrist je Datensatz und Empfänger, Höchstzahl offener Erwähnungen je Feld, Höchstzahl je Auslöser und Stunde. Der Empfänger muss ein aktives Konto einer Person und für den Auslöser lesbar sein. Sich selbst kann niemand erwähnen. Gezählt wird im Plug-in, nicht im Control.
  - **Je Auslöser und Stunde** zählt die Verbrauchszeile (`ayonto_data`, §5.8), über alle Spalten zusammen. Der erlaubte Wert ist der der Spalte, in der gerade erwähnt wird. Die Stunde ist die volle Stunde in UTC. Nennt die Zeile eine andere, fehlt die Angabe oder lässt sie sich nicht lesen, beginnt die Zahl bei 0.
  - Die Zeile schreibt das Plug-in sperrend, in denselben vier Schritten wie bei der Tagesmenge. Schritt 2 legt eine fehlende Zeile mit Verbrauch `0` an. In Schritt 4 setzt es die neue Zahl; `ayonto_size` bleibt, wie sie ist. Was `duplicate` ergibt oder vorher abgelehnt wird, zählt nicht.
  - **Je Feld** ist die Grenze ein Schutz, keine genaue Zahl: Zwei Anmeldungen zugleich können sie um eine überschreiten. Dieselbe Person entsteht auch dann nur einmal; dafür sorgt der Schlüssel.
  - **Die Sperrfrist** ist ebenso wenig genau. Melden zwei Anfragen dieselbe Person im selben Moment in zwei Spalten eines Datensatzes an, sieht keine die Erwähnung der anderen, und die Person bekommt zwei Nachrichten. Das wird hingenommen.
  - **Beim Stundenwechsel** kann die Zählung einmal neu beginnen: Wartet eine Anfrage von kurz vor der vollen Stunde auf eine von danach, findet sie die neue Stunde vor, beginnt bei 0 und schreibt die alte zurück. Die nächste Anfrage beginnt dann wieder bei 0. Auch das wird hingenommen.
- **Bilder in `ayonto_text` (nicht verwendet, §5.5):** Größe und Anzahl je Feld sind begrenzt. Erlaubt sind PNG, JPEG, GIF und WebP. Den Typ erkennt das Plug-in an den Bytes, nicht an einer Angabe des Controls.
- **Nachrichten** enthalten keinen Auszug aus dem Text.
- **Freigabe** erhält die erwähnte Person nur, wenn der Auslöser den Datensatz selbst teilen darf, beim Anmelden und noch einmal bei der Zustellung (§10.2).

## 10. Erwähnungen: Episode und `eventId`

**Episode:**
- Eine Episode ist die Zeit, in der eine Person in einem Feld eines Datensatzes erwähnt ist.
- Sie beginnt mit `mention.register` und endet, wenn eine übernommene Fassung die Person nicht mehr im Verzeichnis führt. Die genaue Regel steht in §8.2. Stand die Person nie in einer Fassung, bleibt die Zeile meist offen; dass die Episode vorbei ist, stellt dann die nächste Anmeldung fest (§10.1).
- Je Person, Feld und Episode gibt es genau eine Erwähnungszeile und damit genau eine Benachrichtigung.
- Die Nummer ist die höchste Episodennummer der Person für dieses Feld plus 1, sonst 1.

<!-- contract:says event id -->
**`eventId`:** eine UUID der Version 5 (RFC 4122, SHA-1).
- Namensraum: `9fe1f7c1-91b1-45d9-b167-85fe3e333fa4`
- Name (UTF-8): `ayonto_text|1|{table}|{recordId}|{field}|{recipientUserId}|{episode}`
- Tabellen- und Spaltenname sind klein geschrieben, Ids klein und ohne Klammern, die Episode dezimal ohne führende Nullen. Die `1` hinter `ayonto_text` ist die Fassung des Verfahrens.
- Sie steht in der Spalte `ayonto_eventid`. Im Schlüssel der Erwähnungszeile stehen dieselben Angaben im Klartext (§5), damit das Plug-in die Episoden eines Felds über den Index findet.

Weil die Id aus der Erwähnung selbst folgt, erzeugt dieselbe Erwähnung immer dieselbe Id und denselben Schlüssel. Zwei offene Formulare oder eine wiederholte Anfrage können deshalb nicht doppelt benachrichtigen, solange die Episode nicht vorbei ist (§10.1).

**Prüfwerte:**

<!-- contract:eventid -->
| Name | eventId |
|---|---|
| `ayonto_text\|1\|account\|11111111-1111-4111-8111-111111111111\|description\|22222222-2222-4222-8222-222222222222\|1` | `9124f38c-46e3-5a21-95fe-170d36b91a3d` |
| `ayonto_text\|1\|account\|11111111-1111-4111-8111-111111111111\|description\|22222222-2222-4222-8222-222222222222\|2` | `6dc61d73-2ed1-5688-90cd-8833b01f048f` |
| `ayonto_text\|1\|ayonto_example\|33333333-3333-4333-8333-333333333333\|ayonto_notes\|44444444-4444-4444-8444-444444444444\|1` | `a1670403-5db4-5e06-aa82-720796f7e1b3` |

### 10.1 Ablauf von `mention.register`

1. Rechte, Einstellungen und Empfänger prüfen (§6.8.6, Schritte 1 bis 7).
2. Die letzte Episode der Person für das Feld suchen. Ist sie offen und nicht vorbei (siehe unten), endet die Anfrage mit `outcome` = `duplicate` und deren `eventId`. Schließt eine Übernahme die Episode im selben Moment, bleibt es bei dieser Antwort, und niemand wird benachrichtigt. Das wird hingenommen.
3. Grenzen prüfen (§9.3), die je Auslöser und Stunde zuletzt.
4. Die Erwähnungszeile anlegen, dazu eine vorige Episode beenden, die offen, aber vorbei ist. Die neue Episode ist offen. Welchen Status die Kanäle und die Freigabe erhalten, sagt `atRegistration` in §10.2.
5. Mit einem zweiten Schreibzugriff `ayonto_deliveryrequestedon` setzen. Er löst die Zustellung aus.
6. Legen zwei Anfragen dieselbe Erwähnung gleichzeitig an, scheitert die zweite am Schlüssel und wird zurückgerollt (`CONCURRENT_UPDATE`). Wiederholt das Control sie, erhält es `duplicate`. Hat sich nur die Zeile der vorigen Episode geändert, etwa durch ihre Zustellung, legt die Wiederholung die neue Erwähnung an.

<!-- contract:says episode over -->
**Wann eine offene Episode vorbei ist.** Das Verzeichnis des Feldzustands führt die Person nicht, oder es gibt keinen Feldzustand, und eines davon gilt:
1. Die Fassung stammt von dem, der die Person angemeldet hat, und wurde nach der Anmeldung übernommen: `ayonto_savedon` des Feldzustands liegt nach `ayonto_deliveryrequestedon`, nicht in derselben Sekunde. Dann hat er den Namen meist vor dem Speichern wieder gelöscht.
2. Die Anmeldung liegt mehr als 24 h zurück (`unlistedMentionHours`), gleich von wem die Fassung stammt. Dann wurde das Formular meist verworfen (§8.2). Ohne Feldzustand kommt nur diese Regel in Betracht.

- **Die neue Auswahl ist eine neue Episode.** Sperrfrist und Grenzen gelten wie sonst. Bei `recipientsWithinLimit` zählt die Episode, die vorbei ist, nicht mit. Wird die Anmeldung abgelehnt, bleibt die alte Zeile, wie sie ist.
- **An der alten Zeile ändert die Anfrage nur `ayonto_episodeopen`,** mit Versionsprüfung und in der Ordnung der Schlüssel (§6.10): Episode 10 steht dort vor Episode 9. Kanäle und Freigabe bleiben. Was noch auf `pending` steht, wird zugestellt.
- **Warum das nicht schon die Übernahme entscheidet:** Sie kann einen gelöschten Namen nicht von einem unterscheiden, der gerade erst gewählt wurde (§8.2). Bis zur nächsten Anmeldung hat das Formular in aller Regel wieder gespeichert, und die Fassung nennt die Person oder nicht.
- **Was bleibt:**
  - **Zwei Nachrichten statt einer.** Steht die Person im Text, aber nicht in der gültigen Fassung, gilt ihre Episode nach Nr. 1 oder 2 als vorbei. So ist es, solange das Formular offen ist, wenn eine Übernahme nicht gelang, auch die erste des Felds, oder wenn das Aufräumen die Fassung geleert hat (§8.1). Wird sie nach Ablauf der Sperrfrist erneut angemeldet, erhält sie eine zweite Nachricht. Verloren geht nichts.
  - **Ein falscher Hinweis.** Innerhalb der Sperrfrist lautet die Antwort im selben Fall `LIMIT_COOLDOWN` statt `duplicate`: Das Control zeigt „nicht benachrichtigt“, obwohl die Person ihre erste Nachricht hat. Das kann auch ohne neue Auswahl geschehen, wenn die Antwort auf die erste Anmeldung verloren ging und das Control sie wiederholt.
  - **Keine neue Nachricht in den ersten 24 h.** Wurde das Formular verworfen, hat das Feld noch keine Fassung oder stammt die letzte nicht von dem, der angemeldet hat, sondern von jemand anderem oder vom Plug-in (§6.9), lautet die Antwort bis dahin `duplicate`. Die Person hat zu diesem Feld dann schon eine Nachricht, die keine 24 h alt ist.
  - **Keine neue Nachricht, wenn die Fassung veraltet ist und die Person noch nennt.** Hat etwas anderes als das Control den Text ersetzt, steht sie vielleicht nicht mehr darin. Ihre Episode bleibt offen, bis eine Übernahme ohne sie folgt.

**Voraussetzung:** Der Datensatz ist gespeichert. Erwähnungen in einem neuen Datensatz meldet das Control nach dem ersten Speichern an.

### 10.2 Zustellung

**Ab M2.** Ein asynchroner Schritt stellt jede angemeldete Erwähnung zu. Dieselben Angaben stehen in `contract.json` unter `mentionDelivery`.

<!-- contract:delivery -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `availableFrom` | `M2` | Ab dieser Ausbaustufe. |
| `step` | `delivery` | Der Schritt, der zustellt (§6.2). |
| `requestedBy.request` | `mention.register` | Nur diese Anfrage fordert eine neue Zustellung an. |
| `requestedBy.column` | `ayonto_deliveryrequestedon` | Diese Spalte löst den Schritt aus. |
| `requestedBy.writes` | `create`, `update` | Die Zeile wird erst angelegt, dann erhält sie die Spalte. Der Schritt läuft nur beim zweiten Schreibzugriff. |
| `requestedBy.again` | `cleanup.run` | Das Aufräumen fordert sie noch einmal an, wenn etwas offen blieb (§8.1). |
| `run.worksOn` | `pending` | Zugestellt wird nur, was auf `pending` steht. |
| `run.confirms` | `sending` | Eine E-Mail mit diesem Status bestätigt der Schritt, gleich welcher Lauf sie übergeben hat. |
| `run.sendingBesidePending` | `confirmsOnly` | Steht die E-Mail zu Beginn auf `sending`, stellt der Lauf nichts zu. |
| `run.finishedEmailBesidePending` | `deliversNothing` | Steht sie zu Beginn schon auf `delivered` oder `failed`, stellt er auch nichts zu. |
| `run.tooLate` | `pendingDeliveryHours` | Liegt die Anforderung länger zurück, wird nichts mehr zugestellt. |
| `run.writes` | `grantedBeforeSharing`, `sendingBeforeCreating`, `everythingAtTheEnd` | Bevor der Schritt Lesezugriff vergibt, schreibt er `ayonto_sharestatus` = `granted`, und bevor er eine E-Mail anlegt, `ayonto_emailstatus` = `sending`. Alle Status und `ayonto_data` schreibt er am Ende in einem Schreibzugriff. |
| `run.rowVersion` | `checkedUnlessDelivering` | Ein Lauf, der zustellt, prüft die Zeilenversion nicht: Nur er weiß, was er verschickt hat. Jeder andere prüft sie. |
| `run.afterConflict` | `confirmsOnceMore` | Hat sich die Zeile geändert, schreibt ein Lauf den Ausgang einer E-Mail genau einmal neu, wenn er ihre Aktivität selbst gelöscht hat. Sonst schreibt er nichts. |
| `run.ends` | `alwaysSuccessfully` | Der Schritt endet immer erfolgreich, auch wenn jeder Kanal gescheitert ist. |
| `run.attempts` | `atMostOncePerRun` | Ein Lauf versucht jeden Kanal höchstens einmal. |
| `run.unanswered` | `mayHaveHappened` | Ein Aufruf ohne Antwort kann gewirkt haben. Nur eine Ablehnung der Plattform heißt, dass nichts geschah. |
| `run.channelFails` | `othersGoOn` | Scheitert ein Kanal, laufen die anderen weiter. |
| `run.skippedShare` | `none` | Die Freigabe kennt keinen Status `skipped`; bei einem Code mit diesem Status wird sie `none`. |
| `run.sharesIf` | `cannotRead`, `actorMayShare`, `noOwnShare` | Vergeben wird nur, wenn alle drei gelten, geprüft in dieser Reihenfolge: Die Person kann den Datensatz nicht lesen, der Auslöser darf ihn teilen, und die Person hat an ihm noch keine eigene Freigabe. |
| `run.failedShare` | `onlyIfNothingIsShared` | `failed` wird die Freigabe nur, wenn durch das Tool sicher keine besteht. Sonst bleibt es bei `granted`. |
| `run.takesBack` | `readAccessAlone` | Zurück nimmt der Schritt nur Lesezugriff, der für sich steht, wie `shares.revoke` (§6.8.12). Hat die Person über die Freigabe mehr, stammt sie auch von jemand anderem und bleibt. |
| `run.commonCheckFails` | `everythingPending` | Scheitert eine Prüfung, die für alle Kanäle gilt, unerwartet, wird alles, was auf `pending` steht, `failed` (`INTERNAL`). |
| `order` | `share`, `inApp`, `email`, `teams` | In dieser Reihenfolge. Die Freigabe kommt zuerst, damit der Link in der Nachricht schon funktioniert. |
| `statusColumns.share` | `ayonto_sharestatus` | Status der Freigabe (§4.5). |
| `statusColumns.inApp` | `ayonto_inappstatus` | Status der In-App-Benachrichtigung (§4.4). |
| `statusColumns.email` | `ayonto_emailstatus` | Status der E-Mail. |
| `statusColumns.teams` | `ayonto_teamsstatus` | Status der Übergabe an Teams. |
| `atRegistration.channelOn` | `pending` | So legt `mention.register` einen eingeschalteten Kanal an. |
| `atRegistration.channelOff` | `notrequested` | Und so einen ausgeschalteten. |
| `atRegistration.shareOn` | `pending` | Die Freigabe ist eingeschaltet, und der Auslöser darf den Datensatz teilen. |
| `atRegistration.shareOff` | `none` | Die Freigabe ist ausgeschaltet. |
| `atRegistration.shareNotAllowed` | `denied` | Die Freigabe ist eingeschaltet, aber der Auslöser darf nicht teilen. |
| `emailConfirmation.status` | `sending` | Mit diesem Status wartet eine E-Mail auf die Bestätigung. |
| `emailConfirmation.by` | `delivery` | Die Bestätigung holt der Schritt selbst, wenn das Aufräumen ihn wieder anstößt. |
| `emailConfirmation.activityId` | `ayonto_textid` | Die Aktivität hat die Id der Erwähnungszeile. |
| `emailConfirmation.activityStatus.sent` | `2`, `3` | Versendet: `statuscode` der E-Mail-Aktivität ist abgeschlossen oder gesendet. |
| `emailConfirmation.activityStatus.failed` | `1`, `5`, `8` | Gescheitert: Entwurf (nie übergeben), abgebrochen oder fehlgeschlagen. |
| `emailConfirmation.otherwise` | `leave` | Bei jedem anderen Wert, etwa „Senden ausstehend“, wartet der Schritt weiter. |
| `emailConfirmation.missingOrDraftAfter` | `pendingDeliveryHours` | Erst danach zählt eine Aktivität, die es nicht gibt oder die noch ein Entwurf ist, als gescheitert. |
| `emailConfirmation.activityAfterwards` | `deleted` | Nach der Bestätigung wird die Aktivität gelöscht, gleich wie sie ausging. |
| `emailConfirmation.endsAfter` | `emailConfirmationHours` | Der erste Lauf danach beendet das Warten auf jeden Fall. |

**Ablauf des Schritts:**

<!-- contract:says delivery run -->
1. Er liest die Zeile als SYSTEM. Gibt es sie nicht, ist sie untergeschoben oder steht weder etwas auf `pending` noch die E-Mail auf `sending`, endet er. So wirkt ein zweiter Lauf desselben Auftrags nicht, wenn der erste fertig wurde.
2. Steht die E-Mail auf `sending`, bestätigt er sie (siehe „Eine E-Mail bestätigen“). Zugestellt wird in diesem Lauf nichts, auch wenn daneben etwas auf `pending` steht: Der erste Lauf brach ab oder arbeitet noch, und eine Nachricht könnte zweimal hinausgehen. Nach Nr. 2 folgen deshalb nur noch Nr. 3 und Nr. 7: Auch die Prüfungen aus Nr. 5 macht er dann nicht. Was so liegen bleibt, trifft nach 24 h Nr. 3.
3. Wurde die Zustellung vor mehr als 24 h angefordert (`pendingDeliveryHours`, gemessen an `ayonto_deliveryrequestedon`), stellt er nichts mehr zu: Alles, was auf `pending` steht, wird `failed` (`TIMED_OUT`), auch die Freigabe. Das gilt auch, wenn der erste Lauf so spät beginnt. Eine Nachricht, die einen Tag zu spät kommt, hilft niemandem. Eine Freigabe auf `granted` fasst er nicht an: Sie kann bestehen, auch wenn die Zustellung abbrach.
4. Steht die E-Mail schon auf `delivered` oder `failed` und daneben etwas auf `pending`, endet er und schreibt nichts. Ein Lauf schreibt alle Status zusammen; allein steht der Ausgang der E-Mail nur da, wenn der Lauf davor abbrach und ein anderer sie bestätigt hat. Die Benachrichtigung kann dann schon hinausgegangen sein. `skipped` und `notrequested` gehören nicht dazu: Neben ihnen wird zugestellt. Nr. 3 kommt vor dieser Regel, sonst bliebe der Rest für immer auf `pending`.
5. Er prüft, was für alle Kanäle gilt, in dieser Reihenfolge: Ist die Spalte noch eingebunden, und sind Erwähnungen eingeschaltet (`MENTIONS_DISABLED`)? Gibt es den Datensatz noch (`RECORD_GONE`)? Gibt es die Person noch, und ist sie aktiv (`RECIPIENT_INVALID`)? Trifft eines nicht zu, wird alles, was auf `pending` steht, `skipped`, die Freigabe `none`.
6. Er bearbeitet die Kanäle in der festen Reihenfolge. Einen Kanal, der inzwischen ausgeschaltet ist, überspringt er (`CHANNEL_DISABLED`).
7. Er schreibt das Ergebnis: die Status aller Kanäle, die er bearbeitet hat, und `ayonto_data`. Hat er keinen bearbeitet, weil eine E-Mail weiter wartet, schreibt er nichts.

Vor jedem eigenen Schreibzugriff auf die Zeile setzt er die Markierung (§6.4). Keiner löst ihn noch einmal aus: Der Filter nennt nur `ayonto_deliveryrequestedon`.

- **Versionsprüfung.** Ein Lauf, der bis Nr. 5 kommt, stellt zu. Er schreibt ohne Versionsprüfung, denn nur er weiß, was er verschickt hat. Das setzt voraus, dass nie zwei Läufe zugleich dieselbe Erwähnung zustellen. Anmelden und Aufräumen führen nicht dazu; offen ist, ob die Plattform einen Auftrag neu startet, dessen erster Lauf noch arbeitet (§14 Nr. 13). Käme das vor, fände der zweite Lauf die Freigabe des ersten und könnte `granted` mit `existing` überschreiben; `shares.revoke` fände sie dann nicht mehr. Ebenso könnte `failed` neben einer E-Mail stehen, die hinausging. Beides wird hingenommen, solange keine Umgebung zeigt, dass es vorkommt. Jeder andere Lauf bestätigt oder gibt nur auf und schreibt mit Versionsprüfung. Hat sich die Zeile seit seinem Lesen geändert, kommt es darauf an:
  - **Er hat die Aktivität der E-Mail selbst gelöscht.** Dann liest er die Zeile einmal neu. Steht die E-Mail noch auf `sending`, schreibt er denselben Ausgang auf den neuen Stand, auch auf das neu gelesene `ayonto_data`, wieder mit Versionsprüfung. Er schreibt dabei nur die E-Mail; was er sonst aufgeben wollte, überlässt er dem nächsten Aufräumen. Steht die E-Mail auf etwas anderem oder ändert sich die Zeile ein zweites Mal, schreibt er nichts. Ohne diesen zweiten Versuch ginge der Ausgang verloren: Die Aktivität ist weg, und das Schließen der Episode oder ein Aufräumen ändern die Zeilenversion leicht.
  - **Er hat nichts gelöscht.** Dann schreibt er nichts und liest nicht neu; das nächste Aufräumen fragt wieder. Das gilt, wenn er die Aktivität nicht fand (`ACTIVITY_GONE`), wenn das Löschen nach 72 h scheiterte und wenn er nur aufgibt (`TIMED_OUT`). Ein Lauf, der kurz vor den 24 h begann, kann gerade `granted` oder `sending` festgehalten haben, und das darf niemand überschreiben.
  - Jeder andere Fehler beim Schreiben ist kein Konflikt. Dann bleibt es bei dem, was in der Zeile steht.
- **Es gelten die Einstellungen im Moment der Zustellung,** nicht die beim Anmelden.
- **Fehler.** Jeder Kanal fängt seine Fehler selbst. Ein unerwarteter Fehler wird `failed` mit dem Code `INTERNAL`. Scheitert der Schreibzugriff am Ende, bleiben die Kanäle auf `pending`. Nach 24 h fordert das Aufräumen die Zustellung noch einmal an, und der Schritt setzt sie auf `failed` (Nr. 3). Eine Freigabe steht dann schon auf `granted` und eine E-Mail auf `sending`; beide bleiben so, und die E-Mail wird bestätigt. Der Schritt endet auch dann erfolgreich: Einen gescheiterten Auftrag startet die Plattform von sich aus neu, und die Nachricht ginge zweimal hinaus.
- **Kein zweiter Versuch.** Eine Zustellung, die gescheitert ist, bleibt gescheitert. Lieber fehlt eine Nachricht, als dass eine doppelt ankommt. Zweimal hinausgehen kann nur eine In-App-Benachrichtigung: wenn ein Lauf nach ihr abbricht, bevor die E-Mail auf `sending` steht, oder wenn keine E-Mail zugestellt wird, und die Plattform den Auftrag innerhalb von 24 h neu startet. Das wird hingenommen. Eine E-Mail kommt nie doppelt, und die Teams-Solution erkennt eine zweite Übergabe (§10.4).
- **Abgelehnt oder ohne Antwort.** Meldet die Plattform selbst einen Fehler (`FaultException<OrganizationServiceFault>`), ist der Aufruf zurückgerollt: Es ist nichts geschehen. Jede andere Ausnahme, etwa eine Zeitüberschreitung, heißt „keine Antwort“. Dann kann der Aufruf gewirkt haben oder erst noch wirken. Bei Freigabe und E-Mail bleibt der Status in diesem Fall so, dass jemand die Wirkung wiederfindet. Bei In-App und Teams gibt es nichts wiederzufinden: Sie werden `failed` wie bei einer Ablehnung, mit demselben Code und mit den Texten. Bei allen anderen Aufrufen, auch beim Löschen und beim Schreiben, zählt keine Antwort wie eine Ablehnung.
- **Wird die Episode während der Zustellung geschlossen,** schreibt der Schritt trotzdem, was er verschickt hat. `ayonto_episodeopen` fasst er nie an.
- **Gibt es den Auslöser nicht mehr,** bleibt sein Name in den Texten leer. Das wird hingenommen: Die Erwähnung hält nur seine Id fest. Wer nur deaktiviert ist, wird weiter genannt.
- In die Ablaufverfolgung schreibt er Schritt, Kanal, Code und Dauer, nie Texte, Namen oder Adressen (§6.12).

**Die Kanäle:**

- **Freigabe.** Zuerst drei Fragen, in dieser Reihenfolge:
  - Kann die Person den Datensatz schon lesen? Dann wird der Status `existing`.
  - Darf der Auslöser den Datensatz noch teilen? Dazu muss er ihn auch lesen dürfen (§6.5). Wenn nicht, wird der Status `denied`.
  - Hat die Person an dem Datensatz schon eine eigene Freigabe, gleich mit welchen Rechten? Dann wird der Status `existing`, ohne Code, und der Schritt vergibt nichts. Diese Freigabe stammt nicht von dieser Erwähnung, meist hat sie ein Mensch gegeben. Käme Lesezugriff dazu, ließe sich später nicht mehr trennen, was vom Tool stammt. Gefragt wird wie bei `shares.revoke` nach der Freigabe an die Person selbst, nicht nach dem, was sie über ein Team bekommt. Scheitert die Frage, vergibt der Schritt nichts, und der Status wird `failed` (`SHARE_FAILED`).

  Dann vergibt er:
  1. Der Schritt schreibt `ayonto_sharestatus` = `granted`, nur diese Spalte. Scheitert das, vergibt er nichts, und der Status wird `failed` (`SHARE_FAILED`).
  2. Er vergibt Lesezugriff, nichts sonst. Lehnt die Plattform das ab, besteht keine Freigabe, und der Status wird `failed` (`SHARE_FAILED`). Bekommt er keine Antwort, geht es mit Schritt 4 weiter, mit dem Code `SHARE_FAILED`.
  3. Er fragt, ob die Person jetzt lesen kann. Kann sie es nicht, geben ihre Rollen kein Leserecht an der Tabelle: Er nimmt die Freigabe nach Schritt 4 zurück, mit dem Code `SHARE_INEFFECTIVE`. Scheitert die Frage, bleibt es bei `granted`, ohne Code.
  4. **Zurücknehmen.** Er fragt, was die Person über die Freigabe darf. Ist es genau Lesezugriff, nimmt er ihn zurück, und der Status wird `failed` mit dem Code. Gibt es keine Freigabe, kommt es darauf an: Nach Schritt 3 ist sie schon entfernt, und der Status wird ebenso `failed`. Nach einer Vergabe ohne Antwort kann sie noch entstehen, und es bleibt bei `granted`, ohne Code. Darf sie mehr, hat inzwischen auch jemand anderes geteilt, und die Freigabe bleibt. Dann, und wenn die Frage oder das Zurücknehmen scheitert, bleibt es bei `granted`, ohne Code: `shares.revoke` muss die Zeile finden.
  5. Der Schreibzugriff am Ende nennt den Status immer, auch wenn er `granted` bleibt. Lief `shares.revoke` zwischen den Schritten 1 und 2, steht sonst `revoked` da, obwohl es die Freigabe gibt.

  Ein `granted` ohne bestehende Freigabe schadet nicht: Das nächste `shares.revoke` findet keine und setzt nur `revoked`. Eine Freigabe ohne `granted` darf dagegen nach keinem Abbruch bleiben, denn niemand fände sie wieder. Deshalb steht der Status zuerst da.

  Hingenommen wird:
  - **Eine Freigabe bleibt mit `revoked` zurück,** wenn `shares.revoke` genau zwischen den Schritten 1 und 2 läuft und die Zustellung danach vor ihrem letzten Schreibzugriff abbricht. Dasselbe geschieht, wenn eine Vergabe ohne Antwort erst nach `shares.revoke` wirkt. Wer vor der Deinstallation zurücknimmt, schaltet deshalb zuerst die Erwähnungen aus und wartet laufende Zustellungen ab (§8.3).
  - **Lesezugriff von Hand** zwischen der dritten Frage und der Vergabe ist von dem des Tools nicht zu unterscheiden, wie in §6.8.12.
  - **Eine Erweiterung geht verloren,** wenn jemand sie genau zwischen der Frage und dem Zurücknehmen vergibt, hier wie bei `shares.revoke`. Die Plattform nimmt immer die ganze Freigabe zurück; eine Bedingung kennt der Aufruf nicht.

  **Wie weit eine Freigabe reicht, entscheidet die Umgebung.** Ob Dataverse sie an untergeordnete Datensätze weiterreicht, bestimmt die Einstellung `Share` der jeweiligen Beziehung ([Microsoft Learn](https://learn.microsoft.com/power-apps/developer/data-platform/configure-entity-relationship-cascading-behavior)). Dann kann die Person mehr lesen als den einen Datensatz, auch solche, die der Auslöser selbst nicht teilen dürfte. Ob das Zurücknehmen dort ebenso ankommt, bestimmt eine eigene Einstellung, `Unshare`. Das Tool prüft beides nicht. In der Vorgabe vergibt es keine Freigaben (`mentions.share.enabled`); wer sie einschaltet, sieht sich vorher die Beziehungen der Host-Tabelle an (§14 Nr. 15).
- **In-App.** Der Schritt sendet `SendAppNotification` als SYSTEM, mit Titel, Text, Lebensdauer in Sekunden (`mentions.inApp.expiryDays` mal 86400) und einer Aktion, die den Datensatz öffnet. Status `delivered`, `notificationId` in `delivery`.
- **E-Mail.** Der Schritt legt eine E-Mail-Aktivität an und lässt sie senden. Sie hat **keinen Bezug** zu einem Datensatz und gehört SYSTEM. Absender ist die Warteschlange aus `mentions.email.senderQueueId`, Empfänger die Person. Zuerst prüft er, ob es die Warteschlange gibt (`SENDER_MISSING`), dann, ob die Person eine Adresse hat (`ADDRESS_MISSING`). Danach, wenn Texte und Link feststehen:
  1. Er schreibt `ayonto_emailstatus` = `sending`, nur diese Spalte. Scheitert das, legt er nichts an, und der Status wird `failed` (`SEND_FAILED`).
  2. Er legt die Aktivität an. Ihre Id ist die Id der Erwähnungszeile (`ayonto_textid`). Lehnt die Plattform das ab, gibt es keine, und der Status wird `failed` (`SEND_FAILED`).
  3. Er lässt sie senden. Lehnt die Plattform das ab, löscht er sie, und der Status wird `failed` (`SEND_FAILED`). Lässt sie sich nicht löschen, bleibt es bei `sending`.
  4. Bekommt er bei Schritt 2 oder 3 keine Antwort, bleibt es bei `sending`, ohne Code. Er löscht nichts: Die E-Mail kann unterwegs sein.
  5. Der Schreibzugriff am Ende nennt den Status immer, auch wenn er `sending` bleibt.

  So steht nach jedem Abbruch `sending` da, sobald es eine Aktivität geben kann, und ein späterer Lauf findet sie über die Id der Zeile. Auf `pending` gibt es nie eine. Die `eventId` taugt dafür nicht: Nach einer Neuinstallation beginnen die Episoden wieder bei 1, und eine liegen gebliebene Aktivität hielte die neue E-Mail auf.
- **Teams.** Gibt es die Tabelle der optionalen Teams-Solution, legt der Schritt eine Zeile darin an (§10.4). Status `delivered` heißt hier: übergeben. Gibt es sie nicht, wird er `skipped` (`TEAMS_NOT_INSTALLED`).

**Eine E-Mail bestätigen.** Steht die E-Mail auf `sending`, fragt der Schritt die Aktivität mit der Id der Zeile ab, als SYSTEM und mit einer Abfrage, nie mit einem Einzelabruf. Einstellungen, Datensatz und Person prüft er dafür nicht: Auch eine Spalte, deren Erwähnungen ausgeschaltet sind, soll keine Aktivität zurücklassen.

| Aktivität | Was geschieht |
|---|---|
| gibt es nicht | nach mehr als 24 h: `failed` (`ACTIVITY_GONE`); vorher bleibt es bei `sending` |
| versendet | wird gelöscht, dann `delivered` |
| abgebrochen oder fehlgeschlagen | wird gelöscht, dann `failed` (`NOT_SENT`) |
| Entwurf | nach mehr als 24 h: wird gelöscht, dann `failed` (`NOT_SENT`); vorher bleiben Aktivität und `sending` |
| jeder andere Zustand | bleibt, und es bleibt bei `sending` |

<!-- contract:says confirming -->
- **Fehlt die Aktivität oder ist sie ein Entwurf,** zählt das erst, wenn die Zustellung vor mehr als 24 h angefordert wurde (`pendingDeliveryHours`). Vorher kann der erste Lauf noch arbeiten und sie gleich anlegen oder senden, oder ein Anlegen ohne Antwort wirkt noch. Danach beginnt kein Lauf mehr zuzustellen.
- Scheitert die Abfrage oder das Löschen, bleibt es bei `sending`. Das nächste Aufräumen fordert den Schritt wieder an.
- **Das Ende.** Wurde die Zustellung vor mehr als 72 h angefordert (`emailConfirmationHours`), endet `sending` auf jeden Fall. Der Schritt löscht die Aktivität, gleich in welchem Zustand sie ist, und schreibt den Ausgang auch dann, wenn das Löschen scheitert: `delivered`, wenn sie versendet ist, sonst `failed` (`NOT_SENT`). Weiß er es nicht, weil die Abfrage scheiterte, wird es `failed` (`INTERNAL`). Was sich nicht löschen lässt, bleibt liegen (§8.3).
- Gesendet wird dabei nie etwas.
- **Hingenommen wird,** dass am Ende `ACTIVITY_GONE` dasteht, obwohl die E-Mail versendet war. Das geschieht, wenn die Aktivität gelöscht ist, ihr Ausgang aber nicht in der Zeile ankommt oder dort überschrieben wird:
  - Der Lauf bricht zwischen Löschen und Schreiben ab, das Schreiben scheitert, oder die Zeile ändert sich zweimal.
  - Das Löschen bleibt ohne Antwort und hat doch gewirkt.
  - Nach mehr als 24 h löscht ein Lauf die Aktivität, und ein zweiter vermisst sie und schreibt zuerst.
  - Der erste Lauf arbeitet noch an Teams und schreibt sein `sending` erst, nachdem ein anderer die E-Mail bestätigt hat.
- **Ebenso hingenommen:** Beginnt ein Lauf kurz vor den 24 h und arbeitet danach noch, kann ein zweiter den Entwurf löschen oder die Aktivität vermissen. Bricht der erste dann vor seinem letzten Schreibzugriff ab, steht `failed` da, obwohl die E-Mail vielleicht hinausging, und eine Aktivität kann liegen bleiben.

**Was die Erwähnung davon behält.** `ayonto_data` ist `{"texts": {…}, "delivery": {…}}`. Jeder Teil nennt nur Kanäle, die der Schritt bearbeitet hat:

<!-- contract:delivery data -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `texts.inApp` | `title`, `body` | Die verschickten Texte, wie sie hinausgingen: Platzhalter eingesetzt, gekürzt. |
| `texts.email` | `subject`, `body`, `linkText` | Ebenso; `body` als Klartext, nicht als HTML. |
| `texts.teams` | `title`, `body`, `linkText` | Ebenso. |
| `delivery.share` | `on`, `code` | `on`: Zeitpunkt der Bearbeitung. `code` steht nur da, wenn es einen gibt. |
| `delivery.inApp` | `on`, `code`, `notificationId` | Dazu die Id der Benachrichtigung, wenn sie entstand. |
| `delivery.email` | `on`, `code` | Ebenso. Die Id der Aktivität steht nicht da: Es ist die der Zeile. |
| `delivery.teams` | `on`, `code` | Wie bei der Freigabe. |

```json
{ "texts": { "inApp": { "title": "Erika Muster mentioned you", "body": "Account: Example Ltd, field “Description”" } }, "delivery": { "share": { "on": "2026-01-15T08:00:07Z" }, "inApp": { "on": "2026-01-15T08:00:07Z", "notificationId": "77777777-7777-4777-8777-777777777777" }, "email": { "on": "2026-01-15T08:00:07Z", "code": "SENDER_MISSING" } } }
```

- Texte stehen da, sobald der Schritt die Übergabe versucht hat, auch wenn sie scheiterte: Sie zeigen, was hinausgehen sollte. Bei `skipped` und bei allem, was vorher scheiterte, stehen keine da: `SENDER_MISSING`, `ADDRESS_MISSING`, `INTERNAL`, `TIMED_OUT` und `SEND_FAILED`, wenn sich `sending` nicht schreiben ließ.
- `on` ist die Plug-in-Zeit des Laufs, der den Status am Ende geschrieben hat, für alle seine Kanäle dieselbe. Bestätigt ein späterer Lauf eine E-Mail, ist es dessen Zeit.
- Ein Lauf ersetzt nur die Einträge der Kanäle, deren Status er schreibt. Alles andere in `ayonto_data` bleibt, auch die Texte einer E-Mail, die er bestätigt. Lässt sich `ayonto_data` nicht lesen oder fehlt `texts` oder `delivery`, zählt es ganz als leer.

**Codes:**

<!-- contract:delivery codes -->
| Code | Status | Kanäle | Wann |
|---|---|---|---|
| `MENTIONS_DISABLED` | `skipped` | `share`, `inApp`, `email`, `teams` | Die Spalte oder ihre Erwähnungen wurden seit dem Anmelden ausgeschaltet. |
| `CHANNEL_DISABLED` | `skipped` | `share`, `inApp`, `email`, `teams` | Der Kanal wurde seit dem Anmelden ausgeschaltet. |
| `RECORD_GONE` | `skipped` | `share`, `inApp`, `email`, `teams` | Den Host-Datensatz gibt es nicht mehr. |
| `RECIPIENT_INVALID` | `skipped` | `share`, `inApp`, `email`, `teams` | Die Person gibt es nicht mehr, oder sie ist deaktiviert. |
| `SHARE_FAILED` | `failed` | `share` | Die Plattform hat die Vergabe des Lesezugriffs abgelehnt, oder sie blieb ohne Antwort und wurde zurückgenommen. Oder sie ließ sich nicht vorher festhalten, oder es war nicht festzustellen, ob die Person schon eine Freigabe hat. Durch das Tool besteht keine. |
| `SHARE_INEFFECTIVE` | `failed` | `share` | Die Rollen der Person geben kein Leserecht an der Tabelle. Die Freigabe wurde sofort zurückgenommen. |
| `NOTIFICATION_FAILED` | `failed` | `inApp` | Die Plattform hat die Benachrichtigung abgelehnt, oder der Aufruf blieb ohne Antwort. |
| `SENDER_MISSING` | `failed` | `email` | Die Einstellungen nennen keine Warteschlange, oder es gibt sie nicht. |
| `ADDRESS_MISSING` | `failed` | `email` | Die Person hat keine E-Mail-Adresse. |
| `SEND_FAILED` | `failed` | `email` | Die Plattform hat das Anlegen oder den Versand abgelehnt, oder es ließ sich nicht vorher festhalten. |
| `NOT_SENT` | `failed` | `email` | Die Plattform hat den Versand aufgegeben oder nach 72 h noch nicht bestätigt, oder die E-Mail ist nach 24 h noch ein Entwurf. |
| `ACTIVITY_GONE` | `failed` | `email` | Nach mehr als 24 h gibt es keine Aktivität oder keine mehr. Ob die E-Mail versendet wurde, weiß niemand. |
| `TEAMS_NOT_INSTALLED` | `skipped` | `teams` | Die optionale Teams-Solution ist nicht installiert. |
| `HANDOVER_FAILED` | `failed` | `teams` | Die Zeile für die Teams-Solution ließ sich nicht anlegen, oder der Aufruf blieb ohne Antwort. |
| `TIMED_OUT` | `failed` | `share`, `inApp`, `email`, `teams` | Die Zustellung wurde nicht rechtzeitig fertig. |
| `INTERNAL` | `failed` | `share`, `inApp`, `email`, `teams` | Unerwarteter Fehler. |

- `existing`, `denied` und `granted` brauchen keinen Code; der Status sagt alles.
- Das sind keine Fehlercodes nach §6.12. Kein Control sieht sie; sie dienen der Verwaltung und dem Verlauf (M3).

### 10.3 Texte und Links

<!-- contract:delivery texts -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `placeholders` | `actor`, `record`, `table`, `field` | Name des Auslösers, Name des Datensatzes, Anzeigename der Tabelle, Anzeigename der Spalte. In Texten stehen sie in doppelten geschweiften Klammern (§9.2). |
| `cut.inApp.title` | `inAppTitleMaxLength` | Auf diese Grenze (§9.1) kürzt die Zustellung. |
| `cut.inApp.body` | `inAppBodyMaxLength` | Ebenso. |
| `cut.email.subject` | `emailSubjectMaxLength` | Ebenso. |
| `cut.teams.title` | `teamsTitleMaxLength` | Ebenso. |
| `cut.teams.body` | `teamsBodyMaxLength` | Ebenso. |
| `cut.teams.linkText` | `teamsTitleMaxLength` | Ebenso. |
| `language.of` | `recipient` | Standardtexte und Anzeigenamen stehen in der Sprache der Person, die benachrichtigt wird (`uilanguageid` in ihren Benutzereinstellungen). |
| `language.otherwise` | `en` | Ist die Sprache weder Deutsch noch Englisch oder nicht lesbar: Englisch. Deutsch ist jede LCID, deren untere zehn Bit `7` sind, Englisch jede mit `9`. |
| `language.names` | `textLanguage`, `baseLanguage`, `logicalName` | Anzeigename von Tabelle und Spalte: in der Sprache des Texts, sonst in der Basissprache der Umgebung, sonst der logische Name. Gibt es in der Sprache des Texts mehrere, zählt der mit genau der LCID der Person, sonst der mit der kleinsten. |
| `inAppAction.de` | `Datensatz öffnen` | Beschriftung der Aktion einer In-App-Benachrichtigung. Sie lässt sich nicht einstellen. |
| `inAppAction.en` | `Open record` | Ebenso, englisch. |

**Standardtexte.** Sie gelten, wo die Einstellung leer ist. `⏎` steht hier für einen Zeilenumbruch:

<!-- contract:delivery defaults -->
| Einstellung | Deutsch | Englisch |
|---|---|---|
| `mentions.inApp.title` | `{{actor}} hat Sie erwähnt` | `{{actor}} mentioned you` |
| `mentions.inApp.body` | `{{table}}: {{record}}, Feld „{{field}}“` | `{{table}}: {{record}}, field “{{field}}”` |
| `mentions.email.subject` | `{{actor}} hat Sie erwähnt: {{record}}` | `{{actor}} mentioned you: {{record}}` |
| `mentions.email.body` | `{{actor}} hat Sie im Feld „{{field}}“ erwähnt.⏎{{table}}: {{record}}` | `{{actor}} mentioned you in the field “{{field}}”.⏎{{table}}: {{record}}` |
| `mentions.email.linkText` | `Datensatz öffnen` | `Open record` |
| `mentions.teams.title` | `{{actor}} hat Sie erwähnt` | `{{actor}} mentioned you` |
| `mentions.teams.body` | `{{table}}: {{record}}, Feld „{{field}}“` | `{{table}}: {{record}}, field “{{field}}”` |
| `mentions.teams.linkText` | `Datensatz öffnen` | `Open record` |

**So entsteht ein Text:**

<!-- contract:says cutting -->
1. Text der Einstellung, sonst der Standardtext in der Sprache der Person.
2. Platzhalter einsetzen, in einem Durchgang von links nach rechts. Gesucht wird genau `{{actor}}`, `{{record}}`, `{{table}}` und `{{field}}`, ohne Leerzeichen und in Kleinbuchstaben. Was eingesetzt wurde, wird nicht noch einmal gelesen: Ein Datensatz namens `{{actor}}` heißt in der Nachricht `{{actor}}`. Einen unbekannten Platzhalter lässt die Zustellung stehen.
3. In Titel, Betreff und Linktext wird jede Folge von Zeilenumbrüchen (`\r`, `\n`) ein Leerzeichen.
4. Kürzen: bei In-App den Titel auf 256 Zeichen und den Text auf 500 Zeichen, sonst auf die Grenzen der Tabelle. Ein zu langer Text endet mit `…`; das Zeichen zählt mit. Gezählt werden UTF-16-Einheiten. Fiele der Schnitt mitten in ein Surrogatpaar, entfällt das ganze Zeichen.

- **`{{record}}` nennt den Datensatz nur, wer ihn lesen darf.** Kann die Person ihn bei der Zustellung nicht lesen, auch nicht über die eben vergebene Freigabe, steht dort der Anzeigename der Tabelle. Dasselbe gilt, wenn der Primärname leer ist oder sich nicht feststellen lässt, ob die Person lesen darf. Gefragt wird vor der ersten Nachricht, auch wenn keine Freigabe ansteht. Hat der Schritt gerade eine vergeben, zählt nur die Antwort auf die Frage nach ihrer Wirkung: Kam er nicht bis dorthin, gilt es als nicht feststellbar.
- **Manche Namen nennt keine Nachricht,** auch wenn die Person den Datensatz lesen darf. Der Anzeigename der Tabelle steht auch dann da, wenn die Spalte des Primärnamens
  - das Feld selbst ist, denn kein Text enthält etwas aus dem Feld,
  - durch Spaltensicherheit geschützt ist, denn SYSTEM läse den Namen an ihr vorbei,
  - oder wenn sich nicht feststellen lässt, ob sie geschützt ist.

  Der Schritt liest den Namen dann gar nicht erst.
- `{{actor}}` ist der vollständige Name des Auslösers. Gibt es ihn nicht mehr, ist er leer (§10.2).
- Kein Text enthält einen Auszug aus dem Feld.
- Beispiele für Texte, Links, HTML und ganze Läufe stehen in `testvectors/mention-delivery.json`.
- **E-Mail als HTML.** Betreff und Texte sind Klartext. Den HTML-Teil baut das Plug-in: `body` und `linkText` maskiert (`&amp;`, `&lt;`, `&gt;`, `&quot;` und `&#39;`), danach wird jeder Zeilenumbruch zu `<br>`; `\r\n` ist einer. HTML aus einer Einstellung oder einem Namen kommt so nie als HTML an, und der einzige Link ist der des Plug-ins.

<!-- contract:delivery links -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `inApp` | `?pagetype=entityrecord&etn={table}&id={recordId}` | Link der In-App-Benachrichtigung: relativ, er öffnet den Datensatz in der App, in der die Person gerade ist. |
| `inAppWithApp` | `?appid={appId}&pagetype=entityrecord&etn={table}&id={recordId}` | Ebenso, wenn `mentions.appId` gesetzt ist. |
| `absolute` | `{webApplication}/main.aspx?pagetype=entityrecord&etn={table}&id={recordId}` | Link in E-Mail und Teams. `{webApplication}` ist die Adresse der Umgebung aus `RetrieveCurrentOrganization` (`WebApplication`), ohne Schrägstrich am Ende. |
| `absoluteWithApp` | `{webApplication}/main.aspx?appid={appId}&pagetype=entityrecord&etn={table}&id={recordId}` | Ebenso, wenn `mentions.appId` gesetzt ist. |
| `emailHtml` | `<p>{body}</p><p><a href="{link}">{linkText}</a></p>` | Der HTML-Teil der E-Mail. Im Link ist `&` als `&amp;` maskiert. |

### 10.4 Übergabe an die Teams-Solution

<!-- contract:says teams table -->
Teams braucht eine eigene, optionale Solution. Sie kommt nach 2.1. Der Übergabepunkt steht schon jetzt fest: die Tabelle `ayonto_teamsmessage`, die jene Solution mitbringt. Die Kernlösung hängt nicht von ihr ab. Ob es die Tabelle gibt, fragt die Zustellung über die Metadaten.

<!-- contract:delivery teams -->
| Spalte | Inhalt | Bedeutung |
|---|---|---|
| `ayonto_name` | `eventId` | Primärname der Zeile. |
| `ayonto_eventid` | `eventId` | Id der Episode. |
| `ayonto_mentionid` | `mentionId` | Id der Erwähnungszeile (`ayonto_textid`), 36 Zeichen. Über sie erkennt die Teams-Solution, was sie schon verschickt hat. |
| `ayonto_recipientuserid` | `recipientUserId` | Die erwähnte Person als Text, 36 Zeichen. |
| `ayonto_title` | `title` | Titel, höchstens `teamsTitleMaxLength` lang. |
| `ayonto_body` | `body` | Text, höchstens `teamsBodyMaxLength` lang. |
| `ayonto_link` | `link` | Der absolute Link, höchstens 2000 Zeichen. |
| `ayonto_linktext` | `linkText` | Text des Links, höchstens `teamsTitleMaxLength` lang. |

- `eventId` allein genügt dafür nicht: Nach einer Neuinstallation der Kernlösung beginnen die Episoden wieder bei 1, und dieselbe `eventId` kann eine neue Erwähnung meinen.
- Die Zeile legt die Zustellung als SYSTEM an. Mehr schreibt sie nicht, und sie liest die Zeile nie wieder.
- **Titel, Text und Linktext sind Klartext,** nicht maskiert. In Namen und Einstellungen kann stehen, was in Teams als HTML oder Markdown wirkt. Die Teams-Solution muss die Texte deshalb maskieren, bevor sie eine Nachricht daraus baut.
- `delivered` heißt für diesen Kanal: übergeben. Ob die Nachricht ankam, weiß nur die Teams-Solution.

### 10.5 Was das Control tut

**Ab M2.** Diese Regeln stehen in `contract.json` unter `client.mentions`:

<!-- contract:client mentions -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `availableFrom` | `M2` | Ab dieser Ausbaustufe. |
| `registers` | `chosenInThisSession` | Angemeldet wird nur, wen der Benutzer in dieser Sitzung in der Auswahl gewählt hat. |
| `onLoad` | `nothing` | Beim Laden nie jemanden. Wer ein Formular nur öffnet, benachrichtigt niemanden. |
| `when` | `graceOver`, `formSaved`, `fieldLeft` | Angemeldet wird, sobald die Karenzzeit (`mentions.graceSeconds`) vorbei ist, sofort beim Speichern des Formulars und sofort beim Verlassen des Felds. |
| `onlyIf` | `nameStandsInText` | Nur, wenn der `@Name` dann noch im Text steht. |
| `newRecord` | `afterFirstSave` | In einem neuen Datensatz erst nach dem ersten Speichern. |
| `directory` | `everyoneWhoseNameStandsInText` | Ins Verzeichnis eines Entwurfs kommt jede Person, deren `@Name` im Text steht, gleich wer sie wann erwähnt hat, und sonst niemand. |
| `nameWrittenAs` | `plainTextForm` | `name` ist der Name, wie er im Klartext steht. Ins Markdown schreibt ihn das Control maskiert. Für jemanden in einer Überschrift erster Ebene steht er im Verzeichnis nicht in Großbuchstaben, sondern wie überall sonst. |
| `sameNameOtherPerson` | `refused` | Steht schon eine andere Person mit demselben Namen im Text, nimmt die Auswahl die zweite nicht an. |
| `sameNameIf` | `sameHeadingCapitals` | Denselben Namen haben zwei Personen, deren Namen in Großbuchstaben gleich sind: `Weiß` und `Weiss`, `Dana Winter` und `dana winter`. In einer Überschrift erster Ebene wären sie nicht zu unterscheiden. |
| `opensJudgedBy` | `plainText` | Ob `@` die Auswahl öffnet, entscheidet das Zeichen, das im Klartext davor steht, nicht das im Markdown. |
| `opensAfter` | `textStart`, `whiteSpace`, `openingBracket` | Hier öffnet `@` die Auswahl: am Textanfang, nach Leerraum und nach einer öffnenden Klammer. Leerraum sind die Zeichen, die `testvectors/README.md` unter `url-policy.json` nennt, auch Zeilenumbrüche. |
| `openingBrackets` | `(`, `[`, `{`, `>`, `›` | Was als öffnende Klammer zählt. `>` gehört dazu, weil ein Zitat damit beginnt; der Klartext schreibt es als `›` (§11). |
| `lookedPast` | `*`, `_`, `~`, `=` | Formatierzeichen. Stehen sie im Klartext zwischen einer Grenze und dem Namen, wird über sie hinweggesehen, vor dem `@` und hinter dem Namen. |
| `lookedPastAtMost` | `8` | Über höchstens so viele hintereinander. Eine längere Reihe ist ein Strich und keine Formatierung. |
| `notIn` | `code`, `codeBlock`, `linkTarget` | Hier nicht: in Code, in Codeblöcken und in Linkzielen. Ohne Formatierung gibt es das alles nicht. |
| `nameEndsBefore` | `textEnd`, `whiteSpace`, `punctuation` | Davor kann ein Name enden. Vor allem anderen geht das Wort weiter: `@Dana-Winter` und `@Dana's` nennen Dana nicht. |
| `punctuation` | `,`, `.`, `;`, `:`, `!`, `?`, `(`, `)`, `[`, `]`, `{`, `}`, `"` | Was als Satzzeichen zählt. |
| `nameReadAs` | `written`, `headingCapitals` | Ein Name zählt, wie er im Verzeichnis steht, und in den Großbuchstaben, in denen der Klartext eine Überschrift erster Ebene schreibt. |
| `samePlace` | `longest`, `written`, `firstInDirectory` | Treffen an derselben Stelle mehrere Namen zu, zählt der längste Treffer, bei gleicher Länge die genaue Schreibweise, danach der Eintrag, der im Verzeichnis zuerst steht. |

- **Nach einem Wortzeichen öffnet `@` nichts:** `email@Dana` und `x@Dana` sind keine Erwähnungen.
- **Auszeichnung zählt nicht.** In `**@**` und `~~@~~` am Textanfang und in der Tabellenzelle `|@|` öffnet `@` die Auswahl: Im Klartext steht davor nichts, ein Leerzeichen, ein Tabulator oder ein Zeilenumbruch. In `x**@**` öffnet es nichts. Das gilt auch für Formatierzeichen, die noch nichts auszeichnen und deshalb im Klartext stehen (`lookedPast`): Wer `**@Dana**` von Hand schreibt, ist beim `@` und beim Namen, bevor etwas fett ist. In `**@` ohne Gegenstück öffnet sich die Auswahl deshalb, in `x**@` nicht. So öffnet sich die Auswahl genau dort, wo die Leseregel den Namen danach findet.
- **Nach der Auswahl muss die Leseregel den Namen finden.** Das Leerzeichen hinter dem Namen gehört deshalb hinter schließende Auszeichnung: `**@Dana** ` und nicht `**@Dana **`. Hier wäre nichts mehr fett, und der Klartext zeigte die Sternchen. Wer die schließenden Zeichen gleich nach der Auswahl von Hand tippt, bekommt sie deshalb vor das Leerzeichen gesetzt.
- **Was die Auswahl ersetzt:** alles vom `@` bis zum Cursor. Es zählt nicht mehr als Name im Text. Wer `@Dana Winter` ganz ausschreibt und dann eine andere Person dieses Namens wählt, bekommt diese.
- **Abgelehnt** wird eine Auswahl auch, wenn die Leseregel an ihrer Stelle danach nicht die gewählte Person findet. Steht hinter dem Cursor schon ` Winter` und wählt jemand Dana, stünde dort `@Dana Winter`, und das kann jemand anderes sein.
- **Ebenso abgelehnt** wird eine Auswahl, die eine andere Erwähnung umdeuten würde. Wer vorher im Text genannt war, muss danach an derselben Stelle noch genannt sein. In `@Dana Winter und @Da` ist Dana erwähnt, „Winter“ ist von Hand getippt. Wird nun Dana Winter gewählt, hieße auch die erste Stelle Dana Winter, und Dana fiele still aus dem Verzeichnis.
- **Leseregel.** `@Name` steht im Text, wenn davor der Textanfang oder ein Zeichen steht, nach dem `@` die Auswahl öffnet, und dahinter das Textende, Leerraum oder ein Satzzeichen; Formatierzeichen dazwischen zählen nicht (`lookedPast`). `*@Dana*` nennt Dana also auch dort, wo die Sternchen im Text stehen, `@Dana*x` nicht. Gelesen wird der Klartext, von links nach rechts; hinter einem gefundenen Namen geht es weiter. Was im Klartext nicht zu sehen ist, zählt nicht: Ein Name, der in Code steht, ist gelesen wie jeder andere. Die Beispiele stehen in `testvectors/mention-text.json`.
- **Überschrift erster Ebene.** Der Klartext schreibt sie in Großbuchstaben, aus `# Frage an @Dana Winter` wird `FRAGE AN @DANA WINTER`. Verglichen wird deshalb auch mit dem Namen, bei dem jedes Zeichen durch seinen Großbuchstaben ersetzt ist (`ß` wird `SS`), wie es der Klartext-Kern tut. Sonst wäre die Person beim Umwandeln in eine Überschrift still aus dem Verzeichnis gefallen und ihre Episode geschlossen.
- Eine Anmeldung bleibt bestehen, auch wenn sich der Text danach nicht speichern lässt, etwa weil er zu lang ist. Die Person ist dann schon benachrichtigt, und eine erneute Auswahl endet mit `duplicate`, solange die Episode offen und nicht vorbei ist (§10.1).
- Wird jemand gelöscht und in derselben Sitzung neu ausgewählt, meldet das Control ihn wieder an. Ist die Episode noch offen, antwortet das Plug-in `duplicate`. Hat das Control dazwischen eine Fassung ohne ihn übernehmen lassen, ist sie vorbei (§10.1, Nr. 1): Dann gilt die Sperrfrist (`LIMIT_COOLDOWN`), und nach ihr wird er erneut benachrichtigt.
- Je Person und Feld sendet das Control in einer Sitzung nach `done` kein zweites `mention.register`, außer sie wurde neu ausgewählt.
- **Erwähnungen aus** (`mentions.enabled` = nein oder die Klasse `mentionsOff`, §6.1): keine Auswahl, keine Anmeldung. Das Verzeichnis führt es weiter wie oben.
- Wie es sich ohne Formatierung verhält, steht in §6.14.

## 11. Klartext-Hash

Der Hash verbindet die beiden Fassungen: Ein Markdown gilt genau für den Klartext, dessen Hash es trägt. Das ist „passt“ (Begriffe).

**Berechnung:** Klartext normalisieren, als UTF-8 kodieren, SHA-256 bilden, als 64 Hex-Zeichen klein schreiben.

**Normalisierung, in dieser Reihenfolge:**
1. Zeilenenden `CRLF` und `CR` werden zu `LF`.
2. Ein Surrogat ohne Partner wird zu U+FFFD.

- Mehr geschieht nicht. Insbesondere wird die Unicode-Form nicht angeglichen (kein NFC): Ein zusammengesetztes und ein zerlegtes „ö“ sind zwei Texte mit zwei Hashes.
- Leerzeichen und Zeilenenden am Ende des Texts gehören zum Text und bleiben.
- Ein leerer oder fehlender Wert ist der leere Text.
- Der Hash urteilt nicht. Er rechnet über den Wert, wie er dasteht, auch über Zeichen, die der kanonische Klartext nicht kennt.

**Diese Regeln legt der Klartext-Kern fest, nicht dieser Vertrag.** Maßgeblich sind `testvectors/plain-text-hash.json` und die Beschreibung in `testvectors/plain-text.md`. Control und Plug-in lesen dieselbe Datei in ihren Tests. Der Vertrag übernimmt die Regeln, damit es sie genau einmal gibt.

**Wer rechnet worüber:**
- Das Control rechnet über den Klartext, den es an die gebundene Spalte gibt.
- Das Plug-in rechnet über den Wert, der in der Host-Spalte steht. Es beurteilt ihn nicht.

**Kanonischer Klartext.** Der Klartext-Kern erzeugt Klartext in genau einer Form:

- `<` und `>` stehen als `‹` und `›`.
- Das `&` einer Zeichenfolge, die wie eine Entity aussieht (`&name;`, `&#12;`, `&#x1F;`), steht als `＆` (U+FF06).
- Zeichen, die XML nicht erlaubt, und halbe Surrogatpaare stehen als U+FFFD.
- Zeilenenden sind `LF`.

Diese Regeln gehören dem Klartext-Kern (`testvectors/plain-text.md`), der Vertrag wiederholt sie nur. Für das Protokoll folgt daraus:

- Ein Spaltenwert, der nicht kanonisch ist – von außen geschrieben oder mit einer älteren Regelversion –, passt zu keinem Markdown, das das Control erzeugt. `field.read` meldet dann `stale` oder `none`.
- Das Control bringt den Wert in die kanonische Form und schreibt die Spalte neu, wenn sich beide nach dem Angleichen der Zeilenenden unterscheiden (`columnNeedsRewrite` im Klartext-Kern). Erst danach passt ein Entwurf.
- Das Plug-in schreibt nie in die Host-Spalte.

**Regelversion.** Die Regeln des Klartext-Kerns haben eine Nummer (`PLAIN_TEXT_RULES_VERSION`), derzeit `1`. Das Control sendet sie mit jedem `draft.save`, der Feldzustand führt sie in `ayonto_rulesversion`, und `field.read` liefert sie. Das Plug-in speichert sie nur. Ändert sich später eine Regel, erkennt das Control ältere Fassungen daran. Die Id im Klartext eines Bilds (§5.5) kam mit 2.2.1 dazu, ohne dass die Nummer stieg: Vorher hat kein Control einen solchen Verweis geschrieben.

**Zählweise.** Es gibt eine, und sie steht in `contract.json` (`plainText.lengthCounted`):

<!-- contract:plaintext counted -->
| Regel | Wert | Bedeutung |
|---|---|---|
| `unit` | `utf16CodeUnits` | Gezählt werden UTF-16-Einheiten. |
| `after` | `line-endings-to-lf` | Vorher werden `CRLF` und `CR` auf `LF` angeglichen. Ein `CRLF` zählt als eins. |

<!-- contract:says length limit -->
**Längengrenze.** Markdown und Klartext werden bis zur Längengrenze gelesen: 10000 UTF-16-Einheiten, gezählt nach dem Angleichen von `CRLF` und `CR` auf `LF`. Den Wert legt der Klartext-Kern fest (`MAX_TEXT_LENGTH`); im Vertrag steht er an genau einer Stelle (`markdownMaxLength`, §9.1), und das Control erhält ihn mit `settings.read`. Über der Grenze gibt es kein Markdown:

- **Klartext länger als die Grenze:** `field.read` meldet `oversize` und liefert nichts. Einen vorhandenen Feldzustand behandelt es wie eine veraltete Fassung (§8.1). `draft.commit` lehnt mit `MARKDOWN_TOO_LONG` ab, und die Übernahmeregel übernimmt nichts (§6.6).
- **Markdown länger als die Grenze:** `draft.save` lehnt mit `MARKDOWN_TOO_LONG` ab.
- **Klartext innerhalb der Grenze, sein Markdown aber darüber:** Das stellt nur das Control fest, denn das Plug-in rechnet kein Markdown. Maskierung kann ein Markdown bis auf das Doppelte seines Klartexts verlängern. Das Control behandelt das Feld dann wie bei `oversize`.
- In allen drei Fällen bearbeitet der Benutzer das Feld als Klartext, ohne Formatierung. Das Control liest über der Grenze nichts ein und sendet weder `draft.save` noch `draft.commit`.

**Der Hash ist eine Abkürzung, kein Beweis.** Das Plug-in kann Markdown nicht in Klartext umrechnen. Deshalb erzeugt das lesende Control vor dem Anzeigen den Klartext aus dem gelieferten Markdown und prüft, dass er denselben Hash hat wie der Wert der gebundenen Spalte. Sonst gilt der Klartext. Diese Prüfung läuft nur bis zur Längengrenze; darüber gibt es kein Markdown.

**Prüfwerte.** Ein Auszug aus `testvectors/plain-text-hash.json` mit denselben Namen. Ein Test hält beide gegeneinander und rechnet jeden Fall der Datei nach; fehlt sie, ist er rot.

<!-- contract:plainhash -->
| Name | Klartext als JSON-Zeichenkette | Hash |
|---|---|---|
| `empty` | `""` | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| `line-ends-lf` | `"Erste Zeile\nZweite Zeile\n"` | `e7c4a9bdf235e5a51b0740cbdb879d0aeae0093f9df6f4b42bd62e5369c72554` |
| `line-ends-crlf` | `"Erste Zeile\r\nZweite Zeile\r\n"` | `e7c4a9bdf235e5a51b0740cbdb879d0aeae0093f9df6f4b42bd62e5369c72554` |
| `line-ends-cr` | `"Erste Zeile\rZweite Zeile\r"` | `e7c4a9bdf235e5a51b0740cbdb879d0aeae0093f9df6f4b42bd62e5369c72554` |
| `line-ends-mixed` | `"a\r\r\nb\n\rc"` | `12f8580f598888bc1579dc0ea62275fcf70ffdbefcab8df6b5df8a5bf5c4bb82` |
| `umlauts-composed` | `"Gr\u00f6\u00dfe: f\u00fcnf \u00c4pfel"` | `32217c84343516d90dc2202bb4e28486249d5e30220a9a871cba40b3e238a3a5` |
| `umlauts-decomposed` | `"Gro\u0308\u00dfe: fu\u0308nf A\u0308pfel"` | `62503820ec1be109cef60a00575f38f70a2172eae9e746ecdf83228cfe81b853` |
| `combining-order` | `"q\u0307\u0323"` | `b210e4a98f0196bd426129be8042a79ca1705ec5776124be4f8c213c1d707fa6` |
| `hangul` | `"\u1112\u1161\u11ab"` | `006307c2c57247d4f38bbaadbc95e5be2e132365a61452e36ae912f79abfaa96` |
| `trailing-blanks` | `"a  \nb \n"` | `910fae13908320507297b2f20c8b2fc08e36d692e198daa66f59c136d5382815` |
| `lone-high-surrogate` | UTF-16-Einheiten `[97, 55357, 122]` | `e8fff752ac049add9f1a7b5b5265741e2b8272d42eca393d65097e5bff0b64e4` |
| `noncharacter-ffff` | `"a\uffffb"` | `46ffba3ea87983b1b8f44479d275dfd9612040248490ec3612c3d31cbd2631b6` |

## 12. Größen und Spaltentypen

<!-- contract:says sizes -->
- **Markdown:** bis zur Längengrenze von 10000 UTF-16-Einheiten (§11). Die Spalte `ayonto_markdown` fasst mit 1048576 Zeichen mehr; die Grenze kommt aus dem Klartext-Kern, nicht aus der Spalte. Das Control prüft die Länge vor dem Speichern (`limits.markdownMaxLength` aus `settings.read`). Ist das Markdown länger, bleibt es beim Klartext, mit Hinweis.
- **Markdown ist länger als sein Klartext.** Ein Klartext nahe der Längengrenze lässt sich deshalb nicht mehr formatieren (§11).
- **Bilder in `ayonto_text` (nicht verwendet, §5.5):** `context.webAPI` überträgt nur Spaltenwerte als JSON. Datei- und Bildspalten liefern darüber keine Originaldatei. Bilder stehen deshalb als Base64 in einer mehrzeiligen Textspalte. Die Obergrenze je Bild sind 737280 Bytes (720 KiB). Als Base64 sind das 983040 Zeichen; in der Spalte mit 1048576 Zeichen bleiben 65536 frei, für einen Vorspann oder Umbrüche, die ein Client mitschickt. Das Control verkleinert Bilder vor dem Hochladen.
- **Größere Bilder** brauchen eine Übertragung in Teilen. Das ist nicht Teil von Fassung 1.
- **Bilder in `msdyn_richtextfile` (ab 2.2.1):** Die Bildspalte nimmt das Bild als Base64 an, bis 10240 KB, aber erst in einer Zeile, die es schon gibt (F91). Gelesen wird es nicht über `context.webAPI`, das nur eine Vorschau liefert. Der Browser lädt es selbst von der Adresse aus §5.5.
- **JSON** (`ayonto_data`, `ayonto_result`): mehrzeiliger Text mit derselben Obergrenze.
- **Schlüssel:** einzeiliger Text mit 400 Zeichen, damit der Index unter 900 Bytes bleibt.
- **Ids** stehen als Text mit 36 Zeichen, nicht als Suchfeld. So entstehen keine Beziehungen zu Host-Tabellen und Benutzern, und eine Spalte kann auf jede Tabelle zeigen.
- **Zeitpunkt:** `ayonto_expireson` ist Datum und Uhrzeit, gespeichert in UTC.
- **Kapazität:** Markdown belegt Datenbankkapazität der Umgebung, Bilder in einer Bildspalte Dateikapazität.
- **Zeit:** Ein Vorgang samt aller synchronen Schritte muss nach 2 Minuten fertig sein, sonst bricht die Plattform ab und rollt zurück. Microsoft empfiehlt höchstens 2 Sekunden je synchronem Schritt. Daran sind die Stückelung des Aufräumens (§8.1) und die Längengrenze bemessen. Gemessen wird in der Zielumgebung (Prüfliste).

## 13. Festlegungen über das Konzept hinaus

„Widerspruch“ heißt: Das Konzept sagt es anders, oder es geht so nicht. „Lücke“ heißt: Das Konzept führt in einen Fall, den es nicht löst. „Ergänzung“ heißt: Das Konzept lässt es offen.

| Nr. | Art | Festlegung | Grund |
|---|---|---|---|
| F1 | Ergänzung | **Der Entwurf ist eine eigene Zeilenart.** Das Konzept führt Entwürfe im Feldzustand. | Mehrere Bearbeiter überschreiben sich nicht. Jeder Entwurf hat seinen eigenen Ablauf. Niemand schreibt bei jedem Tastendruck die gültige Fassung um. |
| F2 | Widerspruch | **Dienstzeilen gehören SYSTEM. Ein Verwaltungsteam gibt es nicht.** Konzept §4: „Alle anderen Zeilen gehören einem Verwaltungsteam.“ | Ein Team ist kein Lösungsbestandteil. Es müsste bei der Einrichtung angelegt werden und bliebe nach der Deinstallation zurück (Konzept §5). Am Schema ändert die Wahl nichts. |
| F3 | Widerspruch | **Die Verwaltung liest keine Zeilen direkt. Sie arbeitet über Anfragen und ist am Write-Privileg zu erkennen.** Konzept §4 nennt für Einstellungen und Erwähnungen „Verwaltung“ als Betrachter. | Rechte gelten je Tabelle, nicht je Zeilenart. Ein Leserecht für die ganze Organisation würde auch Markdown-Kopien und fremde Anfragen zeigen. Das bräche die Zusage „Lesen nur mit den Rechten des Aufrufers“ (Konzept §6). |
| F4 | Ergänzung | **Sieben Anfragearten über das Konzept hinaus: `settings.read`, `settings.save`, `draft.bind`, `mention.list`, `image.read`, `cleanup.run` und, ab M2, `shares.revoke`.** Das Konzept nennt Lesen, Entwurf speichern, Übernehmen, Erwähnung anmelden und Bild hochladen. | `settings.read`: Das Control muss wissen, ob die Spalte eingebunden ist, bevor es Inhalt sendet. `settings.save`: Ohne Einstellungszeile lehnt das Plug-in alles ab, und das Einbinden muss möglich sein, bevor die Verwaltungsseite (M3) da ist. `draft.bind`: Ein neuer Datensatz hat beim Tippen noch keine Id. `mention.list`: Sie zeigt ab M3, wer in einem Feld erwähnt ist (F63). `image.read`: Bilder liegen in der Tabelle und sind nur über eine Anfrage lesbar. `cleanup.run`: Ohne Job braucht das Aufräumen einen Aufruf, den jedes Control senden kann (F25). `shares.revoke`: Freigaben müssen sich vor der Deinstallation zurücknehmen lassen (F74). |
| F5 | Lücke | **Eine einzige Übernahmeregel (§6.6):** Der Hash passt, und der Bearbeiter darf den Datensatz ändern, hat ihn zuletzt gespeichert oder hat ihn eben angelegt; die beiden letzten nur, wenn der Entwurf spätestens 120 s danach gespeichert wurde und keine Fassung ersetzt, die zu diesem Text schon gilt. Konzept §2 verlangt immer `modifiedby`. | Fett, kursiv und andere reine Formatierung ändern den Klartext nicht. Das Formular hat dann nichts zu speichern, `modifiedby` wird nie der Formatierende. Ohne Zeitbezug gälten `modifiedby` und `createdby` dagegen für immer: Wer einen Datensatz vor Jahren angelegt hat, könnte ihm heute eine Fassung geben. Und ohne die letzte Bedingung ersetzte, wer nicht ändern darf, die Formatierung eines Berechtigten. |
| F6 | Lücke | **Der Hash ist kein Beweis. Das lesende Control prüft Markdown gegen Klartext.** | Das Plug-in hat keinen Markdown-Parser. Ohne diese Prüfung könnte jemand mit Schreibrecht ein Markdown ablegen, das etwas anderes zeigt als der Klartext. Die Prüfung läuft nur bis zur Längengrenze; darüber gibt es kein Markdown (F37). |
| F7 | Widerspruch | **Schreibende Anfragen erhalten ihr Ergebnis in PreOperation, mit der Zeile. Leseergebnisse werden nicht gespeichert: Ein Schritt auf Retrieve berechnet sie beim Abruf für den, der die Zeile angelegt hat.** Konzept §2: Das Plug-in „schreibt das Ergebnis in die Zeile“. | `createRecord` liefert nur die Id, also braucht es einen zweiten Aufruf. Ein gespeichertes Leseergebnis wäre eine Kopie des Inhalts in einer Zeile, die Vorgesetzte, fremde Rollen und spätere Eigentümer lesen können. Microsoft rät von Schritten auf Retrieve ab, weil sie jeden Abruf verlangsamen. Hier trifft es nur Abrufe einzelner Zeilen von `ayonto_text`, und die macht allein das Control. Ob die Web API berechnete Werte ausliefert, ist nicht dokumentiert (Prüfliste, Ausweichweg in §6.1). |
| F8 | Ergänzung | **Zwei Fehlerwege:** Ablehnung als Status, Verstoß und unerwarteter Fehler als Ausnahme. | Erwartbare Fälle sollen keine Fehlermeldung der Plattform erzeugen und keinen Eintrag im Plug-in-Ablaufprotokoll, solange die Umgebung nicht jede Ausführung protokolliert (§6.12). Verstöße sollen gar keine Zeile hinterlassen. |
| F9 | Ergänzung | **Eine Ablaufspalte für alle Zeilenarten.** | Ein Kriterium statt dreier. Das Plug-in kann tote Zeilen übergehen, ohne Fristen zu kennen, und ein Löschauftrag eines Administrators braucht nur diese eine Bedingung. |
| F10 | Widerspruch | **Ein Bulk-Delete-Job ist kein Teil der Lösung.** Konzept §4: „Bulk-Delete-Jobs der Lösung“. | Solche Jobs lassen sich in eine Lösung aufnehmen (Microsoft Learn, „Remove a large amount of specific, targeted data with bulk deletion“, Stand 14.08.2026). Nicht dokumentiert ist aber, was bei der Deinstallation mit ihnen geschieht und wie sie in der Lösungsquelle aussehen, und ein Job startet beim Import sofort. Der Vertrag braucht keinen: `cleanup.run` räumt auf (F25). Ein Administrator kann zusätzlich einen eigenen Auftrag anlegen (§8). |
| F11 | Widerspruch | **Der Ausschluss von der Hierarchiesicherheit ist eine Empfehlung der Anleitung.** Konzept §4 stellt ihn als Eigenschaft der Tabelle dar. | Der Ausschluss ist eine Einstellung der Umgebung. Dass er mit einer Lösung wandert, ist nicht dokumentiert. Eine Sicherheitsvoraussetzung ist er nicht: Anfragezeilen enthalten keinen Inhalt (F7). Ohne Ausschluss sieht ein Vorgesetzter, wer wann zu welchem Datensatz gefragt hat. Direkte Vorgesetzte erhalten auch Schreibzugriff; den fängt der Schreibschutz ab (§7). |
| F12 | Ergänzung | **Bilder liegen als Base64 in einer Textspalte, höchstens 720 KiB je Bild.** Das Markdown verweist mit `ayonto-image:<imageId>`. Die Bild-Id ist der SHA-256 der Datei: 64 Hex-Zeichen, klein geschrieben. | Mit `context.webAPI` ist nichts anderes lesbar (§12). Die Grenze lässt in der Spalte 65536 Zeichen frei. Weil die Id aus der Datei folgt, liegt dieselbe Datei je Feld nur einmal. |
| F13 | Ergänzung | **`eventId` ist eine UUID Version 5 über Tabelle, Datensatz, Spalte, Empfänger und Episode. Episoden werden an den Erwähnungszeilen gezählt.** | Doppelte Nachrichten verhindert so die Tabelle selbst (Konzept §2). |
| F14 | Ergänzung | **Eine Erwähnung braucht einen gespeicherten Datensatz.** | Ohne Datensatz gibt es kein Ziel für Link und Rechteprüfung. |
| F15 | Ergänzung | **Wird eine Erwähnung vor der Zustellung zurückgenommen, entfällt die Zustellung (`skipped`).** | Das ist das „Löschen der Erwähnung“ aus Konzept §6, auf die Tabelle übertragen. |
| F16 | Ergänzung | **Ob geteilt werden darf, entscheidet sich beim Anmelden mit den Rechten des Auslösers (`denied`).** | Die Zustellung läuft später als SYSTEM und darf alles. Sie prüft das Recht des Auslösers noch einmal (F73). |
| F17 | Ergänzung | **Namensvettern weist auch das Plug-in ab (`NAME_CONFLICT`).** | Die Regel aus Konzept §6 soll nicht nur im Control gelten. |
| F18 | Ergänzung | **Normalisierung für den Hash wie im Klartext-Kern, ohne NFC:** Zeilenenden zu `LF`, einzelne Surrogate zu U+FFFD. Leerraum am Textende bleibt. | Konzept §6 verlangt einen Hash über normalisierten Text, nennt aber die Regeln nicht. Der Klartext-Kern legt sie samt Prüfwerten fest (`testvectors/plain-text-hash.json`). Der Vertrag übernimmt sie, damit Control und Plug-in dieselbe Quelle haben. NFC entfällt: Das Plug-in läuft auf .NET Framework, dort normalisiert Windows und kann vom Browser abweichen oder scheitern. Der Preis: Zusammengesetzte und zerlegte Zeichen sind verschiedene Texte. |
| F19 | Ergänzung | **Neue Datensätze: Ohne `draft.bind` wird ein Entwurf nur zugeordnet, wenn genau einer passt und sein Bearbeiter den Datensatz eben angelegt hat.** | Das ist „eindeutig zugeordnet“ aus Konzept §2. Bei mehreren Treffern bleibt es beim Klartext. |
| F20 | Ergänzung | **Verweise auf Tabelle, Datensatz, Spalte und Benutzer sind Text, keine Beziehungen.** | In den Host-Tabellen entsteht nichts, und die Deinstallation hängt an keiner Beziehung. |
| F21 | Lücke | **Eine veraltete Fassung (`stale`) erhält nur, wer schreiben darf. Ein geleerter Klartext leert auch die Fassung.** Konzept §2 überträgt Änderungen von außen für jeden Betrachter ins Markdown. | Die veraltete Fassung kann Text enthalten, der inzwischen aus dem Feld entfernt wurde. Wer heute nur lesen darf, hat kein Recht auf frühere Inhalte. Der Preis: Nur-Leser sehen nach einer Änderung von außen den Klartext ohne Formatierung, bis jemand mit Schreibrecht den Datensatz öffnet. |
| F22 | Ergänzung | **`draft.bind` folgt der Übernahmeregel.** Ohne Schreibrecht bindet nur, wer den Datensatz eben angelegt oder gespeichert hat, und nur, solange zu diesem Text noch keine Fassung gilt. | Sonst könnte jemand, der einen Datensatz vor langer Zeit angelegt hat und ihn nicht mehr ändern darf, dessen Formatierung ersetzen und ihm Bilder anhängen. |
| F23 | Ergänzung | **Grenzen je Benutzer für Entwürfe und Bilder zu neuen Datensätzen.** | Für sie genügt das Recht, in der Host-Tabelle anzulegen. Ohne Grenze ließe sich damit die Datenbank füllen. |
| F24 | Ergänzung | **Rollen werden nie ohne das Wächter-Plug-in ausgeliefert. Eine Dienstzeile ist nur echt, wenn Eigentümer und Anleger SYSTEM sind; jede andere unter einem Dienstschlüssel wird beim Schreiben gelöscht und neu angelegt, nie übernommen.** | Die Rollen geben Create. Ohne Wächter wäre das ein offener Schreibzugang zur Tabelle. Eine übernommene Zeile könnte ihrem früheren Eigentümer über eine Freigabe lesbar bleiben, eine neu angelegte nicht (§6.4, §7). Das Löschen dabei ist die eine Ausnahme von F25. |
| F25 | Widerspruch | **Aufgeräumt wird durch die Anfrageart `cleanup.run`, die jedes Control anstößt. Fachliche Anfragen löschen nichts nebenbei (Ausnahme: F24).** Konzept §4 sieht dafür Jobs vor. | Ein Job ist kein Teil der Lösung (F10). Löschen nebenbei ließ parallele Anfragen ins Leere löschen und scheitern. Der Preis: Tot ist nicht gelöscht, und ohne Nutzung räumt niemand auf (§8). |
| F26 | Ergänzung | **Die Anfragezeile trägt die `requestId` als Primärschlüssel.** | So findet das Control nach einem Abbruch seine Zeile mit `retrieveRecord`, ohne Suche und ohne einen Fehlercode der Plattform zu deuten. |
| F27 | Ergänzung | **Die Host-Spalte liest das Plug-in mit der Identität des Aufrufers. Spalten mit Spaltensicherheit werden in Fassung 1 nicht eingebunden.** | Ob jemand eine geschützte Spalte ändern darf, ließe sich nur durch Nachbau der Spaltensicherheit prüfen. Dazu kommt Maskierung, bei der gelesener und gespeicherter Wert auseinanderfallen. Ohne geschützte Spalten sieht jeder, der den Datensatz lesen kann, denselben Wert. Spätere Erweiterung: §14. |
| F28 | Ergänzung | **Host ist nur eine Standardtabelle.** Virtuelle und elastische Tabellen werden nicht eingebunden. | Die Übernahme braucht `createdon`, `createdby`, `modifiedon` und `modifiedby`, die Zugriffsabfrage und eine gemeinsame Transaktion mit der Anfrage. |
| F29 | Ergänzung | **Rechte prüft das Plug-in nur mit Aufrufen, die nicht scheitern können (§6.5).** | Ein in der Transaktion gescheiterter Dienstaufruf beendet die Anfrage als Ausnahme, auch wenn der Code ihn fängt. Die Ablehnung als Zeile (F8) gäbe es sonst gerade im häufigsten Fall nicht: beim Datensatz, den der Aufrufer nicht lesen kann. |
| F30 | Ergänzung | **Entwürfe tragen eine Folgenummer und die Version, auf der sie beruhen.** | Sonst gewinnt bei vertauschter Ankunft der ältere Entwurf, und von zwei gleichzeitigen Formatierungen geht eine ohne Meldung verloren. Beides sind Eingaben; der Wächter lehnt unbekannte Spalten ab, also müssen sie von Anfang an im Vertrag stehen. |
| F31 | Ergänzung | **Löschschutz und Sperre gegen Wiederherstellen.** Die Sperre steht im Vertrag, aber noch nicht im Paket (§6.2). | Eine fremde Rolle mit breitem Löschrecht könnte sonst Dienstzeilen entfernen. Wiederhergestellte Zeilen brächten gelöschte Inhalte und alte Schlüssel zurück. Ob sich die Sperre mit derselben Lösung importieren lässt, die die Tabelle mitbringt, ist nicht belegt; scheitert es, scheitert der ganze Import. |
| F32 | Ergänzung | **Bis zu ihrer Ausbaustufe beantwortet das Plug-in `mention.*` und `image.*` mit `NOT_AVAILABLE`:** `mention.register` ab M2, `mention.list` und `image.*` ab M3. | Der Vertrag beschreibt alle Anfragearten, M1 liefert sieben, M2 neun. Ein fester Code lässt das Control sauber reagieren. |
| F33 | Ergänzung | **Der Wächter nimmt Anfragen nur vom Benutzer selbst an. Eigene Schreibvorgänge erkennt das Plug-in an SYSTEM-Identität und Markierung, nie an der Tiefe.** | Die Dokumentation von Microsoft untersagt, die Tiefe dafür auszuwerten. Ein Aufruf im Namen eines anderen würde dessen Rechte leihen. Schutzziel sind Rolleninhaber, nicht Administratoren und Anpasser (§6.4). |
| F34 | Ergänzung | **Überwachung, externer Suchindex und Änderungsnachverfolgung sind aus und lassen sich in der Zielumgebung nicht einschalten.** | Die Zeilen enthalten Kopien von Geschäftstext. Ein Audit-Protokoll, ein Suchindex oder ein Abgleich wäre eine weitere Kopie mit eigenen Leserechten. Der Preis: Die Plattform hält nicht fest, wer eine Zeile geändert hat. Für Einstellungen ist `ayonto_actoruserid` deshalb Pflicht (§5.1); er nennt den letzten, der gespeichert hat, keine Geschichte. |
| F35 | Ergänzung | **Reine Formatierung berührt den Host-Datensatz nicht.** | Fett oder kursiv ändert den Klartext nicht, also speichert das Formular nichts. `modifiedon` und `modifiedby` bleiben, das Audit-Protokoll des Host-Datensatzes erhält keinen Eintrag, und Logik am Host-Datensatz (Plug-ins, Flows) läuft nicht an. Wer formatiert hat und wann, steht nur im Feldzustand (`ayonto_actoruserid`, `ayonto_savedon`), und nur für die letzte Fassung. |
| F36 | Widerspruch | **Beendete Erwähnungen laufen in der Vorgabe nicht ab.** Konzept §4 lässt sie nach einer einstellbaren Frist entfernen. | Der Verlauf aller Erwähnungen ist eine harte Bedingung des Auftraggebers. Eine Frist bleibt je Spalte einstellbar (`mentions.retentionDays`); sie wirkt ab M3 (F64). |
| F37 | Ergänzung | **Eine Längengrenze für Markdown und Klartext, an einer Stelle (§9.1). Darüber gibt es kein Markdown (`oversize`).** | Der Parser braucht bei eigens gebauten Texten Zeit im Quadrat der Länge; dagegen hält nur eine Längengrenze. Den Wert hat der Klartext-Kern gemessen. Ein Feld über der Grenze bleibt als Klartext bearbeitbar. |
| F38 | Ergänzung | **Tagesmenge je Benutzer und eine eigene Grenze für `ayonto_data` eines Entwurfs.** Dafür gibt es die Zeilenart Verbrauch. | Für `draft.save` genügt Schreibrecht an einem Datensatz, und Entwürfe gibt es je Datensatz. Ohne Tagesmenge könnte ein Rolleninhaber über viele Datensätze die Datenbank füllen. `ayonto_data` fasst 1048576 Zeichen, ein Verzeichnis braucht einen Bruchteil. |
| F39 | Ergänzung | **Das Plug-in schreibt keine Inhalte in die Ablaufverfolgung.** | Einträge im Ablaufprotokoll überstehen das Zurückrollen, liegen rund einen Tag in einer eigenen Tabelle und sind für Administratoren und Anpasser lesbar. |
| F40 | Ergänzung | **Das Control arbeitet nur in modellgesteuerten Apps mit Verbindung.** | `context.webAPI` gibt es in Canvas-Apps nicht, und sein Verhalten ohne Verbindung ist nicht beschrieben (§6). |
| F41 | Ergänzung | **Das Control wartet je Aufruf höchstens 30 s und wiederholt eine Anfrage höchstens einmal: nach Transportfehler, `INTERNAL`, `CONCURRENT_UPDATE` oder unbekanntem Fehler, nie nach einer Ablehnung. `cleanup.run` wiederholt es nie.** | `context.webAPI` kennt weder Zeitgrenze noch Abbruch. Ohne Regel wüsste das Control nicht, wann eine Anfrage gescheitert ist, und eine abgelehnte Anfrage noch einmal zu senden, ändert nichts (§6.1). |
| F42 | Ergänzung | **Das Control verwendet keinen Speicher des Browsers.** Offene Anfragen kennt nur die Instanz. | Ein geteilter Speicher des Browsers ließe eine Instanz die Zeile löschen, auf deren Antwort eine andere wartet. Der Gewinn wäre nur gewesen, liegengebliebene Zeilen früher als nach 10 Minuten zu entfernen. |
| F43 | Ergänzung | **Eine Uhr: die UTC-Zeit des Plug-ins.** Der Kern erhält sie als Parameter. | Zwei Uhren im selben Vergleich machen Fristen unprüfbar. Die Abweichung zur Datenbankzeit bleibt und ist ein Punkt der Prüfliste (§6.13). |
| F44 | Ergänzung | **`draft.commit` nennt die Folgenummer des Speicherns, das es meint, `settings.save` die erwartete Version.** | Sonst übernähme die eine Sitzung, was die andere gespeichert hat, und hielte ihr eigenes Markdown für gültig. Eine Eingabe später nachzuziehen wäre eine neue Fassung des Vertrags (§1 Nr. 7). |
| F45 | Ergänzung | **Keine Anfrageart liefert einen Entwurf zurück.** | Ein Entwurf gehört zu einem Klartext, den bis zum Speichern nur das Formular kennt. Ohne gespeicherten Klartext ist er wertlos, mit ihm wird er übernommen (§6.8, `draft.save`). |
| F46 | Widerspruch | **Eine Anfragezeile ist nach 10 Minuten tot.** Konzept §4 entfernt Anfragen, die älter als 1 h sind. | Eine Anfrage ist in Sekunden beantwortet. Die Zeile verrät, wer wann zu welchem Datensatz gefragt hat (§7), und sie zählt gegen `LIMIT_REQUESTS`. Zehn Minuten decken zwei Aufrufe mit ihrer Zeitgrenze und die eine Wiederholung reichlich. |
| F47 | Ergänzung | **Die Zeilenart Aufräumstand (`maintenance`) kommt über das Konzept hinaus dazu.** Mit dem Verbrauch (F38) sind es zwei. | Aufräumen in Stücken braucht einen Stand und eine Sperre (F25). Die Zeile trägt keinen Inhalt. |
| F48 | Ergänzung | **`cleanup.run` folgt einem festen Sperrprotokoll, teilt jeden Aufruf zu gleichen Teilen auf seine Abschnitte auf und leert Fassungen nicht mehr unterstützter Spalten sofort (§8.1).** | Ohne Protokoll widersprechen sich Sperre und Versionsprüfung. Ohne Kontingent hält ein voller Abschnitt die anderen auf, und die tragen Inhalt. Eine nachträglich geschützte Spalte markiert niemand mehr als veraltet; ihre Kopien blieben sonst für immer. |
| F49 | Ergänzung | **Jede Suche ohne vollen Schlüssel hat einen festen Zugriffsweg und eine Obergrenze (§6.5). Entwürfe für neue Datensätze tragen den Benutzer vorn im Schlüssel; die nachgeholte Übernahme sieht höchstens 10 Entwürfe eines Felds an.** | Die Suchen laufen synchron in jeder Anfrage. Ohne Index und ohne Grenze wüchse ihre Dauer mit der Tabelle. |
| F50 | Ergänzung | **`LIMIT_REQUESTS` wird im Wächter und noch einmal in der Bearbeitung gezählt.** | Der Wächter läuft vor der Transaktion und sieht die Zeilen desselben Aufrufs nicht. Ein Aufruf mit vielen Zeilen überschritte die Grenze sonst um seine ganze Größe. Dass die zweite Zählung sie sieht, ist eine Annahme (Prüfliste 7.15). |
| F51 | Widerspruch | **Nach der Deinstallation kann etwas bleiben (§8.3).** Konzept: Die Deinstallation entfernt das Tool „ohne Rückstände“. | Wo die Umgebung gelöschte Zeilen aufbewahrt, liegen gelöschte Zeilen der Tabelle bis zu 30 Tage im Papierkorb, auch über die Deinstallation hinaus; das lässt sich je Tabelle nicht abschalten. Dazu kommen Systemaufträge und Einträge im Ablaufprotokoll bis zum Ende ihrer Aufbewahrung. In Host-Tabellen bleibt nichts. Was bleibt und wer es entfernt, steht in §8.3; ob der Papierkorb die Deinstallation überdauert, zeigt die Prüfliste (11.2). |
| F52 | Ergänzung | **Was das Control nach einer gescheiterten oder abgelehnten Anfrage tut, steht im Vertrag (§6.1, `client.reactions`).** „Gescheitert“ gilt je Anfrage, nie dauerhaft für das Feld. | Das Verhalten ist für Nutzer sichtbar. Ohne Festlegung entschieden Control und Attrappentests es jeder für sich, und ein einmal gescheitertes Speichern nähme dem Feld die Formatierung der Sitzung. |
| F53 | Ergänzung | **Verbrauchszeile und Sperrzeile werden sperrend geschrieben; alle Anfragen schreiben in einer festen Reihenfolge (§6.10).** | Drei Felder eines Formulars speichern zur selben Zeit. Mit Versionsprüfung scheiterte eine der Anfragen zweimal an der gemeinsamen Verbrauchszeile. Die feste Reihenfolge nimmt Anfragen die Möglichkeit, über Kreuz aufeinander zu warten. |
| F54 | Lücke | **Nach dem erneuten Lesen ersetzt nur eine fremde neuere Fassung das Markdown der Sitzung (`foreignVersion`, §6.1). Text des Benutzers geht dabei nie verloren, und was die Sitzung selbst abgelegt hat, gilt nicht als fremd: weder ihr Markdown noch eines, das sie seit ihrer Basisversion gelesen oder gesendet hat. Lässt sich ihr Klartext nicht bestimmen, wird nichts ersetzt.** | Das Konzept lässt die zuerst gespeicherte Fassung gelten und führt in M1 nichts zusammen. Was die unterlegene Sitzung mit ihrem Stand tut, sagt es nicht. Ohne Regel verlöre sie Text, den der Benutzer inzwischen geschrieben hat, oder sie hielte ihre eigene, verspätet bestätigte Fassung für die eines anderen und ersetzte ihren neueren Stand durch den älteren. Dasselbe geschähe in einem zweiten Fenster, wenn beide beim Laden denselben Stand ablegen. |
| F55 | Ergänzung | **Das Control legt beim Laden von sich aus ab, was es auf eine veraltete Fassung übertragen hat: nur unter sieben Bedingungen, höchstens einmal je Laden des Formulars und Feld, mit je einem `draft.save` und `draft.commit`, ohne Nachschieben nach `DRAFT_OUTDATED`, ohne zweite Anfrage nach dem erneuten Lesen und ohne Hinweis auf nicht gespeicherte Formatierung, solange der Benutzer nichts geändert hat (§6.8).** | Sonst bliebe eine veraltete Fassung liegen, bis jemand formatiert, und nach sieben Tagen sähe sie niemand mehr. Die Bedingungen halten das Ablegen davon ab, den Entwurf eines anderen Fensters desselben Benutzers zu ersetzen. Wer nichts getan hat, bekommt keine Meldung, dass etwas von ihm nicht übernommen wurde. |
| F56 | Ergänzung | **Ist `settings.read` nicht verfügbar, ist das eine Feld aus, nicht die Seite (§6.1).** „Seite aus“ gibt es nur in den drei Fällen unter `pageOff`. | Eine einzelne überschrittene Zeitgrenze schaltete sonst jedes Feld jedes Formulars ab, bis der Browser neu lädt. Die drei Fälle sind feste Zustände der Umgebung, an denen ein neuer Versuch nichts ändert; eine Zeitgrenze ist keiner. |
| F57 | Ergänzung | **Formatierung lässt sich je Spalte ausschalten (`markdown.enabled`, Vorgabe ja). Ob sie aus ist, weiß nur das Control; das Plug-in legt ab, was es bekommt (§6.14).** | Erwähnungen werden auch in reinen Textfeldern gebraucht. Fragte das Plug-in nach der Einstellung, müsste es Entwürfe eines Controls ablehnen, das sie noch nicht kennt. |
| F58 | Ergänzung | **Das Verzeichnis einer Spalte ohne Formatierung liegt am selben Ort wie sonst. Ein fehlendes Markdown heißt „ohne Formatierung“, nicht „leerer Text“; ob der Text leer ist, sagt der Hash (§5.2, §6.14).** | Ein eigener Weg brauchte eine neue Eingabe und damit eine neue Fassung des Vertrags. |
| F59 | Ergänzung | **`field.read` meldet eine Fassung ohne Formatierung als `plain`, nie als `current`, und ohne Personen als `none` (§6.8.2).** | Ein Control von 2.0 läse das fehlende Markdown als leeren Text und zeigte ein leeres Feld. Einen Zustand, den es nicht kennt, behandelt es wie `none`. |
| F60 | Ergänzung | **Der Schlüssel einer Erwähnung nennt Tabelle, Datensatz, Spalte, Person und Episode im Klartext, `eventId` steht in einer eigenen Spalte (§5).** | Offene Episoden eines Felds, die letzte Nummer einer Person und die Sperrfrist findet das Plug-in so über den Index. M1 hat keine Erwähnungszeile geschrieben, der Wechsel trifft also keine. |
| F61 | Ergänzung | **Das Control meldet nur an, wen der Benutzer in dieser Sitzung ausgewählt hat, und nie beim Laden (§10.5).** | Ein geöffnetes Formular darf niemanden benachrichtigen, schon gar nicht im Namen dessen, der es öffnet. |
| F62 | Ergänzung | **Eine Episode schließt eine Übernahme nur, wenn die ersetzte Fassung die Person nannte oder die Anmeldung mehr als 24 h zurückliegt (§8.2).** | Das Anmelden kommt oft vor dem Speichern. Die Übernahme eines anderen Bearbeiters dazwischen schlösse sonst eine Episode, die eben erst beginnt. |
| F63 | Ergänzung | **`mention.list` kommt erst mit M3 und nennt nur die Id des Empfängers (§6.8.7).** | Das Control braucht es nicht, solange es nur Ausgewählte anmeldet (F61). Wer wen erwähnt hat und was zugestellt wurde, geht nicht jeden an, der den Datensatz lesen darf. |
| F64 | Ergänzung | **In M2 läuft keine Erwähnung ab. Ab M3 bleibt die letzte Episode je Person und Feld immer liegen, geleert (§8.2).** | Mit ihr verschwände die höchste vergebene Nummer, und eine neue Episode bekäme eine alte `eventId`. |
| F65 | Ergänzung | **Die Grenze je Auslöser gilt je voller Stunde (UTC) über alle Spalten, gezählt in der Verbrauchszeile. Sie wird als letzte geprüft, und `duplicate` verbraucht nichts (§6.8.6, §9.3).** | Eine Suche nach Auslöser und Zeit hätte keinen Index. Wer zuletzt prüft, sperrt die Zeile nur, wenn wirklich eine Erwähnung entsteht. |
| F66 | Ergänzung | **Die Zustellung löst eine eigene Spalte aus, `ayonto_deliveryrequestedon`, mit einem zweiten Schreibzugriff nach dem Anlegen (§6.2, §10.2).** | Ein Schritt auf Create liefe für jede Anfragezeile, ein Filter auf die Kanalstatus bei jedem Ergebnis noch einmal. Der Systemauftrag trägt so nur Id und Zeitpunkt. |
| F67 | Ergänzung | **Die Zustellung endet immer erfolgreich, und ein Lauf versucht jeden Kanal höchstens einmal (§10.2).** | Einen gescheiterten Auftrag startet die Plattform neu. Eine fehlende Nachricht ist besser als eine doppelte. Bricht ein Lauf ab, kann eine In-App-Benachrichtigung trotzdem zweimal kommen. |
| F68 | Ergänzung | **Was 24 h nach dem Anmelden noch auf `pending` steht, wird nicht mehr zugestellt, sondern `failed` (§10.2).** | Sonst sähe eine abgebrochene Zustellung für immer wie eine ausstehende aus, und eine sehr späte Nachricht verwirrt nur. |
| F69 | Ergänzung | **In-App-Titel und -Text werden nach dem Einsetzen der Platzhalter auf 256 und 500 Zeichen gekürzt; die Einstellungen bleiben bei 200 und 1000 (§9.2, §10.3).** | Ein kleineres Max machte gespeicherte Einstellungen unlesbar und schaltete die Spalte beim Update aus. |
| F70 | Widerspruch | **Die E-Mail-Aktivität hat keinen Bezug zu einem Datensatz und wird nach dem Versand gelöscht (§10.2).** Das Konzept hängt sie an die Erwähnungszeile. | Festlegung des Auftraggebers. Ein Bezug verlangte, dass `ayonto_text` Aktivitäten zulässt, und das lässt sich nie zurücknehmen. Ohne Löschen bliebe je Erwähnung eine Aktivität zurück. |
| F71 | Ergänzung | **Eine E-Mail hat den eigenen Status `sending`, bis ihr Versand bestätigt ist. Er steht in der Zeile, bevor es die Aktivität gibt (§4.4, §10.2).** | `delivered` stünde sonst da, bevor es stimmt. Und bräche ein Lauf nach dem Anlegen ab, fände niemand die Aktivität wieder, auch nicht, wenn die Episode inzwischen geschlossen ist. |
| F72 | Ergänzung | **Der Name des Datensatzes steht nur in der Nachricht, wenn die Person ihn lesen darf; sonst steht dort der Name der Tabelle (§10.3).** | Schon der Name kann vertraulich sein. |
| F73 | Ergänzung | **Eine Freigabe entsteht erst bei der Zustellung, nur wenn der Auslöser den Datensatz dann noch lesen und teilen darf und die Person noch keine eigene hat, und wird sofort zurückgenommen, wenn sie nicht wirkt. Der Status `granted` steht in der Zeile, bevor die Freigabe entsteht (§10.2).** | Zwischen Anmelden und Zustellen kann er das Recht verlieren. Eine Freigabe ohne Wirkung wirkte später, sobald die Person eine Rolle erhält. Hatte die Person schon eine, nähme das Tool beim Zurücknehmen die eines Menschen mit. Bräche der Schritt nach der Vergabe ab, ohne dass sie in der Zeile steht, fände `shares.revoke` sie nie. |
| F74 | Ergänzung | **Freigaben nimmt `shares.revoke` zurück, ab M2, über die Verwaltungsseite oder von Hand. Eine erweiterte Freigabe bleibt (§6.8.12).** | Nach der Deinstallation weiß niemand mehr, welche Freigaben vom Tool stammen. Eine erweiterte ist die Entscheidung eines Menschen. |
| F75 | Ergänzung | **Teams erhält jede Erwähnung als Zeile in `ayonto_teamsmessage`, wenn es die Tabelle gibt (§10.4). Die Teams-Solution kommt nach 2.1.** | Die Kernlösung bleibt ohne Abhängigkeit, und der Übergabepunkt steht fest, bevor jemand die andere Seite baut. |
| F76 | Ergänzung | **`contract.json` führt die Listen von M1 unverändert, was dazukommt steht unter `additions` (§15).** | Control und Plug-in von 2.0 sind gegen diese Listen gebaut, und ihre gemeinsamen Szenarien laufen weiter gegen sie. |
| F77 | Festlegung | **Der Auswahlwert 141440012 in `ayonto_requestkind` bleibt für immer unbesetzt (§4.2); `shares.revoke` hat 141440013.** | Die gemeinsamen Szenarien von 2.0 senden 141440012 als Anfrageart, die es nicht gibt. Bekäme der Wert eine Bedeutung, sagten sie etwas anderes, ohne dass sich an ihnen etwas ändert. |
| F78 | Ergänzung | **Ein Name zählt auch in den Großbuchstaben einer Überschrift erster Ebene, und vor `@` steht `›` für `>` (§10.5).** | Gelesen wird der Klartext, und der schreibt beides anders als das Markdown. Ohne die Regel stünde jemand sichtbar im Text und wäre weder angemeldet noch im Verzeichnis. |
| F79 | Festlegung | **Die Auswahl öffnet nach dem Zeichen im Klartext, und zwei Namen gelten als gleich, wenn ihre Großbuchstaben gleich sind (§10.5).** | Die Auswahl und die Leseregel müssen dasselbe sehen. Sonst ließe sich jemand auswählen, den danach niemand erwähnt findet, oder zwei Personen fielen in einer Überschrift zu einer zusammen. |
| F80 | Festlegung | **Fehlt einer Tabelle oder Spalte ein Name in der Sprache der Nachricht, steht dort der Name in der Basissprache, sonst der logische (§10.3).** | Eigene Tabellen haben oft nur in einer Sprache einen Namen. Eine Nachricht ohne Namen sagt nicht, worum es geht. |
| F81 | Ergänzung | **Das Aufräumen bringt keine Zustellung selbst zu Ende. Es fordert sie noch einmal an, und der Schritt `delivery` erledigt den Rest (§8.1, §10.2).** | `cleanup.run` ist synchron. Eine Aktivität, die sich nicht löschen lässt, hielte sonst das ganze Aufräumen an. |
| F82 | Festlegung | **Die E-Mail-Aktivität hat die Id der Erwähnungszeile, nicht die `eventId` (§10.2).** | So ist sie nach jedem Abbruch zu finden, ohne dass jemand ihre Id schreiben muss. Die `eventId` wiederholt sich nach einer Neuinstallation. |
| F83 | Ergänzung | **Eine E-Mail wartet 72 h auf ihre Bestätigung, dann beendet der nächste Lauf das Warten (`emailConfirmationHours`, §9.1).** | Ohne genehmigtes Postfach bleibt sie für immer auf „Senden ausstehend“. Dann endete auch das Warten vor einer Deinstallation nie. |
| F84 | Festlegung | **Eine Fassung ohne Formatierung altert nicht, wenn sich der Text von außen ändert. Geleert wird sie, wenn ihre Spalte geschützt wird (§8.1).** | Sie enthält keinen Text, nur wer erwähnt ist, und die nächste Übernahme ersetzt sie. In einer geschützten Spalte ist auch das zu viel. |
| F85 | Festlegung | **Nur eine Ablehnung der Plattform heißt, dass nichts geschah. Bleibt die Antwort aus, behalten Freigabe und E-Mail den Status, mit dem jemand sie wiederfindet (§10.2).** | Ein Aufruf kann nach der Zeitüberschreitung noch wirken. Eine Freigabe auf `failed` nähme `shares.revoke` nie zurück. In-App und Teams werden trotzdem `failed`: Dort gibt es nichts, das jemand wiederfinden müsste. |
| F86 | Festlegung | **Ein Lauf, der nichts zustellt, schreibt mit Versionsprüfung (§10.2).** Nach einem Konflikt schreibt er nichts. Nur wenn er die Aktivität einer E-Mail selbst gelöscht hat, schreibt er ihren Ausgang genau einmal neu. | Sonst überschriebe ein verspäteter Lauf ein frisches `granted`, und `shares.revoke` fände die Freigabe nicht. Und was aus einer gelöschten Aktivität wurde, weiß nur noch dieser Lauf. |
| F87 | Festlegung | **Eine fehlende Aktivität und ein Entwurf zählen erst nach 24 h als gescheitert. Neben einer E-Mail mit Ausgang wird nichts mehr zugestellt (§10.2).** | Vorher kann der erste Lauf noch arbeiten. Und nach einem Abbruch weiß niemand, ob die Benachrichtigung schon hinausging. |
| F88 | Festlegung | **Ob eine offene Episode vorbei ist, deren Person in keiner Fassung stand, entscheidet die nächste Anmeldung am Feldzustand und am Alter der Episode, nicht die Übernahme (§10.1).** | Sonst bliebe eine spätere Erwähnung ohne Nachricht und ohne Hinweis. Die Übernahme sieht nicht, ob der Name gelöscht oder eben erst gewählt wurde, und verwürfe im zweiten Fall eine Nachricht, die noch hinaus soll. |
| F89 | Festlegung | **Formatierzeichen zwischen einer Grenze und dem Namen zählen nicht, ab 2.2 (§10.5).** | Wer `**@Dana**` von Hand schreibt, ist beim `@`, bevor etwas fett ist. Ohne die Regel öffnete sich dort keine Auswahl, und beim Löschen eines Sternchens fiele die Person still aus dem Verzeichnis. Das Plug-in liest keine Namen im Text und ist nicht betroffen. |
| F90 | Widerspruch | **Bilder liegen ab 2.2.1 in `msdyn_richtextfile` und nicht in `ayonto_text`; F12 gilt damit nicht mehr. Das Markdown verweist mit `ayonto-image:<imageId>`; die Bild-Id ist die GUID der Zeile (§5.5).** | Festlegung des Auftraggebers. Die Tabelle fasst Bilder bis 10 MB, und was die Umgebung mit ihren Bildern tut, gilt auch für diese. Der Browser zeigt sie ohne Umweg über das Plug-in. Dafür gelten die Rechte an dieser Tabelle und nicht die am Datensatz. |
| F91 | Berichtigung | **Ein Bild kommt in zwei Schritten in `msdyn_richtextfile`: Zeile anlegen, dann das Bild eintragen, ab 2.2.1.1. Danach sieht das Control nach, ob es da ist (§5.5).** | Laut Microsoft nimmt die primäre Bildspalte ein Bild schon beim Anlegen an. In einer Entwicklungsumgebung blieb die Zeile am 26.12.2026 dabei leer, ohne Fehler, über `context.webAPI` wie über einen direkten Aufruf. Nachträglich eingetragen kam das Bild auf beiden Wegen an. |

## 14. Offene Punkte

1. **Erledigt mit M2:** E-Mail mit Bezug auf die Erwähnungszeile. Die Aktivität hat keinen Bezug, und der Schritt `delivery` löscht sie nach dem Versand (F70). `ayonto_text` lässt weiter keine Aktivitäten zu.
2. **Erledigt mit M2:** Auslöser der Zustellung. Ein Schritt auf Update, gefiltert auf die eigene Spalte `ayonto_deliveryrequestedon` (F66).
3. **Abstimmung mit dem Klartext-Kern.** Hash-Regeln, Längengrenze und Regelversion sind übernommen (§11). Offen ist ein Punkt: Verändert Dataverse oder das Formular beim Speichern Leerraum am Textende oder die Unicode-Form, passt danach kein Entwurf mehr; das zeigt nur eine Umgebung (Prüfliste). Ebenso offen: ob `ayonto_markdown` Zeichen für Zeichen zurückkommt. Daran hängt, dass das Control seine eigene Fassung wiedererkennt (§6.1, „Nach dem erneuten Lesen“). Erledigt ist der Bildverweis: Die URL-Prüfung lässt genau die Form des Vertrags zu, `ayonto-image:` und danach die Bild-Id, 64 Hex-Zeichen, klein geschrieben (`imageReference`, §5.5). Der Editor folgt ihr.
4. **Ausbau der Verwaltungsseite (M3).** Die Seite gibt es seit 2.0.1. Vorgesehene weitere Anfragearten: `settings.list`, `settings.remove`, `mention.history`. `shares.revoke` und `cleanup.run` sendet sie seit 2.1 (F74). `cleanup.run` erhält in M3 weitere Abschnitte (§8.1). Sie sind noch nicht Teil des Vertrags.
5. **Bulk-Delete-Job.** Kein Teil der Lösung (F10). Ob zusätzlich einer eingerichtet wird, entscheidet der Auftraggeber. Der Vertrag ist darauf vorbereitet (§8). Nicht belegt ist, was mit einem solchen Auftrag bei der Deinstallation geschieht (Prüfliste 6.3).
6. **Geschützte Spalten.** Spalten mit Spaltensicherheit oder Maskierung sind in Fassung 1 ausgeschlossen (F27). Eine spätere Fassung kann sie zulassen, wenn sich das Schreibrecht auf die Spalte ohne Nachbau der Spaltensicherheit prüfen lässt.
7. **Assembly und Schritte in der Lösungsquelle.** Das Anfrage-Plug-in gehört in die bestehende, signierte Assembly `Ayonto.Mention.Ingest` (§6.2). Die Registrierung von Assembly und Schritten steht in der Lösungsquelle, erzeugt aus `contract.json`. Die Quellprüfung erlaubt genau diese eine Assembly, diesen einen Typ und diese Schritte. Offen ist, ob eine Umgebung die Registrierung so annimmt; das zeigt erst der Import (Prüfliste, Abschnitt 9). Ein gepackter Schritt nennt seine Nachricht nur als Kennung. Für Create, Update, Delete und Retrieve sind die Kennungen aus veröffentlichten Lösungen belegt, die für `Restore` ist aus der Tabelle `sdkmessages` dreier Umgebungen gelesen, 23.12.2026. Der Paketprüfer kennt damit alle fünf und erkennt den vollständigen Wächter. Ein Paket mit den Rollen und ohne ihn wird nicht veröffentlicht.
8. **Nur in einer Zielumgebung prüfbar:** siehe [`ZIELUMGEBUNG-PRUEFLISTE.md`](ZIELUMGEBUNG-PRUEFLISTE.md).
9. **Erledigt mit M2:** Schlüssel der Erwähnung (F60).
10. **Erledigt mit M2:** Episodennummer nach Ablauf. Die letzte Episode je Person und Feld bleibt (F64).
11. **Erledigt mit M2:** `mention.list` kommt mit M3 und nennt nur die Id des Empfängers (F63).
12. **Verlauf der Erwähnungen (M3).** Die Zeilen bleiben (F36), sichtbar wird der Verlauf aber erst mit `mention.history`. Bis dahin liest ihn nur, wer die Tabelle direkt lesen darf.
13. **Zustellung (M2).** Erledigt: Der Systemauftrag trägt keinen Inhalt (F66), und die E-Mail sendet eine Warteschlange (F70). Offen bleibt, was nur eine Umgebung zeigt: welche Rechte SYSTEM für `SendAppNotification` braucht, wie lange eine In-App-Benachrichtigung höchstens lebt – die Einstellung erlaubt bis 90 Tage –, ob ein Link mit `appid` in der Benachrichtigung die App öffnet, ob die Schutzschritte die Markierung der eigenen Schreibvorgänge auch im Kontext des asynchronen Schritts sehen (§6.4), ob SYSTEM eine E-Mail-Aktivität mit vorgegebener Id anlegen und löschen darf, ob der Schritt auch läuft, wenn das Aufräumen denselben Wert zurückschreibt (§8.1), und ob die Plattform einen Auftrag neu startet, dessen erster Lauf noch arbeitet (§10.2).
14. **Entfällt mit F90: Bilder in `ayonto_text`.** Sollten sie je kommen: `draft.save` muss den Ablauf der Bilder verlängern, auf die sein Markdown verweist; sonst läuft ein Bild ab, während sein Entwurf lebt. Und ein Bild, auf das keine gültige Fassung mehr verweist, bleibt noch 24 h für jeden lesbar, der den Datensatz lesen kann. Die Zählung für `LIMIT_DRAFT_IMAGES` braucht einen Zugriffsweg je Benutzer; Vorschlag: der Benutzer vorn im Schlüssel wie beim Entwurf (`in|{userId}|…`, §6.5). Das wäre ein Schlüsselwechsel, und er ist eng: `in|{userId}|{table}|{draftId}|{field}|{sha256}` braucht 399 der 400 Zeichen von `ayonto_key`.
15. **Reichweite einer Freigabe (M2).** Vor dem ersten Einschalten von `mentions.share.enabled` ist je Host-Tabelle zu klären, an welche untergeordneten Datensätze Dataverse eine Freigabe weiterreicht und ob das Zurücknehmen dort ebenso ankommt (Einstellungen `Share` und `Unshare` der Beziehungen, §10.2). Das Tool prüft das nicht.

## 15. Nachträge in `contract.json`

Control und Plug-in von 2.0 sind gegen die Listen gebaut, die M1 geliefert hat. In `contract.json` stehen diese Listen deshalb unverändert. Was eine spätere Ausbaustufe zu ihnen dazugibt, steht unter `additions`, je Eintrag mit Ausbaustufe (`from`), Ort (`path`) und Inhalt (`entry`), dazu die Stelle in der Liste (`at`, ab 0) oder der Name im Objekt (`name`).

- **Dieses Dokument beschreibt immer das Ganze,** also die Listen samt Nachträgen. Wo etwas erst später gilt, steht „Ab M2“ oder „Ab M3“ dabei.
- **Wer die Datei liest,** wendet die Nachträge bis zu seiner Ausbaustufe an, in der Reihenfolge der Tabelle. `at` zählt in der Liste, wie sie bis dahin ist. Für Python steht das in `.github/scripts/text_contract.py`, für C# als `ContractFile` in `TextContractTests.cs`, für das Control in `pcf/tests/text/contract.test.ts`.
- **Ohne Nachträge** sagt die Datei, was eine Fassung von 2.0 kennt. Gegen diesen Stand laufen die Szenarien in `testvectors/text-protocol.json`.
- Was für M1 ohne Folgen ist, steht nicht hier, sondern gleich an seinem Platz: neue Spalten, Auswahlwerte, Grenzen und Suchen sowie die eigenen Blöcke von M2 (`mentionDelivery`, `client.mentions`, `client.withoutFormatting`).

<!-- contract:additions -->
| Ab | Ort | Eintrag | Bedeutung |
|---|---|---|---|
| M2 | `steps` | `delivery` | Der asynchrone Schritt der Zustellung (§6.2). |
| M2 | `ownWrites/markedIn` | `delivery` | Auch er markiert, was er schreibt (§6.4). |
| M2 | `serviceRows` | `usageAlsoWrittenWhen` | Die Verbrauchszeile zählt auch Erwähnungen (§6.4, §9.3). |
| M2 | `requestRow/rejectionWrites/exceptions` | `LIMIT_INITIATOR_HOUR` | Die zweite Ablehnung, die etwas schreibt (§6.12). |
| M2 | `settings` | `markdown.enabled` | Formatierung je Spalte (§9.2, §6.14). |
| M2 | `settings` | `mentions.email.senderQueueId` | Absender der E-Mail (§9.2). |
| M2 | `requestKinds` | `shares.revoke` | Neue Anfrageart der Verwaltung (§6.8.12). |
| M2 | `requestKinds/settings.read/result` | `markdown` | Neues Ergebnisfeld (§6.8.1). |
| M2 | `requestKinds/settings.read/resultCases/0/fields` | `markdown` | Pflichtfeld ohne Verwaltungsrecht. |
| M2 | `requestKinds/settings.read/resultCases/1/fields` | `markdown` | Pflichtfeld mit Verwaltungsrecht. |
| M2 | `requestKinds/settings.read/resultParts` | `markdown` | Woher sein Wert kommt (§9.2). |
| M2 | `requestKinds/field.read/resultCases` | `{"state": "plain"}` | Neuer Zustand mit seinen Pflichtfeldern (§6.8.2). |
| M2 | `fieldStateRank` | `unformattedFits` | Wann `plain` gilt (§6.8.2). |
| M2 | `fieldStateRank` | `unformattedWithoutPeople` | Wann eine Fassung ohne Formatierung `none` ist. |
| M2 | `fieldStateRank` | `unformattedForWriter` | Wann `plain` nur mit Schreibrecht gilt. |
| M2 | `cleanup/phases` | `mention` | Der fünfte Abschnitt des Aufräumens (§8.1). |
| M2 | `client/reactions/kinds` | `mention.register` | Diese Anfrageart sendet das Control ab M2 (§6.1). |
| M2 | `client/reactions` | `notSentInM2` | Diese sendet es in M2 nicht. |
| M2 | `client/reactions/afterFailed` | `mention.register` | Was nach dem Scheitern folgt. |
| M2 | `client/reactions/afterFailed` | `shares.revoke` | Ebenso. |
| M2 | `client/reactions/classes` | `notNotified` | Neue Klasse von Codes. |
| M2 | `client/reactions/classes` | `mentionsOff` | Neue Klasse von Codes. |
| M2 | `client/reactions/overrides/settings.read/classes` | `notNotified` | Die Abweichung nennt auch die neuen Klassen. |
| M2 | `client/reactions/overrides/settings.read/classes` | `mentionsOff` | Ebenso. |
| M2 | `client/reactions/overrides/cleanup.run/classes` | `notNotified` | Ebenso. |
| M2 | `client/reactions/overrides/cleanup.run/classes` | `mentionsOff` | Ebenso. |
| M2 | `client/reactions/overrides` | `mention.register` | Eigene Reaktion auf die Klasse `later`. |
| M2 | `fakes` | `scenariosOfM2` | Die Szenarien, die mit M2 dazukommen (§6.13). |
| M2 | `fakes/scenarioFormat` | `addedInM2` | Ihr Format, soweit es über das von M1 hinausgeht. |
| M2 | `imageReference` | `richTextFile` | Bilder in `msdyn_richtextfile`, ab 2.2.1 (§5.5). |
