# Datenvertrag: Tool-Tabelle `ayonto_text`

Stand: 22.12.2026 · Fassung 1 · gehört zum [Konzept](v2-concept.de.md), Fassung 7

Dieser Vertrag legt verbindlich fest, was in `ayonto_text` steht und wie das Control mit dem Plug-in spricht. Control, Plug-in und Verwaltungsseite bauen darauf.

- Dieselben Namen und Werte stehen maschinenlesbar in [`powerplatform/contract/ayonto_text.contract.json`](../powerplatform/contract/ayonto_text.contract.json).
- Der Test `.github/scripts/test_text_contract.py` hält Dokument und JSON gleich.
- Aus der JSON-Datei entsteht die Tabellenquelle der Lösung (`tools/powerplatform/generate-text-entity.py`).
- Was über das Konzept hinaus festgelegt wurde oder ihm widerspricht, steht gesammelt in §13.

**Begriffe:**
- **Host-Datensatz, Host-Spalte:** der Datensatz und die Textspalte, in denen der Klartext steht.
- **Aufrufer:** der Benutzer, in dessen Namen eine Anfragezeile angelegt wird.
- **Dienstzeile:** jede Zeile, die keine Anfrage ist.
- **Fassung:** das gültige Markdown eines Felds. Ein **Entwurf** wird durch **Übernehmen** zur Fassung.

## 1. Grundsätze

1. **Eine Tabelle, sechs Zeilenarten.** `ayonto_kind` sagt, welche Spalten einer Zeile gelten.
2. **Controls legen nur Anfragezeilen an.** Dienstzeilen schreibt allein das Plug-in der Lösung, als SYSTEM.
3. **Niemand liest fremde Zeilen.** Benutzer sehen nur ihre eigenen Anfragen. Auch die Verwaltung arbeitet über Anfragen.
4. **Rechte am Host-Datensatz prüft das Plug-in bei jeder Anfrage neu,** mit den Rechten des Aufrufers. Keine Rechteentscheidung wird gespeichert.
5. **Jede Zeile hat einen eindeutigen Schlüssel.** Doppelte Zeilen verhindert die Tabelle, nicht das Control.
6. **In den Host-Tabellen entsteht nichts.** `ayonto_text` nennt Tabelle, Datensatz und Spalte als Text, nicht über Beziehungen.
7. **Der Vertrag hat eine Fassung** (`ayonto_schemaversion`, derzeit `1`). Neue Spalten, neue Auswahlwerte und neue Felder im Ergebnis ändern sie nicht; Control und Plug-in übergehen, was sie nicht kennen. Jede andere Änderung erhöht sie.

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
- Überwachung (Audit) ist für die Tabelle und jede ihrer Spalten aus, auch für die Systemspalten wie Besitzer und Status. Lesezugriffe werden ebenfalls nicht protokolliert. Inhalte gelangen nicht ins Audit-Protokoll, auch dann nicht, wenn jemand die Überwachung der Tabelle einschaltet.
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
| `ayonto_markdown` | Mehrzeiliger Text | 1048576 | nein | Formatierter Text als Markdown. |
| `ayonto_plainhash` | Text | 64 | nein | SHA-256 des normalisierten Klartexts, zu dem das Markdown gehört (§11). |
| `ayonto_version` | Ganzzahl | – | nein | Zähler, der mit jeder übernommenen Änderung des Inhalts um 1 steigt. |
| `ayonto_data` | Mehrzeiliger Text | 1048576 | nein | Strukturierte Daten der Zeile als JSON-Objekt. Aufbau je Zeilenart (§5) und Anfrageart (§6). |
| `ayonto_content` | Mehrzeiliger Text | 1048576 | nein | Bilddatei als Base64. |
| `ayonto_contenthash` | Text | 64 | nein | SHA-256 der Bilddatei. Das ist die Bild-Id. |
| `ayonto_size` | Ganzzahl | – | nein | Größe der Bilddatei in Bytes. |
| `ayonto_expireson` | Datum und Uhrzeit | – | nein | Ab diesem Zeitpunkt ist die Zeile tot und darf gelöscht werden (§8). Leer: läuft nicht ab. |
| `ayonto_requestkind` | Auswahl (`ayonto_requestkind`) | – | nein | Anfrageart. |
| `ayonto_requeststatus` | Auswahl (`ayonto_requeststatus`) | – | nein | Ausgang einer Anfrage. Schreibt nur das Plug-in. |
| `ayonto_errorcode` | Text | 64 | nein | Grund einer Ablehnung (§6.9). |
| `ayonto_result` | Mehrzeiliger Text | 1048576 | nein | Ergebnis einer Anfrage als JSON-Objekt. Schreibt nur das Plug-in. |
| `ayonto_inappstatus` | Auswahl (`ayonto_channelstatus`) | – | nein | Zustellstatus der In-App-Benachrichtigung. |
| `ayonto_emailstatus` | Auswahl (`ayonto_channelstatus`) | – | nein | Zustellstatus der E-Mail. |
| `ayonto_teamsstatus` | Auswahl (`ayonto_channelstatus`) | – | nein | Zustellstatus der Teams-Nachricht. |
| `ayonto_sharestatus` | Auswahl (`ayonto_sharestatus`) | – | nein | Ob die Erwähnung Lesezugriff auf den Host-Datensatz vergeben hat. |

Pflicht auf Tabellenebene sind nur die Spalten, die jede Zeile hat. Was eine Zeilenart darüber hinaus braucht, steht in §5 und §6. Das Plug-in setzt es durch.

**Formregeln für alle Zeilen:**
- Tabellen- und Spaltennamen: logischer Name, klein geschrieben, `^[a-z][a-z0-9_]{0,127}$`.
- Ids: UUID, klein geschrieben, mit Bindestrichen, ohne Klammern (36 Zeichen).
- Hashes: 64 Hex-Zeichen, klein geschrieben.
- `ayonto_data` und `ayonto_result`: genau ein JSON-Objekt, Feldnamen in camelCase.
- Zeitpunkte im JSON: UTC nach ISO 8601, z. B. `2026-12-22T19:30:00Z`.
- Auswahlwerte im JSON: der Name aus §4, z. B. `"delivered"`, nicht die Zahl.

## 4. Auswahlwerte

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

### 4.3 `ayonto_requeststatus`: Ausgang einer Anfrage

<!-- contract:choice ayonto_requeststatus -->
| Wert | Name | Bedeutung |
|---|---|---|
| 141440001 | `pending` | Nicht bearbeitet. Fassung 1 schreibt diesen Wert nie; er ist für spätere, länger laufende Anfragen vorgesehen. |
| 141440002 | `done` | Erledigt. Die Ergebnisspalten sind gefüllt. |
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
| 141440005 | `skipped` | Absichtlich nicht zugestellt, z. B. weil die Erwähnung vorher zurückgenommen wurde. |

### 4.5 `ayonto_sharestatus`: Freigabe

<!-- contract:choice ayonto_sharestatus -->
| Wert | Name | Bedeutung |
|---|---|---|
| 141440001 | `none` | Die Freigabe ist für die Spalte ausgeschaltet. |
| 141440002 | `pending` | Wird bei der Zustellung entschieden. |
| 141440003 | `existing` | Die Person konnte den Datensatz schon lesen. Nichts vergeben. |
| 141440004 | `granted` | Lesezugriff wurde durch diese Erwähnung vergeben und besteht noch. |
| 141440005 | `revoked` | Der vergebene Lesezugriff wurde zurückgenommen. |
| 141440006 | `denied` | Der Auslöser darf den Datensatz nicht teilen. Nichts vergeben. |
| 141440007 | `failed` | Die Vergabe ist gescheitert. |

## 5. Zeilenarten

<!-- contract:rowkinds -->
| Zeilenart | Name | Eigentümer | Schlüssel | Läuft ab |
|---|---|---|---|---|
| Einstellung | `settings` | SYSTEM | `s\|{table}\|{field}` | nie |
| Feldzustand | `fieldstate` | SYSTEM | `f\|{table}\|{recordId}\|{field}` | nie |
| Entwurf | `draft` | SYSTEM | `d\|{table}\|{recordId}\|{field}\|{userId}` oder `dn\|{table}\|{draftId}\|{field}\|{userId}` | 24 h nach dem letzten Speichern |
| Erwähnung | `mention` | SYSTEM | `m\|{eventId}` | nach Ende der Episode und Aufbewahrungsfrist |
| Bild | `image` | SYSTEM | `i\|{table}\|{recordId}\|{field}\|{sha256}` oder `in\|{table}\|{draftId}\|{field}\|{sha256}` | 24 h ohne Verweis aus der gültigen Fassung |
| Anfrage | `request` | Aufrufer | `r\|{requestId}` | 1 h nach dem Anlegen |

**Schlüssel:**
- Die Bestandteile stehen in fester Reihenfolge, getrennt durch `|`.
- Erlaubt sind nur Kleinbuchstaben, Ziffern, `_`, `-` und `|`. Damit ist der Schlüssel unabhängig von Groß- und Kleinschreibung eindeutig und enthält keines der Zeichen, die Dataverse in Schlüsselwerten nicht verträgt.
- `{userId}` ist der Bearbeiter, `{sha256}` die Bild-Id, `{requestId}` eine vom Control erzeugte UUID.
- Der längste Schlüssel hat 362 Zeichen. Die Spalte fasst 400, der Index bleibt damit unter der Grenze von 900 Bytes.
- `ayonto_name` trägt denselben Wert wie `ayonto_key`.

Jede Zeile hat außerdem `ayonto_name`, `ayonto_kind`, `ayonto_key` und `ayonto_schemaversion`. Die folgenden Tabellen nennen, was dazukommt.

### 5.1 Einstellung (`settings`)

Eine Zeile je Host-Tabelle und Host-Spalte. Fehlt sie oder steht darin `enabled: false`, lehnt das Plug-in jede Anfrage zu dieser Spalte ab.

<!-- contract:rowkind settings -->
| Spalte | Pflicht | Inhalt |
|---|---|---|
| `ayonto_recordtable` | ja | Host-Tabelle. |
| `ayonto_sourcefield` | ja | Host-Spalte. |
| `ayonto_data` | ja | Einstellungen (§9.2). |
| `ayonto_version` | ja | Zähler der Änderungen, ab 1. |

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
| `ayonto_actoruserid` | ja | Wer die Fassung geschrieben hat: der Bearbeiter des übernommenen Entwurfs. |
| `ayonto_data` | ja | `{"directory": […]}`: Erwähnungsverzeichnis (§5.3). |
| `ayonto_markdown` | nein | Gültige Fassung. Leer bei leerem Text. |

### 5.3 Entwurf (`draft`)

Noch nicht übernommenes Markdown. Höchstens eine Zeile je Datensatz, Spalte und Bearbeiter.

<!-- contract:rowkind draft -->
| Spalte | Pflicht | Inhalt |
|---|---|---|
| `ayonto_recordtable` | ja | Host-Tabelle. |
| `ayonto_sourcefield` | ja | Host-Spalte. |
| `ayonto_actoruserid` | ja | Bearbeiter. |
| `ayonto_plainhash` | ja | Hash des Klartexts, den das Control zu diesem Markdown an die Spalte gegeben hat. |
| `ayonto_data` | ja | `{"directory": […]}`: Erwähnungsverzeichnis (§5.3). |
| `ayonto_expireson` | ja | Letztes Speichern + 24 h. |
| `ayonto_recordid` | nein | Gespeicherter Datensatz. Genau eine der beiden Spalten `ayonto_recordid` und `ayonto_draftid` ist gesetzt. |
| `ayonto_draftid` | nein | Neuer, noch nicht gespeicherter Datensatz. |
| `ayonto_markdown` | nein | Markdown des Entwurfs. Leer bei leerem Text. |

**Erwähnungsverzeichnis.** Feldzustand und Entwurf führen in `ayonto_data`, wer mit welchem `@Name` gemeint ist:

```json
{ "directory": [ { "name": "Erika Muster", "userId": "22222222-2222-4222-8222-222222222222" } ] }
```

- `name` ist der Text hinter dem `@`, 1 bis 200 Zeichen.
- Höchstens 200 Einträge, sonst `PROTOCOL_FIELDS`.
- Zwei Einträge mit gleichem Namen (ohne Rücksicht auf Groß- und Kleinschreibung) und verschiedener `userId` sind unzulässig (`NAME_CONFLICT`).

### 5.4 Erwähnung (`mention`)

Eine Zeile je Person und Episode (§10). Zusammen sind diese Zeilen der Verlauf aller Erwähnungen.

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
| `ayonto_data` | ja | `texts` (verschickte Texte) und `delivery` (Zustelldetails). Den Aufbau legt das Zustellpaket (M2) fest; bis dahin `{}`. |
| `ayonto_expireson` | nein | Leer, solange die Episode offen oder eine Freigabe vergeben ist. Sonst Ende der Episode + Aufbewahrungsfrist. |

### 5.5 Bild (`image`)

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

### 5.6 Anfrage (`request`)

Kurzlebig, gehört dem Aufrufer. Aufbau und Ablauf stehen in §6.

<!-- contract:rowkind request -->
| Spalte | Pflicht | Inhalt |
|---|---|---|
| `ayonto_requestkind` | ja | Anfrageart. Setzt das Control. |
| `ayonto_requeststatus` | ja | Schreibt das Plug-in. |
| `ayonto_expireson` | ja | Anlegen + 1 h. Schreibt das Plug-in. |
| `ayonto_recordtable` | nein | Je nach Anfrageart Eingabe oder Ausgabe (§6.6). |
| `ayonto_recordid` | nein | Je nach Anfrageart Eingabe oder Ausgabe (§6.6). |
| `ayonto_sourcefield` | nein | Je nach Anfrageart Eingabe oder Ausgabe (§6.6). |
| `ayonto_draftid` | nein | Je nach Anfrageart Eingabe oder Ausgabe (§6.6). |
| `ayonto_recipientuserid` | nein | Je nach Anfrageart Eingabe oder Ausgabe (§6.6). |
| `ayonto_markdown` | nein | Je nach Anfrageart Eingabe oder Ausgabe (§6.6). |
| `ayonto_plainhash` | nein | Je nach Anfrageart Eingabe oder Ausgabe (§6.6). |
| `ayonto_data` | nein | Je nach Anfrageart Eingabe oder Ausgabe (§6.6). |
| `ayonto_content` | nein | Je nach Anfrageart Eingabe oder Ausgabe (§6.6). |
| `ayonto_contenthash` | nein | Je nach Anfrageart Eingabe oder Ausgabe (§6.6). |
| `ayonto_errorcode` | nein | Schreibt das Plug-in. |
| `ayonto_result` | nein | Schreibt das Plug-in. |

## 6. Anfrage-Protokoll

Ein PCF-Control kann über `context.webAPI` nur Zeilen anlegen, lesen, ändern und löschen. Jede Anfrage ist deshalb eine Zeile.

### 6.1 Ablauf einer Anfrage

1. Das Control erzeugt eine `requestId` (UUID) und legt die Anfragezeile an: `context.webAPI.createRecord("ayonto_text", …)`. Eigentümer ist der Aufrufer.
2. **Wächter** (vor der Transaktion): prüft die Form der Zeile. Bei einem Verstoß bricht das Anlegen mit einer Ausnahme ab, es entsteht keine Zeile.
3. **Bearbeitung** (in der Transaktion, bevor die Zeile geschrieben wird): prüft die Rechte, erledigt die Anfrage, schreibt Dienstzeilen als SYSTEM und trägt Status, Fehlercode, Ergebnis und Ablauf **in die Anfragezeile selbst** ein. Große Eingaben (`ayonto_markdown`, `ayonto_content`, `ayonto_data`) leert sie dabei. In der Anfragezeile werden sie nie gespeichert.
4. `createRecord` liefert nur die Id. Das Control liest das Ergebnis mit `context.webAPI.retrieveRecord("ayonto_text", id, "?$select=ayonto_requeststatus,ayonto_errorcode,ayonto_result")`. Bei `field.read` kommt `ayonto_markdown` dazu, bei `image.read` `ayonto_content`.
5. Das Control löscht die Zeile mit `deleteRecord` und wartet nicht auf die Antwort.

**Warum so:**
- `createRecord` gibt keine Spaltenwerte zurück. Deshalb der zweite Aufruf.
- Das Ergebnis steht in der Zeile, sobald `createRecord` zurückkehrt. Es gibt kein Warten und kein Nachfragen.
- Die Zeile wird genau einmal geschrieben. Niemand muss sie nachträglich ändern, und Benutzer brauchen kein Schreibrecht auf `ayonto_text`.
- Scheitert die Bearbeitung unerwartet, wird alles zurückgerollt, auch die Anfragezeile.

**Wiederholung:** Bleibt die Antwort auf `createRecord` aus, wiederholt das Control mit derselben `requestId`. Wurde die erste Anfrage doch bearbeitet, lehnt der Alternativschlüssel die zweite ab, und sie bleibt ohne Wirkung. Das Control holt dann das Ergebnis der ersten mit `retrieveMultipleRecords` und dem Filter `ayonto_key eq 'r|<requestId>'`.

**Plug-in nicht aktiv:** Eine gelesene Anfragezeile ohne `ayonto_requeststatus` wurde nicht bearbeitet. Das Control zeigt den Klartext, meldet „nicht verfügbar“ und löscht die Zeile.

### 6.2 Schritte des Plug-ins

| Schritt | Nachricht | Stufe | Modus | Aufgabe |
|---|---|---|---|---|
| Wächter | Create | PreValidation (10) | synchron | Form prüfen: Zeilenart, Fassung, Eigentümer, Pflichtspalten, erlaubte Spalten, Formate, Zahl offener Anfragen |
| Bearbeitung | Create | PreOperation (20) | synchron | Rechte prüfen, Anfrage erledigen, Ergebnis in die Anfragezeile schreiben |
| Schreibschutz | Update | PreValidation (10) | synchron | Änderungen an Zeilen nur durch das Plug-in zulassen |
| Zustellung | legt M2 fest (§14) | PostOperation (40) | asynchron | Erwähnungen zustellen |

- Die Schritte laufen im Kontext des aufrufenden Benutzers. Dienstzeilen schreibt das Plug-in über einen eigenen SYSTEM-Zugang.
- Seine eigenen Schreibvorgänge erkennt das Plug-in am Ausführungskontext (Aufruf aus einem eigenen Schritt), nie an Spaltenwerten. Das Verfahren legt das Plug-in-Paket fest und belegt es mit Tests.
- Löschen braucht keinen Schritt. Die Rollen erlauben nur das Löschen eigener Zeilen, und eigene Zeilen sind immer Anfragen.

### 6.3 Regeln für jede Anfragezeile

**Das Control setzt:**

| Spalte | Wert |
|---|---|
| `ayonto_key` | `r\|<requestId>` |
| `ayonto_name` | derselbe Wert wie `ayonto_key` |
| `ayonto_kind` | `request` |
| `ayonto_schemaversion` | `1` |
| `ayonto_requestkind` | die Anfrageart |

- Dazu kommen genau die Eingabespalten der Anfrageart (§6.6). Jede andere Spalte dieser Tabelle bleibt leer, auch die Ergebnisspalten.
- `ownerid` fehlt oder nennt den Aufrufer.
- Verstöße beantwortet der Wächter mit einer Ausnahme (§6.9).

**Das Plug-in setzt:**

| Spalte | Wert |
|---|---|
| `ayonto_requeststatus` | `done` oder `rejected` |
| `ayonto_errorcode` | bei `rejected` der Code, sonst leer |
| `ayonto_result` | JSON-Objekt mit den Ergebnisfeldern der Anfrageart. Bei `rejected` ist es `{}` oder `{"detail": "…"}`, ohne Inhalte des Host-Datensatzes. |
| `ayonto_expireson` | Anlegen + 1 h |

### 6.4 Rechtebausteine

<!-- contract:checks -->
| Kürzel | Recht | Erfüllt, wenn |
|---|---|---|
| `E` | Spalte eingebunden | Die Einstellungszeile zu Tabelle und Spalte existiert und hat `enabled: true`. |
| `L` | Datensatz lesen | Das Plug-in liest den Host-Datensatz mit der Identität des Aufrufers. Kein Datensatz oder kein Lesezugriff: nicht erfüllt. |
| `LF` | Spalte lesen | Ist die Host-Spalte durch Spaltensicherheit geschützt, braucht der Aufrufer dort das Leserecht. |
| `S` | Datensatz schreiben | Die Zugriffsprüfung der Plattform für Aufrufer und Datensatz ergibt Schreibzugriff. |
| `SF` | Spalte schreiben | Ist die Host-Spalte geschützt, braucht der Aufrufer dort das Recht zum Aktualisieren. |
| `A` | Datensatz anlegen | Der Aufrufer hat das Create-Privileg auf der Host-Tabelle und darf eine geschützte Host-Spalte beim Anlegen setzen. |
| `M` | Zuletzt gespeichert | `modifiedby` des Host-Datensatzes ist der Aufrufer. |
| `C` | Angelegt | `createdby` des Host-Datensatzes ist der Aufrufer. |
| `N` | Noch keine Fassung | Für Datensatz und Spalte gibt es noch keinen Feldzustand. |
| `O` | Eigenes Bild | `ayonto_actoruserid` der Bildzeile ist der Aufrufer. |
| `V` | Verwaltung | Der Aufrufer hat das Write-Privileg auf `ayonto_text` (§7). |

- **Aufrufer** ist der Benutzer, in dessen Namen die Anfragezeile angelegt wird (`UserId` des Ausführungskontexts).
- Geprüft wird in der Reihenfolge der Tabelle in §6.5. Der erste nicht erfüllte Baustein bestimmt den Fehlercode.
- Erst nach bestandener Prüfung liest das Plug-in die Host-Spalte und die Dienstzeilen als SYSTEM.
- Voraussetzung für jede Anfrage ist die Rolle „Ayonto Text – Benutzer“ (§7). Ohne sie lässt die Plattform das Anlegen der Anfragezeile nicht zu.

### 6.5 Anfragearten im Überblick

<!-- contract:requests -->
| Anfrageart | Wert | Zweck | Rechte |
|---|---|---|---|
| `settings.read` | 141440001 | Einstellungen lesen | keine |
| `field.read` | 141440002 | Feld lesen | `E` `L` `LF` |
| `draft.save` | 141440003 | Entwurf speichern | mit `ayonto_recordid`: `E` `L` `LF` `S` `SF`; mit `ayonto_draftid`: `E` `A` |
| `draft.commit` | 141440004 | Übernehmen | `E` `L` `LF` und (`M` oder `S`+`SF`) |
| `draft.bind` | 141440005 | Entwurf binden | `E` `L` `LF` und (`S`+`SF` oder `C`+`N` oder `M`+`N`) |
| `mention.register` | 141440006 | Erwähnung anmelden | `E` `L` `LF` `S` `SF` |
| `mention.list` | 141440007 | Erwähnungen des Felds lesen | `E` `L` `LF` |
| `image.upload` | 141440008 | Bild hochladen | mit `ayonto_recordid`: `E` `L` `LF` `S` `SF`; mit `ayonto_draftid`: `E` `A` |
| `image.read` | 141440009 | Bild lesen | mit `ayonto_recordid`: `E` `L` `LF`; mit `ayonto_draftid`: `E` `O` |
| `settings.save` | 141440010 | Einstellungen speichern (Verwaltung) | `V` |

Lesart der Spalte „Rechte“: Alle genannten Bausteine müssen erfüllt sein. In Klammern genügt eine der mit „oder“ getrennten Möglichkeiten, `+` verbindet Bausteine, die gemeinsam gelten.

### 6.6 Die Anfragearten im Einzelnen

Richtung „Eingabe“ ist eine Spalte, die das Control setzt. „Ausgabespalte“ ist eine Spalte, die das Plug-in füllt. „Ergebnis“ ist ein Feld im JSON-Objekt in `ayonto_result`.

#### 6.6.1 `settings.read` – Einstellungen lesen

Das Control fragt beim Laden, ob und wie die Spalte das Tool nutzt.

<!-- contract:request settings.read -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Ergebnis | `enabled` | – | Ob die Spalte das Tool nutzt. Ohne Einstellungszeile `false`. |
| Ergebnis | `version` | – | Zähler der Einstellungszeile. Ohne Zeile `0`. |
| Ergebnis | `mentions` | – | `enabled`, `graceSeconds`, `maxRecipientsPerField`. |
| Ergebnis | `images` | – | `enabled`, `maxBytes`, `maxPerField`, `allowedHosts`. |
| Ergebnis | `templates` | – | Vorlagen mit `id`, `name`, `markdown`. |
| Ergebnis | `limits` | – | `markdownMaxLength`, `directoryMaxEntries`, `imageMaxBytes` aus §9.1. |
| Ergebnis | `admin` | – | Ob der Aufrufer das Verwaltungsrecht (`V`) hat. |
| Ergebnis | `settings` | – | Die vollständigen Einstellungen (§9.2). Nur wenn `admin` wahr ist. |

<!-- contract:rejections settings.read -->
Ablehnungen: keine.

- Liest nur. Verlangt kein Recht am Host-Datensatz, denn es wird kein Datensatz genannt.
- Benachrichtigungstexte, App-Id und Missbrauchsgrenzen gehen nur an die Verwaltung.

#### 6.6.2 `field.read` – Feld lesen

Das Control holt die formatierte Fassung zum Klartext, den es in der gebundenen Spalte sieht.

<!-- contract:request field.read -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | ja | Host-Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Ausgabespalte | `ayonto_markdown` | – | Markdown der gültigen Fassung. Leer bei `state` = `none` und wenn `withheld` wahr ist. |
| Ergebnis | `state` | – | `current`: Der gespeicherte Klartext passt zur gültigen Fassung. `stale`: Es gibt eine gültige Fassung, aber der Klartext wurde seither außerhalb geändert. `none`: Es gibt keine Fassung. |
| Ergebnis | `version` | – | Nummer der gelieferten Fassung. Bei `none` `0`. |
| Ergebnis | `plainHash` | – | Hash des Klartexts, zu dem das gelieferte Markdown gehört. |
| Ergebnis | `storedHash` | – | Hash des Klartexts, der jetzt in der Host-Spalte steht. |
| Ergebnis | `actorUserId` | – | Wer die gelieferte Fassung geschrieben hat. |
| Ergebnis | `modifiedOn` | – | Zeitpunkt der letzten Übernahme. |
| Ergebnis | `directory` | – | Erwähnungsverzeichnis der gelieferten Fassung. Leer, wenn `withheld` wahr ist. |
| Ergebnis | `committed` | – | Ob dieses Lesen einen wartenden Entwurf übernommen hat (§6.7). |
| Ergebnis | `withheld` | – | `true`, wenn bei `stale` Markdown und Verzeichnis zurückgehalten werden, weil der Aufrufer nicht schreiben darf. |

<!-- contract:rejections field.read -->
Ablehnungen: `COLUMN_NOT_ENABLED`, `HOST_NOT_READABLE`, `FIELD_NOT_READABLE`.

- Liest den Klartext der Host-Spalte und bildet `storedHash`.
- Holt eine ausstehende Übernahme nach (§6.7).
- Bei `stale` gehört das gespeicherte Markdown zu einem früheren Klartext. Es kann Text enthalten, der inzwischen aus dem Feld entfernt wurde. Das Plug-in liefert es deshalb nur, wenn der Aufrufer auch `S` und `SF` erfüllt. Allen anderen liefert es `withheld` = `true` und kein Markdown; ihr Control zeigt den Klartext.
- Wer das Markdown erhält, überträgt die Änderungen von außen per Textvergleich hinein (Konzept §2) und legt das Ergebnis mit `draft.save` und `draft.commit` ab. Danach sehen wieder alle die formatierte Fassung.
- Das Control zeigt das Markdown erst formatiert an, wenn der daraus erzeugte Klartext zum Wert der gebundenen Spalte passt (§11).

#### 6.6.3 `draft.save` – Entwurf speichern

Das Control legt das Markdown ab: 300 ms nach der letzten Änderung und beim Verlassen des Felds.

<!-- contract:request draft.save -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | eines von beiden | Gespeicherter Datensatz. |
| Eingabe | `ayonto_draftid` | eines von beiden | Neuer, noch nicht gespeicherter Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Eingabe | `ayonto_plainhash` | ja | Hash des Klartexts, den das Control aus diesem Markdown erzeugt und an die Spalte gegeben hat. |
| Eingabe | `ayonto_markdown` | nein | Das Markdown. Fehlt es, gilt leerer Text. |
| Eingabe | `ayonto_data` | nein | `{"directory": […]}` (§5.3). Fehlt es, ist das Verzeichnis leer. |
| Ergebnis | `saved` | – | Immer `true`. |
| Ergebnis | `matchesStored` | – | Ob der Hash zum gespeicherten Klartext passt. Dann kann sofort `draft.commit` folgen. Mit `ayonto_draftid` immer `false`. |
| Ergebnis | `expiresOn` | – | Ablauf des Entwurfs. |

<!-- contract:rejections draft.save -->
Ablehnungen: `COLUMN_NOT_ENABLED`, `HOST_NOT_READABLE`, `FIELD_NOT_READABLE`, `HOST_NOT_WRITABLE`, `HOST_CREATE_DENIED`, `LIMIT_DRAFTS`, `NAME_CONFLICT`.

- Legt den Entwurf des Aufrufers an oder ersetzt ihn. Es gibt einen Entwurf je Datensatz, Spalte und Bearbeiter.
- Setzt den Ablauf auf jetzt + 24 h.
- Leert `ayonto_markdown` und `ayonto_data` in der Anfragezeile.
- Entwürfe anderer Bearbeiter bleiben unberührt.

#### 6.6.4 `draft.commit` – Übernehmen

Der Entwurf des Aufrufers wird zur gültigen Fassung. Das Control ruft es auf, sobald es das erfolgreiche Speichern sieht, und bei reinen Formatierungsänderungen sofort.

<!-- contract:request draft.commit -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | ja | Host-Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Ergebnis | `version` | – | Nummer der neuen Fassung. |
| Ergebnis | `plainHash` | – | Hash der neuen Fassung. |

<!-- contract:rejections draft.commit -->
Ablehnungen: `COLUMN_NOT_ENABLED`, `HOST_NOT_READABLE`, `FIELD_NOT_READABLE`, `DRAFT_NOT_FOUND`, `HASH_MISMATCH`, `COMMIT_DENIED`.

- Voraussetzung: Der Aufrufer hat einen Entwurf (`DRAFT_NOT_FOUND`), und der Klartext in der Host-Spalte passt zu dessen Hash (`HASH_MISMATCH`).
- Ersetzt den Feldzustand: Markdown, Hash, Verzeichnis und Bearbeiter aus dem Entwurf, Version + 1.
- Löscht den Entwurf.
- Schließt Episoden und ordnet Bilder neu (§8).

#### 6.6.5 `draft.bind` – Entwurf binden

Nach dem ersten Speichern eines neuen Datensatzes hängt das Control Entwurf und Bilder von der `draftId` an den Datensatz.

<!-- contract:request draft.bind -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | ja | Host-Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Eingabe | `ayonto_draftid` | ja | Die `draftId`, unter der Entwurf und Bilder bisher liefen. |
| Ergebnis | `bound` | – | Immer `true`. |
| Ergebnis | `committed` | – | Ob der Entwurf dabei übernommen wurde, weil der gespeicherte Klartext zu seinem Hash passt. |
| Ergebnis | `version` | – | Nummer der Fassung, wenn übernommen. Sonst `0`. |
| Ergebnis | `images` | – | Zahl der umgehängten Bilder. |

<!-- contract:rejections draft.bind -->
Ablehnungen: `COLUMN_NOT_ENABLED`, `HOST_NOT_READABLE`, `FIELD_NOT_READABLE`, `DRAFT_NOT_FOUND`, `BIND_DENIED`.

- Der Entwurf des Aufrufers mit dieser `draftId` wird zum Entwurf des Datensatzes. Ein dort vorhandener Entwurf des Aufrufers wird ersetzt.
- Die Bilder des Aufrufers mit dieser `draftId` gehören danach zum Datensatz, soweit `images.maxPerField` es zulässt. Die übrigen bleiben zurück und laufen ab.
- Ohne Schreibrecht geht das nur als erste Zuordnung (`N`): durch den, der den Datensatz angelegt oder zuletzt gespeichert hat, und solange es noch keine Fassung gibt.
- Passt der Hash, folgt die Übernahme wie bei `draft.commit`.

#### 6.6.6 `mention.register` – Erwähnung anmelden

Nach der Karenzzeit meldet das Control eine Erwähnung an. Ablauf und Regeln stehen in §10.

<!-- contract:request mention.register -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | ja | Host-Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Eingabe | `ayonto_recipientuserid` | ja | Erwähnte Person. |
| Ergebnis | `eventId` | – | Id der Episode. |
| Ergebnis | `episode` | – | Nummer der Episode. |
| Ergebnis | `outcome` | – | `created`: Die Erwähnung wurde angelegt und wird zugestellt. `duplicate`: Für die offene Episode gibt es sie schon, es wird nichts erneut zugestellt. |

<!-- contract:rejections mention.register -->
Ablehnungen: `COLUMN_NOT_ENABLED`, `HOST_NOT_READABLE`, `FIELD_NOT_READABLE`, `HOST_NOT_WRITABLE`, `MENTIONS_DISABLED`, `RECIPIENT_INVALID`, `LIMIT_INITIATOR_HOUR`, `LIMIT_COOLDOWN`, `LIMIT_RECIPIENTS_FIELD`.

- Legt eine Erwähnungszeile an. Die Zustellung folgt asynchron (M2).
- Verlangt einen gespeicherten Datensatz, aber keine gespeicherte Fassung des Texts: Auch ein später verworfenes Formular kann benachrichtigen (Konzept §6).

#### 6.6.7 `mention.list` – Erwähnungen des Felds lesen

Das Control erfährt, welche Erwähnungen des Felds schon angemeldet sind, und meldet sie nach dem Neuladen nicht erneut an.

<!-- contract:request mention.list -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | ja | Host-Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Ergebnis | `mentions` | – | Offene Episoden des Felds mit `recipientUserId`, `eventId`, `episode`, `actorUserId`, `createdOn`, `inApp`, `email`, `teams`, `share`. |
| Ergebnis | `truncated` | – | `true`, wenn es mehr als 200 gibt. |

<!-- contract:rejections mention.list -->
Ablehnungen: `COLUMN_NOT_ENABLED`, `HOST_NOT_READABLE`, `FIELD_NOT_READABLE`.

- Liest nur.

#### 6.6.8 `image.upload` – Bild hochladen

Das Control legt ein eingefügtes Bild ab und verweist im Markdown mit `ayonto-image:<imageId>` darauf.

<!-- contract:request image.upload -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | eines von beiden | Gespeicherter Datensatz. |
| Eingabe | `ayonto_draftid` | eines von beiden | Neuer, noch nicht gespeicherter Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Eingabe | `ayonto_content` | ja | Die Bilddatei als Base64, ohne `data:`-Vorspann. |
| Ergebnis | `imageId` | – | SHA-256 der Datei. |
| Ergebnis | `size` | – | Größe in Bytes. |
| Ergebnis | `mimeType` | – | Vom Plug-in an den ersten Bytes erkannt: `image/png`, `image/jpeg`, `image/gif` oder `image/webp`. |
| Ergebnis | `outcome` | – | `created`, oder `existing`, wenn dieselbe Datei für das Feld schon vorliegt. |

<!-- contract:rejections image.upload -->
Ablehnungen: `COLUMN_NOT_ENABLED`, `HOST_NOT_READABLE`, `FIELD_NOT_READABLE`, `HOST_NOT_WRITABLE`, `HOST_CREATE_DENIED`, `IMAGES_DISABLED`, `IMAGE_INVALID`, `IMAGE_TYPE_NOT_ALLOWED`, `IMAGE_TOO_LARGE`, `LIMIT_IMAGES`, `LIMIT_DRAFT_IMAGES`.

- Legt eine Bildzeile mit Ablauf in 24 h an. Der Ablauf entfällt, sobald eine gültige Fassung auf das Bild verweist (§8).
- Mit `ayonto_recordid` zählt `LIMIT_IMAGES` die Bilder des Felds. Mit `ayonto_draftid` zählt es die Bilder dieser `draftId` und Spalte, und `LIMIT_DRAFT_IMAGES` begrenzt zusätzlich alle Bilder des Aufrufers für noch nicht gespeicherte Datensätze.
- Leert `ayonto_content` in der Anfragezeile.
- SVG und alle anderen Formate sind ausgeschlossen.

#### 6.6.9 `image.read` – Bild lesen

Das Control lädt ein Bild, auf das das Markdown verweist.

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

<!-- contract:rejections image.read -->
Ablehnungen: `COLUMN_NOT_ENABLED`, `HOST_NOT_READABLE`, `FIELD_NOT_READABLE`, `IMAGE_NOT_FOUND`.

- Liest nur. Bilder eines Datensatzes liest, wer die Host-Spalte lesen darf. Bilder unter einer `draftId` liest nur, wer sie hochgeladen hat.
- Vorhandene Bilder bleiben lesbar, auch wenn Bilder für die Spalte inzwischen ausgeschaltet sind.

#### 6.6.10 `settings.save` – Einstellungen speichern

Die Verwaltungsseite bindet eine Spalte ein oder ändert ihre Einstellungen.

<!-- contract:request settings.save -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Eingabe | `ayonto_data` | ja | Die vollständigen Einstellungen (§9.2), kein Teilupdate. Fehlende Werte erhalten die Vorgabe. |
| Ergebnis | `version` | – | Neuer Zähler der Einstellungszeile. |
| Ergebnis | `settings` | – | Die gespeicherten Einstellungen mit allen Vorgaben. |

<!-- contract:rejections settings.save -->
Ablehnungen: `ADMIN_REQUIRED`, `COLUMN_NOT_SUPPORTED`, `SETTINGS_INVALID`.

- Prüft die Host-Spalte: Es gibt sie, und sie ist eine einzeilige oder mehrzeilige Textspalte ohne Rich-Text-Format (`COLUMN_NOT_SUPPORTED`).
- Legt die Einstellungszeile an oder ersetzt ihren Inhalt. `enabled: false` schaltet die Spalte ab, ohne Daten zu löschen.
- An der Host-Tabelle wird nichts registriert.

### 6.7 Nachgeholte Übernahme

`field.read` holt nach, was das Control des Speichernden nicht mehr geschafft hat, etwa nach „Speichern und Schließen“:

1. Passt der Hash des Feldzustands zu `storedHash`, ist nichts zu tun.
2. Ist der Klartext leer und der Feldzustand nicht, ersetzt das Plug-in ihn durch die leere Fassung: kein Markdown, leeres Verzeichnis, Version + 1. Was aus dem Feld gelöscht wurde, bleibt so nicht als Kopie liegen.
3. Sonst sucht das Plug-in Entwürfe zu diesem Datensatz und dieser Spalte, deren Hash zu `storedHash` passt und deren Bearbeiter `M` oder `S`+`SF` erfüllt. Den zuletzt gespeicherten übernimmt es wie bei `draft.commit`.
4. Gibt es dann weder Feldzustand (`N`) noch Treffer, sucht es Entwürfe mit `draftId` für diese Tabelle und Spalte, deren Hash passt und deren Bearbeiter `C` oder `M` erfüllt. Bei **genau einem** Treffer bindet es ihn samt seinen Bildern an den Datensatz und übernimmt ihn. Bei mehreren Treffern oder leerem Klartext geschieht nichts.

`M`, `C`, `S` und `SF` gelten hier für den Bearbeiter des Entwurfs, nicht für den Lesenden.

### 6.8 Status einer Anfrage

- **leer:** nicht bearbeitet. Das Plug-in ist nicht aktiv.
- **`done`:** erledigt.
- **`rejected`:** abgelehnt, mit Code.

Einen Status „Fehler“ gibt es nicht. Ein unerwarteter Fehler ist eine Ausnahme, und es entsteht keine Zeile.

### 6.9 Fehlercodes

Es gibt zwei Wege:

- **Ablehnung:** ein erwartbarer Fall. Die Zeile entsteht mit `ayonto_requeststatus` = `rejected` und dem Code in `ayonto_errorcode`. Außer der Anfragezeile wurde nichts geschrieben.
- **Ausnahme:** ein Verstoß gegen das Protokoll oder ein unerwarteter Fehler. `createRecord` schlägt fehl, es entsteht keine Zeile. Die Meldung beginnt mit `AYONTO_TEXT|<CODE>|`, danach folgt ein Hinweis ohne Inhalte des Host-Datensatzes.

**Ausnahmen:**

<!-- contract:errors guard -->
| Code | Bedeutung |
|---|---|
| `PROTOCOL_VERSION` | `ayonto_schemaversion` wird nicht unterstützt. |
| `PROTOCOL_KIND` | Ein Client will eine Zeile anlegen, die keine Anfrage ist, oder die Anfrageart ist unbekannt. |
| `PROTOCOL_FIELDS` | Eine Pflichtspalte fehlt, eine nicht erlaubte Spalte ist gesetzt oder ein Wert hat die falsche Form. |
| `PROTOCOL_OWNER` | Die Anfragezeile soll einem anderen als dem Aufrufer gehören. |
| `PROTOCOL_WRITE` | Ein Client will eine Zeile ändern. |
| `LIMIT_REQUESTS` | Der Aufrufer hat zu viele offene Anfragezeilen (§9.1). |
| `INTERNAL` | Unerwarteter Fehler. Alles, was die Anfrage getan hat, ist zurückgerollt. |

**Ablehnungen:**

<!-- contract:errors rejection -->
| Code | Bedeutung |
|---|---|
| `COLUMN_NOT_ENABLED` | Die Host-Spalte ist nicht eingebunden (`E`). |
| `HOST_NOT_READABLE` | Den Host-Datensatz gibt es nicht, oder der Aufrufer kann ihn nicht lesen (`L`). Beides ist nicht unterscheidbar. |
| `FIELD_NOT_READABLE` | Spaltensicherheit verwehrt dem Aufrufer das Lesen der Host-Spalte (`LF`). |
| `HOST_NOT_WRITABLE` | Der Aufrufer kann den Host-Datensatz oder die Host-Spalte nicht ändern (`S`, `SF`). |
| `HOST_CREATE_DENIED` | Der Aufrufer darf in der Host-Tabelle nichts anlegen oder die Host-Spalte nicht setzen (`A`). |
| `LIMIT_DRAFTS` | Der Aufrufer hat zu viele Entwürfe für noch nicht gespeicherte Datensätze (§9.1). |
| `NAME_CONFLICT` | Das Verzeichnis nennt zwei verschiedene Personen mit demselben Namen. |
| `DRAFT_NOT_FOUND` | Der Aufrufer hat für dieses Feld keinen Entwurf. |
| `HASH_MISMATCH` | Der gespeicherte Klartext gehört nicht zum Entwurf. |
| `COMMIT_DENIED` | Der Aufrufer hat den Datensatz weder zuletzt gespeichert noch darf er ihn ändern. |
| `BIND_DENIED` | Der Aufrufer darf den Datensatz nicht ändern, und es ist nicht die erste Zuordnung durch den, der ihn angelegt oder zuletzt gespeichert hat. |
| `MENTIONS_DISABLED` | Erwähnungen sind für die Host-Spalte ausgeschaltet. |
| `RECIPIENT_INVALID` | Den Empfänger gibt es nicht, er ist deaktiviert, für den Aufrufer nicht lesbar oder der Aufrufer selbst. |
| `LIMIT_INITIATOR_HOUR` | Der Aufrufer hat in der letzten Stunde zu viele Erwähnungen ausgelöst. |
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
| `COLUMN_NOT_SUPPORTED` | Die Host-Spalte gibt es nicht, oder sie ist keine reine Textspalte. |
| `SETTINGS_INVALID` | Die Einstellungen passen nicht zum Vertrag (§9.2). |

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

**So bleiben fremde Zeilen unsichtbar:**

1. Lesen gilt nur auf Benutzerebene, also für eigene Zeilen.
2. Eigene Zeilen sind ausschließlich Anfragen. Der Wächter lässt Clients nichts anderes anlegen.
3. Dienstzeilen gehören SYSTEM. Keine Rolle der Lösung gibt Zugriff darauf.
4. Ohne Share und Assign kann niemand eine Zeile weitergeben.
5. Die Tabelle hat keine Teams als Eigentümer. Über Teammitgliedschaft wird nichts sichtbar.
6. Anfragezeilen speichern keine großen Eingaben. Ein Ergebnis steht nur darin, bis das Control die Zeile löscht, längstens 1 h.
7. Überwachung ist aus. Inhalte tauchen nicht im Audit-Protokoll auf.
8. Der Primärname ist der Schlüssel. Ansichten und Suche zeigen keinen Inhalt.
9. Hierarchiesicherheit: Wo sie eingeschaltet ist, wird `ayonto_text` davon ausgenommen. Das ist eine Einstellung der Umgebung und ein Schritt der Installationsanleitung (§13, F11).

**Wer trotzdem alles sieht:** Systemadministratoren und jede fremde Rolle mit organisationsweitem Leserecht auf `ayonto_text`. Das lässt sich in Dataverse nicht verhindern und steht in der Anleitung.

**Die Rollen brauchen den Wächter.** Beide Rollen geben Create, weil das Control seine Anfragen als Zeilen anlegt. Dass ein Rolleninhaber nichts anderes als eine Anfrage anlegen kann, leistet allein der Wächter. Ohne das Plug-in könnte er beliebige Zeilen schreiben, auch unter dem Schlüssel einer Einstellung oder eines Feldzustands. Dagegen gelten zwei Regeln:

- **Rollen nie ohne Wächter ausliefern.** Der Paketprüfer lehnt ein Release ab, das die Rollen enthält, aber das Plug-in nicht (`TEXT_GUARD_PACKAGED` in `.github/scripts/check-release-package.py`). Probe-Pakete für eine Entwicklungsumgebung bleiben möglich und tragen eine Warnung.
- **Das Plug-in traut dem Eigentümer, nicht dem Schlüssel.** Eine Zeile gilt nur dann als Dienstzeile, wenn sie SYSTEM gehört. Findet das Plug-in unter einem Dienstschlüssel eine Zeile mit anderem Eigentümer, löscht es sie, bevor es dort liest oder schreibt. Eine vorab untergeschobene Zeile kann so weder gelesen werden noch einen Schlüssel blockieren.

## 8. Lebenszyklus und Aufräumen

| Zeilenart | entsteht durch | ändert sich durch | endet |
|---|---|---|---|
| Einstellung | `settings.save` | `settings.save` | mit der Lösung. `enabled: false` schaltet nur ab. |
| Feldzustand | die erste Übernahme | jede Übernahme (Version + 1) | durch „Aufräumen“ nach dem Löschen des Host-Datensatzes (M3), sonst mit der Lösung |
| Entwurf | `draft.save` | jedes `draft.save` desselben Bearbeiters, `draft.bind` | bei der Übernahme, sonst 24 h nach dem letzten Speichern |
| Erwähnung | `mention.register` | Zustellung, Ende der Episode, Rücknahme der Freigabe | Ende der Episode + Aufbewahrungsfrist. Nie, solange eine Freigabe vergeben ist. |
| Bild | `image.upload` | `draft.bind`, jede Übernahme | 24 h, nachdem keine gültige Fassung mehr darauf verweist |
| Anfrage | das Control | nichts | Das Control löscht sie sofort, sonst nach 1 h. |

**Ablauf (`ayonto_expireson`):**
- Eine Zeile, deren Ablauf erreicht ist, ist tot. Keine Anfrage liefert oder verwendet sie. Trifft das Plug-in auf eine solche Zeile, löscht es sie.
- Es gibt ein einziges Kriterium für alle Zeilenarten: `ayonto_expireson` liegt in der Vergangenheit.

**Aufräumen:**
1. Das Control löscht seine Anfragezeile, sobald es das Ergebnis hat.
2. Das Plug-in räumt bei jeder Anfrage hinter dem Aufrufer her: Es löscht dessen abgelaufene Anfragen und Entwürfe, höchstens 50 Zeilen je Anfrage. Was ein Benutzer liegen lässt, verschwindet so bei seinem nächsten Aufruf, auch ohne Job.
3. Ein wiederkehrender Bulk-Delete-Job löscht täglich alle Zeilen mit abgelaufenem `ayonto_expireson`. Dieser eine Job ersetzt die drei aus dem Konzept. Ob es ihn gibt, ist noch zu entscheiden (§14).
4. Zeilen zu gelöschten Host-Datensätzen entfernt die Aktion „Aufräumen“ der Verwaltungsseite (M3).
5. Vor der Deinstallation: Freigaben zurücknehmen (M3) und den Bulk-Delete-Job löschen (§13, F10).

**Was jede Übernahme zusätzlich tut:**
- **Erwähnungen:** Offene Episoden des Felds, deren Empfänger nicht mehr im Verzeichnis steht, werden geschlossen. `ayonto_episodeopen` wird Nein, Kanäle mit `pending` werden `skipped`, der Ablauf wird auf jetzt + Aufbewahrungsfrist gesetzt. Bei `ayonto_sharestatus` = `granted` bleibt der Ablauf leer, bis die Freigabe zurückgenommen ist.
- **Bilder:** Das Plug-in sucht im neuen Markdown nach `ayonto-image:<imageId>`. Bilder des Felds, auf die verwiesen wird, verlieren ihren Ablauf. Alle anderen erhalten einen Ablauf in 24 h, wenn sie noch keinen haben.

## 9. Grenzen und Einstellungen

### 9.1 Feste Grenzen

<!-- contract:limits -->
| Grenze | Wert | Einheit | Bedeutung |
|---|---|---|---|
| `markdownMaxLength` | 1048576 | Zeichen | Längstes Markdown eines Felds, gezählt in UTF-16-Einheiten. |
| `jsonMaxLength` | 1048576 | Zeichen | Längstes JSON in `ayonto_data` und `ayonto_result`. |
| `imageMaxBytes` | 786432 | Bytes | Größte Bilddatei. Ihr Base64 füllt die Inhaltsspalte genau aus. |
| `keyMaxLength` | 400 | Zeichen | Längster Schlüssel. |
| `directoryMaxEntries` | 200 | Einträge | Höchstzahl der Personen in einem Verzeichnis. |
| `mentionListMaxEntries` | 200 | Einträge | Höchstzahl der Erwähnungen, die `mention.list` liefert. |
| `openRequestsPerUser` | 50 | Zeilen | Höchstzahl gleichzeitig vorhandener Anfragezeilen je Benutzer. |
| `unboundDraftsPerUser` | 20 | Zeilen | Höchstzahl der Entwürfe je Benutzer für noch nicht gespeicherte Datensätze. |
| `unboundImagesPerUser` | 40 | Zeilen | Höchstzahl der Bilder je Benutzer für noch nicht gespeicherte Datensätze. |
| `cleanupRowsPerRequest` | 50 | Zeilen | So viele abgelaufene Zeilen des Aufrufers räumt das Plug-in je Anfrage höchstens weg. |
| `requestTtlMinutes` | 60 | Minuten | Lebensdauer einer Anfragezeile. |
| `draftTtlHours` | 24 | Stunden | Lebensdauer eines Entwurfs nach dem letzten Speichern. |
| `unboundImageTtlHours` | 24 | Stunden | Lebensdauer eines Bilds, auf das keine gültige Fassung verweist. |
| `templatesMaxEntries` | 50 | Einträge | Höchstzahl der Vorlagen je Einstellungszeile. |
| `allowedHostsMaxEntries` | 50 | Einträge | Höchstzahl der Bild-Hosts je Einstellungszeile. |

### 9.2 Einstellungen je Spalte

Sie stehen als JSON-Objekt in `ayonto_data` der Einstellungszeile. Ein Punkt im Namen trennt verschachtelte Objekte: `mentions.inApp.title` ist `{"mentions": {"inApp": {"title": …}}}`. „Max“ ist bei Texten die Länge in Zeichen, bei Listen die Zahl der Einträge.

<!-- contract:settings -->
| Einstellung | Typ | Vorgabe | Min | Max | Bedeutung |
|---|---|---|---|---|---|
| `enabled` | Ja/Nein | nein | – | – | Die Spalte nutzt das Tool. |
| `mentions.enabled` | Ja/Nein | nein | – | – | Erwähnungen werden angemeldet und zugestellt. |
| `mentions.graceSeconds` | Ganzzahl | 5 | 0 | 60 | Karenzzeit, die das Control vor dem Anmelden wartet. |
| `mentions.appId` | Text | leer | – | 36 | Id der App, die der Link in der Nachricht öffnet. Leer: Standard-App. |
| `mentions.inApp.enabled` | Ja/Nein | ja | – | – | In-App-Benachrichtigung zustellen. |
| `mentions.inApp.title` | Text | leer | – | 200 | Titel der In-App-Benachrichtigung. |
| `mentions.inApp.body` | Text | leer | – | 1000 | Text der In-App-Benachrichtigung. |
| `mentions.inApp.expiryDays` | Ganzzahl | 14 | 1 | 90 | Tage, bis die In-App-Benachrichtigung verschwindet. |
| `mentions.email.enabled` | Ja/Nein | nein | – | – | E-Mail zustellen. |
| `mentions.email.subject` | Text | leer | – | 200 | Betreff der E-Mail. |
| `mentions.email.body` | Text | leer | – | 4000 | Text der E-Mail. |
| `mentions.email.linkText` | Text | leer | – | 200 | Text des Links in der E-Mail. |
| `mentions.teams.enabled` | Ja/Nein | nein | – | – | Erwähnungen an die optionale Teams-Solution übergeben. |
| `mentions.teams.title` | Text | leer | – | 200 | Titel der Teams-Nachricht. |
| `mentions.teams.body` | Text | leer | – | 1000 | Text der Teams-Nachricht. |
| `mentions.teams.linkText` | Text | leer | – | 200 | Text des Links in der Teams-Nachricht. |
| `mentions.share.enabled` | Ja/Nein | nein | – | – | Der erwähnten Person Lesezugriff auf den Host-Datensatz geben. |
| `mentions.maxPerInitiatorPerHour` | Ganzzahl | 30 | 1 | 500 | Höchstzahl der Erwähnungen je Auslöser und Stunde. |
| `mentions.cooldownMinutes` | Ganzzahl | 60 | 0 | 10080 | Sperrfrist, bevor dieselbe Person am selben Datensatz erneut benachrichtigt wird. |
| `mentions.maxRecipientsPerField` | Ganzzahl | 20 | 1 | 200 | Höchstzahl offener Erwähnungen je Feld. |
| `mentions.retentionDays` | Ganzzahl | 90 | 1 | 3650 | Aufbewahrungsfrist beendeter Erwähnungen in Tagen. |
| `images.enabled` | Ja/Nein | nein | – | – | Bilder dürfen hochgeladen werden. |
| `images.maxBytes` | Ganzzahl | 786432 | 1024 | 786432 | Größte Bilddatei in Bytes. |
| `images.maxPerField` | Ganzzahl | 20 | 1 | 100 | Höchstzahl der Bilder je Feld. |
| `images.allowedHosts` | Liste | leer | – | 50 | Hosts, von denen externe Bilder geladen werden dürfen. |
| `templates` | Liste | leer | – | 50 | Textvorlagen. |

- **Platzhalter in Texten:** `{{actor}}` (Name des Auslösers), `{{record}}` (Primärname des Datensatzes), `{{table}}` (Anzeigename der Tabelle), `{{field}}` (Anzeigename der Spalte). Kein Platzhalter liefert Text aus dem Feld. Leere Texte ersetzt das Zustellpaket (M2) durch seine Standardtexte.
- **Vorlagen:** `{"id": "<UUID>", "name": "…", "markdown": "…"}`. `name` hat höchstens 100 Zeichen, `markdown` höchstens 20000.
- **Bild-Hosts:** Hostnamen klein geschrieben, ohne Schema, Port und Pfad. Externe Bilder werden nur über `https` geladen.
- Unbekannte Felder führen zu `SETTINGS_INVALID`.

### 9.3 Grenzen gegen Missbrauch

- **Anfragen:** höchstens 50 Anfragezeilen je Benutzer gleichzeitig (`LIMIT_REQUESTS`).
- **Entwürfe für neue Datensätze:** höchstens 20 je Benutzer (`LIMIT_DRAFTS`).
- **Bilder für neue Datensätze:** höchstens 40 je Benutzer (`LIMIT_DRAFT_IMAGES`). Ohne diese Grenze könnte jeder, der in einer Host-Tabelle anlegen darf, unter immer neuen `draftId`s beliebig viel ablegen.
- **Erwähnungen:** Höchstzahl je Auslöser und Stunde, Sperrfrist je Datensatz und Empfänger, Höchstzahl offener Erwähnungen je Feld. Der Empfänger muss aktiv und für den Auslöser lesbar sein. Sich selbst kann niemand erwähnen. Gezählt wird an den Erwähnungszeilen, nicht im Control.
- **Bilder:** Größe und Anzahl je Feld sind begrenzt. Erlaubt sind PNG, JPEG, GIF und WebP. Den Typ erkennt das Plug-in an den Bytes, nicht an einer Angabe des Controls.
- **Nachrichten** enthalten keinen Auszug aus dem Text.
- **Freigabe** erhält die erwähnte Person nur, wenn der Auslöser den Datensatz selbst teilen darf.

## 10. Erwähnungen: Episode und `eventId`

**Episode:**
- Eine Episode ist die Zeit, in der eine Person in einem Feld eines Datensatzes erwähnt ist.
- Sie beginnt mit `mention.register` und endet, wenn eine übernommene Fassung die Person nicht mehr im Verzeichnis führt.
- Je Person, Feld und Episode gibt es genau eine Erwähnungszeile und damit genau eine Benachrichtigung.
- Die Nummer ist die höchste Episodennummer der Person für dieses Feld plus 1, sonst 1.

**`eventId`:** eine UUID der Version 5 (RFC 4122, SHA-1).
- Namensraum: `9fe1f7c1-91b1-45d9-b167-85fe3e333fa4`
- Name (UTF-8): `ayonto_text|1|{table}|{recordId}|{field}|{recipientUserId}|{episode}`
- Tabellen- und Spaltenname sind klein geschrieben, Ids klein und ohne Klammern, die Episode dezimal ohne führende Nullen. Die `1` hinter `ayonto_text` ist die Fassung des Verfahrens.
- Der Schlüssel der Erwähnungszeile ist `m|<eventId>`.

Weil die Id aus der Erwähnung selbst folgt, erzeugt dieselbe Erwähnung immer denselben Schlüssel. Zwei offene Formulare oder eine wiederholte Anfrage können deshalb nicht doppelt benachrichtigen.

**Prüfwerte:**

<!-- contract:eventid -->
| Name | eventId |
|---|---|
| `ayonto_text\|1\|account\|11111111-1111-4111-8111-111111111111\|description\|22222222-2222-4222-8222-222222222222\|1` | `9124f38c-46e3-5a21-95fe-170d36b91a3d` |
| `ayonto_text\|1\|account\|11111111-1111-4111-8111-111111111111\|description\|22222222-2222-4222-8222-222222222222\|2` | `6dc61d73-2ed1-5688-90cd-8833b01f048f` |
| `ayonto_text\|1\|ayonto_example\|33333333-3333-4333-8333-333333333333\|ayonto_notes\|44444444-4444-4444-8444-444444444444\|1` | `a1670403-5db4-5e06-aa82-720796f7e1b3` |

**Ablauf von `mention.register`:**
1. Rechte, Einstellungen und Empfänger prüfen.
2. Die letzte Episode der Person für das Feld suchen. Ist sie offen, endet die Anfrage mit `outcome` = `duplicate` und deren `eventId`.
3. Grenzen prüfen (§9.3).
4. Die Erwähnungszeile anlegen. Die Episode ist offen. Eingeschaltete Kanäle erhalten `pending`, die anderen `notrequested`. Die Freigabe erhält `none` (ausgeschaltet), `denied` (der Auslöser darf nicht teilen) oder `pending`.
5. Legen zwei Anfragen dieselbe Erwähnung gleichzeitig an, scheitert die zweite am Schlüssel und wird zurückgerollt. Wiederholt das Control sie, erhält es `duplicate`.

**Voraussetzung:** Der Datensatz ist gespeichert. Erwähnungen in einem neuen Datensatz meldet das Control nach dem ersten Speichern an.

## 11. Klartext-Hash

Der Hash verbindet die beiden Fassungen: Ein Markdown gilt genau für den Klartext, dessen Hash es trägt.

**Berechnung:** Klartext normalisieren, als UTF-8 kodieren, SHA-256 bilden, als 64 Hex-Zeichen klein schreiben.

**Normalisierung, in dieser Reihenfolge:**
1. Zeilenenden `CRLF` und `CR` werden zu `LF`.
2. Ein Surrogat ohne Partner wird zu U+FFFD.
3. Unicode-Normalform NFC.

Leerzeichen und Zeilenenden am Ende des Texts gehören zum Text und bleiben. Ein leerer oder fehlender Wert ist der leere Text.

**Diese Regeln legt der Klartext-Kern fest, nicht dieser Vertrag.** Maßgeblich sind `testvectors/plain-text-hash.json` und die Beschreibung in `testvectors/plain-text.md`. Control und Plug-in lesen dieselbe Datei in ihren Tests. Der Vertrag übernimmt die Regeln, damit es sie genau einmal gibt.

**Wer rechnet worüber:**
- Das Control rechnet über den Klartext, den es an die gebundene Spalte gibt.
- Das Plug-in rechnet über den Wert, der in der Host-Spalte steht.

**Der Hash ist eine Abkürzung, kein Beweis.** Das Plug-in kann Markdown nicht in Klartext umrechnen. Deshalb prüft das lesende Control vor dem Anzeigen, dass der Klartext aus dem gelieferten Markdown zum Wert der gebundenen Spalte passt. Passt er nicht, gilt der Klartext.

**Prüfwerte.** Ein Auszug aus `testvectors/plain-text-hash.json` mit denselben Namen. Ein Test hält beide gegeneinander, sobald die Datei im Repository liegt.

<!-- contract:plainhash -->
| Name | Klartext als JSON-Zeichenkette | Hash |
|---|---|---|
| `empty` | `""` | `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855` |
| `line-ends-lf` | `"Erste Zeile\nZweite Zeile\n"` | `e7c4a9bdf235e5a51b0740cbdb879d0aeae0093f9df6f4b42bd62e5369c72554` |
| `line-ends-crlf` | `"Erste Zeile\r\nZweite Zeile\r\n"` | `e7c4a9bdf235e5a51b0740cbdb879d0aeae0093f9df6f4b42bd62e5369c72554` |
| `line-ends-cr` | `"Erste Zeile\rZweite Zeile\r"` | `e7c4a9bdf235e5a51b0740cbdb879d0aeae0093f9df6f4b42bd62e5369c72554` |
| `umlauts-composed` | `"Gr\u00f6\u00dfe: f\u00fcnf \u00c4pfel"` | `32217c84343516d90dc2202bb4e28486249d5e30220a9a871cba40b3e238a3a5` |
| `umlauts-decomposed` | `"Gro\u0308\u00dfe: fu\u0308nf A\u0308pfel"` | `32217c84343516d90dc2202bb4e28486249d5e30220a9a871cba40b3e238a3a5` |
| `trailing-blanks` | `"a  \nb \n"` | `910fae13908320507297b2f20c8b2fc08e36d692e198daa66f59c136d5382815` |
| `lone-high-surrogate` | UTF-16-Einheiten `[97, 55357, 122]` | `e8fff752ac049add9f1a7b5b5265741e2b8272d42eca393d65097e5bff0b64e4` |

## 12. Größen und Spaltentypen

- **Markdown:** bis 1048576 Zeichen. Das ist die Obergrenze einer mehrzeiligen Textspalte, also hat `ayonto_markdown` genau diese Länge. Das Control prüft die Länge vor dem Speichern (`limits.markdownMaxLength` aus `settings.read`). Ist das Markdown länger, bleibt es beim Klartext, mit Hinweis.
- **Markdown ist länger als sein Klartext.** Eine Host-Spalte, die bis an ihre eigene Grenze gefüllt ist, lässt sich nicht mehr vollständig formatieren.
- **Bilder:** `context.webAPI` überträgt nur Spaltenwerte als JSON. Datei- und Bildspalten liefern darüber keine Originaldatei. Bilder stehen deshalb als Base64 in einer mehrzeiligen Textspalte. 1048576 Zeichen Base64 sind 786432 Bytes (768 KiB). Das ist die Obergrenze je Bild. Das Control verkleinert Bilder vor dem Hochladen.
- **Größere Bilder** brauchen eine Übertragung in Teilen. Das ist nicht Teil von Fassung 1.
- **JSON** (`ayonto_data`, `ayonto_result`): mehrzeiliger Text mit derselben Obergrenze.
- **Schlüssel:** einzeiliger Text mit 400 Zeichen, damit der Index unter 900 Bytes bleibt.
- **Ids** stehen als Text mit 36 Zeichen, nicht als Suchfeld. So entstehen keine Beziehungen zu Host-Tabellen und Benutzern, und eine Spalte kann auf jede Tabelle zeigen.
- **Zeitpunkt:** `ayonto_expireson` ist Datum und Uhrzeit, gespeichert in UTC.
- **Kapazität:** Markdown und Bilder belegen Datenbankkapazität der Umgebung, nicht Dateikapazität.

## 13. Festlegungen über das Konzept hinaus

„Widerspruch“ heißt: Das Konzept sagt es anders, oder es geht so nicht. „Lücke“ heißt: Das Konzept führt in einen Fall, den es nicht löst. „Ergänzung“ heißt: Das Konzept lässt es offen.

| Nr. | Art | Festlegung | Grund |
|---|---|---|---|
| F1 | Ergänzung | **Der Entwurf ist eine eigene Zeilenart.** Das Konzept führt Entwürfe im Feldzustand. | Mehrere Bearbeiter überschreiben sich nicht. Jeder Entwurf hat seinen eigenen Ablauf. Niemand schreibt bei jedem Tastendruck eine Zeile mit bis zu 1 MB um. |
| F2 | Widerspruch | **Dienstzeilen gehören SYSTEM. Ein Verwaltungsteam gibt es nicht.** Konzept §4: „Alle anderen Zeilen gehören einem Verwaltungsteam.“ | Ein Team ist kein Lösungsbestandteil. Es müsste bei der Einrichtung angelegt werden und bliebe nach der Deinstallation zurück (Konzept §5). Am Schema ändert die Wahl nichts. |
| F3 | Widerspruch | **Die Verwaltung liest keine Zeilen direkt. Sie arbeitet über Anfragen und ist am Write-Privileg zu erkennen.** Konzept §4 nennt für Einstellungen und Erwähnungen „Verwaltung“ als Betrachter. | Rechte gelten je Tabelle, nicht je Zeilenart. Ein Leserecht für die ganze Organisation würde auch Markdown-Kopien und fremde Anfragen zeigen. Das bräche die Zusage „Lesen nur mit den Rechten des Aufrufers“ (Konzept §6). |
| F4 | Ergänzung | **Zehnte Anfrageart `settings.save`.** | Ohne Einstellungszeile lehnt das Plug-in alles ab. Das Einbinden muss möglich sein, bevor die Verwaltungsseite (M3) da ist, sonst lässt sich nichts durchgängig testen. |
| F5 | Lücke | **Übernommen wird, wenn der Hash passt und der Bearbeiter den Datensatz zuletzt gespeichert hat oder ihn ändern darf.** Konzept §2 verlangt immer `modifiedby`. | Fett, kursiv und andere reine Formatierung ändern den Klartext nicht. Das Formular hat dann nichts zu speichern, `modifiedby` wird nie der Formatierende. Dasselbe gilt, wenn das Control Änderungen von außen ins Markdown überträgt oder jemand nach dem Speichern eine andere Spalte ändert. |
| F6 | Lücke | **Der Hash ist kein Beweis. Das lesende Control prüft Markdown gegen Klartext.** | Das Plug-in hat keinen Markdown-Parser. Ohne diese Prüfung könnte jemand mit Schreibrecht ein Markdown ablegen, das etwas anderes zeigt als der Klartext. |
| F7 | Ergänzung | **Das Ergebnis entsteht in PreOperation und wird mit der Anfragezeile geschrieben. Das Control liest es mit `retrieveRecord`.** | `createRecord` liefert nur die Id. PreOperation ist die Stufe, in der ein Plug-in die Werte einer Zeile noch setzen darf, bevor sie geschrieben wird. So gibt es einen Schreibvorgang statt zwei, und das Ergebnis steht fest, wenn `createRecord` zurückkehrt. |
| F8 | Ergänzung | **Zwei Fehlerwege:** Ablehnung als Status, Verstoß und unerwarteter Fehler als Ausnahme. | Erwartbare Fälle sollen keine Fehlermeldung der Plattform und keinen Eintrag im Plug-in-Protokoll erzeugen. Verstöße sollen gar keine Zeile hinterlassen. |
| F9 | Ergänzung | **Eine Ablaufspalte für alle Zeilenarten.** | Ein Kriterium und ein Job statt dreier. Das Plug-in kann abgelaufene Zeilen übergehen, ohne Fristen zu kennen. |
| F10 | Widerspruch | **Der Bulk-Delete-Job ist kein Teil der Lösung.** Konzept §4: „Bulk-Delete-Jobs der Lösung“. | Bulk-Delete-Jobs sind Systemaufträge der Umgebung und lassen sich nicht mit einer Lösung ausliefern. Der Job wird bei der Einrichtung angelegt und vor der Deinstallation gelöscht, wie die Freigaben. Die Tabelle in Konzept §5 braucht dafür eine Zeile. |
| F11 | Widerspruch | **Der Ausschluss von der Hierarchiesicherheit ist ein Schritt der Anleitung.** Konzept §4 stellt ihn als Eigenschaft der Tabelle dar. | Nach der Dokumentation von Microsoft ist der Ausschluss eine Einstellung der Umgebung, kein Lösungsbestandteil. Bis er gesetzt ist, könnte ein Vorgesetzter die Anfragezeilen seiner Mitarbeiter lesen. Deshalb speichern Anfragezeilen keine Eingaben und leben nur kurz. |
| F12 | Ergänzung | **Bilder liegen als Base64 in einer Textspalte, höchstens 768 KiB je Bild.** Das Markdown verweist mit `ayonto-image:<imageId>`. | Mit `context.webAPI` ist nichts anderes lesbar (§12). |
| F13 | Ergänzung | **`eventId` ist eine UUID Version 5 über Tabelle, Datensatz, Spalte, Empfänger und Episode. Episoden werden an den Erwähnungszeilen gezählt.** | Doppelte Nachrichten verhindert so die Tabelle selbst (Konzept §2). |
| F14 | Ergänzung | **Eine Erwähnung braucht einen gespeicherten Datensatz.** | Ohne Datensatz gibt es kein Ziel für Link und Rechteprüfung. |
| F15 | Ergänzung | **Wird eine Erwähnung vor der Zustellung zurückgenommen, entfällt die Zustellung (`skipped`).** | Das ist das „Löschen der Erwähnung“ aus Konzept §6, auf die Tabelle übertragen. |
| F16 | Ergänzung | **Ob geteilt werden darf, entscheidet sich beim Anmelden mit den Rechten des Auslösers (`denied`).** | Die Zustellung läuft später als SYSTEM und darf alles. |
| F17 | Ergänzung | **Namensvettern weist auch das Plug-in ab (`NAME_CONFLICT`).** | Die Regel aus Konzept §6 soll nicht nur im Control gelten. |
| F18 | Ergänzung | **Normalisierung für den Hash wie im Klartext-Kern:** Zeilenenden zu `LF`, einzelne Surrogate zu U+FFFD, dann NFC. Leerraum am Textende bleibt. | Konzept §6 verlangt einen Hash über normalisierten Text, nennt aber die Regeln nicht. Der Klartext-Kern legt sie samt Prüfwerten fest (`testvectors/plain-text-hash.json`). Der Vertrag übernimmt sie, damit Control und Plug-in dieselbe Quelle haben. |
| F19 | Ergänzung | **Neue Datensätze: Ohne `draft.bind` wird ein Entwurf nur zugeordnet, wenn genau einer passt.** | Das ist „eindeutig zugeordnet“ aus Konzept §2. Bei mehreren Treffern bleibt es beim Klartext. |
| F20 | Ergänzung | **Verweise auf Tabelle, Datensatz, Spalte und Benutzer sind Text, keine Beziehungen.** | In den Host-Tabellen entsteht nichts, und die Deinstallation hängt an keiner Beziehung. |
| F21 | Lücke | **Eine veraltete Fassung (`stale`) erhält nur, wer schreiben darf. Ein geleerter Klartext leert auch die Fassung.** Konzept §2 überträgt Änderungen von außen für jeden Betrachter ins Markdown. | Die veraltete Fassung kann Text enthalten, der inzwischen aus dem Feld entfernt wurde. Wer heute nur lesen darf, hat kein Recht auf frühere Inhalte. Der Preis: Nur-Leser sehen nach einer Änderung von außen den Klartext ohne Formatierung, bis jemand mit Schreibrecht den Datensatz öffnet. |
| F22 | Ergänzung | **`draft.bind` ohne Schreibrecht gilt nur für die erste Zuordnung (`N`).** | Sonst könnte jemand, der einen Datensatz vor langer Zeit angelegt hat und ihn nicht mehr ändern darf, dessen Formatierung ersetzen und ihm Bilder anhängen. |
| F23 | Ergänzung | **Grenzen je Benutzer für Entwürfe und Bilder zu neuen Datensätzen.** | Für sie genügt das Recht, in der Host-Tabelle anzulegen. Ohne Grenze ließe sich damit die Datenbank füllen. |
| F24 | Ergänzung | **Rollen werden nie ohne das Wächter-Plug-in ausgeliefert, und eine Dienstzeile gilt nur mit Eigentümer SYSTEM.** | Die Rollen geben Create. Ohne Wächter wäre das ein offener Schreibzugang zur Tabelle, und eine untergeschobene Zeile bliebe liegen, bis das Plug-in kommt (§7). |
| F25 | Ergänzung | **Das Plug-in räumt bei jeder Anfrage die abgelaufenen Anfragen und Entwürfe des Aufrufers weg.** | Der Bulk-Delete-Job ist kein Teil der Lösung (F10) und noch nicht entschieden. So hängt das Aufräumen im Alltag nicht an ihm. |

## 14. Offene Punkte

1. **E-Mail mit Bezug auf die Erwähnungszeile (M2).** Dafür muss `ayonto_text` Aktivitäten zulassen. Das erzeugt Beziehungen, die in die Lösungsquelle gehören und aus einem echten Export stammen sollten. Fassung 1 enthält sie nicht.
2. **Auslöser der Zustellung (M2).** Ein asynchroner Schritt auf Create würde für jede Anfragezeile einen Systemauftrag erzeugen. Empfehlung: Schritt auf Update, gefiltert auf die Kanalstatus-Spalten.
3. **Abstimmung mit dem Klartext-Kern.** Die Hash-Regeln sind übernommen (§11). Offen sind zwei Punkte. Verändert Dataverse oder das Formular beim Speichern Leerraum am Textende, passt der Hash danach nicht mehr; das zeigt nur eine Umgebung (Prüfliste). Und das Schema `ayonto-image:` müssen die URL-Prüfung und der Editor zulassen.
4. **Verwaltungsseite (M3).** Vorgesehene weitere Anfragearten: `settings.list`, `settings.remove`, `mention.history`, `cleanup.run`, `shares.revoke`. Sie sind noch nicht Teil des Vertrags.
5. **Bulk-Delete-Job.** Ob es ihn gibt, entscheidet Marc; der M1-Plan schlägt vor, ohne Job auszukommen. Mit Job braucht Anlegen und Löschen einen festen Platz: in der Verwaltungsseite oder in der Anleitung. Ohne Job bleiben liegen: abgelaufene Zeilen von Benutzern, die nicht wiederkommen, sowie abgelaufene Bilder und Erwähnungen. Dann muss die Aktion „Aufräumen“ (M3) auch sie entfernen.
6. **Nur in einer Zielumgebung prüfbar:** siehe [`ZIELUMGEBUNG-PRUEFLISTE.md`](ZIELUMGEBUNG-PRUEFLISTE.md).
