# Ayonto Mention 2 installieren

Für Systemadministratoren einer Dataverse-Umgebung mit modellgesteuerten Apps. Die Anleitung
gilt für alle Versionen 2.x. Was erst ab 2.1 geht, ist so gekennzeichnet.
Zuerst in eine Entwicklungsumgebung, dann Test, dann Produktion.

> **Was erprobt ist:** Version 2.0.0.0 ist in einer Entwicklungsumgebung importiert, als Update einer
> Vorversion. Schritte und Schlüssel waren danach aktiv, und ein Feld speicherte Fettschrift,
> Liste und Link. Einrichtungsseite, Erwähnungen und Zustellung sind gegen eine nachgebaute
> Plattform geprüft, noch nicht in einer Umgebung, ebenso wenig das Update auf 2.1 und die
> Deinstallation. Was nur eine Umgebung zeigt, steht in der [Prüfliste](ZIELUMGEBUNG-PRUEFLISTE.md).
>
> **Bis Punkt 9.3 der Prüfliste bestanden ist, gilt deshalb:** nur in Entwicklungsumgebungen
> importieren und die Rollen nur Testbenutzern geben.

**Inhalt:** [Importieren](#1-importieren) · [Rollen](#2-rollen-zuweisen) ·
[Spalte einschalten](#3-eine-spalte-einschalten) · [Formular](#4-das-steuerelement-auf-das-formular-setzen) ·
[Prüfen](#5-kurz-prüfen) · [Erwähnungen](#6-erwähnungen-einschalten) ·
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

Unter **Übersicht** muss nach dem Import grün sein:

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

So sieht es mit 2.1 aus, wenn alles stimmt. Mit 2.0 sind es fünf Schritte, ohne `delivery`:

```
Version: 2.1.0.0
Schritte: 6, davon aktiv 6 (deleteProtection 10, delivery 40 asynchron, guard 10, processing 20, result 40, writeProtection 10)
Schlüssel: ayonto_text_ak_key Active
Rollen: Ayonto Text – Benutzer 1, Ayonto Text – Verwaltung 1
```

## 2. Rollen zuweisen

Auf der Seite unter **Zugriff**: Teams umschalten. Zuerst stehen dort nur Teams, die schon eine
Rolle haben; die anderen zeigt „Alle Teams“. Personen mit einer direkt zugewiesenen
Rolle zeigt die Seite nur an; ihnen gibt man Rollen im Power Platform Admin Center.

| Wer | Rolle |
|---|---|
| Alle, die das Feld benutzen | Ayonto Text – Benutzer |
| Wer Spalten einschaltet und einstellt | Ayonto Text – Verwaltung (enthält die Rechte der ersten) |

Ohne die Rolle bleibt das Feld ein gewöhnliches Textfeld: Der Text wird gespeichert,
die Formatierung nicht. Systemadministratoren und Rollen mit umgebungsweitem Leserecht
auf `ayonto_text` sehen alle Zeilen; anderen Rollen kein Recht an der Tabelle geben.
Rollen mit `prvBypassCustomBusinessLogic` oder `prvBypassCustomPlugins` umgehen den Schutz der
Tabelle: festhalten, welche das sind, und die Rechte nicht weiter vergeben.
Was sonst noch zu beachten ist, etwa bei Hierarchiesicherheit, steht in
[`powerplatform/README.md`](../powerplatform/README.md#notes-for-administrators), „Notes for administrators“.

**Papierkorb der Umgebung:** Das Paket sperrt das Wiederherstellen gelöschter
Zeilen noch nicht. Zeilen von `ayonto_text` dort nicht wiederherstellen.

## 3. Eine Spalte einschalten

Das Feld arbeitet nur in Spalten, die eingeschaltet sind. Geeignet sind ein- und
mehrzeilige Textspalten ohne Rich-Text-Format und ohne Spaltensicherheit.

Auf der Seite unter **Spalten**: Tabelle wählen, Spalte umschalten, speichern. Ungeeignete
Spalten sind grau, mit dem Grund daneben. Beim Ausschalten bleiben Einstellungen, Vorlagen
und Texte erhalten. Hat jemand die Einstellungen inzwischen geändert, speichert die Seite
nicht, sondern zeigt die fremde Änderung. Eine Ausnahme: Richten zwei Personen dieselbe
Spalte im selben Moment zum ersten Mal ein, gilt die spätere Speicherung, und die Seite sagt es.

Die Liste aller eingeschalteten Spalten sieht nur, wer alle Zeilen von `ayonto_text` lesen
darf, etwa ein Systemadministrator. Mit der Rolle „Verwaltung“ allein sagt die Seite das und
lässt dich eine Spalte direkt auswählen; vor dem Umschalten dort „Stand lesen“ anklicken.

**Eine Spalte nachträglich schützen:** erst ausschalten, dann die Spaltensicherheit einschalten, dann
aufräumen. Sonst bleiben Kopien ihres Texts in `ayonto_text`. Wie das geht, steht in
[`powerplatform/README.md`](../powerplatform/README.md#notes-for-administrators), „Protecting a column later“.

**In die nächste Umgebung übertragen:** Einstellungen wandern nicht mit der Lösung. In der
Entwicklungsumgebung „Einstellungen herunterladen“, in der nächsten Umgebung „Aus Datei
einlesen …“. Eine Vorschau zeigt je Spalte, was sich ändert; gespeichert wird erst danach.

- **Die Datei muss vollständig sein.** Lade sie als Systemadministrator herunter. Die Seite zählt danach die
  Spalten in der Datei auf; auch ausgeschaltete gehören dazu, wenn sie Einstellungen haben. Mit der Rolle
  „Verwaltung“ allein sind es nur die, die du in dieser Sitzung geöffnet hast.
- **Zwei Werte gelten nur in ihrer Umgebung:** die Warteschlange (`mentions.email.senderQueueId`) und die App
  (`mentions.appId`). Setze in der Datei vor dem Einlesen die der Zielumgebung ein. Ändert sich die Warteschlange,
  warnt die Vorschau, und du hakst die Spalte selbst an.

### Was eine Spalte kann

Ab 2.1 entscheiden zwei Schalter. Eine neue Spalte beginnt mit Formatierung und ohne Erwähnungen;
Spalten aus 2.0 arbeiten nach dem Update genauso weiter.

| Formatierung (`markdown.enabled`) | Erwähnungen (`mentions.enabled`) | Das Feld ist |
|---|---|---|
| ja | nein | formatierter Text |
| ja | ja | formatierter Text mit Erwähnungen |
| nein | ja | reiner Text mit Erwähnungen |
| nein | nein | ein einfaches Textfeld |

Formatierung auszuschalten löscht zunächst nichts: Ein Text, den niemand ändert, hat seine Formatierung nach dem
Wiedereinschalten zurück. Wird er in der Zwischenzeit geändert, kann sie für den ganzen Text verloren gehen: sofort, wenn im
alten oder neuen Text jemand erwähnt ist, sonst frühestens nach sieben Tagen. Schalte sie also nicht zur Probe aus.

### Einstellungen ändern

Hat die Einrichtungsseite für eine Einstellung einen Schalter, nimm ihn. Jede andere änderst du
über die Datei:

1. Unter **Spalten** „Einstellungen herunterladen“.
2. Die Datei in einem Texteditor öffnen, bei der Spalte den Wert ändern, speichern.
   Die übrigen Werte stehen lassen.
3. „Aus Datei einlesen …“, die Vorschau prüfen, übernehmen. Ist eine Spalte nicht angehakt, steht der Grund daneben.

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
erlaubt, oder die Warteschlange fehlt, obwohl E-Mail an ist. Ohne die Seite geht es von Hand:
[`powerplatform/README.md`](../powerplatform/README.md#sending-a-request-by-hand), „Sending a request by hand“.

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
| … eine Meldung über fehlende Rechte | Dem Benutzer fehlen beide Rollen (Schritt 2). |

## 4. Das Steuerelement auf das Formular setzen

Im Formulardesigner bei der Textspalte das Steuerelement „Ayonto Mention“ hinzufügen
und einstellen:

| Eigenschaft | So | Nicht so |
|---|---|---|
| Textspalte | die Spalte aus Schritt 3 | |
| Datensatz-ID | **an eine Tabellenspalte binden**, und zwar an den Primärschlüssel, etwa `accountid` | nicht an die Namensspalte, etwa `name`, und kein fester Wert |
| Tabellenname | **fester Wert**: der logische Name der Tabelle, etwa `account` | nicht an eine Spalte binden, und nicht der Anzeigename |
| Mindesthöhe in Zeilen | nach Bedarf, Vorgabe 3 | |

Datensatz-ID und Tabellenname werden leicht verwechselt: Die **ID** ist je Datensatz eine andere, also
kommt sie aus einer Spalte. Der **Tabellenname** ist immer derselbe, also wird er eingetippt.

Die übrigen Eigenschaften (E-Mail, Teams, In-App) stammen aus 1.x, haben keine Wirkung mehr und sind seit 2.1 ausgeblendet.
Ob und wie eine erwähnte Person benachrichtigt wird, steht in den Einstellungen der Spalte ([Abschnitt 6](#6-erwähnungen-einschalten)).
Die Beschriftungen folgen der Sprache, die du in Power Apps eingestellt hast. Speichern und veröffentlichen.

Auf der Seite unter **Formulare** steht danach für jedes Formular, ob Datensatz-ID und
Tabellenname richtig eingestellt sind; für Spalten ohne Formular gibt es die beiden Werte
dort zum Kopieren. Ist ein Formular falsch eingestellt, setzt „Einstellungen korrigieren …“
genau diese zwei Werte und veröffentlicht die Tabelle. Dabei gilt:

- Vorher den Formulardesigner schließen. Sonst überschreibt er die Korrektur beim nächsten Speichern.
- Veröffentlicht wird die ganze Tabelle, auch andere offene Änderungen an ihr.
- Kommt das Formular nur aus einer verwalteten Lösung, steht dort statt des Knopfs ein Hinweis: Dann in der
  Entwicklungsumgebung korrigieren und die Lösung neu importieren.
- Kann die Seite nicht feststellen, woher das Formular kommt, bleibt der Knopf, mit einer Warnung. In Test und
  Produktion dann nicht korrigieren: Die Änderung läge über der Lösung und verdeckte deren nächste Updates.

## 5. Kurz prüfen

1. Datensatz öffnen, Text mit Fettschrift, einer Liste und einem Link schreiben, speichern.
2. Neu laden: Die Formatierung ist noch da.
3. Die Spalte in einer Ansicht ansehen: reiner Text, keine Sternchen.
4. „Als PDF exportieren“: derselbe reine Text.
5. Mit Strg+S speichern und sofort weitertippen: Nichts geht verloren.
6. Mit einem Benutzer ohne die Rolle öffnen: Text lesbar und änderbar, mit Hinweis.

Zeigt sich etwas anderes:

- **Einfaches Textfeld ohne Umschalter für die Ansichten:** Die Spalte ist noch nicht eingeschaltet (Schritt 3),
  ihre Formatierung ist ausgeschaltet, oder der Tabellenname am Steuerelement nennt eine andere Tabelle (Schritt 4).
- **„Dieses Feld ist nicht vollständig eingerichtet“:** Datensatz-ID oder Tabellenname stimmt nicht. Häufig ist der
  Spaltenname als fester Wert eingetragen, statt an die Spalte zu binden (Schritt 4). Die Einrichtungsseite
  zeigt unter „Formulare“, welcher Wert falsch ist.
- **„Formatierung ist zurzeit nicht verfügbar“:** Dem Benutzer fehlt die Rolle, das Plug-in ist nicht
  aktiv, oder der Schlüssel aus Schritt 1 ist es noch nicht. Danach die Seite neu laden.

Weicht etwas ab, bitte den genauen Wortlaut und den Fehlercode notieren. Was die Codes
bedeuten, steht auf der Einrichtungsseite unter **Hilfe**.

## 6. Erwähnungen einschalten

**Ab 2.1.** Wer `@` tippt, wählt eine Person aus einer Liste. Sie erfährt es in der App oder per E-Mail.
Teams folgt mit einem eigenen Release; die Einstellungen `mentions.teams` bewirken bis dahin nichts, ebenso
`mentions.retentionDays`.

In den Einstellungen der Spalte `mentions.enabled` auf `true` setzen ([so geht es](#einstellungen-ändern)).
Mehr ist für Benachrichtigungen in der App an der Spalte nicht nötig.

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
3. Die ID der Warteschlange notieren. Sie steht in der Adresszeile, wenn die Warteschlange geöffnet ist, hinter `id=`.
4. In den Einstellungen der Spalte `mentions.email.enabled` auf `true` setzen und die ID bei
   `mentions.email.senderQueueId` eintragen, in Kleinbuchstaben und ohne geschweifte Klammern. Fehlt sie, während Spalte,
   Erwähnungen und E-Mail an sind, lehnt das Plug-in das Speichern ab.
5. **Prüfen.** Ob es die Warteschlange gibt und ihr Postfach genehmigt ist, zeigt erst der Versand: eine
   zweite Person erwähnen, die eine E-Mail-Adresse hat, und nachsehen, ob die Nachricht ankommt. Kommt
   keine an, hilft das Skript unter „Nachsehen, was zugestellt wurde“. Es nennt sofort, ob Warteschlange oder Adresse
   fehlt oder Dataverse den Versand gleich abgelehnt hat. Steht dort „gesendet, noch nicht bestätigt“ und kommt trotzdem
   nichts an, das Postfach aus Schritt 2 prüfen: Dass Dataverse aufgegeben hat, erfährt das Werkzeug erst beim Aufräumen.

### Weitere Einstellungen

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
`{{table}}` und `{{field}}`. Ist ein Text leer, gilt der Standardtext, auf Deutsch oder Englisch, je nach
Sprache der erwähnten Person, sonst auf Englisch. Aus dem Feld selbst enthält keine Nachricht etwas. Den Namen des
Datensatzes nennt sie nur Personen, die ihn lesen dürfen; sonst steht dort der Name der Tabelle, ebenso, wenn das Feld
selbst der Name ist oder die Spalte mit dem Namen geschützt ist.

### Freigaben: erst die Beziehungen ansehen

Mit `mentions.share.enabled` bekommt eine erwähnte Person Lesezugriff auf den Datensatz, wenn sie ihn noch nicht
lesen kann und wer erwähnt ihn teilen darf. **Die Vorgabe ist nein.**

**Bevor du es einschaltest:** Dataverse kann eine Freigabe an untergeordnete Datensätze weitergeben, etwa von einer
Firma an ihre Aktivitäten. Dann liest die Person mehr als den einen Datensatz. Das bestimmt bei jeder Beziehung der Tabelle
die Einstellung für das Freigeben (`Share`), und eine zweite (`Unshare`), ob das Zurücknehmen dort ebenso ankommt
([Microsoft Learn](https://learn.microsoft.com/power-apps/developer/data-platform/configure-entity-relationship-cascading-behavior)).
Das Werkzeug prüft beides nicht. Sieh dir die Beziehungen der Tabelle an und probiere es in der Entwicklungsumgebung aus.

- Datensätze von Tabellen, die der Organisation gehören, lassen sich nicht freigeben.
- Eine vergebene Freigabe bleibt, auch wenn der Name später aus dem Text verschwindet. Zurück nimmt sie nur
  `shares.revoke`, und zwar alle auf einmal ([Deinstallieren](#deinstallieren)).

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

1. In einem gespeicherten Datensatz `@` tippen, eine zweite Person auswählen, speichern.
2. Diese Person öffnet die App: Unter der Glocke steht die Benachrichtigung, und ihr Link öffnet den Datensatz.
3. Den Datensatz neu laden und wieder speichern: Es kommt keine zweite Nachricht.

Zeigt sich etwas anderes:

- **`@` bietet keine Liste an:** Erwähnungen sind für die Spalte aus, oder davor steht ein Zeichen, nach dem sich die Liste
  nicht öffnet. Sie öffnet sich am Textanfang, nach Leerraum und nach einer öffnenden Klammer, nie in Code oder in
  einem Linkziel.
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

**Zurück auf 2.0** ist nicht vorgesehen, und ob eine Umgebung ein älteres Paket annimmt, ist nicht erprobt. Muss es sein:

1. **Vorher** alles tun, was auch vor einer Deinstallation nötig ist: [Schritte 1 bis 3](#deinstallieren). 2.0 kann weder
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

**Mit Erwähnungen beginnt das bis zu gut 73 Stunden vorher.** So lange kann es dauern, bis die letzte E-Mail bestätigt und
gelöscht ist. Freigaben, die vorher niemand zurücknimmt, bleiben für immer: Nach der Deinstallation weiß niemand
mehr, welche vom Werkzeug stammen. Waren Erwähnungen nie eingeschaltet, entfallen die Schritte 2 und 3.

1. Die Einstellungen als Systemadministrator herunterladen, falls sie noch einmal gebraucht werden (Einrichtungsseite,
   „Spalten“). Jetzt, denn im nächsten Schritt ändern sie sich, und am Ende sind sie gelöscht.
2. Erwähnungen in **allen** Spalten ausschalten: unter „Spalten“ jede Spalte ausschalten, oder nur `mentions.enabled` auf
   `false` setzen, wenn die Formatierung bis zum Schluss bleiben soll.
3. Das Skript unten ausführen, als Systemadministrator, bis es „Fertig“ sagt. Es nimmt die Freigaben zurück und räumt auf.
   Zwischen zwei Durchgängen eine Stunde warten; vorher beginnt kein neuer Lauf. Der Schritt `delivery` muss dabei aktiv sein,
   sonst bestätigt niemand die letzten E-Mails, und das Skript wird nie fertig.
4. Das Steuerelement von allen Formularen nehmen und veröffentlichen. Welche das sind, zeigt die
   Einrichtungsseite unter „Hilfe“ mit „Betroffene Formulare suchen“. Sie sucht nur in veröffentlichten Formularen.
5. Eigene Ansichten, Flows oder Berichte auf `ayonto_text` entfernen.
6. Die Lösung löschen. Ob vorher die Zuweisungen der beiden Rollen entfernt werden müssen, ist nicht erprobt.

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

**Bricht das Skript mit `CONCURRENT_UPDATE` ab,** hat gleichzeitig jemand anderes geschrieben: einfach noch einmal ausführen.

**Bricht es jedes Mal mit `INTERNAL` ab,** verweigert die Umgebung meist, eine Freigabe zurückzunehmen. Ursache ist dann in der
Regel ein fremdes Plug-in auf der Nachricht `RevokeAccess`. Welches, zeigt das Plug-in-Ablaufprotokoll, wenn es eingeschaltet ist.
Den Schritt dieses Plug-ins ausschalten, das Skript wieder ausführen, bis es fertig ist, und den Schritt wieder einschalten.
Solange er aus ist, wirkt auch nicht, was er sonst schützt.

Die Tabelle geht mit allen Zeilen, die Einrichtungsseite ebenso. Der reine Text in den Spalten
des Kunden bleibt, ebenso zugestellte E-Mails in den Postfächern. Benachrichtigungen in der App verschwinden mit ihrem Ablauf.
Ist auch PCF-mention (`AyontoPcfControls`) installiert, enthalten beide Lösungen die Tabelle
`ayonto_mention`. Was beim Entfernen einer der beiden mit ihr geschieht, ist nicht erprobt:
zuerst in der Entwicklungsumgebung ausprobieren.
Hat die Umgebung einen Papierkorb, liegen gelöschte Zeilen dort bis zu 30 Tage.
