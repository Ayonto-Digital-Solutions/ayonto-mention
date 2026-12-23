# Ayonto Mention 2.0 installieren

Für Systemadministratoren einer Dataverse-Umgebung mit modellgesteuerten Apps.
Zuerst in eine Entwicklungsumgebung, dann Test, dann Produktion.

> Dieses Paket wurde noch in keiner Umgebung importiert. Lokal ist geprüft, was sich
> ohne Umgebung prüfen lässt. Was nur ein Import zeigt, steht in der
> [Prüfliste](ZIELUMGEBUNG-PRUEFLISTE.md); die wichtigsten Punkte daraus stehen unten.

## Was die Lösung mitbringt

- das Feld-Steuerelement „Ayonto Mention“
- die eigene Tabelle `ayonto_text` für die Formatierung
- ein signiertes Plug-in mit fünf Schritten, das diese Tabelle bewacht
- zwei Rollen: „Ayonto Text – Benutzer“ und „Ayonto Text – Verwaltung“
- unverändert die Tabellen `ayonto_mention` und `ayonto_mentionevent` aus 1.x; 2.0.0 liest und schreibt sie nicht

An den Tabellen des Kunden ändert sie nichts. In der Textspalte steht reiner Text,
wie er auch im PDF erscheint.

## 1. Importieren

`AyontoMention_2.0.0.0_managed.zip` importieren.

Danach prüfen:

- Der Import endet ohne Fehler und ohne Warnung.
- In der Lösung stehen fünf Plug-in-Schritte auf `ayonto_text`, **alle aktiv**:
  Create (Stufe 10 und 20), Update (10), Delete (10), Retrieve (40).

Ist ein Schritt nicht aktiv, hier aufhören und keine Rolle zuweisen: Das Plug-in ist
der Schutz der Tabelle.

## 2. Rollen zuweisen

| Wer | Rolle |
|---|---|
| Alle, die das Feld benutzen | Ayonto Text – Benutzer |
| Wer Spalten einschaltet | Ayonto Text – Verwaltung (enthält die Rechte der ersten) |

Ohne die Rolle bleibt das Feld ein gewöhnliches Textfeld: Der Text wird gespeichert,
die Formatierung nicht. Systemadministratoren und Rollen mit umgebungsweitem Leserecht
auf `ayonto_text` sehen alle Zeilen; anderen Rollen kein Recht an der Tabelle geben.

**Papierkorb der Umgebung:** Dieses erste Paket sperrt das Wiederherstellen gelöschter
Zeilen noch nicht. Zeilen von `ayonto_text` dort nicht wiederherstellen.

## 3. Eine Spalte einschalten

Formatierung gibt es nur für Spalten, die eingeschaltet sind. Geeignet sind ein- und
mehrzeilige Textspalten ohne Rich-Text-Format und ohne Spaltensicherheit.

Bis es eine Verwaltungsseite gibt, geht das über die Konsole des Browsers: Die App
als Benutzer mit der Rolle „Verwaltung“ öffnen, Entwicklertools öffnen, das Skript
einfügen und Tabelle und Spalte anpassen (logische Namen, klein geschrieben):

```js
(async () => {
  const tabelle = "account";
  const spalte = "description";

  const id = crypto.randomUUID();
  await Xrm.WebApi.createRecord("ayonto_text", {
    ayonto_textid: id,
    ayonto_key: "r|" + id,
    ayonto_name: "r|" + id,
    ayonto_kind: 141440006,
    ayonto_schemaversion: 1,
    ayonto_requestkind: 141440010,
    ayonto_recordtable: tabelle,
    ayonto_sourcefield: spalte,
    ayonto_data: JSON.stringify({ enabled: true }),
  });
  const a = await Xrm.WebApi.retrieveRecord("ayonto_text", id,
    "?$select=ayonto_requeststatus,ayonto_errorcode,ayonto_result");
  await Xrm.WebApi.deleteRecord("ayonto_text", id);
  console.log(a.ayonto_requeststatus === 141440002 ? "Eingeschaltet" :
    a.ayonto_requeststatus === 141440003 ? "Abgelehnt: " + a.ayonto_errorcode :
    "Das Plug-in ist nicht aktiv");
})();
```

| Antwort | Bedeutung |
|---|---|
| Eingeschaltet | fertig |
| Abgelehnt: `ADMIN_REQUIRED` | Dem Benutzer fehlt die Rolle „Verwaltung“. |
| Abgelehnt: `COLUMN_NOT_SUPPORTED` | Die Spalte ist nicht geeignet, oder der Name stimmt nicht. |
| Abgelehnt: `VERSION_CONFLICT` | Für die Spalte gibt es schon Einstellungen. Ändern: `powerplatform/README.md`, „Sending a request by hand“. |
| Das Plug-in ist nicht aktiv | Zurück zu Schritt 1. |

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

## 5. Kurz prüfen

1. Datensatz öffnen, Text mit Fettschrift, einer Liste und einem Link schreiben, speichern.
2. Neu laden: Die Formatierung ist noch da.
3. Die Spalte in einer Ansicht ansehen: reiner Text, keine Sternchen.
4. „Als PDF exportieren“: derselbe reine Text.
5. Mit Strg+S speichern und sofort weitertippen: Nichts geht verloren.
6. Mit einem Benutzer ohne die Rolle öffnen: Text lesbar und änderbar, mit Hinweis.

Zeigt sich etwas anderes:

- **Einfaches Textfeld ohne Umschalter für die Ansichten:** Die Spalte ist noch nicht eingeschaltet (Schritt 3).
- **„Dieses Feld ist nicht vollständig eingerichtet“:** Datensatz-ID oder Tabellenname stimmt nicht. Häufig ist der
  Spaltenname als statischer Wert eingetragen, statt an die Spalte zu binden (Schritt 4).
- **„Formatierung ist zurzeit nicht verfügbar“:** Dem Benutzer fehlt die Rolle, oder das Plug-in ist nicht aktiv.

Weicht etwas ab, bitte den genauen Wortlaut und den Fehlercode notieren.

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

1. Das Steuerelement von allen Formularen nehmen und veröffentlichen.
2. Eigene Ansichten, Flows oder Berichte auf `ayonto_text` entfernen.
3. Die Lösung löschen.

Die Tabelle geht mit allen Zeilen. Der reine Text in den Spalten des Kunden bleibt.
Ist auch PCF-mention (`AyontoPcfControls`) installiert, enthalten beide Lösungen die Tabelle
`ayonto_mention`. Was beim Entfernen einer der beiden mit ihr geschieht, ist nicht erprobt:
zuerst in der Entwicklungsumgebung ausprobieren.
Hat die Umgebung einen Papierkorb, liegen gelöschte Zeilen dort bis zu 30 Tage.
