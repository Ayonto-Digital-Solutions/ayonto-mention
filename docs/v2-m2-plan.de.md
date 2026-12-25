# M2-Plan: Ayonto Mention 2.1

Stand: 24.12.2026 · Grundlage: [Konzept](v2-concept.de.md) §9, Meilenstein M2 · Was gilt, steht im [Datenvertrag](v2-data-contract.de.md)

M2 liefert: Erwähnungen mit Auswahl, Zustellung in der App und per E-Mail, Grenzen, Freigaben samt Zurücknehmen und je Spalte einen Schalter für die Formatierung.

## 1. Pakete

| | Paket | Inhalt | Braucht |
|---|---|---|---|
| P1 | **Vertrag** | Festlegungen, Konstanten, Tabelle, sechster Schritt im Paket, Testvektoren | — |
| P2 | **Plug-in: Anfragen** | `markdown.enabled`, Fassung ohne Formatierung, `mention.register`, Grenzen, Episoden | P1 |
| P3 | **Plug-in: Zustellung** | Schritt `delivery`, Freigabe, In-App, E-Mail, Übergabe an Teams, `shares.revoke` | P1, P2 |
| P4 | **Erwähnungen im Editor** | Auswahl nach `@`, Verfolgen, Löschen, Anzeige | P1 |
| P5 | **Feld ohne Formatierung** | Editor für reinen Text | P1 |
| P6 | **Steuerung des Textfelds** | Zustände, Verzeichnis der Erwähnten, Anmelden | P1 |
| P7 | **Verdrahtung** | Formular, Hinweise, Erkennen des Speicherns | P4, P5, P6 |
| P8 | **Zusammenführung** | Einrichtungsseite, Doku, Prüfliste, Abbau der Oberfläche aus 1.x, Version | P1 bis P7 |

Geliefert wird wie bei M1: Die Pakete werden lokal zusammengeführt und gehen als ein PR auf `main`. Veröffentlicht wird nur per Tag.

## 2. Entscheidungen

**Vom Auftraggeber (24.12.2026)**

| Frage | Entscheidung |
|---|---|
| E-Mail nach dem Versand | Wird gelöscht. Sie entsteht ohne Bezug, der Verlauf bleibt in `ayonto_text`. In Dataverse lässt sie sich danach nicht mehr öffnen. |
| Teams | Nicht in 2.1. Es braucht einen Flow mit Verbindungen, den nur eine Umgebung prüfen kann. Der Übergabepunkt im Plug-in ist fertig. |
| Daten | Nur in Tabellen der eigenen Lösung. In Host-Tabellen bleibt nichts. |

**Aus den Paketen**

| Thema | Lösung | Grund |
|---|---|---|
| Fassung des Vertrags | Bleibt 1. M2 gibt Spalten, Werte, Codes und eine Anfrageart dazu. | Ein Control von 2.0 arbeitet mit dem neuen Plug-in weiter. |
| Schalter für die Formatierung | Fehlt er, gilt „ja“. Ausschalten löscht nichts. | Eingeschaltete Spalten bleiben, wie sie sind. |
| Wer benachrichtigt wird | Nur wer in dieser Sitzung ausgewählt wurde, nie beim Laden. | Sonst verschickte das Öffnen eines Datensatzes Nachrichten. |
| Auslöser der Zustellung | Eine eigene Spalte, die nur einen Zeitpunkt trägt. | Im Systemauftrag steht so kein Inhalt. |
| Höchstens einmal | Kein zweiter Versuch. Was scheitert, steht mit Code in der Zeile. | Lieber eine sichtbar gescheiterte Nachricht als eine doppelte. Ausnahme: Bricht ein Lauf ab, kann die In-App-Benachrichtigung zweimal kommen. |
| Absender der E-Mail | Eine Warteschlange. | SYSTEM hat kein Postfach, und kein Konto einer Person hängt daran. |
| Name des Datensatzes | Nur für den, der ihn lesen darf, und nie aus einer geschützten Spalte. | Sonst verriete die Nachricht, was die Person nicht sehen darf. |
| Freigabe | Aus. Nur Lesen, und nur wenn der Auslöser lesen und teilen darf. Eine frühere Freigabe bleibt unangetastet. | Das Werkzeug nimmt nur zurück, was es selbst vergeben hat. |

Die Begründungen im Einzelnen stehen im Datenvertrag, §13.

## 3. Nicht in M2

| Thema | Wohin |
|---|---|
| Teams-Solution | eigenes Release nach 2.1 |
| Verlauf der Erwähnungen ansehen, ablaufen lassen, Liste je Feld | M3 |
| Werkzeugleiste für die gängigen Formatierungen | 2.2 |
| Bilder, Vorlagen, Tabellen einfügen | M3 |
| Ablösung von PCF-mention samt Verlauf | M4 |

## 4. Was nur eine Umgebung zeigt

Geprüft wird alles lokal, gegen eine nachgebaute Plattform. Offen bleiben alle Punkte der Abschnitte 12 und 15 der [Prüfliste](ZIELUMGEBUNG-PRUEFLISTE.md). Die wichtigsten:

1. Ob der neue Schritt nach dem Import aktiv ist und anläuft, und was vom Kontext im Systemauftrag steht (9.3, 12.1, 12.3 bis 12.6).
2. Ob SYSTEM In-App-Benachrichtigungen senden darf, 90 Tage angenommen werden und der Link in der richtigen App öffnet (12.2, 12.7).
3. Ob eine Warteschlange als Absender genügt, wann die Aktivität als gesendet gilt und ob sie sich danach löschen lässt (12.10, 12.11).
4. Ob sich ein gescheiterter Aufruf im asynchronen Schritt abfangen lässt, ohne die übrigen Kanäle zu verlieren (12.12).
5. Welche Adresse die Umgebung nennt, auch bei eigener Domäne (12.7).
6. Ob Freigabe und Rücknahme mit Unternehmenseinheiten und untergeordneten Datensätzen wirken wie erwartet (12.13 bis 12.15).
7. Welche Personen ein gewöhnlicher Benutzer in der Auswahl sieht (12.16).
8. Dass das Update von 2.0 Spalte und Schritt bringt und die Texte lässt (12.19).
9. Dass nach Zurücknehmen, Aufräumen und Deinstallieren nichts übrig ist (6.4).
