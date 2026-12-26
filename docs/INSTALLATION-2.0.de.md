# Ayonto Mention 2 installieren

Für Systemadministratoren einer Dataverse-Umgebung mit modellgesteuerten Apps. Die Anleitung
gilt für alle Versionen 2.x. Was erst ab 2.1 geht, ist so gekennzeichnet.
Zuerst in eine Entwicklungsumgebung, dann Test, dann Produktion.

> **Was erprobt ist:** Version 2.0.0.0 ist in einer Entwicklungsumgebung importiert, als Update einer
> Vorversion. Schritte und Schlüssel waren danach aktiv, und ein Feld speicherte Fettschrift,
> Liste und Link. Mit 2.2.1.0 waren dort Textfeld, Leiste und eine Erwähnung als Pille zu sehen; eingefügte
> Bilder kamen nicht an, was 2.2.1.1 behebt. Alles andere, auch Zustellung und Deinstallation, ist gegen eine
> nachgebaute Plattform geprüft und in einer Umgebung noch nicht Punkt für Punkt. Was nur eine Umgebung zeigt,
> steht in der [Prüfliste](ZIELUMGEBUNG-PRUEFLISTE.md).
>
> **Bis Punkt 9.3 der Prüfliste bestanden ist, gilt deshalb:** nur in Entwicklungsumgebungen
> importieren und die Rollen nur Testbenutzern geben.

**Inhalt:** [Importieren](#1-importieren) · [Textfeld einschalten](#2-ein-textfeld-einschalten) ·
[Team berechtigen](#3-team-berechtigen) · [Formular](#4-das-feld-auf-das-formular-setzen) ·
[Ausprobieren](#5-ausprobieren) · [Erwähnungen](#6-erwähnungen-einschalten) ·
[Update und Rückweg](#update-von-20-und-der-weg-zurück) · [Wechsel von 1.x](#wechsel-von-1x) ·
[Deinstallieren](#deinstallieren)

## Was die Lösung mitbringt

- das Feld-Steuerelement „Ayonto Mention“
- die eigene Tabelle `ayonto_text` für Formatierung, Einstellungen und Erwähnungen
- ein signiertes Plug-in mit sechs Schritten auf dieser Tabelle: Fünf bewachen und bedienen
  sie, der sechste stellt ab 2.1 Erwähnungen zu
- zwei Rollen: „Ayonto Text – Benutzer“ und „Ayonto Text – Verwaltung“
- ab 2.0.1 die Einrichtungsseite: drei Webressourcen unter `ayonto_/mention/`
- unverändert die Tabellen `ayonto_mention` und `ayonto_mentionevent` aus 1.x; 2.x liest und schreibt sie nicht

An den Tabellen des Kunden ändert sie nichts. In der Textspalte steht reiner Text,
wie er auch im PDF erscheint.

## 1. Importieren

`AyontoMention_<Version>_managed.zip` aus dem
[neuesten Release](https://github.com/Ayonto-Digital-Solutions/ayonto-mention/releases/latest)
herunterladen und importieren. Der Import endet ohne Fehler; im Importprotokoll steht je Rolle ein
Hinweis (`0x80048017`), dass `IsInherited` übergangen wird.

**Für Test und Produktion gilt die Reihenfolge:** zuerst AyontoMention, danach die Lösung,
deren Formular das Steuerelement trägt. Andersherum bricht der Import ab, weil das Formular
ein Steuerelement nennt, das es dort noch nicht gibt.

Danach die **Einrichtungsseite** öffnen, in einem eigenen Browser-Tab und in derselben
Anmeldung wie die App:

```
https://<umgebung>/WebResources/ayonto_/mention/setup.html
```

`<umgebung>` ist die Adresse, unter der auch die App läuft. Oben steht, in welcher Umgebung
du bist; Produktion ist rot. Das Öffnen ändert keine Einstellung, und jede Änderung fragt vorher nach.

Die Seite hat die Bereiche **Start**, **Felder**, **Formulare**, **Zugriff** und **Hilfe**. Unter **Start**
stehen fünf Schritte, und offen ist immer nur der nächste: Installation, Textfeld einschalten, Team
berechtigen, Feld auf das Formular setzen, Ausprobieren. Die Abschnitte 1 bis 5 dieser Anleitung zählen genauso.
Den Stand liest die Seite jedes Mal aus der Umgebung; im Browser merkt sie sich nichts.

Schritt 1 „Installation“ ist eine Zeile mit „Alles in Ordnung“, wenn alles stimmt; bei Gelb oder Rot
klappt er auf. Rot hält an, Gelb ist ein Hinweis. Die einzelnen Prüfpunkte stehen unten unter
**Technische Prüfung ansehen**. Nach dem Import müssen diese grün sein:

| Zeile | Was dahinter steht |
|---|---|
| Lösung AyontoMention | die installierte Version |
| Plug-in-Schritte | die Schritte auf `ayonto_text`, **alle aktiv**: Create (Stufe 10 und 20), Update (10), Delete (10), Retrieve (40), ab 2.1 dazu Update (40, asynchron) |
| Schlüssel | `ayonto_text_ak_key` ist „Active“. Seinen Index baut Dataverse erst nach dem Import auf. Bis dahin lehnt das Plug-in jede Anfrage ab. |
| Rollen | Beide sind da, und die Mitgliedsvererbung ist eingeschaltet (englisch „Direct User (Basic) access level and Team privileges“). Nur so wirkt eine Rolle auch über ein Team. |

Ist einer der ersten fünf Schritte nicht aktiv, hier aufhören und keine Rolle zuweisen: Sie sind
der Schutz der Tabelle, und die Seite sperrt so lange jede Änderung. Ist es nur der sechste,
`delivery`, funktioniert die Formatierung, aber niemand wird benachrichtigt. „Nicht prüfbar“
heißt, dass dir das Leserecht für diesen Punkt fehlt oder die Umgebung nicht geantwortet hat.

### Dasselbe ohne die Seite nachsehen

Das Skript liest nur und ändert nichts. Die App als Systemadministrator öffnen, die Entwicklertools
des Browsers öffnen und das Skript in die Konsole einfügen. Dort muss, wie bei allen Skripten dieser
Anleitung, der oberste Rahmen der Seite ausgewählt sein (meist „top“):

```js
// Stand nach dem Import
(async () => {
  const lies = async (pfad) => {
    const antwort = await fetch("/api/data/v9.2/" + pfad, { headers: { Accept: "application/json" } });
    if (!antwort.ok) throw new Error(antwort.status + " bei " + pfad.split("?")[0]);
    return (await antwort.json()).value;
  };
  const zeige = async (name, frage) => {
    try { console.log(name + ": " + (await frage())); }
    catch (fehler) { console.log(name + ": nicht lesbar, " + fehler.message); }
  };

  await zeige("Version", async () => (await lies(
    "solutions?$select=version&$filter=uniquename eq 'AyontoMention'")).map((s) => s.version).join());
  await zeige("Schritte", async () => {
    const schritte = await lies(
      "sdkmessageprocessingsteps?$select=name,stage,mode,statecode&$filter=startswith(name,'Ayonto Mention: ')");
    return schritte.length + ", davon aktiv " + schritte.filter((s) => s.statecode === 0).length + " ("
      + schritte.map((s) => s.name.slice(16) + " " + s.stage + (s.mode === 1 ? " asynchron" : "")
        + (s.statecode === 0 ? "" : " AUS")).sort().join(", ") + ")";
  });
  await zeige("Schlüssel", async () => (await lies(
    "EntityDefinitions(LogicalName='ayonto_text')/Keys?$select=LogicalName,EntityKeyIndexStatus"))
    .map((k) => k.LogicalName + " " + k.EntityKeyIndexStatus).join());
  await zeige("Rollen", async () => [...new Set((await lies(
    "roles?$select=name,isinherited&$filter=startswith(name,'Ayonto Text')"))
    .map((r) => r.name + " " + r.isinherited))].sort().join(", "));
})();
```

So sieht es mit 2.2 aus, wenn alles stimmt. Mit 2.0 sind es fünf Schritte, ohne `delivery`:

```
Version: 2.2.1.1
Schritte: 6, davon aktiv 6 (deleteProtection 10, delivery 40 asynchron, guard 10, processing 20, result 40, writeProtection 10)
Schlüssel: ayonto_text_ak_key Active
Rollen: Ayonto Text – Benutzer 1, Ayonto Text – Verwaltung 1
```

## 2. Ein Textfeld einschalten

Das Feld arbeitet nur in Textspalten, die eingeschaltet sind; die Einrichtungsseite nennt eine solche
Spalte ein **Feld**. Geeignet sind ein- und mehrzeilige Textspalten ohne Rich-Text-Format und ohne
Spaltensicherheit.

Unter **Start**, Schritt 2 „Textfeld einschalten“: Tabelle und Textfeld wählen, mit **Text formatieren** und
**Personen mit @ erwähnen** festlegen, was das Feld können soll (mindestens eines davon), dann
**Einschalten …**. Die Frage davor nennt, was eingeschaltet wird und wie eine erwähnte Person davon
erfährt. Schritt 2 speichert nur diese Werte; was für dasselbe Feld unter **Felder** noch offen ist, bleibt
dort, und die Seite sagt, wie viel es ist. Bilder schaltest du nicht hier ein, sondern unter **Felder**
([Bilder im Text](#bilder-im-text)). Weitere Felder richtest du mit **Weiteres Feld einrichten** ein. Dafür brauchst du die
Rolle „Ayonto Text – Verwaltung“ oder Systemadministrator-Rechte ([Abschnitt 3](#3-team-berechtigen)).

Nur geeignete Spalten lassen sich einschalten. Beim Ausschalten bleiben Einstellungen, Vorlagen
und Texte erhalten. Hat jemand die Einstellungen inzwischen geändert, speichert die Seite
nicht, sondern zeigt die fremde Änderung. Eine Ausnahme: Richten zwei Personen dieselbe
Spalte im selben Moment zum ersten Mal ein, gilt die spätere Speicherung, und die Seite sagt es.

Die Liste aller eingeschalteten Spalten sieht nur, wer alle Zeilen von `ayonto_text` lesen
darf, etwa ein Systemadministrator. Mit der Rolle „Verwaltung“ allein sagt die Seite das und
lässt dich eine Spalte direkt auswählen.

**Eine Spalte nachträglich schützen:** erst ausschalten, dann die Spaltensicherheit einschalten, dann
aufräumen. Sonst bleiben Kopien ihres Texts in `ayonto_text`. Wie das geht, steht in
[`powerplatform/README.md`](../powerplatform/README.md#notes-for-administrators), „Protecting a column later“.

**In die nächste Umgebung übertragen:** Einstellungen wandern nicht mit der Lösung. Ist in der
Entwicklungsumgebung alles eingerichtet, gibt es unter **Start** „Für die nächste Umgebung herunterladen“.
In der nächsten Umgebung wählst du bei Schritt 2 **Einstellungsdatei einlesen …** und die Datei;
die Seite führt dafür in den Bereich **Felder** und danach zurück zu **Start**. Eine Vorschau zeigt je
Spalte, was sich ändert; gespeichert wird erst danach.

- **Die Datei muss vollständig sein.** Lade sie als Systemadministrator herunter. Die Seite zählt danach die
  Spalten in der Datei auf; auch ausgeschaltete gehören dazu, wenn sie Einstellungen haben. Mit der Rolle
  „Verwaltung“ allein sind es nur die, die du in dieser Sitzung geöffnet hast.
- **Zwei Werte gelten nur in ihrer Umgebung:** der Absender der E-Mail und die App für den Link. Gibt es die
  Warteschlange der Datei in der Zielumgebung nicht, wählst du ab 2.1 in der Vorschau je Spalte eine andere. Die ID der App
  prüft die Seite nicht: Setze nach dem Einlesen die der Zielumgebung ein.

### Was eine Spalte kann

Ab 2.1 entscheiden zwei Schalter. Ist nichts anderes gespeichert, hat eine Spalte Formatierung und
keine Erwähnungen; Spalten aus 2.0 arbeiten nach dem Update genauso weiter.

| Formatierung (`markdown.enabled`) | Erwähnungen (`mentions.enabled`) | Das Feld ist |
|---|---|---|
| ja | nein | formatierter Text |
| ja | ja | formatierter Text mit Erwähnungen |
| nein | ja | reiner Text mit Erwähnungen |
| nein | nein | ein einfaches Textfeld |

Ab 2.2.1 kommen **Bilder** (`images.enabled`) dazu: zuerst aus, und nur zusammen mit Formatierung
([Bilder im Text](#bilder-im-text)).

Formatierung auszuschalten löscht zunächst nichts: Ein Text, den niemand ändert, hat seine Formatierung nach dem
Wiedereinschalten zurück. Wird er in der Zwischenzeit geändert, kann sie für den ganzen Text verloren gehen: sofort, wenn im
alten oder neuen Text jemand erwähnt ist, sonst frühestens nach sieben Tagen. Schalte sie also nicht zur Probe aus.

### Einstellungen ändern

Unter **Felder** das Feld wählen. Oben steht „Was soll das Feld können?“ mit den Schaltern
**Text formatieren**, **Bilder einfügen** (ab 2.2.1) und **Personen mit @ erwähnen**. Sind
Erwähnungen aus, ist das alles. Sind sie an, folgt „Wie erfährt die Person davon?“ mit **In der App**,
**Per E-Mail** (mit Absender) und **Datensatz lesen lassen**. Eigene Texte stehen unter **Texte anpassen**,
Grenzen unter **Weitere Einstellungen**. Vor dem Speichern zeigt die Seite jede Änderung und fragt nach.

Es geht auch über die Datei, etwa für viele Spalten auf einmal: die Einstellungen herunterladen, in einem
Texteditor ändern, wieder einlesen, die Vorschau prüfen, übernehmen. Ist eine Spalte nicht angehakt, steht der
Grund daneben.

In der Datei steht je Spalte ein Block. Gekürzt:

```json
{
  "table": "account",
  "field": "description",
  "settings": {
    "enabled": true,
    "markdown": { "enabled": true },
    "mentions": { "enabled": false, "graceSeconds": 5 }
  }
}
```

Lehnt das Plug-in mit `SETTINGS_INVALID` ab, ist ein Name falsch geschrieben, ein Wert nicht
erlaubt, oder der Absender fehlt, obwohl E-Mail an ist. Ohne die Seite geht es von Hand:
[`powerplatform/README.md`](../powerplatform/README.md#sending-a-request-by-hand), „Sending a request by hand“.

### Bilder im Text

**Ab 2.2.1.** Unter **Felder** das Feld wählen und **Bilder einfügen** einschalten; die Seite fragt vorher nach.
Der Schalter ist zuerst aus und geht nur zusammen mit **Text formatieren**. Danach fügst du PNG, JPG und GIF
bis 10 MB ein: mit dem Knopf **Bild** in der Leiste (auf dem Telefon unter „Mehr“), aus der Zwischenablage oder
durch Hineinziehen, höchstens 10 auf einmal. Andere Formate, etwa HEIC, SVG oder PDF, nimmt das Feld nicht an.

Jedes Bild ist eine Zeile der Tabelle „Rich-Text-Anhang“ (`msdyn_richtextfile`), in der auch der
Rich-Text-Editor der Plattform seine Bilder ablegt. Im gewöhnlichen Text, in Ansichten, im PDF und im Export
steht dafür `[Bild: Dateiname (Kennung)]`, auch in einer englischen Umgebung.

Vor dem Einschalten solltest du wissen:

- **Wer die Tabelle lesen darf, kann jedes Bild öffnen, auch ohne Zugriff auf den Datensatz.** Für
  vertrauliche Bilder ist das Feld nicht geeignet.
- Zum Einfügen braucht eine Person das Recht, in dieser Tabelle Zeilen anzulegen, zu lesen und zu ändern, zum
  Ansehen das Recht zu lesen. Die Rollen von Ayonto Mention geben nichts davon.
- **Bilder bleiben gespeichert**, wenn du sie aus dem Text nimmst, den Datensatz löschst oder Ayonto Mention
  entfernst. Die Kennung im Text ist die der Zeile: Damit findest du ein Bild in der Tabelle und kannst es
  dort löschen. Bricht ein Hochladen ab, löscht das Feld die eben angelegte Zeile, wenn die Person das darf.
- Fotos werden unverändert abgelegt, auch mit dem Aufnahmeort, wenn das Telefon ihn speichert.
- Die Zeile nennt den Datensatz (`msdyn_parentid`) erst, wenn dessen Speichern feststeht. In seltenen Fällen
  bleibt das Feld leer; das Bild ist trotzdem da.
- Schaltest du Bilder wieder aus, bleiben die vorhandenen im Text zu sehen. Nur neue lassen sich nicht mehr
  einfügen.
- Fehlt die Tabelle in der Umgebung, sagt die Seite das beim Schalter.
- Ziehen kannst du ein Bild nur, wenn es markiert ist. Wird ein Text länger als 10.000 Zeichen, wird das Feld
  wie bisher ganz zu Text, auch die Bilder stehen dann als `[Bild: …]` da.

### Notweg ohne die Seite

Öffnet sich die Seite nicht, geht das Einschalten über die Konsole des Browsers: Die App
als Benutzer mit der Rolle „Verwaltung“ öffnen, Entwicklertools öffnen, das Skript
einfügen und Tabelle und Spalte anpassen (logische Namen, klein geschrieben):

```js
// Eine Spalte einschalten
(async () => {
  const tabelle = "account";
  const spalte = "description";

  const anfrage = async (art, felder) => {
    const id = crypto.randomUUID();
    await Xrm.WebApi.createRecord("ayonto_text", {
      ayonto_textid: id,
      ayonto_key: "r|" + id,
      ayonto_name: "r|" + id,
      ayonto_kind: 141440006,
      ayonto_schemaversion: 1,
      ayonto_requestkind: art,
      ayonto_recordtable: tabelle,
      ayonto_sourcefield: spalte,
      ...felder,
    });
    const zeile = await Xrm.WebApi.retrieveRecord("ayonto_text", id,
      "?$select=ayonto_requeststatus,ayonto_errorcode,ayonto_result");
    await Xrm.WebApi.deleteRecord("ayonto_text", id);
    if (zeile.ayonto_requeststatus === 141440003) throw new Error(zeile.ayonto_errorcode);
    if (zeile.ayonto_requeststatus !== 141440002) throw new Error("Das Plug-in ist nicht aktiv");
    return JSON.parse(zeile.ayonto_result);
  };

  try {
    const stand = await anfrage(141440001, {});
    if (stand.version > 0) {
      console.log("Schon eingerichtet, nichts geändert. Eingeschaltet: " + (stand.enabled ? "ja" : "nein"));
      return;
    }
    await anfrage(141440010, { ayonto_data: JSON.stringify({ enabled: true }) });
    console.log("Eingeschaltet");
  } catch (fehler) {
    console.log("Nicht eingeschaltet: " + fehler.message);
  }
})();
```

| Antwort | Bedeutung |
|---|---|
| Eingeschaltet | fertig |
| Schon eingerichtet | Für die Spalte gibt es schon Einstellungen; das Skript überschreibt sie nicht. Ändern: siehe „Einstellungen ändern“. |
| … `ADMIN_REQUIRED` | Dem Benutzer fehlt die Rolle „Verwaltung“. |
| … `COLUMN_NOT_SUPPORTED` | Die Spalte ist nicht geeignet, oder der Name stimmt nicht. |
| … `PROTOCOL_FIELDS` | Tabelle oder Spalte ist kein logischer Name, etwa wegen eines Großbuchstabens. |
| … `KEY_INDEX_INACTIVE` | Der Schlüssel aus Schritt 1 ist noch nicht aktiv. Warten und wiederholen. |
| … Das Plug-in ist nicht aktiv | Zurück zu Schritt 1. |
| … eine Meldung über fehlende Rechte | Dem Benutzer fehlen beide Rollen (Schritt 3). |

## 3. Team berechtigen

Ohne Rolle bleibt das Feld ein gewöhnliches Textfeld: Der Text wird gespeichert, die Formatierung nicht.
Deshalb kommt das Team **vor** dem Formular. Auf der Seite unter **Start**, Schritt 3 „Team berechtigen“,
oder unter **Zugriff**: Teams die Rollen geben. Hat noch kein Team eine, stehen dort gleich alle Teams.
Wer keine Sicherheitsrollen vergeben darf, liest bei Schritt 3, wen er
bitten muss, und macht mit Schritt 4 weiter. Personen mit einer direkt zugewiesenen Rolle zeigt die Seite
nur an; ihnen gibt man Rollen im Power Platform Admin Center. Die Rollen gelten für alle eingeschalteten Felder, nicht je Feld.

| Wer | Rolle | Auf der Seite |
|---|---|---|
| Alle, die das Feld benutzen | Ayonto Text – Benutzer | Felder benutzen |
| Wer Spalten einschaltet und einstellt | Ayonto Text – Verwaltung (enthält die Rechte der ersten) | Felder einrichten |

Ist eine Spalte an, aber niemand hat eine der beiden Rollen, weist die Seite darauf hin; Teams ohne
Mitglieder und deaktivierte Personen zählen dabei nicht. Systemadministratoren arbeiten auch ohne die Rolle.

Systemadministratoren und Rollen mit umgebungsweitem Leserecht
auf `ayonto_text` sehen alle Zeilen; anderen Rollen kein Recht an der Tabelle geben.
Rollen mit `prvBypassCustomBusinessLogic` oder `prvBypassCustomPlugins` umgehen den Schutz der
Tabelle: festhalten, welche das sind, und die Rechte nicht weiter vergeben.
Was sonst noch zu beachten ist, etwa bei Hierarchiesicherheit, steht in
[`powerplatform/README.md`](../powerplatform/README.md#notes-for-administrators), „Notes for administrators“.

**Papierkorb der Umgebung:** Das Paket sperrt das Wiederherstellen gelöschter
Zeilen noch nicht. Zeilen von `ayonto_text` dort nicht wiederherstellen.

## 4. Das Feld auf das Formular setzen

Auf der Seite zeigt **Start**, Schritt 4, den Weg und die zwei Werte zum Kopieren. Im Formulardesigner
bei der Textspalte das Steuerelement „Ayonto Mention“ hinzufügen und einstellen:

| Eigenschaft | So | Nicht so |
|---|---|---|
| Textspalte | die Spalte aus Schritt 2 | |
| Datensatz-ID | **An Tabellenspalte binden**, und zwar an den Primärschlüssel, etwa `accountid` | nicht an die Namensspalte, etwa `name`, und kein statischer Wert |
| Tabellenname | **Statischer Wert**: der logische Name der Tabelle, etwa `account` | nicht an eine Spalte binden, und nicht der Anzeigename |
| Mindesthöhe in Zeilen | nach Bedarf, Vorgabe 3 | |

Datensatz-ID und Tabellenname werden leicht verwechselt: Die **ID** ist je Datensatz eine andere, also
kommt sie aus einer Spalte. Der **Tabellenname** ist immer derselbe, also wird er eingetippt.

Die übrigen Eigenschaften (E-Mail, Teams, In-App) stammen aus 1.x, haben keine Wirkung mehr und sind seit 2.1 ausgeblendet.
Ob und wie eine erwähnte Person benachrichtigt wird, steht in den Einstellungen der Spalte ([Abschnitt 6](#6-erwähnungen-einschalten)).
Die Beschriftungen folgen der Sprache, die du in Power Apps eingestellt hast. Speichern und veröffentlichen,
dann auf der Seite **Jetzt prüfen**: Sie liest das Formular neu und sagt, ob nur noch das
Veröffentlichen fehlt oder ob es noch nicht richtig eingestellt ist. Wer Formulare nicht ändern darf,
findet an dieser Stelle dieselbe Anleitung zum Weitergeben.

**Kommt das Formular mit eurer Lösung** (Test und Produktion), setzt du das Steuerelement in der
Entwicklungsumgebung auf das Formular, exportierst dort die Lösung mit dem Formular und importierst sie
nach AyontoMention (Abschnitt 1). Von Hand in der Zielumgebung eingestellt, läge die Änderung über der
Lösung und verdeckte deren nächste Updates.

Auf der Seite unter **Formulare** steht danach für jedes Formular, ob Datensatz-ID und
Tabellenname richtig eingestellt sind; fehlt das Steuerelement noch, führt „Anleitung“ zu den zwei
Werten. Sitzt das Feld schon auf einem Formular, stehen sie darunter bei „… auf ein weiteres Formular
setzen“. Ist ein Formular falsch eingestellt, setzt **Korrigieren …** genau diese zwei Werte und
veröffentlicht die Tabelle. Dabei gilt:

- Vorher den Formulardesigner schließen. Sonst überschreibt er die Korrektur beim nächsten Speichern.
- Veröffentlicht wird die ganze Tabelle, auch andere offene Änderungen an ihr.
- Kommt das Formular nur aus einer verwalteten Lösung, steht dort statt des Knopfs ein Hinweis: Dann in der
  Entwicklungsumgebung korrigieren und die Lösung neu importieren.
- Kann die Seite nicht feststellen, woher das Formular kommt, bleibt der Knopf, mit einer Warnung. In Test und
  Produktion dann nicht korrigieren: Die Änderung läge über der Lösung und verdeckte deren nächste Updates.

## 5. Ausprobieren

Unter **Start**, Schritt 5: in der App einen Datensatz öffnen, im Feld `@` tippen, eine Person wählen und
speichern, dann ein Wort fett setzen und speichern. Die Person bekommt eine echte Nachricht, sag ihr kurz
Bescheid. Vorher im App-Designer unter **Einstellungen → Features** die In-App-Benachrichtigungen
einschalten ([Abschnitt 6](#in-der-app)). Erledigt ist der Schritt erst, wenn die Seite in der Umgebung
etwas davon lesen kann; sonst steht dort „bitte selbst prüfen“.

Ist alles eingerichtet, zeigt **Start** je Feld eine Karte: was das Feld kann, wie die Nachricht ankommt,
welche Teams die Rolle haben und auf welchen Formularen es liegt. Was die Seite mit deinen Rechten nicht
sehen kann, steht dort als offener Punkt und bekommt keinen Haken.

Genauer prüfen:

1. Datensatz öffnen und ins Feld klicken. Darüber steht die Leiste: zuerst die Textart („Normaler Text“
   oder eine von drei Überschriften), dann **F** (fett), **K** (kursiv), Markieren, Liste, nummerierte Liste, Checkliste,
   „@ Erwähnen“ (mit Erwähnungen), Link, Bild (mit Bildern), „Mehr“ (Durchstreichen, Zitat, Trennlinie, Code), Rückgängig,
   Wiederholen und rechts `</>` („Formatzeichen zeigen“). In einem schmaleren Feld stehen die Knöpfe
   ohne Beschriftung und Rückgängig und Wiederholen unter „Mehr“; in einem sehr schmalen, etwa auf dem
   Telefon, sind es noch weniger. Was fehlt, steht unter „Mehr“.
2. Text mit Fettschrift, einer Liste und einem Link schreiben, speichern. Beim Schreiben sind keine
   Formatzeichen zu sehen; `</>` zeigt sie und dann wieder den Text.
3. Aus dem Feld heraus klicken: Der Text steht fertig formatiert da, und Links lassen sich anklicken.
4. Neu laden: Die Formatierung ist noch da.
5. Die Spalte in einer Ansicht ansehen: reiner Text, keine Sternchen.
6. „Als PDF exportieren“: derselbe reine Text.
7. Mit Strg+S speichern und sofort weitertippen: Nichts geht verloren.
8. Mit einem Benutzer ohne die Rolle öffnen: Text lesbar und änderbar, mit Hinweis.

Zeigt sich etwas anderes:

- **Ein gewöhnliches Textfeld statt Leiste und Formatierung:** Die Spalte ist noch nicht eingeschaltet (Schritt 2),
  ihre Formatierung ist ausgeschaltet, oder der Tabellenname am Steuerelement nennt eine andere Tabelle (Schritt 4).
- **Keine Leiste, der Text ist aber formatiert:** Das Feld ist gesperrt oder du hast nur Leserecht. Unten steht dann
  „Dieses Feld kannst du nur lesen.“
- **„Dieses Feld ist nicht vollständig eingerichtet“:** Datensatz-ID oder Tabellenname stimmt nicht. Häufig ist der
  Spaltenname als fester Wert eingetragen, statt an die Spalte zu binden (Schritt 4). Die Einrichtungsseite
  zeigt unter „Formulare“, welcher Wert falsch ist.
- **„Formatierung ist zurzeit nicht verfügbar“:** Dem Benutzer fehlt die Rolle, das Plug-in ist nicht
  aktiv, oder der Schlüssel aus Schritt 1 ist es noch nicht. Danach die Seite neu laden.

Weicht etwas ab, bitte den genauen Wortlaut und den Fehlercode notieren. Was die Codes
bedeuten, steht auf der Einrichtungsseite unter **Hilfe → Fehlercodes**.

## 6. Erwähnungen einschalten

**Ab 2.1.** Wer `@` tippt, wählt eine Person aus einer Liste, in einem Feld mit Formatierung auch über den
Knopf „@ Erwähnen“. Im Text steht sie als Pille mit ihren Initialen. Sie erfährt es in der App oder per E-Mail.
Teams folgt mit einem eigenen Release; die Einstellungen `mentions.teams` bewirken bis dahin nichts, ebenso
`mentions.retentionDays`.

Eingeschaltet werden sie beim Einrichten (**Start**, Schritt 2, **Personen mit @ erwähnen**) oder später unter
**Felder** beim Feld. Ab da werden echte Personen benachrichtigt, sobald jemand sie erwähnt. Mehr ist für
Benachrichtigungen in der App an der Spalte nicht nötig.

### In der App

Die App muss In-App-Benachrichtigungen eingeschaltet haben: die App im App-Designer öffnen,
**Einstellungen → Features → In-App-Benachrichtigungen** (englisch „In-app notifications“) einschalten,
speichern und die App veröffentlichen
([Microsoft Learn](https://learn.microsoft.com/power-apps/developer/model-driven-apps/clientapi/send-in-app-notifications)).

### E-Mail

E-Mail ist zuerst aus. Sie geht von einer **Warteschlange** aus, nie vom Postfach der Person, die erwähnt.

1. Eine Warteschlange mit E-Mail-Adresse anlegen oder eine vorhandene nehmen.
2. Ihr Postfach muss senden dürfen: Im Power Platform Admin Center die Umgebung öffnen, dann
   **Einstellungen → E-Mail → Postfächer**, Ansicht der aktiven Postfächer. Das Postfach der Warteschlange
   auswählen, **E-Mail genehmigen** (englisch „Approve Email“), danach **Postfach testen und aktivieren**
   („Test & Enable Mailbox“). Zum Genehmigen genügt die Rolle Systemadministrator allein womöglich nicht; welche Rechte nötig
   sind, steht bei [Microsoft](https://learn.microsoft.com/power-platform/admin/connect-exchange-online).
3. Auf der Seite unter **Felder** das Feld wählen, **Per E-Mail** einschalten und unter „Absender“ die
   Warteschlange wählen. Ohne Absender lässt sich E-Mail nicht einschalten.
4. **Beim Absender steht, was Dataverse über sein Postfach weiß.** Rot heißt: Sehr wahrscheinlich geht nichts hinaus, etwa
   weil die Adresse nicht genehmigt ist. Speichern kannst du trotzdem und das Postfach danach in Ordnung bringen.
   „Nicht prüfbar“ heißt meist, dass du das Postfach nicht lesen darfst; ein Systemadministrator sieht es.
5. **Einmal ausprobieren.** Eine zweite Person erwähnen, die eine E-Mail-Adresse hat, und nachsehen, ob die Nachricht ankommt.
   Kommt keine an, hilft das Skript unter „Nachsehen, was zugestellt wurde“. Steht dort „gesendet, noch nicht bestätigt“ und
   kommt trotzdem nichts an, das Postfach prüfen: Dass Dataverse aufgegeben hat, erfährt das Werkzeug erst beim Aufräumen.

### Weitere Einstellungen

Auf der Seite stehen die Texte unter **Texte anpassen** und die Grenzen unter **Weitere Einstellungen**.
In der Einstellungsdatei heißen sie so:

| Einstellung | Vorgabe | Bedeutung |
|---|---|---|
| `mentions.graceSeconds` | 5 | So viele Sekunden nach der Auswahl wird die Person benachrichtigt, beim Speichern und beim Verlassen des Felds sofort. Wer das Formular danach ohne Speichern schließt, hat sie trotzdem benachrichtigt. 0 bis 60 |
| `mentions.appId` | leer | ID der App, in der der Link den Datensatz öffnet. Sie steht hinter `appid=` in der Adresszeile der App |
| `mentions.inApp.enabled` | `true` | Benachrichtigung in der App |
| `mentions.inApp.title`, `.body` | leer | eigener Titel und Text, höchstens 200 und 1000 Zeichen. Verschickt werden vom Text höchstens 500, der Rest wird abgeschnitten |
| `mentions.inApp.expiryDays` | 14 | nach so vielen Tagen verschwindet die Benachrichtigung. 1 bis 90 |
| `mentions.email.subject`, `.body`, `.linkText` | leer | eigener Betreff, Text und Linktext, höchstens 200, 4000 und 200 Zeichen |
| `mentions.maxPerInitiatorPerHour` | 30 | so viele Personen kann jemand je voller Stunde erwähnen, über alle Spalten gezählt. 1 bis 500 |
| `mentions.cooldownMinutes` | 60 | so lange wird dieselbe Person am selben Datensatz nicht noch einmal benachrichtigt. 0 bis 10080 |
| `mentions.maxRecipientsPerField` | 20 | so viele offene Erwähnungen hat ein Feld höchstens. 1 bis 200 |

**Texte.** In eigenen Texten stehen `{{actor}}` (wer erwähnt hat), `{{record}}` (Name des Datensatzes),
`{{table}}` und `{{field}}`. Die Seite fügt sie auf Klick ein und warnt vor einem Platzhalter, den es nicht gibt. Ist ein Text leer, gilt der Standardtext, auf Deutsch oder Englisch, je nach
Sprache der erwähnten Person, sonst auf Englisch. Aus dem Feld selbst enthält keine Nachricht etwas. Den Namen des
Datensatzes nennt sie nur Personen, die ihn lesen dürfen; sonst steht dort der Name der Tabelle, ebenso, wenn das Feld
selbst der Name ist oder die Spalte mit dem Namen geschützt ist.

### Freigaben: erst die Beziehungen ansehen

Mit **Datensatz lesen lassen** (`mentions.share.enabled`) bekommt eine erwähnte Person Lesezugriff, wenn sie
den Datensatz noch nicht lesen kann und wer erwähnt ihn teilen darf. **Die Vorgabe ist nein.**

**Bevor du es einschaltest:** Dataverse kann eine Freigabe an untergeordnete Datensätze weitergeben, etwa von einer
Firma an ihre Aktivitäten. Dann liest die Person mehr als den einen Datensatz. Die Seite nennt die Tabellen, an die
Dataverse weitergibt, soweit du die Beziehungen lesen darfst, und verlangt ein Häkchen, dass du das geprüft hast. Sie
nennt nur die erste Stufe: Von einer genannten Tabelle kann es weitergehen. Ob auch das Zurücknehmen dort ankommt,
bestimmt eine eigene Einstellung der Beziehung (`Unshare`), die die Seite nicht prüft
([Microsoft Learn](https://learn.microsoft.com/power-apps/developer/data-platform/configure-entity-relationship-cascading-behavior)).
Probiere es zuerst in der Entwicklungsumgebung aus.

- Datensätze von Tabellen, die der Organisation gehören, lassen sich nicht freigeben.
- Eine vergebene Freigabe bleibt, auch wenn der Name später aus dem Text verschwindet. Zurücknehmen lassen sich nur
  alle auf einmal, auf der Seite unter „Hilfe“ ([Deinstallieren](#deinstallieren)).

### Wer die Benachrichtigungen lesen kann

- **E-Mail.** Bis ihr Versand bestätigt ist, liegt sie als Aktivität in der Umgebung. Wer dort alle E-Mails lesen
  darf, sieht sie, mit dem Namen des Datensatzes im Betreff. Danach wird sie gelöscht. Bestätigt wird beim nächsten
  Aufräumen, etwa einmal am Tag, sofern jemand ein Formular mit dem Feld öffnet. Auch danach kann der Betreff noch zu
  finden sein: im Papierkorb der Umgebung, wenn er eingeschaltet ist, und im Überwachungsprotokoll, wenn E-Mails überwacht
  werden. Wem das zu viel ist, der setzt Betreff und Text ohne `{{record}}`.
- **Verlauf.** Jede Erwähnung bleibt als Zeile in `ayonto_text`, mit den verschickten Texten. Lesen kann sie nur, wer
  alle Zeilen der Tabelle lesen darf. Eine Ansicht dafür gibt es noch nicht.
- Verweigert die Umgebung das Löschen einer E-Mail-Aktivität, bleibt sie liegen. Sie gehört SYSTEM und hat keinen
  Bezug; ein Administrator muss sie von Hand entfernen.

### Prüfen

1. In einem gespeicherten Datensatz `@` tippen, eine zweite Person auswählen, speichern. Im Feld steht sie
   als Pille mit ihren Initialen, in der Spalte als `@` und Name.
2. Diese Person öffnet die App: Unter der Glocke steht die Benachrichtigung, und ihr Link öffnet den Datensatz.
3. Den Datensatz neu laden und wieder speichern: Es kommt keine zweite Nachricht.

Zeigt sich etwas anderes:

- **`@` bietet keine Liste an:** Erwähnungen sind für die Spalte aus, oder davor steht ein Zeichen, nach dem sich die Liste
  nicht öffnet. Sie öffnet sich am Textanfang, nach Leerraum und nach einer öffnenden Klammer, auch mit
  bis zu acht Formatierzeichen dazwischen (`**@`), nie in Code oder in einem Linkziel. Auch hinter dem Namen dürfen
  Formatierzeichen stehen (`**@Name**`).
- **Ein Hinweis am Feld nennt jemanden, der nicht benachrichtigt wird:** Das Plug-in hat die Erwähnung nicht angenommen. Den Grund
  nennt der Hinweis. Steht dort gleich nach dem ersten Speichern eines neuen Datensatzes „Die Benachrichtigung konnte nicht
  eingerichtet werden“, hat ein Plug-in oder eine Geschäftsregel den Text beim Speichern geändert. Das Feld kann dann nicht
  sicher sagen, zu welchem Datensatz die Person gehört. Wähle sie noch einmal aus.
- **Kein Hinweis, aber auch keine Nachricht:** Dafür gibt es mehrere Gründe. Die Person ist in diesem Feld schon erwähnt; dann
  erfährt sie es kein zweites Mal, bis der Text einmal ohne ihren Namen gespeichert wurde. Die Zustellung wartet noch oder ist gescheitert; dann hilft der nächste Abschnitt. Oder die
  Anmeldung kam nicht an; dann steht dort keine Zeile, und das Feld versucht es beim nächsten Speichern noch einmal,
  solange das Formular offen ist.
- **Dich selbst** kannst du nicht erwähnen, das Plug-in lehnt es ab. Zum Prüfen braucht es eine zweite Person.

### Nachsehen, was zugestellt wurde

Das Skript zeigt die letzten zehn Erwähnungen, ohne Namen und Texte, und ändert nichts. Die App als
Systemadministrator öffnen und das Skript in die Konsole einfügen:

```js
// Die letzten zehn Erwähnungen
(async () => {
  const kanal = { 141440001: "aus", 141440002: "wartet", 141440003: "zugestellt",
    141440004: "gescheitert", 141440005: "übersprungen", 141440006: "gesendet, noch nicht bestätigt" };
  const freigabe = { 141440001: "keine", 141440002: "wartet", 141440003: "nicht nötig", 141440004: "vergeben",
    141440005: "zurückgenommen", 141440006: "nicht erlaubt", 141440007: "gescheitert" };
  const lies = (daten) => {
    try { return JSON.parse(daten).delivery ?? {}; }
    catch { return {}; }
  };
  const { entities } = await Xrm.WebApi.retrieveMultipleRecords("ayonto_text",
    "?$select=ayonto_recordtable,ayonto_sourcefield,ayonto_deliveryrequestedon,"
    + "ayonto_inappstatus,ayonto_emailstatus,ayonto_sharestatus,ayonto_data"
    + "&$filter=ayonto_kind eq 141440004&$orderby=ayonto_deliveryrequestedon desc&$top=10");
  if (entities.length === 0) console.log("Keine Erwähnungen, oder dir fehlt das Leserecht für alle Zeilen");
  for (const zeile of entities) {
    const details = lies(zeile.ayonto_data);
    const stand = (wort, teil) => wort + (details[teil]?.code ? " (" + details[teil].code + ")" : "");
    console.log(zeile.ayonto_deliveryrequestedon + " " + zeile.ayonto_recordtable + "." + zeile.ayonto_sourcefield
      + " | App: " + stand(kanal[zeile.ayonto_inappstatus], "inApp")
      + " | E-Mail: " + stand(kanal[zeile.ayonto_emailstatus], "email")
      + " | Freigabe: " + stand(freigabe[zeile.ayonto_sharestatus], "share"));
  }
})();
```

| Code | Was zu tun ist |
|---|---|
| `SENDER_MISSING` | Die Warteschlange fehlt, oder ihre ID stimmt nicht. |
| `ADDRESS_MISSING` | Die Person hat keine E-Mail-Adresse. |
| `SEND_FAILED`, `NOT_SENT` | Dataverse hat den Versand abgelehnt oder aufgegeben. Postfach der Warteschlange prüfen: genehmigt, getestet, aktiv? |
| `ACTIVITY_GONE` | Die E-Mail gab es beim Nachsehen nicht mehr. Ob sie versendet wurde, weiß niemand. |
| `NOTIFICATION_FAILED` | Dataverse hat die Benachrichtigung abgelehnt oder nicht geantwortet. |
| `SHARE_FAILED` | Der Lesezugriff ließ sich nicht vergeben. |
| `SHARE_INEFFECTIVE` | Die Rollen der Person erlauben kein Lesen der Tabelle. Die Freigabe wurde zurückgenommen. |
| `MENTIONS_DISABLED`, `CHANNEL_DISABLED` | Zwischen Erwähnung und Zustellung wurde ausgeschaltet. |
| `RECORD_GONE`, `RECIPIENT_INVALID` | Datensatz oder Person gibt es nicht mehr, oder das Konto ist deaktiviert. |
| `TIMED_OUT` | Die Zustellung wurde innerhalb von 24 Stunden nicht fertig. |
| `INTERNAL` | Unerwarteter Fehler. Das Plug-in-Ablaufprotokoll nennt den Kanal und die Art des Fehlers, nie Inhalte, aber nur, wenn es vorher auf „Alle“ stand. |

- **„Wartet“** ist kurz nach der Erwähnung normal. Bleibt es mehrere Tage stehen, ist der Schritt `delivery` nicht aktiv
  ([Abschnitt 1](#1-importieren)), oder seither hat niemand ein Formular mit dem Feld geöffnet.
- **„Gesendet, noch nicht bestätigt“** ist bis zum nächsten Aufräumen normal. Sendet das Postfach nicht, bleibt es gut
  drei Tage so stehen: Postfach prüfen. Steht es noch länger da, gilt dasselbe wie bei „wartet“.
- **„Zugestellt“** heißt, dass Dataverse die Nachricht angenommen hat. Steht in der App trotzdem nichts unter der Glocke, sind
  In-App-Benachrichtigungen für diese App meist nicht eingeschaltet.
- **„Übersprungen“** ohne Code: Der Name wurde vor der Zustellung wieder aus dem Text entfernt.

Was gescheitert ist, versucht das Werkzeug nicht noch einmal. Eine E-Mail kommt nie doppelt an; bei einer Benachrichtigung in
der App ist das in seltenen Fällen möglich.

## Update von 2.0 und der Weg zurück

**Auf 2.1:** Das neue Paket importieren wie in Schritt 1 und nachsehen, ob jetzt sechs Schritte aktiv sind. Rollen, Spalten
und Formulare bleiben, wie sie sind. Formulare, die beim Import offen waren, danach neu laden. Übernimm keine
Einstellungsdatei aus 2.1 in eine Umgebung mit 2.0: Das dortige Plug-in lehnt die neuen Einstellungen ab.

**Vor dem Import nachsehen:** Erwähnungen sind nach dem Update aus, es sei denn, bei einer Spalte steht `mentions.enabled`
schon auf `true`. In 2.0 blieb das ohne Wirkung, mit 2.1 gilt es sofort, ebenso `mentions.share.enabled` und
`mentions.email.enabled` in derselben Spalte. Lade deshalb vorher die Einstellungen herunter (in 2.0.1 auf der Einrichtungsseite
unter „Spalten“) und suche nach `mentions`. Soll eine Spalte noch keine Erwähnungen haben, stelle `mentions.enabled` in der
Datei auf `false` und lies sie vor dem Import wieder ein. Soll sie welche haben, sieh dir vor einer Freigabe
[die Beziehungen](#freigaben-erst-die-beziehungen-ansehen) an, und trage für E-Mails nach dem Import einen Absender ein.

**Auf 2.2:** Das neue Paket importieren wie in Schritt 1. Rollen, Spalten, Einstellungen und Formulare bleiben, wie sie
sind; Plug-in und Tabelle sind dieselben wie in 2.1. Formulare, die beim Import offen waren, danach neu laden. In jeder
Spalte mit Formatierung stehen dann die Schaltflächen über dem Text.

**Auf 2.2.1:** Das neue Paket importieren wie in Schritt 1. Tabelle, Plug-in, Rollen, Einstellungen und Daten
bleiben, wie sie sind. Formulare, die beim Import offen waren, danach neu laden. Neu sind die Einrichtungsseite
und das Textfeld: Aus den Ansichten „Bearbeiten“, „Quelltext“ und „Lesen“ ist ein Feld geworden, die
Formatzeichen zeigt der Knopf `</>`. Erwähnte Personen stehen wieder als Pille mit Initialen im Text.
[Bilder](#bilder-im-text) sind in jedem Feld aus, bis du sie einschaltest.

**Auf 2.2.1.1:** Importieren wie oben. Bilder, die mit 2.2.1.0 eingefügt wurden, sind nie
angekommen: Nimm den Platzhalter aus dem Text und füge das Bild erneut ein. Willst du die leeren Zeilen in
`msdyn_richtextfile` löschen, notiere vorher die Kennung aus dem Text. Zum Einfügen braucht eine Person jetzt auch
das Recht, Zeilen dieser Tabelle zu ändern. Ein eigener Ablauf, der neue Bilder bearbeitet, muss auf das Ändern der
Bildspalte `msdyn_imageblob` reagieren: Beim Anlegen ist die Zeile noch leer.
Schreibt er das Bild zurück, muss er erkennen, dass es schon bearbeitet ist, sonst startet er sich selbst wieder.

**Zurück auf 2.0** ist nicht vorgesehen, und ob eine Umgebung ein älteres Paket annimmt, ist nicht erprobt. Muss es sein:

1. **Vorher** alles tun, was auch vor einer Deinstallation nötig ist: [Schritte 1 bis 4](#deinstallieren). 2.0 kann weder
   Freigaben zurücknehmen noch E-Mails bestätigen.
2. **Danach** sind alle Spalten ausgeschaltet, deren Einstellungen mit 2.1 gespeichert wurden, denn 2.0 kann sie
   nicht lesen. Der reine Text bleibt. Die Spalten müssen neu eingerichtet werden, auch ihre Vorlagen.

## Wechsel von 1.x

- Bestehende Formulare laufen weiter. Die frühere Begleitspalte wird nicht mehr
  beschrieben, der bisherige Serverschritt bekommt also keine neuen Erwähnungen.
- **Ab 2.1 gibt es die Auswahl mit `@` wieder,** in 2.0 fehlt sie. Sie muss für jede Spalte eingeschaltet
  werden, ebenso die Zustellung ([Abschnitt 6](#6-erwähnungen-einschalten)). Was in 1.x dafür am Formular eingestellt
  war, zählt nicht mehr.
- Vorhandene Erwähnungen bleiben als Text stehen. Niemand wird für sie noch einmal benachrichtigt.
- PCF-mention ist ein eigenes Control und nicht betroffen.
- Zeichenfolgen wie `<b>` im Text werden mit der ersten Bearbeitung zu `‹b›`, damit
  sie im PDF sichtbar bleiben.
- Nach dem Umstieg kein älteres Paket mehr in dieselbe Umgebung importieren.

## Deinstallieren

**Waren Erwähnungen mit E-Mail eingeschaltet, beginne gut 73 Stunden vorher.** So lange kann es dauern, bis die letzte
E-Mail bestätigt und gelöscht ist. Freigaben, die vorher niemand zurücknimmt, bleiben für immer: Nach der Deinstallation weiß
niemand mehr, welche vom Werkzeug stammen.

Die Seite führt unter **Hilfe → „Ayonto Mention entfernen“** durch den Ablauf. Öffne sie als Systemadministrator; wer nicht alle
Zeilen lesen darf, bekommt für die ersten vier Schritte meist nur „nicht prüfbar“.

**Vorher die Einstellungen herunterladen** ([so geht es](#2-ein-textfeld-einschalten)), falls sie noch einmal
gebraucht werden: Schritt 1 ändert sie, und am Ende sind sie gelöscht. Danach:

![Die Einrichtungsseite einer erfundenen Umgebung, Bereich Hilfe mit aufgeklapptem „Ayonto Mention entfernen“: die sieben Schritte vor dem Deinstallieren. Zwei sind erledigt, 37 Lesezugriffe sind noch zurückzunehmen, und das Abschließen der E-Mails ist bis dahin gesperrt](images/setup-uninstall.png)

1. **Erwähnungen in allen Feldern ausschalten.** „Jetzt prüfen“ zeigt, wo sie noch an sind; ein Knopf schaltet sie überall aus.
   Die Formatierung bleibt.
2. **Offene Zustellungen abwarten.** Meist dauert das nur einen Moment. Erst wenn etwas länger als einen Tag offen bleibt, „Aufräumen …“:
   Vorher bewirkt es nichts, und danach beginnt eine Stunde lang kein neuer Lauf.
3. **Vergebene Lesezugriffe zurücknehmen.** Die Seite wiederholt den Aufruf, bis alle zurückgenommen sind, und nennt, wie
   viele es waren und wie viele bleiben, weil jemand sie von Hand erweitert hat.
4. **E-Mails abschließen.** „Aufräumen …“ fragt nach, was aus ihnen geworden ist. Zwischen zwei Läufen liegt mindestens eine Stunde;
   die Seite nennt den nächsten Zeitpunkt.
5. **Das Steuerelement von allen Formularen nehmen** und veröffentlichen. „Betroffene Formulare suchen“ zeigt, welche es sind. Die
   Seite sucht nur in veröffentlichten Formularen.
6. **Eigene Ansichten, Flows oder Berichte** auf `ayonto_text` entfernen.
7. **Die Lösung löschen.** Ob vorher die Zuweisungen der beiden Rollen entfernt werden müssen, ist nicht erprobt.

Was etwas ändert, fragt vorher nach und lässt sich anhalten. Ein späterer Schritt ist gesperrt, solange ein früherer offen ist. Du kannst die
Seite jederzeit schließen: Beim nächsten Mal liest sie den Stand neu, und es geht dort weiter. Sie löscht die Lösung nicht selbst.

Bricht das Zurücknehmen jedes Mal mit `INTERNAL` ab, verhindert es meist ein fremdes Plug-in auf der Nachricht `RevokeAccess`.
Welches, zeigt das Plug-in-Ablaufprotokoll, wenn es eingeschaltet ist. Den Schritt dieses Plug-ins ausschalten, noch einmal
zurücknehmen und ihn wieder einschalten. Solange er aus ist, wirkt auch nicht, was er sonst schützt.

### Notweg für die Schritte 2 bis 4

Öffnet sich die Seite nicht, zuerst jede Spalte von Hand ausschalten
([so geht es](../powerplatform/README.md#sending-a-request-by-hand)). Dann dieses Skript als Systemadministrator in der Konsole
ausführen, bis es „Fertig“ sagt, mit einer Stunde Abstand. Bei `CONCURRENT_UPDATE` einfach wiederholen. Der Schritt `delivery` muss
aktiv sein.

```js
// Vor der Deinstallation
(async () => {
  const lies = async (spalten, filter) => (await Xrm.WebApi.retrieveMultipleRecords("ayonto_text",
    "?$select=" + spalten + "&$filter=" + filter)).entities;
  const anfrage = async (art) => {
    const id = crypto.randomUUID();
    await Xrm.WebApi.createRecord("ayonto_text", {
      ayonto_textid: id,
      ayonto_key: "r|" + id,
      ayonto_name: "r|" + id,
      ayonto_kind: 141440006,
      ayonto_schemaversion: 1,
      ayonto_requestkind: art,
    });
    const zeile = await Xrm.WebApi.retrieveRecord("ayonto_text", id,
      "?$select=ayonto_requeststatus,ayonto_errorcode,ayonto_result");
    await Xrm.WebApi.deleteRecord("ayonto_text", id);
    if (zeile.ayonto_requeststatus === 141440003) throw new Error(zeile.ayonto_errorcode);
    if (zeile.ayonto_requeststatus !== 141440002) throw new Error("Das Plug-in ist nicht aktiv");
    return JSON.parse(zeile.ayonto_result);
  };
  const erwaehnungen = async (filter) => (await lies("ayonto_textid", "ayonto_kind eq 141440004 and (" + filter + ")")).length;
  const wartet = "ayonto_inappstatus eq 141440002 or ayonto_emailstatus eq 141440002"
    + " or ayonto_teamsstatus eq 141440002 or ayonto_sharestatus eq 141440002";

  try {
    const spalten = await lies("ayonto_recordtable,ayonto_sourcefield,ayonto_data", "ayonto_kind eq 141440001");
    if (spalten.length === 0) {
      console.log("Nicht prüfbar: Es gibt keine Einstellungen, oder dir fehlt das Leserecht für alle Zeilen");
      return;
    }
    const an = spalten.filter(({ ayonto_data }) => {
      const { enabled, mentions } = JSON.parse(ayonto_data);
      return enabled && mentions?.enabled;
    });
    if (an.length > 0) {
      console.log("Zuerst Erwähnungen ausschalten: "
        + an.map((s) => s.ayonto_recordtable + "." + s.ayonto_sourcefield).join(", "));
      return;
    }
    if (await erwaehnungen(wartet) === 0) {
      const summe = { revoked: 0, kept: 0 };
      for (let weiter = true; weiter;) {
        const { state, revoked, kept } = await anfrage(141440013);
        summe.revoked += revoked;
        summe.kept += kept;
        weiter = state === "running";
      }
      console.log("Freigaben zurückgenommen: " + summe.revoked + ", von Hand erweitert und behalten: " + summe.kept);
    }
    while ((await anfrage(141440011)).state === "running") {
      await new Promise((fertig) => setTimeout(fertig, 10000));
    }
    const offen = await erwaehnungen(wartet);
    const gesendet = await erwaehnungen("ayonto_emailstatus eq 141440006");
    const vergeben = await erwaehnungen("ayonto_sharestatus eq 141440004");
    console.log(offen + gesendet + vergeben === 0
      ? "Fertig"
      : "Noch nicht fertig. Zustellungen offen: " + offen + ", E-Mails nicht bestätigt: " + gesendet
        + ", Freigaben vergeben: " + vergeben + ". In einer Stunde noch einmal ausführen");
  } catch (fehler) {
    console.log("Abgebrochen: " + fehler.message);
  }
})();
```

### Was danach bleibt

Die Tabelle geht mit allen Zeilen, die Einrichtungsseite ebenso. Der reine Text in den Spalten
des Kunden bleibt, ebenso zugestellte E-Mails in den Postfächern und eingefügte Bilder in der Tabelle
„Rich-Text-Anhang“ (`msdyn_richtextfile`). Benachrichtigungen in der App verschwinden mit ihrem Ablauf.
Ist auch PCF-mention (`AyontoPcfControls`) installiert, enthalten beide Lösungen die Tabelle
`ayonto_mention`. Was beim Entfernen einer der beiden mit ihr geschieht, ist nicht erprobt:
zuerst in der Entwicklungsumgebung ausprobieren.
Hat die Umgebung einen Papierkorb, liegen gelöschte Zeilen dort bis zu 30 Tage.
