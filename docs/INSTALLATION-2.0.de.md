# Ayonto Mention 2.0 installieren

Für Systemadministratoren einer Dataverse-Umgebung mit modellgesteuerten Apps.
Zuerst in eine Entwicklungsumgebung, dann Test, dann Produktion.

> Version 2.0.0.0 ist bisher in einer Entwicklungsumgebung importiert, als Update einer
> Vorversion. Schritte und Schlüssel waren danach aktiv, und ein Feld speicherte Fettschrift,
> Liste und Link. Version 2.0.1.0 bringt die Einrichtungsseite; sie ist gegen eine
> nachgebaute Web-API geprüft, noch nicht in einer Umgebung. Was nur eine Umgebung zeigt,
> steht in der [Prüfliste](ZIELUMGEBUNG-PRUEFLISTE.md); die wichtigsten Punkte daraus stehen unten.

## Was die Lösung mitbringt

- das Feld-Steuerelement „Ayonto Mention“
- die eigene Tabelle `ayonto_text` für die Formatierung
- ein signiertes Plug-in mit fünf Schritten, das diese Tabelle bewacht
- zwei Rollen: „Ayonto Text – Benutzer“ und „Ayonto Text – Verwaltung“
- die Einrichtungsseite: drei Webressourcen unter `ayonto_/mention/`
- unverändert die Tabellen `ayonto_mention` und `ayonto_mentionevent` aus 1.x; 2.0.0 liest und schreibt sie nicht

An den Tabellen des Kunden ändert sie nichts. In der Textspalte steht reiner Text,
wie er auch im PDF erscheint.

## 1. Importieren

`AyontoMention_2.0.1.0_managed.zip` importieren. Der Import endet ohne Fehler; im
Importprotokoll steht je Rolle ein Hinweis (`0x80048017`), dass `IsInherited` übergangen wird.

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
| Plug-in-Schritte | fünf Schritte auf `ayonto_text`, **alle aktiv**: Create (Stufe 10 und 20), Update (10), Delete (10), Retrieve (40) |
| Schlüssel | `ayonto_text_ak_key` ist „Active“. Seinen Index baut Dataverse erst nach dem Import auf. Bis dahin lehnt das Plug-in jede Anfrage ab. |
| Rollen | Beide sind da, und die Mitgliedsvererbung heißt „Direkter Benutzerzugriff (Basis) und Teamprivilegien“. |

Ist ein Schritt nicht aktiv, hier aufhören und keine Rolle zuweisen: Das Plug-in ist
der Schutz der Tabelle. Die Seite sperrt dann alle Knöpfe zum Schreiben. „Nicht prüfbar“
heißt nur, dass dir das Leserecht für diesen Punkt fehlt.

## 2. Rollen zuweisen

Auf der Seite unter **Zugriff**: Teams umschalten. Personen mit einer direkt zugewiesenen
Rolle zeigt die Seite nur an; ihnen gibt man Rollen im Power Platform Admin Center.

| Wer | Rolle |
|---|---|
| Alle, die das Feld benutzen | Ayonto Text – Benutzer |
| Wer Spalten einschaltet | Ayonto Text – Verwaltung (enthält die Rechte der ersten) |

Ohne die Rolle bleibt das Feld ein gewöhnliches Textfeld: Der Text wird gespeichert,
die Formatierung nicht. Systemadministratoren und Rollen mit umgebungsweitem Leserecht
auf `ayonto_text` sehen alle Zeilen; anderen Rollen kein Recht an der Tabelle geben.
Was sonst noch zu beachten ist, etwa bei Hierarchiesicherheit, steht in
[`powerplatform/README.md`](../powerplatform/README.md), „Notes for administrators“.

**Papierkorb der Umgebung:** Dieses erste Paket sperrt das Wiederherstellen gelöschter
Zeilen noch nicht. Zeilen von `ayonto_text` dort nicht wiederherstellen.

## 3. Eine Spalte einschalten

Formatierung gibt es nur für Spalten, die eingeschaltet sind. Geeignet sind ein- und
mehrzeilige Textspalten ohne Rich-Text-Format und ohne Spaltensicherheit.

Auf der Seite unter **Spalten**: Tabelle wählen, Spalte umschalten, speichern. Ungeeignete
Spalten sind grau, mit dem Grund daneben. Beim Ausschalten bleiben Einstellungen, Vorlagen
und Texte erhalten. Hat jemand die Einstellungen inzwischen geändert, speichert die Seite
nicht, sondern zeigt die fremde Änderung. Eine Ausnahme: Richten zwei Personen dieselbe
Spalte im selben Moment zum ersten Mal ein, gilt die spätere Speicherung, und die Seite sagt es.

Die Liste aller eingeschalteten Spalten sieht nur, wer alle Zeilen von `ayonto_text` lesen
darf, etwa ein Systemadministrator. Mit der Rolle „Verwaltung“ allein sagt die Seite das und
lässt dich eine Spalte direkt auswählen.

**In die nächste Umgebung übertragen:** Einstellungen wandern nicht mit der Lösung. In der
Entwicklungsumgebung „Einstellungen herunterladen“, in der nächsten Umgebung „Aus Datei
einlesen …“. Eine Vorschau zeigt je Spalte, was sich ändert; gespeichert wird erst danach.

### Notweg ohne die Seite

Öffnet sich die Seite nicht, geht es über die Konsole des Browsers: Die App
als Benutzer mit der Rolle „Verwaltung“ öffnen, Entwicklertools öffnen, das Skript
einfügen und Tabelle und Spalte anpassen (logische Namen, klein geschrieben):

```js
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
| Schon eingerichtet | Für die Spalte gibt es schon Einstellungen; das Skript überschreibt sie nicht. Ändern: [`powerplatform/README.md`](../powerplatform/README.md), „Sending a request by hand“. |
| … `ADMIN_REQUIRED` | Dem Benutzer fehlt die Rolle „Verwaltung“. |
| … `COLUMN_NOT_SUPPORTED` | Die Spalte ist nicht geeignet, oder der Name stimmt nicht. |
| … `KEY_INDEX_INACTIVE` | Der Schlüssel aus Schritt 1 ist noch nicht aktiv. Warten und wiederholen. |
| … Das Plug-in ist nicht aktiv | Zurück zu Schritt 1. |
| … eine Meldung über fehlende Rechte | Dem Benutzer fehlen beide Rollen (Schritt 2). |

## 4. Das Steuerelement auf das Formular setzen

Im Formulardesigner bei der Textspalte das Steuerelement „Ayonto Mention“ hinzufügen
und einstellen:

| Eigenschaft | Wert |
|---|---|
| Textspalte | die Spalte aus Schritt 3 |
| Datensatz-ID | **An Tabellenspalte binden**, Primärschlüsselspalte wählen, etwa `accountid` |
| Tabellenname | statischer Wert: logischer Name der Tabelle, etwa `account` |
| Mindesthöhe in Zeilen | nach Bedarf, Vorgabe 3 |

Die übrigen Eigenschaften (E-Mail, Teams, In-App) gehören zu den Erwähnungen und haben in
dieser Fassung keine Wirkung. Speichern und veröffentlichen.

Auf der Seite unter **Formulare** steht danach für jedes Formular, ob Datensatz-ID und
Tabellenname richtig eingestellt sind; für Spalten ohne Formular gibt es die beiden Werte
dort zum Kopieren. Ist ein Formular falsch eingestellt, setzt „Einstellungen korrigieren …“
genau diese zwei Werte und veröffentlicht die Tabelle. Dabei gilt:

- Vorher den Formulardesigner schließen. Sonst überschreibt er die Korrektur beim nächsten Speichern.
- Veröffentlicht wird die ganze Tabelle, auch andere offene Änderungen an ihr.
- Kommt das Formular nur aus einer verwalteten Lösung, ist der Knopf gesperrt: Dann in der
  Entwicklungsumgebung korrigieren und die Lösung neu importieren.

## 5. Kurz prüfen

1. Datensatz öffnen, Text mit Fettschrift, einer Liste und einem Link schreiben, speichern.
2. Neu laden: Die Formatierung ist noch da.
3. Die Spalte in einer Ansicht ansehen: reiner Text, keine Sternchen.
4. „Als PDF exportieren“: derselbe reine Text.
5. Mit Strg+S speichern und sofort weitertippen: Nichts geht verloren.
6. Mit einem Benutzer ohne die Rolle öffnen: Text lesbar und änderbar, mit Hinweis.

Zeigt sich etwas anderes:

- **Einfaches Textfeld ohne Umschalter für die Ansichten:** Die Spalte ist noch nicht eingeschaltet (Schritt 3), oder
  der Tabellenname am Steuerelement nennt eine andere Tabelle (Schritt 4).
- **„Dieses Feld ist nicht vollständig eingerichtet“:** Datensatz-ID oder Tabellenname stimmt nicht. Häufig ist der
  Spaltenname als statischer Wert eingetragen, statt an die Spalte zu binden (Schritt 4). Die Einrichtungsseite
  zeigt unter „Formulare“, welcher Wert falsch ist.
- **„Formatierung ist zurzeit nicht verfügbar“:** Dem Benutzer fehlt die Rolle, das Plug-in ist nicht
  aktiv, oder der Schlüssel aus Schritt 1 ist es noch nicht. Danach die Seite neu laden.

Weicht etwas ab, bitte den genauen Wortlaut und den Fehlercode notieren. Was die Codes
bedeuten, steht auf der Einrichtungsseite unter **Hilfe**.

## Wechsel von 1.x

- Bestehende Formulare laufen weiter. Die frühere Begleitspalte wird nicht mehr
  beschrieben, der bisherige Serverschritt bekommt also keine neuen Erwähnungen.
- **Erwähnungen sind in dieser Fassung nicht enthalten.** Nach dem Update öffnet sich beim Tippen von `@` keine
  Personenauswahl mehr, auch nicht auf Formularen, die 1.x schon nutzen. Vorhandene Erwähnungen bleiben als Text stehen.
  Auswahl und Zustellung (E-Mail, Teams, In-App) folgen mit M2. PCF-mention ist ein eigenes Control und nicht betroffen.
- Zeichenfolgen wie `<b>` im Text werden mit der ersten Bearbeitung zu `‹b›`, damit
  sie im PDF sichtbar bleiben.
- Nach dem Umstieg kein älteres Paket mehr in dieselbe Umgebung importieren.

## Deinstallieren

1. Die Einstellungen herunterladen, falls sie noch einmal gebraucht werden (Einrichtungsseite, „Spalten“).
2. Das Steuerelement von allen Formularen nehmen und veröffentlichen. Welche das sind, zeigt die
   Einrichtungsseite unter „Hilfe“ mit „Betroffene Formulare suchen“.
3. Eigene Ansichten, Flows oder Berichte auf `ayonto_text` entfernen.
4. Die Lösung löschen.

Die Tabelle geht mit allen Zeilen, die Einrichtungsseite ebenso. Der reine Text in den Spalten
des Kunden bleibt.
Ist auch PCF-mention (`AyontoPcfControls`) installiert, enthalten beide Lösungen die Tabelle
`ayonto_mention`. Was beim Entfernen einer der beiden mit ihr geschieht, ist nicht erprobt:
zuerst in der Entwicklungsumgebung ausprobieren.
Hat die Umgebung einen Papierkorb, liegen gelöschte Zeilen dort bis zu 30 Tage.
