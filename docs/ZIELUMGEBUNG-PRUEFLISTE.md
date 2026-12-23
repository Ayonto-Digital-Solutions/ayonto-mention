# Prüfliste Zielumgebung

Was nur ein Import in eine echte Dataverse-Umgebung zeigen kann.

Lokal lässt sich belegen, dass die Lösung packt und dass das Paket enthält, was es
enthalten soll. Ob Dataverse das Paket annimmt und sich so verhält, wie der
Datenvertrag es voraussetzt, zeigt erst eine Umgebung. Diese Liste sammelt genau
diese Punkte, damit keiner davon stillschweigend als geprüft gilt.

**Regeln**

- Zuerst in eine leere Umgebung importieren, dann in eine mit der Vorversion.
- Je Punkt das Ergebnis eintragen: Datum, Lösungsversion, „bestanden“ oder der
  genaue Fehlertext samt Fehlercode.
- Schlägt ein Punkt fehl, wird der Generator oder der Vertrag korrigiert, nie das
  erzeugte XML von Hand (`powerplatform/README.md`).
- Keine Kennungen der Umgebung, keine Benutzernamen und keine Kundendaten in diese
  Datei (`CONTRIBUTING.md`).
- Jedes Arbeitspaket ergänzt einen eigenen Abschnitt.
- **Bis das Plug-in im Paket ist, nur in Entwicklungsumgebungen importieren und die
  Rollen nur Testbenutzern zuweisen.** Die Rollen geben Create, und ohne den
  Wächter kann ein Rolleninhaber beliebige Zeilen anlegen (Vertrag §7). Der
  Paketprüfer lehnt ein Release in diesem Zustand ab und versieht Probe-Pakete mit
  einer Warnung.

**Spalte „Ab“:** `P2` ist mit dem Paket aus diesem Stand prüfbar. `M1`, `M2`, `M3`
brauchen das Plug-in bzw. die Teile des jeweiligen Meilensteins.

## P2 – Tabelle `ayonto_text`, Rollen, Schlüssel

Grundlage: [`v2-data-contract.de.md`](v2-data-contract.de.md) und
`powerplatform/contract/ayonto_text.contract.json`.

Lokal belegt und deshalb hier nicht aufgeführt: Die Lösung packt verwaltet und
unverwaltet ohne Warnung, beide Pakete enthalten die Tabelle mit 34 Spalten, den
Schlüssel, die Ansicht, sechs Besitz-Beziehungen und beide Rollen.

### 1. Import

| Nr. | Ab | Prüfung | Erwartung | Ergebnis |
|---|---|---|---|---|
| 1.1 | P2 | Verwaltetes Paket in eine leere Umgebung importieren. | Import ohne Fehler und ohne Warnung. Tabelle `ayonto_text` vorhanden, benutzereigen. | |
| 1.2 | P2 | Verwaltetes Paket in eine Umgebung mit der Vorversion importieren (Upgrade). | Import ohne Fehler. `ayonto_mention` und `ayonto_mentionevent` unverändert, `ayonto_text` neu. | |
| 1.3 | P2 | Dasselbe Paket ein zweites Mal importieren. | Kein Fehler, keine Änderung. | |
| 1.4 | P2 | Unverwaltetes Paket in eine Entwicklungsumgebung importieren. | Wie 1.1. | |
| 1.5 | P2 | Spalten zählen und Typen vergleichen (34 Spalten laut Vertrag §3). | Alle vorhanden. Typ, Länge und Pflicht wie im Vertrag. | |
| 1.6 | P2 | Die sieben Auswahlspalten öffnen. | Lokale Auswahl je Spalte, Werte ab `141440001`, Beschriftungen wie im Vertrag §4. Die drei Kanalstatus-Spalten tragen dieselben Werte. | |
| 1.7 | P2 | `ayonto_expireson` öffnen. | Datum und Uhrzeit, Verhalten „Benutzer lokal“. | |
| 1.8 | P2 | Die vier mehrzeiligen Spalten öffnen. | Höchstlänge 1.048.576 Zeichen angenommen. | |
| 1.9 | P2 | Überwachung der Tabelle und der Spalten ansehen. | Aus, für die Tabelle und für jede Spalte. Das gilt auch für die Systemspalten Besitzer, Besitzende Unternehmenseinheit, Status, Statusgrund, Importsequenznummer und „Datensatz erstellt am“, die Dataverse sonst überwacht. Bleibt eine davon nach dem Import eingeschaltet, festhalten welche. | |
| 1.10 | P2 | Ansichten der Tabelle ansehen. | „Active Text Rows“ vorhanden, zeigt keine Inhaltsspalte. | |
| 1.11 | P2 | Beschreibungen der Spalten `statecode` und `statuscode` ansehen. | Nennen „Ayonto Text Row“, nicht „Mention“. | |

Die Formen für Auswahl, Datum und Rolle stammen aus veröffentlichten Exporten von
Microsoft, nicht aus einem eigenen Export. 1.5 bis 1.7 entscheiden, ob diese
Übernahme richtig war.

### 2. Schlüssel

| Nr. | Ab | Prüfung | Erwartung | Ergebnis |
|---|---|---|---|---|
| 2.1 | P2 | Status des Schlüssels `ayonto_text_ak_key` ansehen. Der Index entsteht nach dem Import in einem Systemauftrag. | Status „Aktiv“. Dauer notieren. | |
| 2.2 | P2 | Zwei Zeilen mit demselben `ayonto_key` anlegen. | Die zweite wird abgelehnt. Fehlercode notieren, das Plug-in wertet ihn aus. | |
| 2.3 | P2 | Zeile mit dem längsten Schlüssel des Vertrags anlegen (362 Zeichen) und über den Schlüssel abrufen. | Anlegen und Abruf gelingen. | |
| 2.4 | P2 | Zeile über einen Schlüssel mit `\|` abrufen, über das SDK und über die Web-API. | Abruf gelingt. Für die Web-API die nötige Kodierung notieren. | |

### 3. Rollen

| Nr. | Ab | Prüfung | Erwartung | Ergebnis |
|---|---|---|---|---|
| 3.1 | P2 | Rollen nach dem Import ansehen. | „Ayonto Text – Benutzer“ und „Ayonto Text – Verwaltung“ vorhanden, der Halbgeviertstrich im Namen ist erhalten. | |
| 3.2 | P2 | Privilegien beider Rollen ansehen. | Benutzer: Erstellen, Lesen, Löschen auf Ebene „Benutzer“. Verwaltung: zusätzlich Schreiben auf Ebene „Benutzer“. Sonst nichts, auch nicht auf anderen Tabellen. | |
| 3.3 | P2 | Mitgliedsvererbung beider Rollen ansehen. | „Direkter Benutzerzugriff (Basis) und Teamprivilegien“. | |
| 3.4 | P2 | Ein Benutzer mit einer üblichen Grundrolle und „Ayonto Text – Benutzer“ legt eine Zeile an, liest und löscht sie. | Alle drei gelingen. | |
| 3.5 | P2 | Derselbe Benutzer versucht, die eigene Zeile zu ändern. | Abgelehnt, es fehlt das Privileg. | |
| 3.6 | P2 | Derselbe Benutzer fragt alle Zeilen ab, während ein zweiter Benutzer und ein Administrator eigene Zeilen haben. | Er sieht nur die eigenen. | |
| 3.7 | P2 | Wie 3.6 mit „Ayonto Text – Verwaltung“. | Auch die Verwaltung sieht nur die eigenen. | |
| 3.8 | P2 | Rolle über ein Team zuweisen, dann wie 3.6. | Das Mitglied sieht nur die eigenen Zeilen, nicht die anderer Mitglieder. | |
| 3.9 | P2 | Festhalten, welche vorhandenen Rollen der Umgebung Zugriff auf `ayonto_text` haben und in welcher Tiefe (Systemadministrator, Systemanpasser, eigene Rollen). | Liste liegt vor. Sie gehört in die Installationsanleitung (Vertrag §7). | |
| 3.10 | P2 | Bei eingeschalteter Hierarchiesicherheit: `ayonto_text` ausnehmen, dann als Vorgesetzter die Zeilen eines Mitarbeiters abfragen. | Die Tabelle lässt sich ausnehmen. Der Vorgesetzte sieht nichts. Der Ausschluss ist eine Empfehlung, keine Sicherheitsvoraussetzung (Vertrag §7, §13 F11). | |

3.2 ist die wichtigste Prüfung dieses Abschnitts. Die Namen der Privilegien
(`prvCreateayonto_Text` usw.) sind nach dem Muster eines fremden Exports gebildet.
Passt die Schreibweise nicht, kommt die Rolle leer an oder der Import schlägt fehl.

### 4. Zeilen, die das Plug-in schreibt

| Nr. | Ab | Prüfung | Erwartung | Ergebnis |
|---|---|---|---|---|
| 4.1 | M1 | Das Plug-in legt eine Dienstzeile an, die SYSTEM gehört. | Gelingt. Festhalten, über welchen Dienst und in welcher Unternehmenseinheit die Zeile landet. | |
| 4.2 | M1 | Ein Benutzer mit „Ayonto Text – Verwaltung“ fragt Dienstzeilen ab. | Er sieht keine. | |
| 4.3 | M1 | Das Plug-in schreibt in PreOperation Status, Fehlercode und Ablauf in die Anfragezeile, bei schreibenden Anfragen auch das Ergebnis, und leert die Inhaltsspalten (Vertrag §6.3). | Die gespeicherte Zeile trägt genau diese Werte. Nach `field.read` und `draft.save` enthält sie weder Markdown noch Hash noch Verzeichnis. | |
| 4.4 | M1 | Das Control ruft nach `createRecord` die Zeile mit `retrieveRecord` ab und löscht sie mit `deleteRecord`. | Alle drei Aufrufe gelingen mit der Benutzerrolle. | |
| 4.5 | M1 | Der Wächter lehnt eine Anfrage ab. | Der Text `AYONTO_TEXT\|<CODE>\|<Detail>` kommt im Control unverändert an. Festhalten, in welchem Feld des Fehlers. | |
| 4.6 | M1 | Ein Benutzer mit „Ayonto Text – Verwaltung“ ändert eine eigene Zeile über die Web-API. | Der Schreibschutz lehnt ab (`PROTOCOL_WRITE`). | |
| 4.7 | M3 | Anfrage mit einem Bild an der Größengrenze (720 KiB, als Base64 983.040 Zeichen), einmal ohne und einmal mit Zeilenumbrüchen im Base64. | Wird angenommen und gespeichert. Die Spalte fasst 1.048.576 Zeichen, es bleiben 65.536 frei (Vertrag §12). | |
| 4.8 | M1 | Das Plug-in prüft das Verwaltungsrecht eines Aufrufers am Write-Privileg. | Die Prüfung unterscheidet beide Rollen zuverlässig, auch bei Zuweisung über ein Team. | |
| 4.9 | M1 | Vor der Installation des Plug-ins als Benutzer eine Zeile unter einem Dienstschlüssel anlegen (etwa `s\|account\|description`), dann das Plug-in installieren und die Einstellung speichern. | Das Plug-in verwendet die fremde Zeile nicht. Beim Speichern löscht es sie und legt in derselben Transaktion unter demselben Schlüssel eine neue an, die SYSTEM gehört (Vertrag §7). Scheitert das am Schlüssel, festhalten mit welchem Fehler. | |
| 4.10 | M1 | Mit dem Plug-in als Benutzer eine Zeile anlegen, die keine Anfrage ist. | Der Wächter lehnt ab (`PROTOCOL_KIND`). | |
| 4.11 | M1 | In einer mehrzeiligen Textspalte einen Text speichern, der auf Leerzeichen und auf Zeilenenden endet, einmal im Formular und einmal über die Web-API. Danach den Wert lesen. | Der Wert kommt Zeichen für Zeichen zurück. Der Hash rechnet das Textende mit (Vertrag §11). Schneidet Dataverse oder das Formular etwas ab, festhalten was: Dann passt der Hash nach dem Speichern nicht mehr. | |
| 4.12 | M1 | Denselben Text mit `CRLF` speichern und lesen, im Formular und über die Web-API. | Festhalten, welche Zeilenenden zurückkommen. Der Hash ist für `CRLF`, `CR` und `LF` derselbe. | |
| 4.13 | M1 | Als Benutzer einen Entwurf und eine Anfrage liegen lassen, bis sie abgelaufen sind. Dann als anderer Benutzer `cleanup.run` senden, bis die Antwort `finished` lautet. | Fachliche Anfragen haben nichts gelöscht. Nach dem Lauf sind die toten Zeilen beider Benutzer weg, lebende Zeilen sind unberührt. Dauer je Aufruf notieren (Vertrag §8.1). | |

### 5. Betrieb

| Nr. | Ab | Prüfung | Erwartung | Ergebnis |
|---|---|---|---|---|
| 5.1 | M1 | Nur wenn ein Administrator zusätzlich einen Job betreiben will (Vertrag §8, §14): Bulk-Delete-Job auf „`ayonto_expireson` liegt in der Vergangenheit“ anlegen und laufen lassen. | Der Job lässt sich mit diesem einen Kriterium anlegen. Der Löschschutz lässt ihn genau die toten Zeilen löschen und nichts sonst. | |
| 5.2 | M1 | Bei eingeschalteter Überwachung der Umgebung Zeilen anlegen, ändern und löschen. | Kein Eintrag im Audit-Protokoll. | |
| 5.3 | M1 | In der Suche der Umgebung nach einem Wort suchen, das nur in `ayonto_markdown` steht. | Kein Treffer. | |
| 5.4 | M1 | Speicherverbrauch nach 100 Bildern an der Größengrenze ansehen. | Zuwachs notieren. Bilder zählen zur Datenbankkapazität. | |

### 6. Deinstallation

| Nr. | Ab | Prüfung | Erwartung | Ergebnis |
|---|---|---|---|---|
| 6.1 | P2 | Verwaltete Lösung deinstallieren, während beide Rollen Benutzern zugewiesen sind und Zeilen existieren. | Deinstallation gelingt. Festhalten, ob die Zuweisungen vorher entfernt werden müssen. | |
| 6.2 | P2 | Nach 6.1 die Umgebung ansehen. | Tabelle, Schlüssel, Rollen und Zeilen sind weg. In keiner Host-Tabelle ist etwas zurückgeblieben. | |
| 6.3 | M1 | Nur mit einem Job aus 5.1: Deinstallieren, ohne den Job vorher zu löschen. | Festhalten, was mit dem Job geschieht. Er ist kein Teil der Lösung (Vertrag §13, F10). | |
| 6.4 | M3 | Deinstallieren, nachdem das Plug-in Freigaben auf Host-Datensätze vergeben hat. | Festhalten, ob die Freigaben bleiben. Der Vertrag verlangt, sie vorher zurückzunehmen (§8). | |
