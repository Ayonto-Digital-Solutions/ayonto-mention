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
  erzeugte XML von Hand (`powerplatform/README.md`). Ab Abschnitt 7 steht je Punkt
  dabei, was genau zu tun ist.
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
| 2.2 | P2 | Zwei Zeilen mit demselben `ayonto_key` anlegen. | Die zweite wird abgelehnt. Fehlercode notieren. Das Plug-in steuert seinen Ablauf nicht über diesen Fehler (Vertrag §6.5); es erkennt an ihm nur den erwartbaren Konflikt und meldet ihn als `CONCURRENT_UPDATE` (7.11). | |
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
| 4.1 | M1 | Das Plug-in legt eine Dienstzeile an, die SYSTEM gehört, ausgelöst durch die Anfrage eines Benutzers. `ownerid`, `createdby` und `createdonbehalfby` der Zeile lesen. | Gelingt. `ownerid` und `createdby` sind der SYSTEM-Benutzer, `createdonbehalfby` ist leer. Festhalten, über welchen Dienst und in welcher Unternehmenseinheit die Zeile landet. Steht in `createdby` der auslösende Benutzer: Das Merkmal „echt“ aus Vertrag §6.4 trägt so nicht, jede eigene Dienstzeile gälte als untergeschoben. Dann wird §6.4 neu festgelegt, und M1 wartet darauf. | |
| 4.2 | M1 | Ein Benutzer mit „Ayonto Text – Verwaltung“ fragt Dienstzeilen ab. | Er sieht keine. | |
| 4.3 | M1 | Das Plug-in schreibt in PreOperation Status, Fehlercode und Ablauf in die Anfragezeile, bei schreibenden Anfragen auch das Ergebnis, und leert die Inhaltsspalten (Vertrag §6.3). | Die gespeicherte Zeile trägt genau diese Werte. Nach `field.read` und `draft.save` enthält sie weder Markdown noch Hash noch Verzeichnis. | |
| 4.4 | M1 | Das Control ruft nach `createRecord` die Zeile mit `retrieveRecord` ab und löscht sie mit `deleteRecord`. | Alle drei Aufrufe gelingen mit der Benutzerrolle. | |
| 4.5 | M1 | Der Wächter lehnt eine Anfrage ab. Dasselbe mit einer Ausnahme der Bearbeitung in Stufe 20 und mit einer im Schritt auf Retrieve. | Der Text `AYONTO_TEXT\|<CODE>\|<Detail>` kommt im Control an. Festhalten, in welchem Feld des Fehlers, und was die Plattform davor und dahinter setzt. Das Muster aus dem Vertrag (§6.12, `errors.codePattern`) findet den Code in jedem der drei Fälle. Findet es ihn nicht: Das Control hält jede Ablehnung für einen unbekannten Fehler und wiederholt sie einmal; dann wird das Muster angepasst, vor M1. | |
| 4.6 | M1 | Ein Benutzer mit „Ayonto Text – Verwaltung“ ändert eine eigene Zeile über die Web-API. | Der Schreibschutz lehnt ab (`PROTOCOL_WRITE`). | |
| 4.7 | M3 | Anfrage mit einem Bild an der Größengrenze (720 KiB, als Base64 983.040 Zeichen), einmal ohne und einmal mit Zeilenumbrüchen im Base64. | Wird angenommen und gespeichert. Die Spalte fasst 1.048.576 Zeichen, es bleiben 65.536 frei (Vertrag §12). | |
| 4.8 | M1 | Das Plug-in prüft das Verwaltungsrecht eines Aufrufers am Write-Privileg. | Die Prüfung unterscheidet beide Rollen zuverlässig, auch bei Zuweisung über ein Team. | |
| 4.9 | M1 | In der Umgebung die Einstellung einschalten, die neu zugewiesene Datensätze für den ursprünglichen Besitzer freigibt. Vor der Installation des Plug-ins als Benutzer je eine Zeile unter einem Dienstschlüssel anlegen: Einstellungen (`s\|account\|description`), Sperrzeile (`x\|cleanup`) und ein Feldzustand (`f\|…`). Eine davon zusätzlich für einen zweiten Benutzer freigeben. Dann das Plug-in installieren, die Einstellung speichern, `cleanup.run` senden und den Feldzustand über `field.read` und `draft.commit` schreiben lassen. Zuletzt als der Benutzer, der die Zeilen angelegt hat, und als der zweite Benutzer lesen. | Das Plug-in liest aus keiner der fremden Zeilen. Beim ersten Schreiben löscht es jede und legt im selben Vorgang unter demselben Schlüssel eine neue an: andere Id, Eigentümer und `createdby` SYSTEM (Vertrag §6.4, §7). Es weist keine Zeile zu. Der frühere Besitzer und der zweite Benutzer sehen danach keine der Zeilen, auch nicht über eine Freigabe. Scheitert das Löschen oder das Neuanlegen am Schlüssel, festhalten mit welchem Fehler. | |
| 4.10 | M1 | Mit dem Plug-in als Benutzer eine Zeile anlegen, die keine Anfrage ist. | Der Wächter lehnt ab (`PROTOCOL_KIND`). | |
| 4.11 | M1 | In einer mehrzeiligen Textspalte einen Text speichern, der auf Leerzeichen und auf Zeilenenden endet, einmal im Formular und einmal über die Web-API. Danach den Wert lesen. | Der Wert kommt Zeichen für Zeichen zurück. Der Hash rechnet das Textende mit (Vertrag §11). Schneidet Dataverse oder das Formular etwas ab, festhalten was: Dann passt der Hash nach dem Speichern nicht mehr. | |
| 4.12 | M1 | Denselben Text mit `CRLF` speichern und lesen, im Formular und über die Web-API. | Festhalten, welche Zeilenenden zurückkommen. Der Hash ist für `CRLF`, `CR` und `LF` derselbe. | |
| 4.13 | M1 | Als Benutzer einen Entwurf und eine Anfrage liegen lassen, bis sie abgelaufen sind. Dann als anderer Benutzer `cleanup.run` senden, bis die Antwort `finished` lautet. | Fachliche Anfragen haben nichts gelöscht. Nach dem Lauf sind die toten Zeilen beider Benutzer weg, lebende Zeilen sind unberührt. Dauer je Aufruf notieren (Vertrag §8.1). | |
| 4.14 | M1 | Ohne das Plug-in als Rolleninhaber eine Zeile unter einem Dienstschlüssel anlegen und dabei den SYSTEM-Benutzer als Eigentümer angeben (`ownerid@odata.bind`). Danach als Administrator dieselbe Zeile dem SYSTEM-Benutzer zuweisen. Jeweils `ownerid` und `createdby` der Zeile lesen. | Festhalten, ob das Anlegen und ob das Zuweisen gelingt. In beiden Fällen bleibt `createdby` der Benutzer; ein Rolleninhaber kann es nicht vorgeben. Daran erkennt das Plug-in die Zeile als untergeschoben (Vertrag §6.4). Lässt sich `createdby` doch vorgeben, etwa über Identitätswechsel (`CallerObjectId`): festhalten, mit welchem Recht. Dann reicht das Merkmal nicht, §6.4 wird neu festgelegt, und M1 wartet darauf. | |
| 4.15 | M1 | Im Plug-in in einem Schritt die eigene UTC-Zeit festhalten und in derselben Transaktion eine Zeile anlegen. `createdon` der Zeile mit der festgehaltenen Zeit vergleichen, zwanzigmal über einen Tag verteilt. Dasselbe mit `modifiedon` eines geänderten Host-Datensatzes. | Die Abweichung liegt unter 5 s (`clock.toleratedSkewSeconds`, Vertrag §6.13). Größte Abweichung notieren. Liegt sie darüber: Die Frist der Übernahmeregel (§6.6) wird um die gemessene Abweichung verlängert, oder der Vergleich nimmt beide Zeiten aus der Datenbank; bis dahin gilt die nachgeholte Übernahme als ungeprüft. | |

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

## Nacharbeit – Annahmen, auf denen Vertrag und Paketprüfer stehen

Die Abschnitte 7 bis 12 sind mit der Nacharbeit des Datenvertrags dazugekommen.
Jeder Punkt nennt außer der Erwartung, was zu tun ist, wenn die Umgebung etwas
anderes zeigt. Abschnitt 7 trägt das Protokoll: Solange 7.1 bis 7.8, 7.16, 7.17
und 7.20 nicht bestanden sind, gilt es als ungeprüft.

### 7. Protokoll: was die Plattform dafür tun muss

| Nr. | Ab | Prüfung | Erwartung | Wenn es abweicht | Ergebnis |
|---|---|---|---|---|---|
| 7.1 | M1 | `field.read` anlegen. Die Zeile über die Web-API abrufen: `retrieveRecord` mit `?$select=ayonto_requeststatus,ayonto_errorcode,ayonto_result,ayonto_markdown`. Dieselbe Zeile danach über `retrieveMultipleRecords` und als Administrator lesen. | Der Abruf mit `$select` liefert die Werte, die der Schritt auf Retrieve berechnet hat, obwohl die Zeile sie nicht speichert. Die Abfrage mehrerer Zeilen und der Administrator erhalten nur Parameter und Status. | Liefert die Web-API die berechneten Werte nicht aus: Ausweichweg aus Vertrag §6.1. Die Bearbeitung rechnet beim Anlegen und speichert das Ergebnis, die Anfragezeile lebt höchstens 5 Minuten. §6.1, §6.3 und F7 werden auf diese Fassung umgestellt; das Control bleibt, wie es ist. | |
| 7.2 | M1 | `createRecord` mit vorgegebenem `ayonto_textid`. Danach ein zweites `createRecord` mit derselben Id und anderem Inhalt, dann `retrieveRecord` mit der Id. | Das erste Anlegen gelingt unter genau dieser Id. Das zweite scheitert; Fehlercode notieren. Der Abruf findet die erste Zeile, unverändert. | Nimmt die Web-API die Id nicht an, oder überschreibt das zweite Anlegen: Die Wiederholung aus §6.1 trägt so nicht. Das Control sucht die Zeile dann über den Alternativschlüssel (`ayonto_key='r\|{requestId}'`), und §6.1 wird in Schritt 1 und 4 und in „Wiederholung“ geändert. | |
| 7.3 | M1 | Die Bearbeitung schreibt eine Dienstzeile über den SYSTEM-Zugang. Der Wächter, der dadurch läuft, protokolliert `UserId`, `InitiatingUserId`, Nachricht, Tabelle und Stufe des übergeordneten Kontexts und dessen gemeinsame Variablen. Dasselbe für Update und Delete. | `UserId` ist der SYSTEM-Benutzer, gleich dem Ergebnis von `WhoAmI` über den SYSTEM-Zugang. Der übergeordnete Kontext ist der auslösende Schritt auf `ayonto_text`, und die Markierung `ayonto_text.own_write` ist dort lesbar, auch aus Stufe 10. | Fehlt eines der Merkmale, erkennt das Plug-in eigene Schreibvorgänge nicht und lehnt sich selbst ab. Dann wird „Eigene Schreibvorgänge“ in §6.4 neu festgelegt, und M1 wartet darauf. Die Tiefe (`Depth`) ist kein Ersatz. | |
| 7.4 | M1 | `RetrievePrincipalAccess` als SYSTEM für einen Benutzer, der einen Host-Datensatz nur über einen dieser Wege schreiben darf: Team als Besitzer, Rolle über ein Team, Freigabe an ihn, Freigabe an ein Team, Zugriffsteam, Hierarchiesicherheit. Dazu ein Benutzer ohne Zugriff, ein deaktivierter Benutzer, ein Datensatz einer Aktivitätstabelle. | Auf jedem der Wege nennt die Antwort den Schreibzugriff, ohne Zugriff nicht. Für den deaktivierten Benutzer und die Aktivitätstabelle antwortet der Aufruf, statt zu scheitern; Antwort notieren. | Fehlt ein Weg in der Antwort, lehnt das Plug-in Berechtigte ab (`HOST_NOT_WRITABLE`): Der Baustein `S` in §6.5 bekommt ein anderes Verfahren. Scheitert der Aufruf für eine Tabellenart, schließt der Baustein `U` diese Art als Host aus. | |
| 7.5 | M1 | Hierarchiesicherheit einschalten und `ayonto_text` **nicht** ausnehmen. Eine Mitarbeiterin sendet `field.read` und lässt die Zeile liegen. Ihr Vorgesetzter ruft die Zeile mit derselben Spaltenauswahl ab. | Er erhält die gespeicherte Zeile: Parameter und Status, kein Markdown, kein Ergebnis. | Erhält er Inhalt: Der Ergebnis-Schritt antwortet jemandem, der die Zeile nicht angelegt hat. Kein M1, bis das behoben ist. Bis dahin ist der Ausschluss der Tabelle aus der Hierarchiesicherheit Voraussetzung und nicht Empfehlung (§7). | |
| 7.6 | M1 | Eine Anfragezeile nach `field.read` als Administrator einem zweiten Benutzer freigeben; dieser ruft sie ab. Dann versuchen, sie ihm zuzuweisen und sie zu deaktivieren. | Der Empfänger der Freigabe erhält nur Parameter und Status. Zuweisen und Deaktivieren enden mit `PROTOCOL_WRITE`. | Gelingt das Zuweisen oder der Statuswechsel: Die Nachricht läuft nicht durch den Schritt auf Update. Dann kommt ein Schritt auf dieser Nachricht in §6.2 und unter `steps` dazu, der Paketprüfer verlangt ihn. Erhält der Empfänger Inhalt: wie 7.5. | |
| 7.7 | M1 | Eine Host-Spalte einbinden und eine Fassung speichern. Dann Spaltensicherheit für die Spalte einschalten und, wo verfügbar, eine Maskierungsregel. Das Formular als Benutzer mit und ohne Leserecht auf die Spalte öffnen. | Spätestens nach 5 Minuten antwortet jede Anfrage zu dieser Spalte mit `COLUMN_NOT_SUPPORTED`. Das Control zeigt den Klartext, den die Plattform dem Benutzer gibt, und kein Markdown. **Die Kopien bleiben zunächst:** Die gespeicherte Fassung liegt weiter in `ayonto_text`, bis ein Lauf von `cleanup.run` sie leert (§8.1). Danach hat der Feldzustand kein Markdown mehr und eine um 1 höhere Version. | Liefert das Plug-in weiter Markdown: Der Baustein `U` liest die Metadaten falsch oder zu selten. Kein M1, bis das behoben ist. Leert der Lauf die Fassung nicht: Der Abschnitt `stale` fragt `U` nicht oder mit Zwischenspeicher; ebenfalls kein M1. Sind 5 Minuten zu lang, wird `metadataCacheMinutes` gesenkt (§9.1). | |
| 7.8 | M1 | Als Rolleninhaber Zeilen auf anderen Wegen anlegen, ändern und löschen: Änderungssatz in `$batch`, `CreateMultiple`, `UpdateMultiple`, `Upsert`, Datenimport, ein Flow im Namen des Benutzers. | Jede Zeile läuft durch Wächter, Schreibschutz oder Löschschutz und wird behandelt wie beim einzelnen Aufruf. Logik im Namen eines anderen endet mit `PROTOCOL_CALLER`. | Umgeht ein Weg die Schritte: Schritt auf der betreffenden Nachricht ergänzen (§6.2, `steps`, Paketprüfer). Bis dahin gilt für diesen Weg §7 „Die Rollen brauchen den Wächter“, und das Paket wird nicht freigegeben. | |
| 7.9 | M1 | Als Rolleninhaber eine Anfragezeile mit einem fremden Benutzer und eine mit einem Team als `ownerid` anlegen. | Abgelehnt, vom Wächter (`PROTOCOL_OWNER`) oder schon von der Plattform. Notieren, von wem. | Entsteht die Zeile: Regel 6 des Wächters greift nicht. Fehler im Plug-in, kein M1. | |
| 7.10 | M1 | In Stufe 20 einen Dienstaufruf scheitern lassen (Anlegen mit doppeltem Schlüssel), den Fehler im Code fangen und weiterschreiben. Dasselbe in Stufe 10 innerhalb eines Änderungssatzes. Außerdem Privileg- und Zugriffsabfrage für einen Benutzer ohne jede Rolle aufrufen. | Nach dem gefangenen Fehler ist die Transaktion verloren: Die Anfrage endet als Ausnahme, nichts ist geschrieben (§6.5). Die beiden Abfragen antworten, statt zu scheitern. | Lässt die Plattform weiterschreiben: nichts zu tun, der Vertrag ist dann strenger als nötig. Scheitert eine der Abfragen: Das Verfahren des betroffenen Bausteins in §6.5 wird durch eines ersetzt, das nicht scheitern kann. | |
| 7.11 | M1 | Zwei Anfragen desselben Benutzers gleichzeitig senden, die denselben Feldzustand und dieselbe Verbrauchszeile ändern. Dazu 20 gleichzeitige `draft.save` verschiedener Benutzer auf verschiedene Felder. | Von den zwei gelingt eine; die andere endet mit `CONCURRENT_UPDATE` und gelingt bei der Wiederholung (§6.10). Festhalten, mit welchem Fehler der Plattform die Versionsprüfung der Zeile und der doppelte Schlüssel scheitern; daran erkennt das Plug-in den Konflikt. Verschiedene Benutzer und Felder behindern einander nicht. Dauer je Anfrage notieren. | Lässt sich der Konflikt nicht vom unerwarteten Fehler unterscheiden, endet er mit `INTERNAL`; das Control wiederholt auch dann einmal. Häufen sich Konflikte oder Wartezeiten: Die Verbrauchszeile hält ihre Sperre bis zum Ende der Transaktion und wird zum Engpass. Dann zählt das Plug-in den Verbrauch gröber oder außerhalb der Anfrage (§9.3). | |
| 7.12 | M1 | Dauer messen, jeweils der ganze Vorgang samt aller Schritte: `settings.read`, `field.read`, `draft.save` und `draft.commit` mit 10.000 Zeichen, `cleanup.run` mit vollem Abschnitt bei 100.000 Zeilen in der Tabelle. | Jede Anfrage bleibt unter 2 Sekunden. `cleanup.run` bleibt weit unter den 2 Minuten, nach denen die Plattform abbricht (§12). | Stückelung des Aufräumens senken (§8.1). Ist eine fachliche Anfrage zu langsam: Zahl der Dienstaufrufe in ihrer Reihenfolge (§6.8) prüfen, dann erst Grenzen senken (§9.1). | |
| 7.13 | M1 | Das Control öffnen, wo `context.webAPI` fehlt oder scheitert: offline in der mobilen App, als Benutzer ohne die Rolle, bei deaktivierten Schritten. | Das Control zeigt den Klartext und meldet „nicht verfügbar“. Es sendet keine Anfrage mit Inhalt, bevor `settings.read` beantwortet ist (§6.1). | Verlässt Inhalt den Browser vor der Antwort: Fehler im Control, kein M1. | |
| 7.14 | M1 | Festhalten, welche Rollen der Umgebung eines der Privilegien `prvBypassCustomBusinessLogic` und `prvBypassCustomPlugins` tragen. Als ein solcher Benutzer eine Zeile unter Umgehung der Schritte anlegen. | Das Anlegen gelingt. Das ist die Grenze, die der Vertrag nennt (§6.4), kein Fehler. | Nichts am Produkt. Die Liste gehört wie 3.9 in die Installationsanleitung. | |
| 7.15 | M1 | 1000 Anfragen in einem Aufruf senden: einmal als Änderungssatz in `$batch`, einmal mit `CreateMultiple`. | Der Aufruf scheitert mit `LIMIT_REQUESTS`, und es bleibt keine Zeile: Die Bearbeitung zählt in der Transaktion noch einmal und sieht dort die Zeilen desselben Aufrufs (Vertrag §6.4). | Sieht die Zählung in Stufe 20 die Zeilen des eigenen Aufrufs nicht: Die Grenze hält nur zwischen Aufrufen. Dann begrenzt das Aufräumen den Schaden (Kontingent je Abschnitt, §8.1), und §9.3 nennt die Grenze als Bremse je Aufruf. | |
| 7.16 | M1 | Das Plug-in ändert und löscht als SYSTEM eine Dienstzeile mit Versionsprüfung der Zeile, nachdem eine zweite Transaktion dieselbe Zeile geändert hat. | Beides wird abgelehnt, mit einem Fehler, der sich vom unerwarteten unterscheiden lässt (siehe 7.11). | Greift die Versionsprüfung aus dem Plug-in nicht: §6.10 braucht einen anderen Schutz, etwa den sperrenden Schreibzugriff der Sperrzeile (§8.1) für jede Dienstzeile. Kein M1, bis das entschieden ist. | |
| 7.17 | M1 | **Früher Prüfpunkt für P3**, in der ersten Entwicklungsumgebung und bevor der Wächter fertig ist: Im Wächter (Stufe 10) die Attribute von `Target` protokollieren, für eine Anfrage, die nur die Spalten aus Vertrag §6.3 setzt. Über `createRecord`, im Änderungssatz und mit `CreateMultiple`. | `Target` enthält nur, was der Client gesendet hat. | Trägt die Plattform dort schon eigene Werte ein – Vorgaben von Ja/Nein- und Auswahlspalten wie `ayonto_episodeopen`, Status, Eigentümer –, lehnt die Positivliste jede Anfrage ab. Dann lässt sie genau diese Attribute mit ihrem Vorgabewert zu; Vertrag §6.3 und `contract.json` werden ergänzt. | |
| 7.18 | M1 | Eine Anfrage über die Web-API mit Identitätswechsel senden (`CallerObjectId`). Im Wächter `UserId` und `InitiatingUserId` protokollieren. | Werte festhalten. Der Vertrag stützt sich nicht darauf, dass `PROTOCOL_CALLER` diesen Fall trifft (§6.4). | Tragen beide den vertretenen Benutzer: Die Anfrage läuft mit dessen Rechten, als hätte er sie selbst gesendet. Das ist hingenommen. Wer den Identitätswechsel darf, gehört wie 3.9 in die Installationsanleitung. | |
| 7.19 | M1 | Eine Anfragezeile nach `field.read` über den Alternativschlüssel abrufen (`ayonto_key='r\|…'`), mit und ohne `$select`. | Der Schritt auf Retrieve läuft und liefert dasselbe wie beim Abruf über die Id (§6.1). | Läuft er nicht: Der Abruf über den Schlüssel liefert kein Ergebnis, und das Control ruft nur über die Id ab; das steht dann in §6.1. Liefert er gespeicherten Inhalt: Fehler, kein M1. | |
| 7.20 | M1 | In Stufe 20 die Metadatenabfrage von `U` für eine Tabelle stellen, die es nicht gibt, und für eine Spalte, die es nicht gibt. | Leere Menge, kein Fehler. Die Transaktion bleibt brauchbar. | Wirft die Abfrage: `U` braucht ein Verfahren, das nicht scheitern kann (§6.5). Bis dahin gibt es kein `settings.save` für unbekannte Namen und kein `cleanup.run`; kein M1. | |
| 7.21 | M1 | Sperrprotokoll von `cleanup.run` (§8.1): (1) erster Aufruf ohne Sperrzeile. (2) Zwei Aufrufe gleichzeitig, einmal ohne und einmal mit Sperrzeile. (3) Während ein Aufruf arbeitet, die Sperrzeile mit einer Abfrage lesen. (4) Die Host-Tabelle einer eingebundenen Spalte mit Fassungen löschen, dann `cleanup.run` senden, bis `finished` kommt. | (1) Die Zeile entsteht, der Lauf beginnt. (2) Einer arbeitet; der andere antwortet `skipped` oder endet mit `CONCURRENT_UPDATE`. (3) Die Abfrage wartet nicht und liefert den letzten festgeschriebenen Stand. (4) Der Lauf endet, die Fassungen der gelöschten Tabelle sind geleert. | Wartet die Abfrage in (3): Schritt 1 spart keine Wartezeit; für die Daten folgenlos, aber viele offene Formulare warten nacheinander. Dann sendet das Control seltener (`cleanupCallsInARow`, `cleanupCallGapSeconds`). Hängt der Lauf in (4): Fehler, kein M1. | |
| 7.22 | M1 | Suchen ohne vollen Schlüssel (§6.5): Zeilen unter `d\|new_a\|…` und `d\|newxa\|…` anlegen und mit „beginnt mit“ nach `d\|new[_]a\|` suchen. Dazu bei 100.000 Zeilen die Dauer jeder der vier Suchen notieren. | Die Suche findet nur die Zeile mit Unterstrich. Jede Suche bleibt unter 100 ms. | Findet die Suche mit `[_]` nichts: Das Plug-in sucht ohne Maskierung und verlässt sich auf seine eigene Prüfung jedes Treffers. Ist die Zählung nach dem Eigentümer langsam: Der Schlüssel der Anfragezeile erhält den Benutzer vorn; das ändert den Vertrag und kommt nach §14. | |
| 7.23 | M1 | Einem Benutzer mit liegen gebliebenen Anfragezeilen alle Datensätze neu zuweisen („Datensätze neu zuweisen“ am Benutzer), einmal mit lebenden und einmal mit toten Zeilen. | Festhalten, ob der Vorgang an den Anfragezeilen scheitert (`PROTOCOL_WRITE`, §6.4) und ob er dann ganz scheitert oder nur für diese Zeilen. | Scheitert er: Die Anleitung nennt den Weg – zehn Minuten warten, die toten Zeilen des Benutzers löschen, dann neu zuweisen. | |

### 8. Tabellenquelle: was der Import daraus macht

Die Tabellenquelle ist erzeugt, nicht exportiert. Diese Punkte zeigen, ob der
Import sie so liest, wie der Vertrag sie meint. 8.6 bis 8.8 sagen zu Punkten aus
den Abschnitten 1 bis 3, was eine Abweichung bedeutet.

| Nr. | Ab | Prüfung | Erwartung | Wenn es abweicht | Ergebnis |
|---|---|---|---|---|---|
| 8.1 | P2 | Nach dem Import des verwalteten Pakets die Metadaten der Tabelle lesen: die drei verwalteten Eigenschaften für Überwachung, externen Suchindex und Änderungsnachverfolgung. Dazu `CanChangeDateTimeBehavior` der Datumsspalten. | Der Import nimmt die Werte an. Alle stehen auf „nicht änderbar“. | Lehnt der Import eine Eigenschaft ab oder übernimmt sie nicht: Form im Generator anpassen (`TABLE_SWITCHES`); beide Prüfer und der Vertrag folgen. Lässt sie sich in der Lösungsquelle gar nicht ausdrücken, heißt es in Vertrag §2 und im README wieder „aus, aber änderbar“, und die Installationsanleitung nennt die Folge. | |
| 8.2 | P2 | Als Systemadministrator versuchen, für `ayonto_text` einzuschalten: Überwachung der Tabelle, Überwachung einer einzelnen Spalte, „Änderungen nachverfolgen“, Aufnahme in die Dataverse-Suche. Über die Oberfläche und über die Metadaten-API. | An der Tabelle lässt sich keines einschalten. Für die einzelne Spalte notieren, ob sich der Schalter umlegen lässt: Die Lösungsquelle kennt dafür keine Sperre (Vertrag §2). Ein Audit-Eintrag entsteht in keinem Fall, auch nicht für diese Spalte (Gegenprobe wie 5.2). | Lässt sich etwas an der Tabelle einschalten: wie 8.1. Entsteht ein Audit-Eintrag: Inhalte stehen im Audit-Protokoll. Kein Release, bis die Ursache geklärt ist. | |
| 8.3 | P2 | Gleich nach dem Import den Status des Schlüsselindex abfragen (`EntityKeyIndexStatus`), in einer leeren Umgebung und beim Upgrade einer Umgebung mit vielen Zeilen. Ergänzt 2.1. | „Active“. Dauer notieren. Solange er es nicht ist, antwortet der Wächter mit `KEY_INDEX_INACTIVE` (ab M1). | Bleibt er hängen oder scheitert: Systemauftrag ansehen und den Schlüssel neu aktivieren. Scheitert er an doppelten Werten: Zeilen bereinigen und klären, wie sie ohne Wächter entstanden sind. Die Installationsanleitung nennt die Prüfung als Schritt nach dem Import. | |
| 8.4 | P2 | Ohne Plug-in über die Web-API anlegen: je eine Zeile ohne `ayonto_name`, ohne `ayonto_kind`, ohne `ayonto_key`, ohne `ayonto_schemaversion`, und zwei Zeilen mit leerem `ayonto_key`. | Die Plattform lässt alle zu: Die Pflicht einer Spalte gilt nur in Formularen, und ein leerer Schlüssel ist für den Alternativschlüssel kein Wert. Ab M1 lehnt der Wächter jede davon mit `PROTOCOL_FIELDS` ab (§6.4). | Lehnt schon die Plattform ab: nichts zu tun, der Wächter prüft trotzdem. Lässt der Wächter eine durch: Fehler im Plug-in, kein M1. | |
| 8.5 | P2 | Eine Zeile ohne Wert in den Auswahlspalten über die Web-API anlegen. `ayonto_expireson` mit Zeitzone schreiben und als Benutzer einer anderen Zeitzone lesen, über die Web-API und im SDK. | Ohne Wert bleibt die Auswahl leer; die Plattform setzt keinen Vorgabewert. Der Zeitpunkt ist derselbe Augenblick in UTC. | Setzt die Plattform einen Wert: Vorgabe im Generator prüfen; der Wächter verlangt die Spalte ohnehin ausdrücklich. Kommt ein Datum ohne Uhrzeit oder eine verschobene Zeit an: `Behavior` im Generator korrigieren. Ablaufzeiten wären sonst um Stunden falsch. | |
| 8.6 | P2 | Wie 3.2: Privilegien beider Rollen nach dem Import. | Wie 3.2. | Kommt eine Rolle leer an oder scheitert der Import an einem Privileg: In der Umgebung eine Rolle von Hand anlegen, exportieren und die Schreibweise der Privilegnamen von dort übernehmen. Vertrag (`roles`), Generator und beide Prüfer folgen. | |
| 8.7 | P2 | Wie 1.9: Überwachung der Systemspalten nach dem Import. | Wie 1.9. | Setzt der Import `IsAuditEnabled` an Systemspalten zurück: ohne Folge, solange die Tabelle nicht überwacht wird und 8.2 hält. Vertrag §2 nennt dann die betroffenen Spalten. Die Prüfer bleiben, wie sie sind: Sie prüfen die Quelle. | |
| 8.8 | P2 | Wie 1.6 und 1.7: Auswahlspalten und Datum ansehen. | Wie 1.6 und 1.7. | Kommt eine Auswahl als globale Auswahl, mit anderen Werten oder ohne Beschriftung an, oder das Datum mit anderem Verhalten: Form im Generator nach einem Export dieser Umgebung richten, die Tabelle neu erzeugen. Nie das erzeugte XML von Hand ändern. | |
| 8.9 | P2 | Die Tabelle im Maker-Portal, in einer modellgesteuerten App und in der Suche nach Zeilen öffnen. Sie bringt kein Hauptformular mit und nur die Ansicht „Active Text Rows“, die nicht als Standard markiert ist. | Der Import gelingt ohne beides. Notieren, ob Dataverse selbst ein Formular oder weitere Ansichten anlegt und was sie zeigen. | Verlangt der Import ein Formular oder eine Standardansicht: Der Generator ergänzt das Kleinste, das genügt, ohne Inhaltsspalten; Prüfer und Vertrag folgen. Legt Dataverse selbst Ansichten an, die eine Inhaltsspalte zeigen: in Vertrag §7 festhalten, wer sie sieht. | |
| 8.10 | P2 | Die importierte unverwaltete Lösung exportieren, entpacken und mit `powerplatform/src` vergleichen. | Gleicher Inhalt. Die Rollendateien heißen nach dem Entpacken anders als `file` im Vertrag; festhalten, wie. | Die Quelle bleibt erzeugt, ein Export ersetzt sie nicht (`powerplatform/README.md`). Weicht der Inhalt ab – zusätzliche Elemente, andere Werte –, geht die Liste an den Generator, damit er schreibt, was ein Export schreibt. | |
| 8.11 | P2 | `IntroducedVersion` der Tabelle und ihrer Spalten ansehen (Quelle: `1.0.0.0`, Lösung: `1.1.0.3`). Danach ein Upgrade auf eine höhere Lösungsversion importieren. | Import und Upgrade gelingen; der Wert bleibt ohne Wirkung. | Scheitert eines daran: Der Generator schreibt die Lösungsversion, mit der die Tabelle zuerst ausgeliefert wird. Das wird vor dem ersten Release entschieden; danach bleibt der Wert. | |

### 9. Paket mit Plug-in

Ob der Wächter im Paket ist, liest der Paketprüfer aus dem Paket (Vertrag §6.2,
`powerplatform/README.md`). Wie ein Plug-in im Paket aussieht, weiß er aus
veröffentlichten Exporten anderer Lösungen: Kein Paket dieses Produkts hat bisher
eines getragen. Der erste Bau mit Plug-in ist der Beleg für den Prüfer.

| Nr. | Ab | Prüfung | Erwartung | Wenn es abweicht | Ergebnis |
|---|---|---|---|---|---|
| 9.1 | M1 | In der Umgebung, in der das Plug-in zuerst registriert wird, die Kennungen der Nachrichten lesen: `sdkmessages?$select=name,sdkmessageid` für Create, Update, Delete, Retrieve und Restore. In einer zweiten Umgebung wiederholen. | Die Kennungen für Create, Update, Delete und Retrieve stehen so in `SDK_MESSAGE_IDS` des Paketprüfers. Die Kennung für Restore ist in beiden Umgebungen dieselbe. Sie gehört zur Plattform, nicht zur Umgebung, und wird hier eingetragen. | Restore in `SDK_MESSAGE_IDS` eintragen (`.github/scripts/check-release-package.py`), mit dieser Prüfung als Quelle; der Test, der ihr Fehlen festhält, wird umgestellt. Vorher erkennt der Prüfer den Wächter nicht als vollständig. Weicht eine Kennung zwischen den Umgebungen ab: Der Prüfer kann die Nachricht nicht an der Kennung erkennen. Dann legt das Paket-Arbeitspaket fest, woran sonst. | |
| 9.2 | M1 | Die Lösung mit registriertem Plug-in unverwaltet exportieren, entpacken und mit dem vergleichen, was `read_text_plugin` liest: `PluginAssembly` mit `FullName` samt `PublicKeyToken`, `FileName` unter `PluginAssemblies/`, `PluginType` mit `Name`; je Schritt `SdkMessageProcessingStepId`, `SdkMessageId`, `PluginTypeName`, `PrimaryEntity`, `Stage`, `Mode`, `FilteringAttributes`; die Wurzelkomponenten vom Typ 91 und 92. | Jede Angabe steht im Export, wo der Prüfer sie sucht. Er nimmt das gebaute Paket ohne Warnung an. | Der Prüfer wird nach dem echten Export gerichtet, nicht umgekehrt, und bekommt den Ausschnitt als Testfall. Bis dahin lehnt er ab, was er nicht als vollständig erkennt, und kein Paket mit den Rollen wird veröffentlicht. | |
| 9.3 | M1 | Nach dem Import des verwalteten Pakets die Schritte ansehen. | Sechs Schritte auf `ayonto_text`, Nachricht und Stufe wie in Vertrag §6.2. Alle aktiv, synchron, im Kontext des aufrufenden Benutzers, ohne Filterspalten. Die Assembly ist signiert und läuft in der Sandbox. | Die Registrierung in der Lösungsquelle korrigieren, nicht in der Umgebung. Ein Schritt mit Identitätswechsel verfälscht `UserId` und damit jede Rechteprüfung: kein Release. | |
| 9.4 | M1 | Ein Paket ohne Plug-in, aber mit den Rollen, in eine Umgebung importieren, in der das Plug-in läuft: ein älteres Paket oder ein Probe-Paket (`…-NOT-FOR-RELEASE`), als Update und als Upgrade. | Festhalten, ob der Import die Schritte entfernt oder deaktiviert. | Entfernt er sie, stehen die Rollen danach ohne Wächter da. Die Installationsanleitung verbietet dann, ein Paket ohne Plug-in in eine Umgebung mit Rolleninhabern zu importieren. | |

### 10. Klartext, Hash und Export

| Nr. | Ab | Prüfung | Erwartung | Wenn es abweicht | Ergebnis |
|---|---|---|---|---|---|
| 10.1 | M1 | In eine einzeilige und eine mehrzeilige Host-Spalte speichern, über das Formular mit dem Standard-Steuerelement und über die Web-API: Text mit Leerzeichen, Tabulator und Zeilenenden am Anfang und am Ende; Text mit zerlegten Umlauten (`a` + U+0308) und mit zusammengesetzten; Text mit U+00A0. Danach den Wert Zeichen für Zeichen lesen. 4.11 und 4.12 prüfen dasselbe für `ayonto_text`; hier geht es um die Host-Spalte. | Der Wert kommt unverändert zurück: kein Leerraum abgeschnitten, die Unicode-Form nicht angeglichen. Der Hash über den gelesenen Wert ist der Hash über den gesendeten. | Verändert Plattform oder Formular den Wert, passt nach jedem Speichern über das Formular keine Fassung mehr. Dann nimmt der Klartext-Kern genau diese Veränderung in seine Regeln auf, mit neuer Regelversion (Vertrag §11, §14 Punkt 3). Festhalten, welche Zeichen betroffen sind und auf welchem Weg. | |
| 10.2 | M1 | Das Plug-in rechnet in der Sandbox (.NET Framework 4.8) alle Fälle aus `testvectors/plain-text-hash.json`. | Jeder Hash stimmt, auch für einzelne Surrogate, zerlegte Umlaute und gemischte Zeilenenden. | Fehler im Plug-in, nicht in den Regeln. Kein M1, bis alle stimmen: Ein abweichender Hash macht jede Fassung des Felds unlesbar. | |
| 10.3 | M1 | Einen Datensatz über eine Word-Vorlage und als PDF exportieren. Seine Host-Spalte enthält kanonischen Klartext mit `＆nbsp;` (mit U+FF06), U+00A0, `‹b›`, einem einzelnen `&` und Tabulatoren. Gegenprobe mit einem Wert, der von außen in die Spalte geschrieben wurde: `&nbsp;`, `&#160;`, `<b>` und, soweit die Spalte sie annimmt, Steuerzeichen. | Im kanonischen Text verschwindet nichts, und nichts wird umgedeutet: `＆nbsp;` steht als diese Zeichen im Dokument, U+00A0 bleibt ein geschütztes Leerzeichen, `‹b›` bleibt sichtbar. Der Export scheitert nicht. Für die Gegenprobe notieren, was der Export aus jeder Folge macht. | Verschwindet im kanonischen Text etwas, oder scheitert der Export daran: Die Regeln des Klartext-Kerns decken den Fall nicht. Zeichen und Exportweg gehen an den Kern; die Regeln bekommen eine neue Version, und das Control schreibt betroffene Spalten neu (`columnNeedsRewrite`, Vertrag §11). | |
| 10.4 | M1 | Eine Host-Spalte mit Höchstlänge 2.000 und eine mit mehr als 10.000 einbinden. Text an der Grenze der Spalte speichern, mit Zeichen außerhalb der Grundebene (Emoji), über das Control und über die Web-API. | Die Plattform zählt die Länge wie der Vertrag, in UTF-16-Einheiten. Einen Klartext, den das Control zulässt, nimmt die Spalte an. | Zählt die Plattform anders, scheitert das Speichern an der Spalte, nachdem alle Prüfungen bestanden sind. Dann zählen Kern und Bearbeitung so wie die Plattform (§9.1, §11). | |

### 11. Papierkorb und Deinstallation

| Nr. | Ab | Prüfung | Erwartung | Wenn es abweicht | Ergebnis |
|---|---|---|---|---|---|
| 11.1 | M1 | Den Papierkorb der Umgebung einschalten. Den Schritt auf `Restore`, Stufe 10, für `ayonto_text` registrieren. Eine Dienstzeile und eine Anfragezeile löschen und aus dem Papierkorb wiederherstellen. | Der Schritt lässt sich registrieren. Jede Wiederherstellung endet mit `PROTOCOL_RESTORE`; die Zeile bleibt gelöscht. | Lässt sich der Schritt nicht registrieren, oder läuft er nicht: Die Sperre fällt aus §6.2, aus `steps` und damit aus dem, was der Paketprüfer verlangt. §7 nennt den Papierkorb dann als Lücke, und die Installationsanleitung verlangt, ihn für `ayonto_text` auszuschalten, soweit die Umgebung das je Tabelle zulässt. | |
| 11.2 | M1 | Zeilen löschen, sodass sie im Papierkorb liegen. Dann die verwaltete Lösung deinstallieren und den Papierkorb ansehen. | Der Papierkorb zeigt keine Zeilen der Tabelle mehr. | Bleiben Zeilen: Vertrag §8.3 und die Deinstallationsanleitung nennen die Frist und den Weg, den Papierkorb vorher zu leeren. Gelöschte Inhalte überdauern die Deinstallation sonst um bis zu 30 Tage. | |
| 11.3 | P2 | `ayonto_text` in die Ausnahmeliste der Hierarchiesicherheit eintragen (3.10), dann deinstallieren und die Einstellung ansehen. | Kein Rest in der Einstellung. | Bleibt ein Eintrag oder scheitert die Deinstallation daran: Die Anleitung nennt das Entfernen als Schritt vor der Deinstallation (§8.3). | |
| 11.4 | M1 | Deinstallieren, während das Control auf einem Host-Formular an eine Spalte gebunden ist. | Die Deinstallation scheitert an der Abhängigkeit und nennt das Formular (§8.3). | Gelingt sie trotzdem: festhalten, was das Formular danach zeigt. Die Anleitung verlangt das Entfernen der Bindung in jedem Fall. | |
| 11.5 | M1 | Nach der Deinstallation ansehen, was von der Lösung bleibt: Systemaufträge (Index des Schlüssels), Einträge im Plug-in-Ablaufprotokoll. | Wie in Vertrag §8.3: Sie bleiben bis zum Ende ihrer Aufbewahrung und enthalten keinen Inhalt. | Enthält ein Eintrag Inhalt eines Felds: Fehler im Plug-in (§6.12), kein Release. Bleibt anderes zurück, kommt es in die Tabelle in §8.3. | |

### 12. Vorgemerkt für die Zustellung (M2)

Die Zustellung ist nicht Teil des ersten Meilensteins. Diese Punkte stehen hier,
damit die offenen Annahmen aus Vertrag §14 nicht verloren gehen.

| Nr. | Ab | Prüfung | Erwartung | Wenn es abweicht | Ergebnis |
|---|---|---|---|---|---|
| 12.1 | M2 | Den Systemauftrag eines asynchronen Schritts auf `ayonto_text` ansehen: Was vom Kontext liegt in der Umgebung, und wer kann es lesen? | Kein Inhalt eines Felds, nur Kennungen und Status (Vertrag §14 Punkt 13). | Der Auslöser wird so gewählt, dass der Kontext keine Inhaltsspalte trägt: Schritt auf Update, gefiltert auf die Kanalstatus-Spalten (§14 Punkt 2). | |
| 12.2 | M2 | Als SYSTEM eine In-App-Benachrichtigung für einen Benutzer anlegen, mit der größten Lebensdauer, die die Einstellung erlaubt (90 Tage). | Gelingt. Die Lebensdauer wird angenommen. Nötige Rechte notieren. | Nimmt die Plattform weniger an: Obergrenze der Einstellung im Vertrag senken (§9.2). Fehlen Rechte: in die Installationsanleitung. | |
