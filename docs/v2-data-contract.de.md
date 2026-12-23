# Datenvertrag: Tool-Tabelle `ayonto_text`

Stand: 22.12.2026 · Fassung 1 · gehört zum [Konzept](v2-concept.de.md), Fassung 7

Dieser Vertrag legt verbindlich fest, was in `ayonto_text` steht und wie das Control mit dem Plug-in spricht. Control, Plug-in und Verwaltungsseite bauen darauf.

- Dieselben Namen und Werte stehen maschinenlesbar in [`powerplatform/contract/ayonto_text.contract.json`](../powerplatform/contract/ayonto_text.contract.json).
- Der Test `.github/scripts/test_text_contract.py` hält Dokument und JSON gleich.
- Aus der JSON-Datei entsteht die Tabellenquelle der Lösung (`tools/powerplatform/generate-text-entity.py`).
- Was über das Konzept hinaus festgelegt wurde oder ihm widerspricht, steht gesammelt in §13.

**Begriffe:**
- **Host-Datensatz, Host-Spalte:** der Datensatz und die Textspalte, in denen der Klartext steht.
- **Aufrufer:** der Benutzer, in dessen Namen eine Anfragezeile angelegt wird. **Abrufender:** der Benutzer, der sie liest.
- **Bearbeiter:** der Benutzer, der einen Entwurf geschrieben hat.
- **Dienstzeile:** jede Zeile, die keine Anfrage ist.
- **Fassung:** das gültige Markdown eines Felds. Ein **Entwurf** wird durch **Übernehmen** zur Fassung.
- **Tot:** Eine Zeile ist tot, wenn ihr Ablauf erreicht ist. Tot heißt nicht gelöscht (§8).
- **M1, M2, M3:** die Ausbaustufen. M1 liefert formatierten Text, M2 Erwähnungen, M3 Bilder und die Verwaltungsseite.

## 1. Grundsätze

1. **Eine Tabelle, sieben Zeilenarten.** `ayonto_kind` sagt, welche Spalten einer Zeile gelten.
2. **Controls legen nur Anfragezeilen an.** Dienstzeilen schreibt allein das Plug-in der Lösung, als SYSTEM.
3. **Niemand liest fremde Inhalte.** Benutzer sehen nur ihre eigenen Anfragen, und Anfragezeilen enthalten keinen Inhalt. Auch die Verwaltung arbeitet über Anfragen.
4. **Rechte am Host-Datensatz prüft das Plug-in bei jeder Anfrage und bei jedem Abruf neu,** mit den Rechten dessen, der fragt. Keine Rechteentscheidung und kein Leseergebnis wird gespeichert.
5. **Jede Zeile hat einen eindeutigen Schlüssel.** Doppelte Zeilen verhindert die Tabelle, nicht das Control.
6. **In den Host-Tabellen entsteht nichts.** `ayonto_text` nennt Tabelle, Datensatz und Spalte als Text, nicht über Beziehungen.
7. **Der Vertrag hat eine Fassung** (`ayonto_schemaversion`, derzeit `1`). Neue Spalten, neue Auswahlwerte, neue Fehlercodes und neue Felder im Ergebnis ändern sie nicht; Control und Plug-in übergehen, was sie nicht kennen. Eine neue Eingabe einer bestehenden Anfrageart ändert sie: Der Wächter lehnt Spalten ab, die er nicht kennt. Jede andere Änderung erhöht sie.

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
| `ayonto_version` | Ganzzahl | – | nein | Nummer der gültigen Fassung; sie steigt mit jeder Übernahme um 1. Im Entwurf und in der Anfrage: die Version, auf der der Entwurf beruht. |
| `ayonto_sequence` | Ganzzahl | – | nein | Folgenummer der Speichervorgänge eines Entwurfs (§6.10). |
| `ayonto_rulesversion` | Ganzzahl | – | nein | Regelversion des Klartext-Kerns, mit der das Markdown geschrieben wurde. |
| `ayonto_data` | Mehrzeiliger Text | 1048576 | nein | Strukturierte Daten der Zeile als JSON-Objekt. Aufbau je Zeilenart (§5) und Anfrageart (§6.8). |
| `ayonto_content` | Mehrzeiliger Text | 1048576 | nein | Bilddatei als Base64. |
| `ayonto_contenthash` | Text | 64 | nein | SHA-256 der Bilddatei. Das ist die Bild-Id. |
| `ayonto_size` | Ganzzahl | – | nein | Größe der Bilddatei in Bytes. |
| `ayonto_expireson` | Datum und Uhrzeit | – | nein | Ab diesem Zeitpunkt ist die Zeile tot und darf gelöscht werden (§8). Leer: läuft nicht ab. |
| `ayonto_savedon` | Datum und Uhrzeit | – | nein | Serverzeit, zu der das Plug-in den Inhalt der Zeile zuletzt geschrieben hat. |
| `ayonto_stalesince` | Datum und Uhrzeit | – | nein | Serverzeit, seit der die gültige Fassung nicht mehr zum Klartext passt. Leer, solange sie passt. |
| `ayonto_requestkind` | Auswahl (`ayonto_requestkind`) | – | nein | Anfrageart. |
| `ayonto_requeststatus` | Auswahl (`ayonto_requeststatus`) | – | nein | Ausgang einer Anfrage. Setzt nur das Plug-in. |
| `ayonto_errorcode` | Text | 64 | nein | Grund einer Ablehnung (§6.12). |
| `ayonto_result` | Mehrzeiliger Text | 1048576 | nein | Ergebnis einer Anfrage als JSON-Objekt. Setzt nur das Plug-in. Bei lesenden Anfragen entsteht es erst beim Abruf und wird nie gespeichert (§6.1). |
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
| 141440007 | `maintenance` | Stand des Aufräumens. Es gibt genau eine solche Zeile. |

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
| Zeilenart | Name | Eigentümer | Schlüssel | Tot |
|---|---|---|---|---|
| Einstellung | `settings` | SYSTEM | `s\|{table}\|{field}` | nie |
| Feldzustand | `fieldstate` | SYSTEM | `f\|{table}\|{recordId}\|{field}` | nie |
| Entwurf | `draft` | SYSTEM | `d\|{table}\|{recordId}\|{field}\|{userId}` oder `dn\|{table}\|{draftId}\|{field}\|{userId}` | 24 h nach dem letzten Speichern |
| Erwähnung | `mention` | SYSTEM | `m\|{eventId}` | nach Ende der Episode und Aufbewahrungsfrist |
| Bild | `image` | SYSTEM | `i\|{table}\|{recordId}\|{field}\|{sha256}` oder `in\|{table}\|{draftId}\|{field}\|{sha256}` | 24 h ohne Verweis aus der gültigen Fassung |
| Anfrage | `request` | Aufrufer | `r\|{requestId}` | 10 Minuten nach dem Anlegen |
| Aufräumstand | `maintenance` | SYSTEM | `x\|cleanup` | nie |

**Schlüssel:**
- Die Bestandteile stehen in fester Reihenfolge, getrennt durch `|`.
- Erlaubt sind nur Kleinbuchstaben, Ziffern, `_`, `-` und `|`. Damit ist der Schlüssel unabhängig von Groß- und Kleinschreibung eindeutig und enthält keines der Zeichen, die Dataverse in Schlüsselwerten nicht verträgt.
- `{userId}` ist der Bearbeiter, `{sha256}` die Bild-Id, `{requestId}` eine vom Control erzeugte UUID und zugleich der Primärschlüssel der Anfragezeile.
- Der längste Schlüssel hat 362 Zeichen. Die Spalte fasst 400, der Index bleibt damit unter der Grenze von 900 Bytes.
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
| `ayonto_actoruserid` | ja | Wer die Einstellungen zuletzt gespeichert hat. |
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
| `ayonto_markdown` | nein | Gültige Fassung. Leer bei leerem Text. |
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
| `ayonto_savedon` | ja | Serverzeit des letzten `draft.save`. Maßgeblich für die Übernahmeregel (§6.6). |
| `ayonto_expireson` | ja | Letztes Speichern + 24 h. |
| `ayonto_recordid` | nein | Gespeicherter Datensatz. Genau eine der beiden Spalten `ayonto_recordid` und `ayonto_draftid` ist gesetzt. |
| `ayonto_draftid` | nein | Neuer, noch nicht gespeicherter Datensatz. |
| `ayonto_markdown` | nein | Markdown des Entwurfs. Leer bei leerem Text. |
| `ayonto_version` | nein | Version des Feldzustands, auf der der Entwurf beruht. Leer: keine. |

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
| `ayonto_data` | ja | Stand des Aufräumens: `runStartedOn`, `runFinishedOn` (`null`, solange der Lauf offen ist), `phase`, `cursor` (§8). |
| `ayonto_savedon` | ja | Letzter Schreibzugriff eines `cleanup.run`. |

## 6. Anfrage-Protokoll

Ein PCF-Control kann über `context.webAPI` nur Zeilen anlegen, lesen, ändern und löschen. Jede Anfrage ist deshalb eine Zeile.

### 6.1 Ablauf einer Anfrage

1. Das Control erzeugt eine `requestId` (UUID) und legt die Anfragezeile an: `context.webAPI.createRecord("ayonto_text", …)`. Die `requestId` ist der Primärschlüssel der Zeile (`ayonto_textid`). Eigentümer ist der Aufrufer.
2. **Wächter** (Create, Stufe 10): prüft Aufrufer und Form der Zeile (§6.4). Bei einem Verstoß bricht das Anlegen mit einer Ausnahme ab, es entsteht keine Zeile.
3. **Bearbeitung** (Create, Stufe 20, in der Transaktion, bevor die Zeile geschrieben wird): prüft in der Reihenfolge der Anfrageart (§6.8), erledigt schreibende Anfragen, schreibt Dienstzeilen als SYSTEM und trägt Status, Fehlercode und Ablauf in die Anfragezeile ein. Die Inhaltsspalten leert sie (§6.3).
4. Das Control liest die Zeile: `context.webAPI.retrieveRecord("ayonto_text", requestId, "?$select=ayonto_requeststatus,ayonto_errorcode,ayonto_result")`. Bei `field.read` kommt `ayonto_markdown` dazu, bei `image.read` `ayonto_content`.
5. **Ergebnis** (Retrieve, Stufe 40): Bei lesenden Anfragen berechnet dieser Schritt das Ergebnis im Moment des Abrufs und setzt es in die Antwort. Gespeichert wird es nicht.
6. Das Control löscht die Zeile mit `deleteRecord` und wartet nicht auf die Antwort.

**Zwei Arten von Anfragen** (Spalte „Ergebnis“ in §6.7):

- **Schreibende Anfragen** (`gespeichert`): Wirkung und Ergebnis entstehen beim Anlegen. Das Ergebnis steht in der Zeile. Es enthält nur Versionsnummern, Zähler, Zeitpunkte und Ja/Nein-Werte, nie Inhalte des Host-Datensatzes und nie Namen.
- **Lesende Anfragen** (`beim Abruf`): Beim Anlegen prüft die Bearbeitung die Rechte; `field.read` holt dabei Übernahmen nach. Das Ergebnis entsteht erst beim Abruf. In der Zeile stehen nur die Parameter.

**Regeln des Ergebnis-Schritts:**

- Er antwortet nur, wenn alles zutrifft: Die Zeile ist eine Anfrage mit Status `done` und lesender Anfrageart. Der Abrufende hat sie selbst angelegt (`createdby` ist seine `UserId`). `UserId` und `InitiatingUserId` sind gleich.
- Jedem anderen liefert die Plattform nur die gespeicherte Zeile, also Parameter und Status. Das gilt für Vorgesetzte über Hierarchiesicherheit, für fremde Rollen mit breitem Leserecht, für Empfänger nach Zuweisen oder Freigeben und für Administratoren.
- Die Parameter liest er per Abfrage als SYSTEM aus der gespeicherten Zeile; die Spaltenauswahl des Abrufs muss sie nicht enthalten.
- Er prüft die Rechte des Abrufenden neu, in derselben Reihenfolge wie beim Anlegen, und rechnet dann. Besteht der Abrufende die Prüfung nicht mehr, enthält die Antwort `rejected` und den Code. Die gespeicherte Zeile bleibt, wie sie ist.
- Er setzt nur Spalten, die der Abruf verlangt. Das Control nennt die Ergebnisspalten deshalb immer ausdrücklich in `$select`.
- Er schreibt nichts. Jeder Abruf rechnet neu.
- Auf RetrieveMultiple ist kein Schritt registriert. Eine Abfrage mehrerer Zeilen liefert nie ein berechnetes Ergebnis, und das Control verwendet `retrieveMultipleRecords` nicht.

**Ausweichweg, nur beschrieben und nicht gebaut.** Dass ein Schritt auf Retrieve die Antwort ändern darf, ist belegt. Nicht dokumentiert ist, dass die Web API dabei Werte ausliefert, die nicht gespeichert sind (Prüfliste). Liefert sie sie nicht, ruft die Bearbeitung dieselbe Berechnung schon beim Anlegen auf und speichert das Ergebnis in der Anfragezeile. Die Zeile lebt dann höchstens 5 Minuten. Für das Control ändert sich nichts: Es liest dieselben Spalten mit demselben Abruf. Die Berechnung ist deshalb eine Funktion, die nicht weiß, aus welchem Schritt sie gerufen wird.

**Wiederholung:**

1. Bleibt der Erfolg von `createRecord` aus – Fehler oder keine Antwort –, liest das Control `retrieveRecord(requestId)`.
2. Gefunden: Das ist das Ergebnis. Die Anfrage wurde bearbeitet.
3. Nicht gefunden: Das Control legt die Zeile mit derselben `requestId` noch einmal an. Bleibt der Erfolg wieder aus, liest es noch einmal. Findet es wieder nichts, ist die Anfrage gescheitert.

- Das Control wertet dabei keinen Fehlercode der Plattform aus. Ein Abruf, der scheitert, zählt als „nicht gefunden“.
- Es wiederholt genau einmal, gleich aus welchem Grund, auch nach `INTERNAL`.
- Dieselbe `requestId` wirkt höchstens einmal. Primärschlüssel und Alternativschlüssel lassen keine zweite Zeile zu.
- Scheitert die Anfrage endgültig, zeigt das Control den Klartext und meldet „nicht verfügbar“.

**Plug-in nicht aktiv:** Eine gelesene Anfragezeile ohne `ayonto_requeststatus` wurde nicht bearbeitet. Das Control zeigt den Klartext, meldet „nicht verfügbar“ und löscht die Zeile.

### 6.2 Schritte des Plug-ins

<!-- contract:steps -->
| Schritt | Name | Nachricht | Stufe | Modus | Ab | Aufgabe |
|---|---|---|---|---|---|---|
| Wächter | `guard` | Create | PreValidation (10) | synchron | M1 | Aufrufer und Form der Zeile prüfen (§6.4) |
| Bearbeitung | `processing` | Create | PreOperation (20) | synchron | M1 | in der Reihenfolge der Anfrageart prüfen, Anfrage erledigen, Status und gespeichertes Ergebnis in die Anfragezeile eintragen |
| Schreibschutz | `writeProtection` | Update | PreValidation (10) | synchron | M1 | Änderungen nur durch das Plug-in zulassen |
| Löschschutz | `deleteProtection` | Delete | PreValidation (10) | synchron | M1 | Löschen nur für eigene Anfragen, tote Zeilen und das Plug-in zulassen |
| Sperre | `restoreBlock` | Restore | PreValidation (10) | synchron | M1 | jede Wiederherstellung ablehnen |
| Ergebnis | `result` | Retrieve | PostOperation (40) | synchron | M1 | Leseergebnisse beim Abruf für den Abrufenden berechnen |

- Alle Schritte sind auf `ayonto_text` registriert. Dieselbe Liste steht in `contract.json` unter `steps`. Daraus registriert das Plug-in-Paket, und der Paketprüfer hält das Paket dagegen.
- Die Schritte laufen im Kontext des aufrufenden Benutzers. Dienstzeilen schreibt das Plug-in über einen eigenen SYSTEM-Zugang.
- Stufe 10 läuft vor der Rechteprüfung der Plattform, also auch für Benutzer ohne Rolle, und bei direkten Aufrufen außerhalb der Transaktion. Der Wächter verlässt sich auf keines von beidem.
- Die Zustellung der Erwähnungen (M2) bekommt einen eigenen, asynchronen Schritt. Nachricht und Filter legt M2 fest (§14).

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

**Das Plug-in setzt:**

<!-- contract:requestrow plugin -->
| Spalte | Wert |
|---|---|
| `ayonto_requeststatus` | `done` oder `rejected` |
| `ayonto_errorcode` | bei `rejected` der Code, sonst leer |
| `ayonto_result` | bei schreibenden Anfragen das JSON-Objekt mit den Ergebnisfeldern der Anfrageart. Bei lesenden Anfragen `{}`. Bei `rejected` `{}` oder `{"detail": "…"}`, bei `DRAFT_OUTDATED` die gespeicherte Folgenummer; nie Inhalte des Host-Datensatzes. |
| `ayonto_expireson` | Anlegen + 10 Minuten |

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

1. `UserId` ist der SYSTEM-Benutzer. Dessen Id ermittelt das Plug-in mit `WhoAmI` über seinen SYSTEM-Zugang.
2. Der übergeordnete Kontext (`ParentContext`) gehört zu einem Schritt auf `ayonto_text`, und dieser Schritt hat in den gemeinsamen Variablen (`SharedVariables`) die Markierung `ayonto_text.own_write` gesetzt.

- Trifft eines nicht zu, gilt der Vorgang als fremd.
- Die Tiefe (`Depth`) wertet das Plug-in nie aus.
- **Schutzziel sind Rolleninhaber.** Wer selbst Plug-ins registrieren darf – Administratoren und Anpasser –, kann beide Merkmale nachbilden. Gegen ihn schützt dieser Vertrag nicht.

**Wächter (Create, Stufe 10).** Eigene Schreibvorgänge lässt er durch. Alles andere prüft er in dieser Reihenfolge. Der erste Verstoß bestimmt den Code:

1. Der Index des Alternativschlüssels ist nicht aktiv: `KEY_INDEX_INACTIVE`. Den Zustand liest der Wächter aus den Metadaten und merkt ihn sich höchstens 5 Minuten. Ohne Index wäre kein Schlüssel eindeutig.
2. `UserId` und `InitiatingUserId` weichen ab: `PROTOCOL_CALLER`. Das trifft Identitätswechsel und fremde Logik, die im Namen eines anderen läuft.
3. `ayonto_schemaversion` ist nicht `1`: `PROTOCOL_VERSION`.
4. `ayonto_kind` ist nicht `request`, oder die Anfrageart ist unbekannt: `PROTOCOL_KIND`.
5. Positivliste, Pflichtspalten und Formate (§3, §6.3) sind verletzt, oder `ayonto_textid`, `ayonto_key` und `ayonto_name` nennen nicht dieselbe `requestId`: `PROTOCOL_FIELDS`.
6. `ownerid` nennt jemand anderen als den Aufrufer: `PROTOCOL_OWNER`.
7. Der Aufrufer hat schon 50 nicht abgelaufene Anfragezeilen: `LIMIT_REQUESTS`.

- `LIMIT_REQUESTS` ist eine Bremse, keine harte Schranke. Gezählt wird vor dem Einfügen; parallele Anfragen können die Grenze um wenige Zeilen überschreiten.
- Tote Zeilen zählen nicht. Wer Zeilen liegen lässt, sperrt sich höchstens 10 Minuten aus.

**Schreibschutz (Update, Stufe 10).** Jede Änderung, die kein eigener Schreibvorgang ist, endet mit `PROTOCOL_WRITE`. Das gilt auch für Zuweisen und Statuswechsel.

**Löschschutz (Delete, Stufe 10).** Erlaubt sind:

- eigene Schreibvorgänge,
- die eigene Anfragezeile: Zeilenart `request`, `createdby` ist der Aufrufer, `UserId` und `InitiatingUserId` sind gleich,
- tote Zeilen: `ayonto_expireson` liegt in der Vergangenheit.

Alles andere endet mit `PROTOCOL_DELETE`. Die Zeile liest der Schritt per Abfrage als SYSTEM. Die Rechteprüfung der Plattform gilt zusätzlich: Die Rollen der Lösung erlauben nur das Löschen eigener Zeilen.

**Sperre (Restore, Stufe 10).** Jede Wiederherstellung endet mit `PROTOCOL_RESTORE`, ohne Ausnahme. Eine wiederhergestellte Zeile brächte gelöschte Inhalte und einen alten Schlüssel zurück.

**Was die Schritte nicht aufhalten:**

- Wer das Privileg hat, eigene Geschäftslogik zu umgehen (`prvBypassCustomBusinessLogic`), umgeht alle synchronen Schritte und damit Wächter, Schreibschutz, Löschschutz und Sperre.
- Fehlen die Schritte oder sind sie deaktiviert, gilt §7 („Die Rollen brauchen den Wächter“).

### 6.5 Rechtebausteine

<!-- contract:checks -->
| Kürzel | Recht | Erfüllt, wenn | Verfahren |
|---|---|---|---|
| `E` | Spalte eingebunden | Die Einstellungszeile zu Tabelle und Spalte existiert, gehört SYSTEM und hat `enabled: true`. | Abfrage der Einstellungszeile über ihren Schlüssel, als SYSTEM. Keine Zeile: nicht erfüllt. |
| `U` | Spalte unterstützt | Die Host-Tabelle ist eine Standardtabelle (weder virtuell noch elastisch). Die Host-Spalte ist eine einzeilige oder mehrzeilige Textspalte ohne Rich-Text-Format und ohne Spaltensicherheit. | Metadatenabfrage mit Filter auf Tabellen- und Spaltenname, als SYSTEM. Leeres Ergebnis: nicht erfüllt. Das Ergebnis gilt höchstens 5 Minuten. Bevor das Plug-in eine Dienstzeile wegen des Host-Werts ändert, fragt es ohne Zwischenspeicher neu. |
| `L` | Datensatz lesen | Der Aufrufer kann den Host-Datensatz lesen. | Erst die Privilegabfrage für den Aufrufer, als SYSTEM: Read auf der Host-Tabelle. Fehlt es: nicht erfüllt, und es wird nichts abgefragt. Dann eine Abfrage auf den Primärschlüssel mit der Identität des Aufrufers. Sie liest zugleich die Host-Spalte, `createdon`, `createdby`, `modifiedon` und `modifiedby`. Keine Zeile: nicht erfüllt. Nie ein Einzelabruf. |
| `S` | Datensatz schreiben | Der Aufrufer hat Schreibzugriff auf den Host-Datensatz. | Nur nach bestandenem `L`. Zugriffsabfrage für Aufrufer und Datensatz, als SYSTEM. Gehört die Host-Tabelle der Organisation: Privilegabfrage für den Aufrufer, als SYSTEM: Write auf der Host-Tabelle. |
| `A` | Datensatz anlegen | Der Aufrufer hat das Create-Privileg auf der Host-Tabelle. | Privilegabfrage für den Aufrufer, als SYSTEM. |
| `M` | Zuletzt gespeichert | `modifiedby` des Host-Datensatzes ist der Bearbeiter. | Aus der Zeile, die die Abfrage von `L` geliefert hat. |
| `C` | Angelegt | `createdby` des Host-Datensatzes ist der Bearbeiter. | Aus der Zeile, die die Abfrage von `L` geliefert hat. |
| `N` | Noch keine Fassung | Für Datensatz und Spalte gibt es keinen Feldzustand. | Abfrage des Feldzustands über seinen Schlüssel, als SYSTEM. |
| `O` | Eigenes Bild | `ayonto_actoruserid` der Bildzeile ist der Aufrufer. | Aus der Bildzeile. |
| `V` | Verwaltung | Der Aufrufer hat das Write-Privileg auf `ayonto_text` (§7). | Privilegabfrage für den Aufrufer, als SYSTEM. |

- **Privilegabfrage** ist `RetrieveUserPrivilegeByPrivilegeName`. Sie schließt Privilegien aus Teams ein. **Zugriffsabfrage** ist `RetrievePrincipalAccess`.
- **Wessen Rechte:** `L`, `S`, `A`, `O` und `V` gelten für den Aufrufer, im Ergebnis-Schritt für den Abrufenden. In der Übernahmeregel gelten `S`, `M` und `C` für den Bearbeiter des Entwurfs (§6.6).
- **Host-Spalte:** Den Klartext liest das Plug-in mit der Identität des Aufrufers, in der Abfrage von `L`. Als SYSTEM liest es ihn nur beim Aufräumen, wo es ohne Aufrufer handelt (§8).
- **Kein eingeschränkter Blick:** `U` schließt Spalten mit Spaltensicherheit aus, und Maskierung setzt Spaltensicherheit voraus. Jeder, der `L` besteht, sieht deshalb den vollständigen Wert. Markdown gibt es nur, wenn der Hash über den Wert, den der Aufrufer sieht, zum Feldzustand passt.
- Voraussetzung für jede Anfrage ist die Rolle „Ayonto Text – Benutzer“ (§7). Ohne sie lässt die Plattform das Anlegen der Anfragezeile nicht zu.

**Kein Verfahren wirft.** Abfragen liefern eine leere Menge, Privileg- und Zugriffsabfragen eine Antwort. Das Plug-in steuert seinen Ablauf nie über gefangene Fehler von Dienstaufrufen.

**Ein gescheiterter Dienstaufruf in Stufe 20 beendet die Anfrage als Ausnahme,** auch wenn der Code den Fehler fängt. Die Transaktion ist danach verloren, die Plattform rollt alles zurück, und es entsteht keine Zeile. Eine Ablehnung als Zeile gibt es nur, wenn kein Dienstaufruf gescheitert ist.

**Regel für Attrappen.** Jede Attrappe, die in Tests den Organisationsdienst oder das Plug-in vertritt, bildet das nach:

- Nach dem ersten gescheiterten Dienstaufruf scheitert jeder weitere Aufruf derselben Anfrage.
- Die Anfrage endet dann als Ausnahme: `createRecord` meldet einen Fehler, es gibt keine Zeile und keine Wirkung.
- Gescheiterte Aufrufe sind unter anderem: ein Einzelabruf auf einen fehlenden oder nicht lesbaren Datensatz, das Löschen einer fehlenden Zeile, das Anlegen unter einem vergebenen Schlüssel und das Ändern einer Zeile, die sich seit dem Lesen geändert hat.

**Weitere Prüfungen.** Die Prüfreihenfolgen in §6.8 nennen neben den Bausteinen diese Bedingungen:

<!-- contract:conditions -->
| Name | Erfüllt, wenn |
|---|---|
| `available` | Die installierte Fassung des Plug-ins beantwortet die Anfrageart schon (§6.7). |
| `lengthAllowed` | Das Markdown ist nicht länger als `markdownMaxLength` (§9.1). |
| `directoryUnambiguous` | Das Verzeichnis nennt keine zwei verschiedenen Personen mit demselben Namen (§5.3). |
| `sequenceNewer` | Es gibt noch keinen Entwurf, oder die Folgenummer ist größer als die gespeicherte. |
| `draftsWithinLimit` | Den Entwurf gibt es schon, oder der Aufrufer hat weniger als 20 Entwürfe für noch nicht gespeicherte Datensätze. |
| `draftExists` | Der Aufrufer hat für das Feld einen Entwurf, der nicht abgelaufen ist. Bei `draft.bind`: unter der genannten `draftId`. |
| `hashMatches` | Bedingung 1 der Übernahmeregel (§6.6): Der Hash des Entwurfs ist der Hash des Klartexts in der Host-Spalte. |
| `adoptionRight` | Bedingung 2 der Übernahmeregel: Der Bearbeiter erfüllt eine der Möglichkeiten (a), (b) oder (c). |
| `versionCurrent` | Bedingung 3 der Übernahmeregel: Der Feldzustand passt nicht zum Klartext, oder er hat die Version, auf der der Entwurf beruht. |
| `settingsValid` | Die Einstellungen entsprechen §9.2. |
| `mentionsEnabled` | Erwähnungen sind für die Host-Spalte eingeschaltet. |
| `recipientValid` | Den Empfänger gibt es, er ist aktiv, für den Aufrufer lesbar und nicht der Aufrufer selbst. |
| `initiatorWithinLimit` | Der Aufrufer hat in der letzten Stunde weniger Erwähnungen ausgelöst als erlaubt. |
| `cooldownOver` | Die Sperrfrist für diese Person an diesem Datensatz ist vorbei. |
| `recipientsWithinLimit` | Das Feld hat weniger offene Erwähnungen als erlaubt. |
| `imagesEnabled` | Bilder sind für die Host-Spalte eingeschaltet. |
| `imageValid` | Der Inhalt ist gültiges Base64 und nicht leer. |
| `imageTypeAllowed` | Die Datei ist ein PNG, JPEG, GIF oder WebP. |
| `imageSizeAllowed` | Die Datei ist nicht größer als erlaubt. |
| `imagesWithinLimit` | Das Feld hat weniger Bilder als erlaubt. |
| `draftImagesWithinLimit` | Der Aufrufer hat weniger als 40 Bilder für noch nicht gespeicherte Datensätze. |
| `imageExists` | Das Feld hat dieses Bild, und es ist nicht abgelaufen. |

### 6.6 Übernahmeregel

**Übernehmen** heißt: Ein Entwurf wird zur gültigen Fassung des Felds. Dafür gibt es genau eine Regel. `draft.commit`, `draft.bind` und die nachgeholte Übernahme (§6.9) wenden sie an und fügen nichts hinzu.

Ein Entwurf wird übernommen, wenn alle drei Bedingungen gelten:

1. **Der Hash passt.** `ayonto_plainhash` des Entwurfs ist der Hash des Klartexts in der Host-Spalte.
2. **Der Bearbeiter darf.** Der Bearbeiter des Entwurfs (`ayonto_actoruserid`) erfüllt eine dieser Möglichkeiten:

<!-- contract:adoption -->
| Möglichkeit | Bausteine | Zeitbezug |
|---|---|---|
| `a` | `S` | keiner |
| `b` | `M` | Entwurf spätestens 120 s nach `modifiedon` gespeichert |
| `c` | `N` und `C` | Entwurf spätestens 120 s nach `createdon` gespeichert |

3. **Die Version stimmt.** Der Feldzustand passt nicht zum Klartext, oder er hat die Version, auf der der Entwurf beruht. Gibt es keinen Feldzustand, stimmt sie immer.

**Lesart:**

- „Gespeichert“ ist `ayonto_savedon` des Entwurfs: die Serverzeit, die das Plug-in beim letzten `draft.save` einträgt. `modifiedon` und `createdon` sind die Serverzeiten des Host-Datensatzes. Zeiten des Controls zählen nicht.
- Die 120 s sind die Grenze `adoptionGraceSeconds` (§9.1). Sie decken den Fall, dass das letzte `draft.save` kurz nach dem Speichern des Formulars ankommt.
- (b) und (c) haben einen Zeitbezug, weil `modifiedby` und `createdby` sonst für immer gälten.
- `S` wird für den Bearbeiter geprüft, im Moment der Übernahme.
- Bedingung 3 trifft zwei Bearbeiter, die denselben Klartext gleichzeitig formatieren: Der spätere verliert und erfährt es. Wurde die Spalte dagegen neu gespeichert, passt der alte Feldzustand nicht mehr, und allein der Hash entscheidet.

**Was die Übernahme tut:**

- Sie ersetzt den Feldzustand: Markdown, Hash, Verzeichnis, Regelversion und Bearbeiter aus dem Entwurf, Version + 1 (die erste Fassung hat 1), `ayonto_savedon` = jetzt, `ayonto_stalesince` leer.
- Sie löscht den Entwurf.
- Ab M2 schließt sie Episoden, ab M3 ordnet sie Bilder zu (§8). In M1 fasst sie beides nicht an.

**Beispiele:**

| Fall | Ausgang |
|---|---|
| Jemand mit Schreibrecht setzt ein Wort fett. Der Klartext ändert sich nicht, das Formular speichert nichts. | Übernommen nach (a). |
| „Speichern und Schließen“: Das Formular speichert den neuen Text, das Control kommt nicht mehr zu `draft.commit`. Später öffnet jemand den Datensatz. | Nachgeholt nach (a) oder (b): Der Speichernde ist `modifiedby`, und sein Entwurf entstand vor dem Speichern. |
| Wie zuvor, aber inzwischen hat jemand anderes eine andere Spalte gespeichert, und der Bearbeiter darf den Datensatz nicht mehr ändern. | Keine Fassung. (a) scheitert an `S`, (b) an `M`. Das Feld zeigt Klartext, bis jemand mit Schreibrecht es bearbeitet. |
| Neuer Datensatz. Der Anleger darf anlegen, aber nicht ändern. Nach dem ersten Speichern folgt `draft.bind`. | Gebunden und übernommen nach (c). |
| Altdatensatz ohne Fassung. Der Anleger von damals darf nur noch lesen. Er speichert unter einer `draftId` einen Entwurf mit dem Hash des heutigen Klartexts und sendet `draft.bind` oder `field.read`. | Keine Fassung. (a) scheitert an `S`, (b) an `M` oder an der Frist, (c) an der Frist: Der Entwurf entstand lange nach `createdon`. `draft.bind` antwortet `BIND_DENIED`, `field.read` übernimmt nichts. |
| Zwei Bearbeiter öffnen Fassung 5 und formatieren verschiedene Wörter. A übernimmt zuerst, es entsteht Fassung 6. | B erhält `VERSION_CONFLICT`. Sein Control liest neu und überträgt seine Änderung auf Fassung 6. |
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
| `mention.list` | 141440007 | Erwähnungen des Felds lesen | beim Abruf | M2 |
| `image.upload` | 141440008 | Bild hochladen | gespeichert | M3 |
| `image.read` | 141440009 | Bild lesen | beim Abruf | M3 |
| `settings.save` | 141440010 | Einstellungen speichern (Verwaltung) | gespeichert | M1 |
| `cleanup.run` | 141440011 | Aufräumen | gespeichert | M1 |

- **Ergebnis** `gespeichert`: schreibende Anfrage. `beim Abruf`: lesende Anfrage (§6.1).
- **Ab** nennt die Ausbaustufe, ab der das Plug-in die Anfrageart beantwortet. Bis dahin lehnt es sie mit `NOT_AVAILABLE` ab. Der Wächter kennt alle Anfragearten von Anfang an; ihre Eingabespalten sind erlaubt.
- Was geprüft wird, steht je Anfrageart in §6.8, in der Reihenfolge der Prüfung.

### 6.8 Die Anfragearten im Einzelnen

- Richtung „Eingabe“ ist eine Spalte, die das Control setzt. „Ausgabespalte“ ist eine Spalte, die der Ergebnis-Schritt in die Antwort setzt. „Ergebnis“ ist ein Feld im JSON-Objekt in `ayonto_result`.
- Die Ablehnungen einer Anfrageart stehen in der Reihenfolge ihrer Prüfung.
- Lesende Anfragen prüfen beim Anlegen und beim Abruf dieselbe Reihenfolge.

#### 6.8.1 `settings.read` – Einstellungen lesen

Das Control fragt beim Laden, ob und wie die Spalte das Tool nutzt.

<!-- contract:request settings.read -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Ergebnis | `enabled` | – | Ob die Spalte das Tool nutzt: `E` und `U` sind erfüllt. |
| Ergebnis | `version` | – | Zähler der Einstellungszeile. Ohne Zeile `0`. |
| Ergebnis | `mentions` | – | `enabled`, `graceSeconds`, `maxRecipientsPerField`. |
| Ergebnis | `images` | – | `enabled`, `maxBytes`, `maxPerField`, `allowedHosts`. |
| Ergebnis | `templates` | – | Vorlagen mit `id`, `name`, `markdown`. |
| Ergebnis | `limits` | – | `markdownMaxLength`, `directoryMaxEntries`, `imageMaxBytes` aus §9.1. |
| Ergebnis | `cleanup` | – | `lastRunOn` (Beginn des letzten Aufräumlaufs oder `null`) und `due` (§8). |
| Ergebnis | `admin` | – | Ob der Abrufende das Verwaltungsrecht (`V`) hat. |
| Ergebnis | `settings` | – | Die vollständigen Einstellungen (§9.2). Nur wenn `admin` wahr ist. |

<!-- contract:order settings.read -->
**Prüfreihenfolge.** Es wird nichts geprüft.

<!-- contract:rejections settings.read -->
Ablehnungen: keine.

**Beim Anlegen:**
- Prüft nichts und schreibt nur die Anfragezeile. Es wird kein Datensatz genannt, also braucht es kein Recht an einem Host-Datensatz.

**Beim Abruf:**
- Liest Einstellungszeile und Aufräumstand und berechnet das Ergebnis für den Abrufenden.
- Benachrichtigungstexte, App-Id und Missbrauchsgrenzen gehen nur an die Verwaltung.

#### 6.8.2 `field.read` – Feld lesen

Das Control holt die formatierte Fassung zum Klartext, den es in der gebundenen Spalte sieht.

<!-- contract:request field.read -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | ja | Host-Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Ausgabespalte | `ayonto_markdown` | – | Markdown der gültigen Fassung. Leer, wenn `state` weder `current` noch `stale` ist und wenn `withheld` wahr ist. |
| Ergebnis | `state` | – | `current`: Der Klartext, den der Abrufende sieht, passt zur gültigen Fassung. `stale`: Es gibt eine Fassung, aber der Klartext wurde seither außerhalb geändert. `none`: Es gibt keine Fassung. `oversize`: Der Klartext ist länger als `markdownMaxLength`, dazu liefert das Plug-in kein Markdown. Einen Wert, den es nicht kennt, behandelt das Control wie `none`. |
| Ergebnis | `version` | – | Nummer des Feldzustands. Ohne Feldzustand `0`. Auf ihr beruht der nächste Entwurf. |
| Ergebnis | `rulesVersion` | – | Regelversion des Klartext-Kerns, mit der die Fassung geschrieben wurde. Ohne Feldzustand `0`. |
| Ergebnis | `storedHash` | – | Hash des Klartexts, den der Abrufende jetzt in der Host-Spalte sieht. |
| Ergebnis | `actorUserId` | – | Wer die Fassung geschrieben hat. |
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

<!-- contract:rejections field.read -->
Ablehnungen: `COLUMN_NOT_ENABLED`, `COLUMN_NOT_SUPPORTED`, `HOST_NOT_READABLE`.

**Beim Anlegen:**
- Holt eine ausstehende Übernahme nach (§6.9).
- Führt Buch über veraltete Fassungen: Passt der Feldzustand nicht zum Klartext, trägt das Plug-in den Zeitpunkt in `ayonto_stalesince` ein, wenn dort noch keiner steht. Passt er wieder, leert es die Spalte.
- Speichert kein Ergebnis.

**Beim Abruf:**
- Prüft den Abrufenden in derselben Reihenfolge neu und liest den Klartext mit seiner Identität.
- Liefert das Markdown bei `current`. Bei `stale` liefert es Markdown und Verzeichnis nur, wenn der Abrufende auch `S` erfüllt. Das alte Markdown kann Text enthalten, der inzwischen aus dem Feld entfernt wurde; wer nur lesen darf, hat darauf kein Recht.
- Schreibt nichts.

**Für das Control:**
- Wer bei `stale` das Markdown erhält, überträgt die Änderungen von außen per Textvergleich hinein (Konzept §2) und legt das Ergebnis mit `draft.save` und `draft.commit` ab. Danach sehen wieder alle die formatierte Fassung.
- Das Control zeigt das Markdown erst formatiert an, wenn der daraus erzeugte Klartext zum Wert der gebundenen Spalte passt (§11).

#### 6.8.3 `draft.save` – Entwurf speichern

Das Control legt das Markdown ab: 300 ms nach der letzten Änderung und beim Verlassen des Felds.

<!-- contract:request draft.save -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | eines von beiden | Gespeicherter Datensatz. |
| Eingabe | `ayonto_draftid` | eines von beiden | Neuer, noch nicht gespeicherter Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Eingabe | `ayonto_plainhash` | ja | Hash des Klartexts, den das Control aus diesem Markdown erzeugt und an die Spalte gegeben hat. |
| Eingabe | `ayonto_sequence` | ja | Folgenummer dieses Speicherns. Das Control zählt je Entwurf aufwärts, beginnend mit `draftSequence` + 1 aus `field.read`, bei neuen Datensätzen mit 1. |
| Eingabe | `ayonto_rulesversion` | ja | Regelversion des Klartext-Kerns, mit der das Control das Markdown geschrieben hat. |
| Eingabe | `ayonto_version` | nein | Version des Feldzustands, auf der der Entwurf beruht (`version` aus `field.read`). Fehlt sie, beruht er auf keiner. |
| Eingabe | `ayonto_markdown` | nein | Das Markdown. Fehlt es, gilt leerer Text. |
| Eingabe | `ayonto_data` | nein | `{"directory": […]}` (§5.3). Fehlt es, ist das Verzeichnis leer. |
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

<!-- contract:rejections draft.save -->
Ablehnungen: `COLUMN_NOT_ENABLED`, `COLUMN_NOT_SUPPORTED`, `HOST_NOT_READABLE`, `HOST_NOT_WRITABLE`, `HOST_CREATE_DENIED`, `MARKDOWN_TOO_LONG`, `NAME_CONFLICT`, `DRAFT_OUTDATED`, `LIMIT_DRAFTS`.

**Beim Anlegen:**
- Legt den Entwurf des Aufrufers an oder ersetzt ihn vollständig. Es gibt einen Entwurf je Datensatz, Spalte und Bearbeiter.
- Ein toter Entwurf unter demselben Schlüssel gilt als nicht vorhanden und wird überschrieben.
- Trägt die Serverzeit in `ayonto_savedon` ein und setzt den Ablauf auf jetzt + 24 h.
- Bei `DRAFT_OUTDATED` bleibt der gespeicherte Entwurf, wie er ist. `ayonto_result` nennt dann die gespeicherte Folgenummer: `{"sequence": 7}`.
- Entwürfe anderer Bearbeiter bleiben unberührt.

**Für das Control:**
- Erhält das Control `DRAFT_OUTDATED` für seinen jüngsten Stand, hat eine andere Sitzung desselben Benutzers gespeichert. Es sendet seinen Stand einmal erneut, mit der gemeldeten Folgenummer + 1.

#### 6.8.4 `draft.commit` – Übernehmen

Der Entwurf des Aufrufers wird zur gültigen Fassung. Das Control ruft es auf, sobald es das erfolgreiche Speichern sieht, und bei reinen Formatierungsänderungen sofort.

<!-- contract:request draft.commit -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | ja | Host-Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Eingabe | `ayonto_version` | nein | Version, auf der der Entwurf beruht: dieselbe Zahl wie beim letzten `draft.save`. Weicht sie von der des Entwurfs ab, gilt `VERSION_CONFLICT`. |
| Ergebnis | `version` | – | Nummer der neuen Fassung. |

**Prüfreihenfolge.** Der erste nicht erfüllte Schritt bestimmt den Code.

<!-- contract:order draft.commit -->
| Nr. | Gilt | Prüfung | Ablehnung |
|---|---|---|---|
| 1 | immer | `E` Spalte eingebunden | `COLUMN_NOT_ENABLED` |
| 2 | immer | `U` Spalte unterstützt | `COLUMN_NOT_SUPPORTED` |
| 3 | immer | `L` Datensatz lesen | `HOST_NOT_READABLE` |
| 4 | immer | `draftExists` | `DRAFT_NOT_FOUND` |
| 5 | immer | `hashMatches` | `HASH_MISMATCH` |
| 6 | immer | `adoptionRight` | `COMMIT_DENIED` |
| 7 | immer | `versionCurrent` | `VERSION_CONFLICT` |

<!-- contract:rejections draft.commit -->
Ablehnungen: `COLUMN_NOT_ENABLED`, `COLUMN_NOT_SUPPORTED`, `HOST_NOT_READABLE`, `DRAFT_NOT_FOUND`, `HASH_MISMATCH`, `COMMIT_DENIED`, `VERSION_CONFLICT`.

**Beim Anlegen:**
- Wendet die Übernahmeregel (§6.6) auf den Entwurf des Aufrufers an. Die Schritte 5 bis 7 sind ihre drei Bedingungen.
- Übernimmt: neuer Feldzustand mit Version + 1, der Entwurf wird gelöscht.

**Für das Control:**
- Nach `DRAFT_NOT_FOUND`, `HASH_MISMATCH` und `VERSION_CONFLICT` liest das Control mit `field.read` neu. `DRAFT_NOT_FOUND` heißt oft nur: Ein Lesen hat den Entwurf schon übernommen (§6.9).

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

**Beim Anlegen:**
- Schritt 5 ist Bedingung 2 der Übernahmeregel (§6.6), geprüft für den Aufrufer und seinen Entwurf mit dieser `draftId`.
- Der Entwurf wird zum Entwurf des Datensatzes: `ayonto_recordid` statt `ayonto_draftid`, neuer Schlüssel. Ein dort vorhandener Entwurf des Aufrufers wird ersetzt.
- Gelten auch die Bedingungen 1 und 3 der Regel, wird er sofort übernommen (`committed` = `true`). Sonst bleibt er als Entwurf des Datensatzes liegen und läuft ab, wenn ihn keine spätere Übernahme trifft.
- Ab M3 gehören auch die Bilder des Aufrufers mit dieser `draftId` zum Datensatz, soweit `images.maxPerField` es zulässt. Die übrigen bleiben zurück und laufen ab.

#### 6.8.6 `mention.register` – Erwähnung anmelden

Nach der Karenzzeit meldet das Control eine Erwähnung an. Ablauf und Regeln stehen in §10.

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
| Ergebnis | `outcome` | – | `created`: Die Erwähnung wurde angelegt und wird zugestellt. `duplicate`: Für die offene Episode gibt es sie schon, es wird nichts erneut zugestellt. |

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
| 8 | immer | `initiatorWithinLimit` | `LIMIT_INITIATOR_HOUR` |
| 9 | immer | `cooldownOver` | `LIMIT_COOLDOWN` |
| 10 | immer | `recipientsWithinLimit` | `LIMIT_RECIPIENTS_FIELD` |

<!-- contract:rejections mention.register -->
Ablehnungen: `NOT_AVAILABLE`, `COLUMN_NOT_ENABLED`, `COLUMN_NOT_SUPPORTED`, `HOST_NOT_READABLE`, `HOST_NOT_WRITABLE`, `MENTIONS_DISABLED`, `RECIPIENT_INVALID`, `LIMIT_INITIATOR_HOUR`, `LIMIT_COOLDOWN`, `LIMIT_RECIPIENTS_FIELD`.

**Beim Anlegen:**
- Legt eine Erwähnungszeile an. Die Zustellung folgt asynchron.
- Verlangt einen gespeicherten Datensatz, aber keine gespeicherte Fassung des Texts: Auch ein später verworfenes Formular kann benachrichtigen (Konzept §6).

#### 6.8.7 `mention.list` – Erwähnungen des Felds lesen

Das Control erfährt, welche Erwähnungen des Felds schon angemeldet sind, und meldet sie nach dem Neuladen nicht erneut an.

**Ab M2.** Bis dahin antwortet das Plug-in mit `NOT_AVAILABLE`; alles Weitere gilt ab dann.

<!-- contract:request mention.list -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_recordid` | ja | Host-Datensatz. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Ergebnis | `mentions` | – | Offene Episoden des Felds mit `recipientUserId`, `eventId`, `episode`, `actorUserId`, `createdOn`, `inApp`, `email`, `teams`, `share`. |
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

**Beim Anlegen:**
- Schreibt nur die Anfragezeile.

**Beim Abruf:**
- Prüft den Abrufenden neu und liest die offenen Episoden des Felds.

#### 6.8.8 `image.upload` – Bild hochladen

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
| Ergebnis | `imageId` | – | SHA-256 der Datei. |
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

<!-- contract:rejections image.upload -->
Ablehnungen: `NOT_AVAILABLE`, `COLUMN_NOT_ENABLED`, `COLUMN_NOT_SUPPORTED`, `HOST_NOT_READABLE`, `HOST_NOT_WRITABLE`, `HOST_CREATE_DENIED`, `IMAGES_DISABLED`, `IMAGE_INVALID`, `IMAGE_TYPE_NOT_ALLOWED`, `IMAGE_TOO_LARGE`, `LIMIT_IMAGES`, `LIMIT_DRAFT_IMAGES`.

**Beim Anlegen:**
- Legt eine Bildzeile mit Ablauf in 24 h an. Der Ablauf entfällt, sobald eine gültige Fassung auf das Bild verweist (§8).
- Mit `ayonto_recordid` zählt `LIMIT_IMAGES` die Bilder des Felds. Mit `ayonto_draftid` zählt es die Bilder dieser `draftId` und Spalte, und `LIMIT_DRAFT_IMAGES` begrenzt zusätzlich alle Bilder des Aufrufers für noch nicht gespeicherte Datensätze.
- SVG und alle anderen Formate sind ausgeschlossen.

#### 6.8.9 `image.read` – Bild lesen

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

**Beim Anlegen:**
- Schreibt nur die Anfragezeile.

**Beim Abruf:**
- Prüft den Abrufenden neu und liefert das Bild. Bilder eines Datensatzes liest, wer den Datensatz lesen darf. Bilder unter einer `draftId` liest nur, wer sie hochgeladen hat.
- Vorhandene Bilder bleiben lesbar, auch wenn Bilder für die Spalte inzwischen ausgeschaltet sind.

#### 6.8.10 `settings.save` – Einstellungen speichern

Die Verwaltungsseite bindet eine Spalte ein oder ändert ihre Einstellungen.

<!-- contract:request settings.save -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Eingabe | `ayonto_recordtable` | ja | Host-Tabelle. |
| Eingabe | `ayonto_sourcefield` | ja | Host-Spalte. |
| Eingabe | `ayonto_data` | ja | Die vollständigen Einstellungen (§9.2), kein Teilupdate. Fehlende Werte erhalten die Vorgabe. |
| Ergebnis | `version` | – | Neuer Zähler der Einstellungszeile. |

**Prüfreihenfolge.** Der erste nicht erfüllte Schritt bestimmt den Code.

<!-- contract:order settings.save -->
| Nr. | Gilt | Prüfung | Ablehnung |
|---|---|---|---|
| 1 | immer | `V` Verwaltung | `ADMIN_REQUIRED` |
| 2 | immer | `U` Spalte unterstützt | `COLUMN_NOT_SUPPORTED` |
| 3 | immer | `settingsValid` | `SETTINGS_INVALID` |

<!-- contract:rejections settings.save -->
Ablehnungen: `ADMIN_REQUIRED`, `COLUMN_NOT_SUPPORTED`, `SETTINGS_INVALID`.

**Beim Anlegen:**
- Prüft die Host-Spalte (`U`). Spalten mit Spaltensicherheit lassen sich nicht einbinden.
- Legt die Einstellungszeile an oder ersetzt ihren Inhalt und trägt den Aufrufer in `ayonto_actoruserid` ein. `enabled: false` schaltet die Spalte ab, ohne Daten zu löschen.
- An der Host-Tabelle wird nichts registriert.
- Die gespeicherten Einstellungen liest die Verwaltung mit `settings.read`.

#### 6.8.11 `cleanup.run` – Aufräumen

Entfernt einen Teil der Zeilen, die nach diesem Vertrag tot sind. Das Control sendet es im Hintergrund, wenn `settings.read` einen fälligen Lauf meldet. Ablauf und Grenzen stehen in §8.

<!-- contract:request cleanup.run -->
| Richtung | Feld | Pflicht | Bedeutung |
|---|---|---|---|
| Ergebnis | `state` | – | `running`: Der Lauf ist nicht fertig, ein weiterer Aufruf setzt ihn fort. `finished`: Dieser Aufruf hat den Lauf beendet. `skipped`: Es war kein Lauf fällig. |
| Ergebnis | `deleted` | – | Zahl der in diesem Aufruf gelöschten Zeilen. |
| Ergebnis | `emptied` | – | Zahl der in diesem Aufruf geleerten veralteten Fassungen. |

<!-- contract:order cleanup.run -->
**Prüfreihenfolge.** Es wird nichts geprüft.

<!-- contract:rejections cleanup.run -->
Ablehnungen: keine.

**Beim Anlegen:**
- Braucht kein Recht an einem Host-Datensatz und keine Einstellungszeile: Gelöscht wird nur, was tot ist. Jeder Rolleninhaber darf es senden.
- Scheitert der Aufruf, ist nichts geschehen. Das Control wiederholt ihn nicht.

### 6.9 Nachgeholte Übernahme

`field.read` holt beim Anlegen nach, was das Control des Speichernden nicht mehr geschafft hat, etwa nach „Speichern und Schließen“. Es wendet dafür nur die Übernahmeregel (§6.6) an:

1. Passt der Feldzustand zum Klartext, ist nichts zu tun.
2. Ist der Klartext leer und der Feldzustand nicht, ersetzt das Plug-in ihn durch die leere Fassung: kein Markdown, leeres Verzeichnis, Version + 1. Was aus dem Feld gelöscht wurde, bleibt so nicht als Kopie liegen.
3. Sonst sucht das Plug-in die nicht abgelaufenen Entwürfe zu diesem Datensatz und dieser Spalte, deren Hash passt. Von denen, die die Übernahmeregel erfüllen, übernimmt es den zuletzt gespeicherten.
4. Gibt es dann weder Feldzustand noch Treffer, sucht es Entwürfe mit `draftId` für diese Tabelle und Spalte, deren Hash passt und deren Bearbeiter Möglichkeit (c) erfüllt. Bei **genau einem** bindet es ihn an den Datensatz und übernimmt ihn. Bei mehreren oder bei leerem Klartext geschieht nichts.

- **Wessen Rechte:** `S`, `M` und `C` gelten für den Bearbeiter des Entwurfs, nicht für den Lesenden. Der Lesende braucht nur `L`. Er löst die Übernahme aus, entscheidet sie aber nicht.
- **`S` für einen anderen:** Das Plug-in fragt den Zugriff des Bearbeiters als SYSTEM ab. Vorher stellt eine Abfrage als SYSTEM fest, dass es den Benutzer gibt und er aktiv ist. Sonst gilt `S` als nicht erfüllt.
- **Vor jeder Änderung** fragt das Plug-in `U` ohne Zwischenspeicher neu (§6.5). Eine Entscheidung, die eine Dienstzeile ändert, stützt sich nie auf einen eingeschränkten Blick.

### 6.10 Gleichzeitige Anfragen

- **Je Feld nacheinander.** Das Control sendet zu einem Feld die nächste Anfrage erst, wenn die vorige beantwortet oder gescheitert ist.
- **Folgenummer** (`ayonto_sequence`): schützt vor einer verspäteten älteren Anfrage und vor zwei Sitzungen desselben Benutzers. `draft.save` mit einer Nummer, die nicht größer ist als die gespeicherte, ändert nichts (`DRAFT_OUTDATED`).
- **Version** (`ayonto_version`): schützt vor zwei Bearbeitern, die denselben Klartext verschieden formatieren (`VERSION_CONFLICT`, §6.6).
- **Dienstzeilen** ändert das Plug-in nur, wenn sie seit seinem Lesen unverändert sind (Versionsprüfung der Zeile). Kommt eine zweite Anfrage dazwischen, scheitert die spätere mit `INTERNAL`: Alles ist zurückgerollt, das Control wiederholt einmal und trifft dann den neuen Stand.
- Dasselbe gilt, wenn zwei Anfragen dieselbe Dienstzeile anlegen wollen. Der Alternativschlüssel lässt nur eine zu.
- Das trifft auch Leseanfragen: `field.read` kann eine Übernahme nachholen, während der Bearbeiter `draft.commit` sendet. Eine der beiden wiederholt.
- **Mehrere Zeilen in einem Aufruf** (`$batch`, CreateMultiple, Upsert) laufen je Zeile durch dieselben Schritte (Prüfliste).

### 6.11 Status einer Anfrage

- **leer:** nicht bearbeitet. Das Plug-in ist nicht aktiv.
- **`done`:** erledigt. Bei lesenden Anfragen entsteht das Ergebnis beim Abruf.
- **`rejected`:** abgelehnt, mit Code. Bei lesenden Anfragen kann auch erst der Abruf ablehnen.

Einen Status „Fehler“ gibt es nicht. Ein unerwarteter Fehler ist eine Ausnahme, und es entsteht keine Zeile.

### 6.12 Fehlercodes

Es gibt zwei Wege:

- **Ablehnung:** ein erwartbarer Fall. Die Zeile entsteht mit `ayonto_requeststatus` = `rejected` und dem Code in `ayonto_errorcode`. Außer der Anfragezeile wurde nichts geschrieben.
- **Ausnahme:** ein Verstoß gegen das Protokoll oder ein unerwarteter Fehler. Der Aufruf schlägt fehl, es entsteht keine Zeile. Die Meldung beginnt mit `AYONTO_TEXT|<CODE>|`, danach folgt ein Hinweis ohne Inhalte des Host-Datensatzes.

Einen Code, den es nicht kennt, behandelt das Control wie jede andere Ablehnung: Die Anfrage hat nichts bewirkt. Neue Codes sind deshalb keine neue Fassung des Vertrags (§1 Nr. 7).

**Ausnahmen:**

<!-- contract:errors guard -->
| Code | Bedeutung |
|---|---|
| `KEY_INDEX_INACTIVE` | Der Index des Alternativschlüssels ist nicht aktiv. Bis er es ist, wird nichts angenommen (§6.4). |
| `PROTOCOL_CALLER` | `UserId` und `InitiatingUserId` weichen ab: Die Zeile wird im Namen eines anderen angelegt. |
| `PROTOCOL_VERSION` | `ayonto_schemaversion` wird nicht unterstützt. |
| `PROTOCOL_KIND` | Ein Client will eine Zeile anlegen, die keine Anfrage ist, oder die Anfrageart ist unbekannt. |
| `PROTOCOL_FIELDS` | Eine Pflichtspalte fehlt, ein Attribut außerhalb der Positivliste ist gesetzt oder ein Wert hat die falsche Form (§6.3). |
| `PROTOCOL_OWNER` | Die Anfragezeile soll einem anderen als dem Aufrufer gehören. |
| `PROTOCOL_WRITE` | Ein Client will eine Zeile ändern. |
| `PROTOCOL_DELETE` | Ein Client will eine Zeile löschen, die weder seine eigene Anfrage noch tot ist. |
| `PROTOCOL_RESTORE` | Jemand will eine gelöschte Zeile wiederherstellen. |
| `LIMIT_REQUESTS` | Der Aufrufer hat zu viele nicht abgelaufene Anfragezeilen (§9.1). |
| `INTERNAL` | Unerwarteter Fehler. Alles, was die Anfrage getan hat, ist zurückgerollt. Das Control wiederholt einmal (§6.1). |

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
| `MARKDOWN_TOO_LONG` | Das Markdown ist länger als `markdownMaxLength`. |
| `NAME_CONFLICT` | Das Verzeichnis nennt zwei verschiedene Personen mit demselben Namen. |
| `DRAFT_OUTDATED` | Ein Speichern mit derselben oder einer höheren Folgenummer ist schon abgelegt. Die Anfrage hat nichts geändert. |
| `LIMIT_DRAFTS` | Der Aufrufer hat zu viele Entwürfe für noch nicht gespeicherte Datensätze (§9.1). |
| `DRAFT_NOT_FOUND` | Der Aufrufer hat für dieses Feld keinen Entwurf. |
| `HASH_MISMATCH` | Der gespeicherte Klartext gehört nicht zum Entwurf. |
| `COMMIT_DENIED` | Der Aufrufer erfüllt keine Möglichkeit der Übernahmeregel (§6.6). |
| `VERSION_CONFLICT` | Jemand anderes hat denselben Text inzwischen anders formatiert: Der Feldzustand passt zum Klartext, hat aber eine andere Version als die, auf der der Entwurf beruht. |
| `BIND_DENIED` | Der Aufrufer erfüllt keine Möglichkeit der Übernahmeregel (§6.6). |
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

**So bleiben fremde Inhalte unsichtbar:**

1. Lesen gilt nur auf Benutzerebene, also für eigene Zeilen.
2. Eigene Zeilen sind ausschließlich Anfragen. Der Wächter lässt Clients nichts anderes anlegen.
3. Dienstzeilen gehören SYSTEM. Keine Rolle der Lösung gibt Zugriff darauf.
4. Ohne Share und Assign kann kein Rolleninhaber eine Zeile weitergeben.
5. Die Tabelle hat keine Teams als Eigentümer. Über Teammitgliedschaft wird nichts sichtbar.
6. **Anfragezeilen enthalten keinen Inhalt.** Eine Anfragezeile verrät, wer wann zu welcher Tabelle, welchem Datensatz und welcher Spalte gefragt hat, dazu Versionsnummern und Zähler. Markdown, Verzeichnis, Erwähnungsliste, Bild und Einstellungen stehen nie darin. Leseergebnisse entstehen erst beim Abruf, und nur für den, der die Zeile angelegt hat (§6.1).
7. Überwachung ist aus. Inhalte tauchen nicht im Audit-Protokoll auf.
8. Der Primärname ist der Schlüssel. Ansichten und Suche zeigen keinen Inhalt.

**Wer Anfragezeilen anderer sieht:** Wo Hierarchiesicherheit eingeschaltet ist, sehen Vorgesetzte die Anfragezeilen ihrer Mitarbeiter, also die Angaben aus Nr. 6, aber keinen Inhalt. Dasselbe gilt für den Empfänger, wenn ein Administrator eine Anfragezeile zuweist oder freigibt. Die Anleitung empfiehlt, `ayonto_text` von der Hierarchiesicherheit auszunehmen. Eine Sicherheitsvoraussetzung ist das nicht (§13, F11).

**Wer alles sieht:** Systemadministratoren und jede fremde Rolle mit organisationsweitem Leserecht auf `ayonto_text` lesen alle Zeilen, auch Dienstzeilen mit Markdown. Das lässt sich in Dataverse nicht verhindern und steht in der Anleitung.

**Papierkorb:** Ist der Papierkorb der Umgebung eingeschaltet, liegen gelöschte Zeilen dort bis zu 30 Tage. Je Tabelle lässt er sich nicht abschalten. Wiederherstellen lehnt die Sperre ab (§6.4). Auch das steht in der Anleitung.

**Die Rollen brauchen den Wächter.** Beide Rollen geben Create, weil das Control seine Anfragen als Zeilen anlegt. Dass ein Rolleninhaber nichts anderes als eine Anfrage anlegen kann, leistet allein der Wächter. Ohne das Plug-in könnte er beliebige Zeilen schreiben, auch unter dem Schlüssel einer Einstellung oder eines Feldzustands. Dagegen gelten zwei Regeln:

- **Rollen nie ohne Wächter ausliefern.** Der Paketprüfer (`.github/scripts/check-release-package.py`) lehnt ein Release ab, das die Rollen enthält, aber den Wächter nicht. Probe-Pakete für eine Entwicklungsumgebung bleiben möglich und tragen eine Warnung.
- **Das Plug-in traut dem Eigentümer, nicht dem Schlüssel.** Eine Zeile gilt nur dann als Dienstzeile, wenn sie SYSTEM gehört. Eine Zeile mit anderem Eigentümer unter einem Dienstschlüssel behandelt das Plug-in als nicht vorhanden. Schreibt es unter diesem Schlüssel, übernimmt es die Zeile: Eigentümer SYSTEM, alle Spalten ersetzt. Eine vorab untergeschobene Zeile kann so weder gelesen werden noch einen Schlüssel blockieren. Das Aufräumen löscht solche Zeilen (§8).

## 8. Lebenszyklus und Aufräumen

| Zeilenart | entsteht durch | ändert sich durch | endet |
|---|---|---|---|
| Einstellung | `settings.save` | `settings.save` | mit der Lösung. `enabled: false` schaltet nur ab. |
| Feldzustand | die erste Übernahme | jede Übernahme (Version + 1); das Aufräumen leert veraltete Fassungen | durch das Aufräumen nach dem Löschen des Host-Datensatzes (M3), sonst mit der Lösung |
| Entwurf | `draft.save` | jedes `draft.save` desselben Bearbeiters, `draft.bind` | bei der Übernahme. Sonst ist er 24 h nach dem letzten Speichern tot. |
| Erwähnung | `mention.register` | Zustellung, Ende der Episode, Rücknahme der Freigabe | Ende der Episode + Aufbewahrungsfrist. Nie, solange eine Freigabe vergeben ist. |
| Bild | `image.upload` | `draft.bind`, jede Übernahme | 24 h, nachdem keine gültige Fassung mehr darauf verweist |
| Anfrage | das Control | nichts | Das Control löscht sie sofort. Sonst ist sie nach 10 Minuten tot. |
| Aufräumstand | das erste `cleanup.run` | jedes `cleanup.run` | mit der Lösung |

**Tot ist nicht gelöscht.**

- Eine Zeile, deren Ablauf (`ayonto_expireson`) erreicht ist, ist tot. Keine Anfrage liefert oder verwendet sie.
- Fachliche Anfragen löschen nichts nebenbei. Sie übergehen tote Zeilen. Schreiben sie unter demselben Schlüssel neu, überschreiben sie die tote Zeile.
- Gelöscht wird eine tote Zeile erst vom Aufräumen. Das Aufräumen läuft nur, wenn ein Control es anstößt.
- Wo niemand mehr ein Formular mit dem Control öffnet, räumt niemand auf. Tote Zeilen bleiben dann liegen, bis ein Administrator sie löscht oder die Lösung deinstalliert wird.
- Es gibt ein einziges Kriterium für alle Zeilenarten: `ayonto_expireson` liegt in der Vergangenheit. Ein Administrator kann damit gefahrlos einen eigenen Löschauftrag betreiben; der Löschschutz lässt genau diese Zeilen zu (§6.4). Teil der Lösung ist ein solcher Auftrag nicht (§13, F10).

**Wer löscht was:**

1. **Das Control** löscht seine Anfragezeile, sobald es das Ergebnis gelesen hat. Die Ids seiner noch nicht gelöschten Anfragezeilen merkt es sich im Sitzungsspeicher des Browsers und löscht sie beim nächsten Start. Was dabei verloren geht, ist nach 10 Minuten tot und fällt dem Aufräumen zu.
2. **Die Übernahme** löscht den übernommenen Entwurf (§6.6). Das ist Teil der Anfrage, kein Aufräumen.
3. **`cleanup.run`** löscht alles Übrige.
4. **Vor der Deinstallation:** Freigaben zurücknehmen (M3).

### 8.1 `cleanup.run`

**Anstoß.** `settings.read` meldet in `cleanup` den Beginn des letzten Laufs (`lastRunOn`) und `due`. `due` ist wahr, wenn ein Lauf offen ist oder der letzte vor mehr als 24 h begann. Dann sendet das Control `cleanup.run`, im Hintergrund und ohne Wirkung auf das Feld. Meldet die Antwort `running`, sendet es weiter, höchstens 5 Aufrufe hintereinander.

**Sperrzeile.** Den Stand führt die Zeile `x|cleanup` (§5.7). Jeder Aufruf beginnt mit einem Schreibzugriff auf diese Zeile. Ein zweiter Aufruf wartet dadurch, bis der erste abgeschlossen ist, und liest dann dessen Stand. Fehlt die Zeile, legt der Aufruf sie an.

**Lauf.** Ein Lauf geht einmal durch alle Abschnitte. Ein Aufruf setzt einen offenen Lauf fort. Ist keiner offen, beginnt er einen neuen, aber nur, wenn der letzte vor mindestens 60 Minuten begann. Sonst antwortet er `skipped` und tut nichts.

**Stückelung.** Ein Aufruf sieht höchstens 5000 Zeilen an und löscht oder leert höchstens 200. Dann speichert er den Stand in der Sperrzeile und antwortet `running`. Ist der letzte Abschnitt durch, antwortet er `finished`.

**Zugriffsweg.** `ayonto_expireson` hat keinen Index. Das Aufräumen geht deshalb über den Index des Alternativschlüssels: je Abschnitt der Schlüsselbereich einer Zeilenart, aufsteigend nach `ayonto_key`, ab dem Merker (`cursor`, der letzte bearbeitete Schlüssel). Gelesen werden nur Schlüssel, Eigentümer und Zeitspalten. Ob eine Zeile tot ist, entscheidet das Plug-in selbst. So bleibt die Arbeit je Aufruf begrenzt, auch wenn die Tabelle groß ist.

**Abschnitte:**

<!-- contract:cleanup phases -->
| Abschnitt | Name | Schlüsselbereich | Aktion | Ab | Was geschieht |
|---|---|---|---|---|---|
| Anfragen | `request` | `r` | löschen | M1 | Gelöscht wird, was tot ist. Tot ist hier auch eine Zeile ohne Ablauf, die älter als 10 Minuten ist: Sie wurde ohne Plug-in angelegt. |
| Entwürfe | `draft` | `d`, `dn` | löschen | M1 | Gelöscht wird, was tot ist, und jede Zeile, die nicht SYSTEM gehört. |
| Veraltete Fassungen | `stale` | `f` | leeren | M1 | Geleert wird eine Fassung mit Markdown, deren `ayonto_stalesince` älter als 7 Tage ist. Gelöscht wird jede Zeile, die nicht SYSTEM gehört. |

- Der Schlüsselbereich ist der Teil des Schlüssels vor dem ersten `|`.
- Ab M3 kommen dazu: Bilder, Erwähnungen, Zeilen zu gelöschten Host-Datensätzen, Einstellungen zu gelöschten Tabellen oder Spalten und Zeilen außerhalb der bekannten Schlüsselbereiche. Bis dahin bleiben sie liegen.

**Leeren einer veralteten Fassung.** Vorher liest das Plug-in den Klartext als SYSTEM; hier handelt es ohne Aufrufer. Passt er wieder zum Feldzustand, nimmt es nur die Markierung zurück. Sonst leert es: kein Markdown, leeres Verzeichnis, Hash des leeren Texts, Version + 1, Bearbeiter SYSTEM, `ayonto_stalesince` leer. Gibt es Tabelle, Spalte oder Datensatz nicht mehr, leert es ebenfalls. Die sieben Tage zählen ab dem ersten Lesen, das die Abweichung bemerkt (§6.8, `field.read`), nicht ab der Änderung von außen.

**Fehler.** Scheitert ein Aufruf, ist alles zurückgerollt, auch der Stand. Der nächste Aufruf macht an derselben Stelle weiter. Das Control wartet nicht auf das Aufräumen, und keine fachliche Anfrage hängt davon ab.

**Missbrauch.** Jeder Rolleninhaber darf `cleanup.run` senden. Die Anfrage löscht nur, was tot ist, und ein Aufruf ohne fälligen Lauf kostet einen Schreib- und einen Lesezugriff auf die Sperrzeile.

### 8.2 Was jede Übernahme zusätzlich tut

- **Erwähnungen (ab M2):** Offene Episoden des Felds, deren Empfänger nicht mehr im Verzeichnis steht, werden geschlossen. `ayonto_episodeopen` wird Nein, Kanäle mit `pending` werden `skipped`, der Ablauf wird auf jetzt + Aufbewahrungsfrist gesetzt. Bei `ayonto_sharestatus` = `granted` bleibt der Ablauf leer, bis die Freigabe zurückgenommen ist.
- **Bilder (ab M3):** Das Plug-in sucht im neuen Markdown nach `ayonto-image:<imageId>`. Bilder des Felds, auf die verwiesen wird, verlieren ihren Ablauf. Alle anderen erhalten einen Ablauf in 24 h, wenn sie noch keinen haben.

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
| `openRequestsPerUser` | 50 | Zeilen | Höchstzahl nicht abgelaufener Anfragezeilen je Benutzer. |
| `unboundDraftsPerUser` | 20 | Zeilen | Höchstzahl der Entwürfe je Benutzer für noch nicht gespeicherte Datensätze. |
| `unboundImagesPerUser` | 40 | Zeilen | Höchstzahl der Bilder je Benutzer für noch nicht gespeicherte Datensätze. |
| `requestTtlMinutes` | 10 | Minuten | Lebensdauer einer Anfragezeile. |
| `draftTtlHours` | 24 | Stunden | Lebensdauer eines Entwurfs nach dem letzten Speichern. |
| `unboundImageTtlHours` | 24 | Stunden | Lebensdauer eines Bilds, auf das keine gültige Fassung verweist. |
| `adoptionGraceSeconds` | 120 | Sekunden | So lange nach dem Speichern des Host-Datensatzes darf ein Entwurf noch gespeichert worden sein, um für den Speichernden zu zählen (§6.6). |
| `staleVersionDays` | 7 | Tage | So lange bleibt eine Fassung liegen, die nicht mehr zum Klartext passt (§8). |
| `metadataCacheMinutes` | 5 | Minuten | So lange merkt sich das Plug-in höchstens Spaltenmetadaten und den Zustand des Schlüsselindex. |
| `cleanupRowsPerCall` | 200 | Zeilen | So viele Zeilen löscht oder leert ein `cleanup.run` höchstens. |
| `cleanupScanRowsPerCall` | 5000 | Zeilen | So viele Zeilen sieht ein `cleanup.run` höchstens an. |
| `cleanupIntervalMinutes` | 60 | Minuten | Frühester Abstand zwischen dem Beginn zweier Aufräumläufe. |
| `cleanupDueHours` | 24 | Stunden | Alter des letzten Aufräumlaufs, ab dem das Control den nächsten anstößt. |
| `cleanupCallsInARow` | 5 | Aufrufe | So viele `cleanup.run` sendet ein Control höchstens hintereinander. |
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

- **Anfragen:** höchstens 50 nicht abgelaufene Anfragezeilen je Benutzer (`LIMIT_REQUESTS`, §6.4).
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
| F4 | Ergänzung | **Zwei Anfragearten über das Konzept hinaus: `settings.save` und `cleanup.run`.** | Ohne Einstellungszeile lehnt das Plug-in alles ab. Das Einbinden muss möglich sein, bevor die Verwaltungsseite (M3) da ist, sonst lässt sich nichts durchgängig testen. Und ohne Job braucht das Aufräumen einen Aufruf, den jedes Control senden kann (F25). |
| F5 | Lücke | **Eine einzige Übernahmeregel (§6.6):** Der Hash passt, und der Bearbeiter darf den Datensatz ändern, hat ihn zuletzt gespeichert oder hat ihn eben angelegt; die beiden letzten nur, wenn der Entwurf spätestens 120 s danach gespeichert wurde. Konzept §2 verlangt immer `modifiedby`. | Fett, kursiv und andere reine Formatierung ändern den Klartext nicht. Das Formular hat dann nichts zu speichern, `modifiedby` wird nie der Formatierende. Ohne Zeitbezug gälten `modifiedby` und `createdby` dagegen für immer: Wer einen Datensatz vor Jahren angelegt hat, könnte ihm heute eine Fassung geben. |
| F6 | Lücke | **Der Hash ist kein Beweis. Das lesende Control prüft Markdown gegen Klartext.** | Das Plug-in hat keinen Markdown-Parser. Ohne diese Prüfung könnte jemand mit Schreibrecht ein Markdown ablegen, das etwas anderes zeigt als der Klartext. |
| F7 | Ergänzung | **Schreibende Anfragen erhalten ihr Ergebnis in PreOperation, mit der Zeile. Leseergebnisse werden nicht gespeichert: Ein Schritt auf Retrieve berechnet sie beim Abruf für den, der die Zeile angelegt hat.** | `createRecord` liefert nur die Id, also braucht es einen zweiten Aufruf. Ein gespeichertes Leseergebnis wäre eine Kopie des Inhalts in einer Zeile, die Vorgesetzte, fremde Rollen und spätere Eigentümer lesen können. Microsoft rät von Schritten auf Retrieve ab, weil sie jeden Abruf verlangsamen. Hier trifft es nur Abrufe einzelner Zeilen von `ayonto_text`, und die macht allein das Control. Ob die Web API berechnete Werte ausliefert, ist nicht dokumentiert (Prüfliste, Ausweichweg in §6.1). |
| F8 | Ergänzung | **Zwei Fehlerwege:** Ablehnung als Status, Verstoß und unerwarteter Fehler als Ausnahme. | Erwartbare Fälle sollen keine Fehlermeldung der Plattform und keinen Eintrag im Plug-in-Protokoll erzeugen. Verstöße sollen gar keine Zeile hinterlassen. |
| F9 | Ergänzung | **Eine Ablaufspalte für alle Zeilenarten.** | Ein Kriterium statt dreier. Das Plug-in kann tote Zeilen übergehen, ohne Fristen zu kennen, und ein Löschauftrag eines Administrators braucht nur diese eine Bedingung. |
| F10 | Widerspruch | **Ein Bulk-Delete-Job ist kein Teil der Lösung.** Konzept §4: „Bulk-Delete-Jobs der Lösung“. | Solche Jobs lassen sich in eine Lösung aufnehmen. Nicht dokumentiert ist aber, was bei der Deinstallation mit ihnen geschieht und wie sie in der Lösungsquelle aussehen, und ein Job startet beim Import sofort. Der Vertrag braucht keinen: `cleanup.run` räumt auf (F25). Ein Administrator kann zusätzlich einen eigenen Auftrag anlegen (§8). |
| F11 | Widerspruch | **Der Ausschluss von der Hierarchiesicherheit ist eine Empfehlung der Anleitung.** Konzept §4 stellt ihn als Eigenschaft der Tabelle dar. | Nach der Dokumentation von Microsoft ist der Ausschluss eine Einstellung der Umgebung, kein Lösungsbestandteil. Eine Sicherheitsvoraussetzung ist er nicht: Anfragezeilen enthalten keinen Inhalt (F7). Ohne Ausschluss sieht ein Vorgesetzter, wer wann zu welchem Datensatz gefragt hat. |
| F12 | Ergänzung | **Bilder liegen als Base64 in einer Textspalte, höchstens 768 KiB je Bild.** Das Markdown verweist mit `ayonto-image:<imageId>`. | Mit `context.webAPI` ist nichts anderes lesbar (§12). |
| F13 | Ergänzung | **`eventId` ist eine UUID Version 5 über Tabelle, Datensatz, Spalte, Empfänger und Episode. Episoden werden an den Erwähnungszeilen gezählt.** | Doppelte Nachrichten verhindert so die Tabelle selbst (Konzept §2). |
| F14 | Ergänzung | **Eine Erwähnung braucht einen gespeicherten Datensatz.** | Ohne Datensatz gibt es kein Ziel für Link und Rechteprüfung. |
| F15 | Ergänzung | **Wird eine Erwähnung vor der Zustellung zurückgenommen, entfällt die Zustellung (`skipped`).** | Das ist das „Löschen der Erwähnung“ aus Konzept §6, auf die Tabelle übertragen. |
| F16 | Ergänzung | **Ob geteilt werden darf, entscheidet sich beim Anmelden mit den Rechten des Auslösers (`denied`).** | Die Zustellung läuft später als SYSTEM und darf alles. |
| F17 | Ergänzung | **Namensvettern weist auch das Plug-in ab (`NAME_CONFLICT`).** | Die Regel aus Konzept §6 soll nicht nur im Control gelten. |
| F18 | Ergänzung | **Normalisierung für den Hash wie im Klartext-Kern:** Zeilenenden zu `LF`, einzelne Surrogate zu U+FFFD, dann NFC. Leerraum am Textende bleibt. | Konzept §6 verlangt einen Hash über normalisierten Text, nennt aber die Regeln nicht. Der Klartext-Kern legt sie samt Prüfwerten fest (`testvectors/plain-text-hash.json`). Der Vertrag übernimmt sie, damit Control und Plug-in dieselbe Quelle haben. |
| F19 | Ergänzung | **Neue Datensätze: Ohne `draft.bind` wird ein Entwurf nur zugeordnet, wenn genau einer passt und sein Bearbeiter den Datensatz eben angelegt hat.** | Das ist „eindeutig zugeordnet“ aus Konzept §2. Bei mehreren Treffern bleibt es beim Klartext. |
| F20 | Ergänzung | **Verweise auf Tabelle, Datensatz, Spalte und Benutzer sind Text, keine Beziehungen.** | In den Host-Tabellen entsteht nichts, und die Deinstallation hängt an keiner Beziehung. |
| F21 | Lücke | **Eine veraltete Fassung (`stale`) erhält nur, wer schreiben darf. Ein geleerter Klartext leert auch die Fassung.** Konzept §2 überträgt Änderungen von außen für jeden Betrachter ins Markdown. | Die veraltete Fassung kann Text enthalten, der inzwischen aus dem Feld entfernt wurde. Wer heute nur lesen darf, hat kein Recht auf frühere Inhalte. Der Preis: Nur-Leser sehen nach einer Änderung von außen den Klartext ohne Formatierung, bis jemand mit Schreibrecht den Datensatz öffnet. |
| F22 | Ergänzung | **`draft.bind` folgt der Übernahmeregel.** Ohne Schreibrecht bindet nur, wer den Datensatz eben angelegt oder gespeichert hat. | Sonst könnte jemand, der einen Datensatz vor langer Zeit angelegt hat und ihn nicht mehr ändern darf, dessen Formatierung ersetzen und ihm Bilder anhängen. |
| F23 | Ergänzung | **Grenzen je Benutzer für Entwürfe und Bilder zu neuen Datensätzen.** | Für sie genügt das Recht, in der Host-Tabelle anzulegen. Ohne Grenze ließe sich damit die Datenbank füllen. |
| F24 | Ergänzung | **Rollen werden nie ohne das Wächter-Plug-in ausgeliefert, und eine Dienstzeile gilt nur mit Eigentümer SYSTEM.** | Die Rollen geben Create. Ohne Wächter wäre das ein offener Schreibzugang zur Tabelle, und eine untergeschobene Zeile bliebe liegen, bis das Plug-in kommt (§7). |
| F25 | Widerspruch | **Aufgeräumt wird durch die Anfrageart `cleanup.run`, die jedes Control anstößt. Fachliche Anfragen löschen nichts nebenbei.** Konzept §4 sieht dafür Jobs vor. | Ein Job ist kein Teil der Lösung (F10). Löschen nebenbei ließ parallele Anfragen ins Leere löschen und scheitern. Der Preis: Tot ist nicht gelöscht, und ohne Nutzung räumt niemand auf (§8). |
| F26 | Ergänzung | **Die Anfragezeile trägt die `requestId` als Primärschlüssel.** | So findet das Control nach einem Abbruch seine Zeile mit `retrieveRecord`, ohne Suche und ohne einen Fehlercode der Plattform zu deuten. |
| F27 | Ergänzung | **Die Host-Spalte liest das Plug-in mit der Identität des Aufrufers. Spalten mit Spaltensicherheit werden in Fassung 1 nicht eingebunden.** | Ob jemand eine geschützte Spalte ändern darf, ließe sich nur durch Nachbau der Spaltensicherheit prüfen. Dazu kommt Maskierung, bei der gelesener und gespeicherter Wert auseinanderfallen. Ohne geschützte Spalten sieht jeder, der den Datensatz lesen kann, denselben Wert. Spätere Erweiterung: §14. |
| F28 | Ergänzung | **Host ist nur eine Standardtabelle.** Virtuelle und elastische Tabellen werden nicht eingebunden. | Die Übernahme braucht `createdon`, `createdby`, `modifiedon` und `modifiedby`, die Zugriffsabfrage und eine gemeinsame Transaktion mit der Anfrage. |
| F29 | Ergänzung | **Rechte prüft das Plug-in nur mit Aufrufen, die nicht scheitern können (§6.5).** | Ein in der Transaktion gescheiterter Dienstaufruf beendet die Anfrage als Ausnahme, auch wenn der Code ihn fängt. Die Ablehnung als Zeile (F8) gäbe es sonst gerade im häufigsten Fall nicht: beim Datensatz, den der Aufrufer nicht lesen kann. |
| F30 | Ergänzung | **Entwürfe tragen eine Folgenummer und die Version, auf der sie beruhen.** | Sonst gewinnt bei vertauschter Ankunft der ältere Entwurf, und von zwei gleichzeitigen Formatierungen geht eine ohne Meldung verloren. Beides sind Eingaben; der Wächter lehnt unbekannte Spalten ab, also müssen sie von Anfang an im Vertrag stehen. |
| F31 | Ergänzung | **Löschschutz und Sperre gegen Wiederherstellen.** | Eine fremde Rolle mit breitem Löschrecht könnte sonst Dienstzeilen entfernen. Wiederhergestellte Zeilen brächten gelöschte Inhalte und alte Schlüssel zurück. |
| F32 | Ergänzung | **Bis M2 und M3 beantwortet das Plug-in `mention.*` und `image.*` mit `NOT_AVAILABLE`.** | Der Vertrag beschreibt alle Anfragearten, M1 liefert sieben. Ein fester Code lässt das Control sauber reagieren. |
| F33 | Ergänzung | **Der Wächter nimmt Anfragen nur vom Benutzer selbst an. Eigene Schreibvorgänge erkennt das Plug-in an SYSTEM-Identität und Markierung, nie an der Tiefe.** | Die Dokumentation von Microsoft untersagt, die Tiefe dafür auszuwerten. Ein Aufruf im Namen eines anderen würde dessen Rechte leihen. Schutzziel sind Rolleninhaber, nicht Administratoren und Anpasser (§6.4). |

## 14. Offene Punkte

1. **E-Mail mit Bezug auf die Erwähnungszeile (M2).** Dafür muss `ayonto_text` Aktivitäten zulassen. Das erzeugt Beziehungen, die in die Lösungsquelle gehören und aus einem echten Export stammen sollten. Fassung 1 enthält sie nicht.
2. **Auslöser der Zustellung (M2).** Ein asynchroner Schritt auf Create würde für jede Anfragezeile einen Systemauftrag erzeugen. Empfehlung: Schritt auf Update, gefiltert auf die Kanalstatus-Spalten.
3. **Abstimmung mit dem Klartext-Kern.** Die Hash-Regeln sind übernommen (§11). Offen sind zwei Punkte. Verändert Dataverse oder das Formular beim Speichern Leerraum am Textende, passt der Hash danach nicht mehr; das zeigt nur eine Umgebung (Prüfliste). Und das Schema `ayonto-image:` müssen die URL-Prüfung und der Editor zulassen.
4. **Verwaltungsseite (M3).** Vorgesehene weitere Anfragearten: `settings.list`, `settings.remove`, `mention.history`, `shares.revoke`. `cleanup.run` erhält in M3 weitere Abschnitte (§8.1). Sie sind noch nicht Teil des Vertrags.
5. **Bulk-Delete-Job.** Kein Teil der Lösung (F10). Ob zusätzlich einer eingerichtet wird, entscheidet der Auftraggeber. Der Vertrag ist darauf vorbereitet (§8).
6. **Geschützte Spalten.** Spalten mit Spaltensicherheit oder Maskierung sind in Fassung 1 ausgeschlossen (F27). Eine spätere Fassung kann sie zulassen, wenn sich das Schreibrecht auf die Spalte ohne Nachbau der Spaltensicherheit prüfen lässt.
7. **Namen im Plug-in-Paket.** Assembly- und Typnamen der Schritte aus §6.2 legt das Plug-in-Paket fest. Sie kommen danach in `contract.json`, damit der Paketprüfer sie im Paket verlangen kann.
8. **Nur in einer Zielumgebung prüfbar:** siehe [`ZIELUMGEBUNG-PRUEFLISTE.md`](ZIELUMGEBUNG-PRUEFLISTE.md).
