/*
 * The setup page of Ayonto Mention: shows whether the installation is complete, switches columns on
 * and off and sets what they do, checks the settings of the control on the forms, hands out the two
 * roles and clears up before the solution is uninstalled.
 *
 * It is a page of its own in a tab of its own, so there is no `Xrm` here. It talks to the Web API of
 * the environment it was opened from and to nothing else.
 *
 * Three rules hold for every line:
 *   - What an environment calls things is text. It reaches the page through `textContent` and never as
 *     markup.
 *   - Opening the page changes nothing. The only rows it creates by itself are requests of the kind
 *     `settings.read`, and it deletes them. Everything else takes a click and a confirmation.
 *   - Dataverse decides. What the page finds out about rights beforehand saves a click, no more.
 */
(function () {
  "use strict";

  // ---------------------------------------------------------------------------------------------
  // What the data contract says. `powerplatform/contract/ayonto_text.contract.json` decides these
  // values; a test holds them together.
  // ---------------------------------------------------------------------------------------------

  const CONTRACT = {
    table: "ayonto_text",
    entitySet: "ayonto_texts",
    key: "ayonto_text_ak_key",
    schemaVersion: 1,
    rowKinds: { settings: 141440001, mention: 141440004, request: 141440006 },
    requestKinds: { "settings.read": 141440001, "settings.save": 141440010, "cleanup.run": 141440011, "shares.revoke": 141440013 },
    requestStatus: { pending: 141440001, done: 141440002, rejected: 141440003 },
    /** A request nobody may send a second time by itself, whatever became of the first. */
    neverRetried: ["cleanup.run"],
    /** Where a mention says how far its delivery is, and the values that mean that something is still to come. */
    mentionStatus: { columns: ["ayonto_inappstatus", "ayonto_emailstatus", "ayonto_teamsstatus", "ayonto_sharestatus"], pending: 141440002, sending: 141440006, granted: 141440004 },
    /** The steps the solution packages, by the name after `Ayonto Mention: `. Mode 0 is synchronous, 1 asynchronous. */
    steps: {
      guard: { stage: 10, mode: 0 },
      processing: { stage: 20, mode: 0 },
      writeProtection: { stage: 10, mode: 0 },
      deleteProtection: { stage: 10, mode: 0 },
      result: { stage: 40, mode: 0 },
      delivery: { stage: 40, mode: 1 },
    },
    roles: {
      user: { id: "bb22315f-fe5a-4ee5-90f6-d91aeea0f538", name: "Ayonto Text – Benutzer" },
      admin: { id: "64eda698-44d8-4824-a3c6-385537511d81", name: "Ayonto Text – Verwaltung" },
    },
    callTimeoutSeconds: 30,
    retrieveAttempts: 2,
    /** Every setting this version knows, with the value that counts where none is stored. */
    settings: {
      enabled: false,
      "markdown.enabled": true,
      "mentions.enabled": false,
      "mentions.graceSeconds": 5,
      "mentions.appId": "",
      "mentions.inApp.enabled": true,
      "mentions.inApp.title": "",
      "mentions.inApp.body": "",
      "mentions.inApp.expiryDays": 14,
      "mentions.email.enabled": false,
      "mentions.email.senderQueueId": "",
      "mentions.email.subject": "",
      "mentions.email.body": "",
      "mentions.email.linkText": "",
      "mentions.teams.enabled": false,
      "mentions.teams.title": "",
      "mentions.teams.body": "",
      "mentions.teams.linkText": "",
      "mentions.share.enabled": false,
      "mentions.maxPerInitiatorPerHour": 30,
      "mentions.cooldownMinutes": 60,
      "mentions.maxRecipientsPerField": 20,
      "mentions.retentionDays": 0,
      "images.enabled": false,
      "images.maxBytes": 737280,
      "images.maxPerField": 20,
      "images.allowedHosts": [],
      templates: [],
    },
    /** From and to of the settings the page offers: numbers by value, texts by their UTF-16 length. */
    limits: {
      "mentions.graceSeconds": [0, 60],
      "mentions.appId": [0, 36],
      "mentions.inApp.title": [0, 200],
      "mentions.inApp.body": [0, 1000],
      "mentions.inApp.expiryDays": [1, 90],
      "mentions.email.senderQueueId": [0, 36],
      "mentions.email.subject": [0, 200],
      "mentions.email.body": [0, 4000],
      "mentions.email.linkText": [0, 200],
      "mentions.maxPerInitiatorPerHour": [1, 500],
      "mentions.cooldownMinutes": [0, 10080],
      "mentions.maxRecipientsPerField": [1, 200],
    },
    /** What the texts of a message may name, each written as `{{name}}`. Anything else stays as it is. */
    placeholders: ["actor", "record", "table", "field"],
    /** The longest a text is once its placeholders are replaced. The delivery cuts what is longer. */
    cut: { "mentions.inApp.title": 256, "mentions.inApp.body": 500, "mentions.email.subject": 200 },
    /** What a message says where the setting is empty. The language is the one of the person it goes to. */
    defaultTexts: {
      de: {
        "mentions.inApp.title": "{{actor}} hat Sie erwähnt",
        "mentions.inApp.body": "{{table}}: {{record}}, Feld „{{field}}“",
        "mentions.email.subject": "{{actor}} hat Sie erwähnt: {{record}}",
        "mentions.email.body": "{{actor}} hat Sie im Feld „{{field}}“ erwähnt.\n{{table}}: {{record}}",
        "mentions.email.linkText": "Datensatz öffnen",
      },
      en: {
        "mentions.inApp.title": "{{actor}} mentioned you",
        "mentions.inApp.body": "{{table}}: {{record}}, field “{{field}}”",
        "mentions.email.subject": "{{actor}} mentioned you: {{record}}",
        "mentions.email.body": "{{actor}} mentioned you in the field “{{field}}”.\n{{table}}: {{record}}",
        "mentions.email.linkText": "Open record",
      },
    },
    /** How long a formatted version stays that no longer belongs to its text. */
    staleVersionDays: 7,
    /** What the clean-up and the delivery take their time for. */
    cleanupIntervalMinutes: 60,
    cleanupCallGapSeconds: 10,
    pendingDeliveryHours: 24,
    emailConfirmationHours: 72,
  };

  const SOLUTION = "AyontoMention";
  const STEP_PREFIX = "Ayonto Mention: ";
  /** The one step formatting does without: it only delivers mentions. */
  const DELIVERY_STEP = "delivery";
  /** The queue e-mails come from. Unlike every other setting its value belongs to one environment. */
  const SENDER = "mentions.email.senderQueueId";
  const APP = "mentions.appId";
  const SHARE = "mentions.share.enabled";
  /** What tells a person that somebody mentioned them. Teams follows with a release of its own. */
  const CHANNELS = ["mentions.inApp.enabled", "mentions.email.enabled"];
  /** The switches in the list of columns, the main switch first. */
  const SWITCHES = /** @type {const} */ (["enabled", "markdown.enabled", "mentions.enabled"]);
  /**
   * The settings of a column, in the sections the page shows them in. What is missing here on purpose:
   * Teams and the retention, which do nothing yet, and images and templates.
   */
  const SECTIONS = /** @type {const} */ ([
    { toggle: "mentions.inApp.enabled", fields: ["mentions.inApp.title", "mentions.inApp.body", "mentions.inApp.expiryDays"] },
    { toggle: "mentions.email.enabled", fields: [SENDER, "mentions.email.subject", "mentions.email.body", "mentions.email.linkText"] },
    { toggle: SHARE, fields: [] },
    {
      toggle: null,
      fields: ["mentions.graceSeconds", "mentions.cooldownMinutes", "mentions.maxPerInitiatorPerHour", "mentions.maxRecipientsPerField", APP],
    },
  ]);
  /** The texts that need more than one line. */
  const LONG_TEXTS = ["mentions.inApp.body", "mentions.email.body"];
  /** Everything a person can change here. No other setting is ever touched. */
  const EDITABLE = [...SWITCHES, ...SECTIONS.flatMap(({ toggle, fields }) => [...(toggle ? [toggle] : []), ...fields])];
  const CONTROL = "ayonto_Ayonto.AyontoMentionControl";
  const API = "/api/data/v9.2/";
  /** Publishing a table takes longer than any other call, and an answer that is not awaited is no answer. */
  const PUBLISH_TIMEOUT_SECONDS = 300;
  /**
   * The same goes for the two requests that work through many rows. Dataverse ends a plug-in after two
   * minutes (https://learn.microsoft.com/power-apps/developer/data-platform/analyze-performance).
   */
  const WORK_TIMEOUT_SECONDS = 150;
  /**
   * Calls in a row until the page stops by itself. The plug-in says when it is finished; this is for
   * the case that it never does. Whoever has more to do starts again.
   */
  const MOST_CALLS = { "cleanup.run": 60, "shares.revoke": 200 };

  const FILE_FORMAT = "ayonto-mention-settings";
  const FILE_FORMAT_VERSION = 1;
  const FILE_MAX_BYTES = 60000000;

  /** Most teams and people shown at once. Whoever looks for one of a thousand searches. */
  const ACCESS_ROWS = 100;
  /** The highest number Dataverse gives for `$count`. */
  const COUNT_LIMIT = 5000;

  const NAME = /^[a-z][a-z0-9_]{0,127}$/;
  const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const PLUGIN_CODE = /AYONTO_TEXT\|([A-Z][A-Z0-9_]*)\|/;

  /**
   * What Dataverse says about a mailbox, as numbers and as yes or no.
   * https://learn.microsoft.com/power-apps/developer/data-platform/reference/entities/mailbox
   */
  const MAILBOX = {
    statecode: { active: 0, inactive: 1 },
    emailrouteraccessapproval: { empty: 0, approved: 1, pending: 2, rejected: 3 },
    outgoingemaildeliverymethod: { none: 0, outlook: 1, serverSide: 2 },
    outgoingemailstatus: { notRun: 0, success: 1, failure: 2 },
    enabledforoutgoingemail: { no: false, yes: true },
  };
  /**
   * What a relationship does with a share: pass it on to all child records, to the active ones or to
   * those of the same owner, or keep it. By name or by number, the documentation shows no answer.
   * https://learn.microsoft.com/power-apps/developer/data-platform/webapi/reference/cascadetype
   */
  const PASSES_ON = /** @type {unknown[]} */ (["Cascade", "Active", "UserOwned", 1, 2, 3]);
  const KEEPS = /** @type {unknown[]} */ (["NoCascade", 0]);
  /** Stands in the choice of a sender for: nobody has chosen yet. */
  const NOT_CHOSEN = "-";
  /** How a queue can stand as the sender of e-mails. What is not known is never bad. */
  const SENDER_LIGHTS = /** @type {const} */ ({
    good: "good",
    notTested: "warning",
    unreadable: "warning",
    notApproved: "bad",
    noDelivery: "bad",
    testFailed: "bad",
    sendingOff: "bad",
    mailboxOff: "bad",
    queueOff: "bad",
    noAddress: "bad",
    gone: "bad",
  });

  /** `OrganizationType` of the environment, which the Web API may give by name or by number. */
  const ORGANIZATION_TYPES = {
    production: ["Customer", "Secondary", 0, 4],
    sandbox: ["CustomerTest", 5],
  };

  // ---------------------------------------------------------------------------------------------
  // What the page says. German decides which texts there are; English has to have the same ones.
  // ---------------------------------------------------------------------------------------------

  const GERMAN = {
    "page.title": "Ayonto Mention – Einrichtung",
    "page.language": "Sprache",
    "page.areas": "Bereiche",
    "area.overview": "Übersicht",
    "area.columns": "Spalten",
    "area.forms": "Formulare",
    "area.access": "Zugriff",
    "area.help": "Hilfe",
    "environment.production": "Produktion",
    "environment.sandbox": "Sandbox",
    "environment.unknown": "Art der Umgebung unbekannt",

    "button.again": "Noch einmal versuchen",
    "button.cleanUp": "Aufräumen …",
    "button.cleanUpNow": "Aufräumen",
    "button.mentionsOff": "Ausschalten …",
    "button.mentionsOffNow": "Ausschalten",
    "button.revoke": "Zurücknehmen …",
    "button.revokeNow": "Zurücknehmen",
    "button.stop": "Anhalten",
    "button.stopping": "Wird angehalten …",
    "button.ask": "Stand lesen",
    "button.cancel": "Abbrechen",
    "button.checkAgain": "Neu prüfen",
    "button.close": "Schließen",
    "button.copy": "Kopieren",
    "button.discard": "Verwerfen",
    "button.download": "Einstellungen herunterladen",
    "button.findForms": "Betroffene Formulare suchen",
    "button.giveNow": "Rolle zuweisen",
    "button.openFile": "Aus Datei einlesen …",
    "button.repair": "Einstellungen korrigieren …",
    "button.repairNow": "Korrigieren und veröffentlichen",
    "button.save": "Speichern …",
    "button.saveNow": "Speichern",
    "button.takeNow": "Rolle entziehen",
    "button.takeOver": "Übernehmen …",
    "button.takeOverNow": "Übernehmen",

    "head.admin": "Verwaltung",
    "head.check": "Prüfpunkt",
    "head.code": "Code",
    "head.column": "Spalte",
    "head.form": "Formular",
    "head.forms": "Formulare",
    "head.meaning": "Bedeutung",
    "head.members": "Mitglieder",
    "head.on": "An",
    "head.recordId": "Datensatz-ID",
    "head.recordTable": "Tabellenname",
    "head.state": "Stand",
    "head.take": "Übernehmen",
    "head.todo": "Was zu tun ist",
    "head.unit": "Unternehmenseinheit",
    "head.user": "Benutzer",
    "head.whatChanges": "Was sich ändert",
    "head.who": "Team oder Person",

    "filter.all": "Alle",
    "filter.enabled": "Eingeschaltet",
    "filter.teams": "Alle Teams",
    "filter.withRole": "Mit Rolle",

    "list.empty": "Nichts gefunden.",
    "list.loading": "Wird gelesen …",
    "load.failed": "Das ließ sich nicht lesen. {reason}",
    "table.label": "Tabelle",
    "table.loading": "Tabellen werden gelesen …",
    "table.placeholder": "Tabelle wählen …",
    "name.column": "{label} ({table} · {field})",
    "line.column": "{column}",
    "readOnly": "Nur lesen.",

    "busy.checking": "Wird geprüft …",
    "busy.comparing": "Die Datei wird mit dieser Umgebung verglichen …",
    "busy.publishing": "Das Formular wird geändert und veröffentlicht. Das kann einige Minuten dauern …",
    "busy.reading": "Wird gelesen …",
    "busy.saving": "Wird gespeichert …",
    "busy.working": "Das Plug-in arbeitet …",

    "light.unknown": "nicht prüfbar",
    "light.warning": "Hinweis",
    "light.bad": "Fehler",
    "light.good": "in Ordnung",
    "light.neutral": "offen",
    "light.loading": "wird geprüft",

    "lock.note": "Alle Knöpfe zum Schreiben sind gesperrt. {reason}",
    "lock.steps": "Mindestens ein Plug-in-Schritt fehlt, ist inaktiv oder falsch eingestellt.",
    "lock.key": "Der Schlüssel der Tabelle ist nicht bereit.",
    "lock.plugin": "Das Plug-in hat auf eine Anfrage nicht geantwortet.",

    "check.solution": "Lösung AyontoMention",
    "check.steps": "Plug-in-Schritte",
    "check.key": "Schlüssel",
    "check.roles": "Rollen",
    "check.cleanup": "Aufräumen",
    "check.forms": "Formulare",
    "check.loading": "Wird geprüft …",
    "check.unknown": "{reason}",
    "check.unknown.short": "nicht prüfbar",
    "check.unknown.todo": "Lass eine Systemadministratorin oder einen Systemadministrator nachsehen.",
    "solution.managed": "{version}, verwaltet",
    "solution.unmanaged": "{version}, nicht verwaltet",
    "solution.unmanaged.todo": "In Test und Produktion gehört die verwaltete Lösung.",
    "solution.missing": "Die Lösung ist für dich nicht zu sehen.",
    "steps.active": "{active} von {all} aktiv",
    "steps.counted": "{active} von {all} aktiv.",
    "steps.inactive": "Nicht aktiv: {names}.",
    "steps.inactive.todo": "Aktiviere die Schritte im Plug-in Registration Tool.",
    "steps.missing": "Es fehlt: {names}.",
    "steps.missing.todo": "Importiere die Lösung AyontoMention noch einmal.",
    "steps.misplaced": "Falsche Stufe oder falscher Modus: {names}.",
    "steps.misplaced.todo": "Stelle im Plug-in Registration Tool ein: {places}.",
    "steps.noDelivery": "Erwähnungen werden nicht zugestellt. Die Formatierung arbeitet weiter.",
    "key.status": "{name}: {status}",
    "key.missing": "{name} fehlt.",
    "key.building.todo": "Dataverse baut den Schlüssel noch auf. Prüfe in einigen Minuten neu.",
    "key.failed.todo": "Aktiviere den Schlüssel in Power Apps bei der Tabelle ayonto_text unter „Schlüssel“ neu.",
    "roles.good": "Benutzer und Verwaltung vorhanden, Mitgliedsvererbung an",
    "roles.missing": "Es fehlt: {names}",
    "roles.missing.todo": "Importiere die Lösung AyontoMention noch einmal.",
    "roles.notInherited": "Die Mitgliedsvererbung ist aus.",
    "roles.notInherited.todo": "Stelle bei beiden Rollen „Direkte Benutzer-/Basiszugriffsebene und Teamrechte“ ein. Sonst wirkt eine Rolle nicht, die nur ein Team hat.",
    "cleanup.last": "Letzter Lauf {when}",
    "cleanup.none": "Noch kein Lauf",
    "cleanup.overdue": "{run}, überfällig",
    "cleanup.overdue.todo": "Öffne ein Feld mit Ayonto Mention, der nächste Lauf startet dabei von selbst.",
    "cleanup.overdueHidden": "{run}. Ob das Aufräumen überfällig ist, sieht nur die Verwaltung.",
    "cleanup.notNeeded": "Noch nicht nötig, es ist keine Spalte eingeschaltet.",
    "cleanup.noColumn": "Welche Spalten eingeschaltet sind, ist für dich nicht zu sehen.",
    "cleanup.noColumn.todo": "Lies unter „Spalten“ den Stand einer eingeschalteten Spalte.",
    "overview.note":
      "Stimmt ein Schritt nicht oder ist der Schlüssel nicht bereit, sind alle Knöpfe zum Schreiben gesperrt. Nur der Schritt delivery sperrt nichts, denn er stellt nur Erwähnungen zu. Wer etwas nicht lesen darf, sieht „nicht prüfbar“ statt Rot.",

    "columns.ask": "Stand lesen: {column}",
    "columns.fileNote": "Mit Vorschau. Einstellungen wandern nicht mit der Lösung in die nächste Umgebung.",
    "columns.formOne": "{all} Formular",
    "columns.forms": "{all} Formulare",
    "columns.formsWrong": "{all} Formulare, {wrong} falsch",
    "columns.listHidden": "Die Liste aller eingeschalteten Spalten sehen nur Systemadministratoren. Wähle Tabelle und Spalte direkt.",
    "columns.noForm": "auf keinem Formular",
    "columns.none": "Keine passende Textspalte gefunden.",
    "columns.noneEnabled": "Noch ist keine Spalte eingerichtet. Wähle oben eine Tabelle.",
    "columns.pickFirst": "Wähle oben eine Tabelle.",
    "columns.save.title": "Änderungen speichern?",
    "columns.save.on": "Einschalten: {column}",
    "columns.save.off": "Ausschalten: {column}",
    "columns.save.change": "Ändern: {column}",
    "columns.save.offNote": "Beim Ausschalten bleiben Einstellungen, Vorlagen und Texte erhalten.",
    "columns.save.formattingOff":
      "Formatierung auszuschalten löscht zunächst nichts: Ein Text, den niemand ändert, hat seine Formatierung nach dem Wiedereinschalten zurück. Wird er in der Zwischenzeit geändert, kann sie für den ganzen Text verloren gehen: sofort, wenn im alten oder neuen Text jemand erwähnt ist, sonst frühestens nach {days} Tagen.",
    "columns.save.notifies": "Ab dem Speichern werden echte Personen benachrichtigt, sobald jemand sie erwähnt.",
    "columns.search": "Spalte suchen …",
    "columns.switch": "Ayonto Mention für {column}",
    "columns.switchSetting": "{setting} für {column}",
    "columns.who": "Spalten schaltet, wer die Rolle „Ayonto Text – Verwaltung“ hat oder Systemadministrator ist.",
    "columns.listFailed": "Die Liste der eingeschalteten Spalten ließ sich nicht lesen, sie ist unvollständig oder veraltet. {reason}",
    "columns.damagedRow": "Mindestens eine Einstellungszeile ist nicht lesbar.",
    "changes.one": "1 Änderung",
    "changes.many": "{count} Änderungen",
    "column.off": "aus",
    "column.offKept": "aus, Einstellungen sind noch da",
    "column.on": "eingeschaltet",
    "column.onButUnsuitable": "eingeschaltet, wirkt nicht",
    "column.plain": "einfaches Textfeld",
    "column.nobodyTold": "niemand wird benachrichtigt",
    "column.unknown": "unbekannt",
    "column.willBeOff": "wird ausgeschaltet",
    "column.willBeOn": "wird eingeschaltet",
    "unsuitable": "nicht geeignet: {reason}",
    "unsuitable.audit": "Der Tabelle fehlen Spalten wie „Erstellt von“",
    "unsuitable.elastic": "elastische Tabelle",
    "unsuitable.gone": "Die Spalte gibt es hier nicht mehr",
    "unsuitable.richText": "Rich-Text",
    "unsuitable.secured": "Spaltensicherheit",
    "unsuitable.table": "Diese Art Tabelle wird nicht unterstützt",
    "unsuitable.virtual": "virtuelle Tabelle",

    "setting.enabled": "Spalte",
    "setting.markdown.enabled": "Formatierung",
    "setting.mentions.enabled": "Erwähnungen",
    "setting.mentions.graceSeconds": "Wartezeit vor der Benachrichtigung (Sekunden)",
    "setting.mentions.appId": "App für den Link",
    "setting.mentions.inApp.enabled": "In-App-Benachrichtigung",
    "setting.mentions.inApp.title": "Titel in der App",
    "setting.mentions.inApp.body": "Text in der App",
    "setting.mentions.inApp.expiryDays": "Verschwindet nach so vielen Tagen",
    "setting.mentions.email.enabled": "E-Mail",
    "setting.mentions.email.senderQueueId": "Absender der E-Mail",
    "setting.mentions.email.subject": "Betreff der E-Mail",
    "setting.mentions.email.body": "Text der E-Mail",
    "setting.mentions.email.linkText": "Text des Links in der E-Mail",
    "setting.mentions.teams.enabled": "Teams-Nachricht",
    "setting.mentions.teams.title": "Titel in Teams",
    "setting.mentions.teams.body": "Text in Teams",
    "setting.mentions.teams.linkText": "Text des Links in Teams",
    "setting.mentions.share.enabled": "Lesezugriff auf den Datensatz geben",
    "setting.mentions.maxPerInitiatorPerHour": "Erwähnungen je Person und Stunde",
    "setting.mentions.cooldownMinutes": "Sperrfrist (Minuten)",
    "setting.mentions.maxRecipientsPerField": "Offene Erwähnungen je Feld",
    "setting.mentions.retentionDays": "Aufbewahrung (Tage)",
    "setting.images.enabled": "Bilder",
    "setting.images.maxBytes": "Größte Bilddatei (Bytes)",
    "setting.images.maxPerField": "Bilder je Feld",
    "setting.images.allowedHosts": "Erlaubte Bildquellen",
    "setting.templates": "Vorlagen",

    "settings.title": "Einstellungen: {column}",
    "settings.columnOff": "Die Spalte ist aus. Schalte sie ein, um diese Einstellungen zu ändern. Gespeichert bleiben sie auch so.",
    "settings.mentionsOff": "Erwähnungen sind für diese Spalte aus. Was hier steht, wirkt erst, wenn sie an sind.",
    "settings.nobodyTold": "Erwähnungen sind an, In-App-Benachrichtigung und E-Mail aber aus: Niemand wird benachrichtigt.",
    "settings.defaults": "Ein leeres Feld heißt: Es gilt der Standardtext, der grau darin steht, in der Sprache der erwähnten Person.",
    "settings.more": "Weitere Einstellungen",
    "settings.placeholders": "Platzhalter für „{setting}“:",
    "settings.insert": "{name} einfügen in „{setting}“: {meaning}",
    "placeholder.actor": "wer erwähnt",
    "placeholder.record": "Name des Datensatzes",
    "placeholder.table": "Tabelle",
    "placeholder.field": "Spalte",
    "hint.length": "Höchstens {max} Zeichen.",
    "hint.cut": "Mit eingesetzten Platzhaltern kürzt die Zustellung auf {max}.",
    "hint.plain": "Nur reiner Text, HTML kommt als Text an.",
    "hint.range": "{min} bis {max}, Vorgabe {default}.",
    "hint.graceSeconds": "So viele Sekunden nach der Auswahl geht die Nachricht hinaus, beim Speichern und beim Verlassen des Felds sofort.",
    "hint.cooldownMinutes": "So lange wird dieselbe Person am selben Datensatz nicht noch einmal benachrichtigt.",
    "hint.maxPerInitiatorPerHour": "So viele Personen kann jemand je voller Stunde erwähnen, über alle Spalten gezählt.",
    "hint.maxRecipientsPerField": "So viele offene Erwähnungen hat ein Feld höchstens.",
    "hint.appId": "Id der App, in der der Link den Datensatz öffnet. Sie steht hinter appid= in der Adresszeile der App. Leer: keine bestimmte App.",
    "hint.senderQueueId": "Id einer Warteschlange dieser Umgebung. Sie steht hinter id= in der Adresszeile, wenn die Warteschlange geöffnet ist.",
    "hint.sender": "Eine aktive Warteschlange mit E-Mail-Adresse.",
    "hint.senderFirst": "Zuerst braucht es einen Absender. Ohne ihn lässt sich E-Mail nicht einschalten.",
    "problem.length": "Zu lang: {count} Zeichen, erlaubt sind höchstens {max}.",
    "problem.number": "Trage eine ganze Zahl von {min} bis {max} ein.",
    "problem.queue": "Das ist keine Id. Sie sieht so aus: 00000000-0000-0000-0000-000000000000.",
    "problem.senderMissing": "E-Mail ist an, und der Absender fehlt.",
    "warning.placeholder": "Kein Platzhalter und bleibt so in der Nachricht stehen: {names}",
    "warning.app": "Das sieht nicht wie die Id einer App aus. Der Link in der Nachricht führt dann womöglich nirgendwohin.",
    "sender.none": "Kein Absender",
    "sender.choose": "Bitte wählen",
    "sender.noneHere": "Hier gibt es keine aktive Warteschlange mit E-Mail-Adresse.",
    "sender.good": "Das Postfach kann senden: Adresse genehmigt, Versand eingerichtet, letzter Test erfolgreich.",
    "sender.notTested": "Das Postfach ist eingerichtet, aber noch nicht getestet. Teste und aktiviere es im Power Platform Admin Center.",
    "sender.unreadable": "Das Postfach ist für dich nicht lesbar. Ob es senden kann, sieht ein Systemadministrator.",
    "sender.notApproved": "Die Adresse des Postfachs ist nicht genehmigt.",
    "sender.noDelivery": "Für ausgehende E-Mails ist am Postfach keine serverseitige Synchronisierung eingestellt.",
    "sender.testFailed": "Der letzte Test des Postfachs ist gescheitert.",
    "sender.sendingOff": "Das Postfach ist für ausgehende E-Mails nicht eingeschaltet.",
    "sender.mailboxOff": "Das Postfach ist deaktiviert.",
    "sender.queueOff": "Die Warteschlange ist deaktiviert.",
    "sender.noAddress": "Die Warteschlange hat keine E-Mail-Adresse.",
    "sender.gone": "Diese Warteschlange gibt es in dieser Umgebung nicht.",
    "sender.tested": "{text} Getestet {date}.",
    "sender.uncheckable": "Nicht prüfbar. {reason}",
    "sender.warning": "Absender {sender}: {problem} Solange das so ist, geht wohl keine E-Mail hinaus.",
    "sender.short.good": "kann senden",
    "sender.short.notTested": "nicht getestet",
    "sender.short.unreadable": "nicht prüfbar",
    "sender.short.notApproved": "nicht genehmigt",
    "sender.short.noDelivery": "kein Versand eingestellt",
    "sender.short.testFailed": "Test gescheitert",
    "sender.short.sendingOff": "Versand ausgeschaltet",
    "sender.short.mailboxOff": "Postfach deaktiviert",
    "sender.short.queueOff": "deaktiviert",
    "sender.short.noAddress": "ohne Adresse",
    "sender.short.gone": "gibt es hier nicht",
    "share.what": "Wer erwähnt wird, bekommt Lesezugriff auf den Datensatz, sofern er bisher fehlt und die Person, die erwähnt, den Datensatz teilen darf.",
    "share.children": "Dataverse kann den Zugriff an untergeordnete Datensätze weitergeben, etwa von einer Firma an ihre Aktivitäten. Sieh dir vorher die Beziehungen der Tabelle an.",
    "share.listed": "Dataverse gibt den Zugriff auf einen Datensatz der Tabelle {table} an seine untergeordneten Datensätze in diesen Tabellen weiter: {names}. Von dort kann er weitergehen.",
    "share.none": "Dataverse gibt den Zugriff auf einen Datensatz der Tabelle {table} an keine andere Tabelle weiter.",
    "share.both": "{what} {children}",
    "share.check": "Ich habe das geprüft.",

    "saved.all": "Gespeichert.",
    "saved.some": "Nicht alles wurde gespeichert wie gewünscht.",
    "saved.on": "Eingeschaltet: {column}",
    "saved.off": "Ausgeschaltet: {column}",
    "saved.changed": "Geändert: {column}",
    "saved.invalid": "Noch nichts gespeichert. Berichtige zuerst:",
    "saved.invalid.line": "{column}, {setting}: {problem}",
    "saved.failed": "Nicht gespeichert: {column}. {reason}",
    "saved.conflict": "Nicht gespeichert: {column}. Jemand anderes hat die Einstellungen inzwischen geändert:",
    "saved.replaced": "Gespeichert, aber mit Vorsicht: {column}. Jemand anderes hat dieselbe Spalte im selben Moment zum ersten Mal eingerichtet. Diese Einstellungen hat deine Speicherung ersetzt.",
    "saved.uncertain": "Unklar: {column}. Dataverse hat nicht geantwortet. Klicke auf „Neu prüfen“, bevor du es noch einmal versuchst.",
    "saved.notTried": "Nicht versucht: {column}",
    "conflict.nowOn": "Die Spalte ist jetzt eingeschaltet.",
    "conflict.nowOff": "Die Spalte ist jetzt ausgeschaltet.",
    "conflict.sameContent": "Neu gespeichert, ohne etwas zu ändern.",
    "difference": "{setting}: {before} → {after}",
    "difference.entries": "{setting}: {before} → {after}, Inhalt geändert: {names}",
    "value.empty": "leer",
    "value.default": "Standardtext",
    "value.entries": "{count} ({names})",
    "value.off": "aus",
    "value.on": "an",
    "value.text": "„{text}“",
    "value.number": "{value}",

    "download.done": "Heruntergeladen. Spalten in der Datei: {count}",
    "download.nothing": "Es gibt keine Einstellungen zum Herunterladen.",
    "download.noVersion": "Die Version der Lösung ist nicht lesbar. Ohne sie entsteht keine Datei.",
    "download.notRead": "Nichts heruntergeladen, weil sich der aktuelle Stand nicht lesen ließ. {reason}",
    "file.damaged": "Die Datei ist beschädigt. Es wurde nichts übernommen.",
    "file.empty": "Die Datei enthält keine Spalten.",
    "file.newerFormat": "Die Datei stammt aus einer neueren Version dieser Seite.",
    "file.notJson": "Das ist keine Einstellungsdatei.",
    "file.otherFormat": "Das ist keine Einstellungsdatei von Ayonto Mention.",
    "file.tooLarge": "Die Datei ist zu groß.",
    "import.title": "Einstellungen übernehmen",
    "import.versions": "Die Datei stammt aus Version {file} der Lösung. Hier läuft {here}.",
    "import.newer": "Die Datei stammt aus einer neueren Version. Einstellungen, die es hier noch nicht gibt, lehnt das Plug-in ab. Aktualisiere besser zuerst die Lösung.",
    "import.new": "Neu in dieser Umgebung",
    "import.changed": "Wird geändert",
    "import.same": "Schon gleich",
    "import.noColumn": "Diese Spalte gibt es hier nicht.",
    "import.noTable": "Diese Tabelle gibt es hier nicht.",
    "import.unknown": "Version {version} kennt diese Einstellungen nicht und wird sie wohl ablehnen: {names}",
    "import.unknownRefused": "Das Plug-in lehnt die Einstellungen ab, weil Version {version} diese noch nicht kennt: {names}",
    "import.senderPick": "Eine Warteschlange gilt nur in ihrer eigenen Umgebung. Wähle den Absender, der hier gilt. Vorher lässt sich diese Spalte nicht übernehmen.",
    "import.senderOnly": "Bis auf den Absender schon gleich",
    "import.senderType": "Eine Warteschlange gilt nur in ihrer eigenen Umgebung. Sieh nach, ob diese hier stimmt, oder trage die Id einer anderen ein.",
    "import.save.title": "Einstellungen übernehmen?",
    "import.save.on": "Übernehmen, eingeschaltet: {column}",
    "import.save.off": "Übernehmen, ausgeschaltet: {column}",
    "import.save.note": "Die Einstellungen der Datei ersetzen die Einstellungen dieser Umgebung, auch die Vorlagen.",

    "forms.wrong": "{wrong} von {all} falsch eingestellt",
    "forms.right": "{all} von {all} richtig eingestellt",
    "forms.without": "Eingeschaltete Spalten ohne Formular: {without}",
    "forms.open": "Zu den Formularen",
    "forms.pick.todo": "Wähle unter „Formulare“ eine Tabelle.",
    "forms.noColumn": "Noch ist keine Spalte eingeschaltet.",
    "forms.noTable": "Noch ist keine Spalte eingeschaltet. Wähle oben eine Tabelle, um ihre Formulare zu sehen.",
    "forms.none": "Auf keinem Formular gefunden.",
    "forms.unreadable": "Mindestens ein Formular ließ sich nicht auswerten.",
    "forms.unreadable.one": "Dieses Formular ließ sich nicht auswerten. Prüfe es im Formulardesigner.",
    "forms.pickNote": "Ohne Auswahl erscheinen alle Tabellen mit eingeschalteten Spalten.",
    "forms.who": "Formulare ändert, wer Anpassungen vornehmen darf, etwa mit der Rolle „Systemanpasser“.",
    "forms.kind": "{kind} · {table}",
    "forms.columnOff": "Spalte ist nicht eingeschaltet",
    "forms.isRight": "richtig",
    "forms.isWrong": "falsch",
    "forms.places": "an {wrong} von {all} Stellen",
    "forms.byHand": "Auf diesem Formular fehlt eine der beiden Einstellungen oder sie steht doppelt. Stelle sie im Formulardesigner ein.",
    "forms.byHand.short": "Im Formulardesigner einstellen",
    "forms.notCustomizable": "Das Formular ist gegen Anpassungen gesperrt.",
    "forms.inDevelopment": "In der Entwicklungsumgebung korrigieren",
    "forms.gone": "Das Formular gibt es nicht mehr.",
    "forms.changedMeanwhile": "Jemand hat das Formular gerade geändert. Es wurde nichts geschrieben. Sieh dir den neuen Stand an und versuche es noch einmal.",
    "forms.repaired": "„{form}“ ist richtig eingestellt und veröffentlicht.",
    "forms.stillWrong": "„{form}“ ist veröffentlicht, aber noch nicht richtig eingestellt. Prüfe es im Formulardesigner.",
    "forms.notPublished": "Das Formular ist geändert, aber nicht veröffentlicht. Veröffentliche die Tabelle in Power Apps. {reason}",
    "forms.repair.title": "„{form}“ korrigieren",
    "forms.repair.recordId": "Datensatz-ID wird an {value} gebunden.",
    "forms.repair.recordTable": "Tabellenname wird fest auf {value} gesetzt.",
    "forms.repair.places": "Das Control steht hier {all}-mal, etwa für Web und Smartphone, davon {wrong}-mal falsch. Alles andere bleibt, wie es ist.",
    "forms.repair.onlyPublish": "Der gespeicherte Entwurf ist schon richtig. Er wird nur noch veröffentlicht.",
    "forms.repair.openChanges": "Das Formular hat gespeicherte Änderungen, die noch nicht veröffentlicht sind. Sie werden mit veröffentlicht.",
    "forms.repair.publishes": "Veröffentlicht wird die ganze Tabelle „{table}“, auch andere offene Änderungen an ihr.",
    "forms.repair.designer": "Schließe vorher den Formulardesigner. Sonst überschreibt er die Korrektur beim nächsten Speichern.",
    "forms.repair.unmanaged":
      "Ob das Formular hier schon angepasst ist, war nicht festzustellen. In Test und Produktion entsteht dabei eine nicht verwaltete Anpassung, die über der verwalteten Lösung liegt. Formulare gehören in der Entwicklungsumgebung korrigiert.",
    "forms.onlyManaged": "nur aus verwalteter Lösung",
    "forms.repair.nothingElse": "Alles andere am Formular bleibt, wie es ist.",
    "forms.removedInDraft": "Im gespeicherten Entwurf ist das Control von einer Spalte dieses Formulars entfernt worden. Es wurde nichts geändert. Öffne das Formular im Formulardesigner, prüfe den Entwurf und veröffentliche ihn dort.",
    "formKind.card": "Karte",
    "formKind.main": "Hauptformular",
    "formKind.mobile": "Mobiles Formular",
    "formKind.other": "Formular",
    "formKind.quickCreate": "Schnellerfassung",
    "formKind.quickView": "Schnellansicht",
    "parameter.missing": "fehlt",
    "parameter.twice": "steht doppelt",
    "parameter.empty": "fest, aber leer",
    "parameter.fixed": "{value} (fest)",
    "parameter.bound": "gebunden an {value}",
    "parameter.value": "{value}",
    "designer.title": "{column} sitzt noch auf keinem Formular.",
    "designer.how":
      "Öffne in Power Apps ein Formular der Tabelle {table}, setze die Spalte {field} darauf und wähle unter „Komponenten“ das Control „Ayonto Mention“. Trage dann ein:",
    "designer.recordId": "Datensatz-ID, gebunden an die Spalte",
    "designer.recordTable": "Tabellenname, als fester Wert",
    "designer.publish": "Speichere und veröffentliche das Formular und prüfe hier neu.",
    "copy.name": "{value} kopieren",
    "copy.done": "{value} ist kopiert.",
    "copy.failed": "Kopieren ging nicht. Der Wert ist {value}.",

    "access.search": "Team oder Person suchen …",
    "access.note": "Teams lassen sich hier umschalten, Personen werden nur angezeigt. Die Verwaltungsrolle fragt extra nach. Zugriffsteams erscheinen nicht.",
    "access.who": "Rollen weist zu, wer in der Umgebung Sicherheitsrollen vergeben darf.",
    "access.nobody": "Noch hat niemand eine der beiden Rollen. Unter „Alle Teams“ kannst du sie zuweisen.",
    "access.more": "Es erscheinen höchstens {count} Teams und {count} Personen. Suche nach dem Namen, um weitere zu sehen.",
    "access.isDefault": "Standardteam",
    "access.disabled": "deaktiviert",
    "access.direct": "direkt zugewiesen",
    "access.noCopy": "Rolle fehlt in dieser Einheit",
    "access.switch": "{role} für {team}",
    "access.give.title": "Rolle zuweisen?",
    "access.take.title": "Rolle entziehen?",
    "access.give": "{team} bekommt die Rolle „{role}“.",
    "access.take": "{team} verliert die Rolle „{role}“.",
    "access.members.count": "Mitglieder des Teams: {count}",
    "access.members.unknown": "Wie viele Mitglieder das Team hat, ist nicht lesbar.",
    "access.defaultTeam": "Das ist das Standardteam. Zu ihm gehören alle Benutzer der Einheit „{unit}“.",
    "access.give.adminNote": "Mit dieser Rolle schalten alle Mitglieder Spalten für die ganze Umgebung ein und aus.",
    "access.give.adminCheck": "Alle Mitglieder dieses Teams sollen Ayonto Mention verwalten.",
    "access.take.note": "Wer die Rolle nur über dieses Team hat, verliert den Zugriff sofort.",
    "access.take.copies": "Das Team hat die Rolle über {count} Unternehmenseinheiten. Alle {count} Zuweisungen werden entzogen.",
    "access.take.foreign": "Zurückgeben kann diese Seite nur die Rolle der eigenen Einheit „{unit}“.",
    "access.given": "{team} hat jetzt die Rolle „{role}“.",
    "access.taken": "{team} hat die Rolle „{role}“ nicht mehr.",
    "access.takenPartly": "{team} hat die Rolle „{role}“ noch. Entzogen sind {gone} von {count} Zuweisungen. {reason}",
    "access.failed": "Bei {team} hat sich an der Rolle „{role}“ nichts geändert. {reason}",

    "dialog.where.production": "Du änderst die Produktion: {name}",
    "dialog.where.sandbox": "Umgebung: {name}, Sandbox",
    "dialog.where.unknown": "Umgebung: {name}. Ob das die Produktion ist, war nicht festzustellen.",

    "help.flow": "In fünf Schritten eingerichtet",
    "help.flow.1": "Importiere die Lösung AyontoMention und warte, bis in der Übersicht nichts mehr rot ist.",
    "help.flow.2": "Weise unter „Zugriff“ den Teams die Rolle „Ayonto Text – Benutzer“ zu, die mit dem Feld arbeiten.",
    "help.flow.3": "Schalte unter „Spalten“ die Textspalten ein, die Formatierung oder Erwähnungen bekommen sollen.",
    "help.flow.4": "Setze das Control im Formulardesigner auf die Spalte. Die Werte zum Kopieren stehen unter „Formulare“.",
    "help.flow.5": "Prüfe unter „Formulare“, ob beide Einstellungen richtig sind, und öffne danach einen Datensatz.",
    "help.stages": "Reihenfolge für Test und Produktion",
    "help.stages.1": "Importiere zuerst die verwaltete Lösung AyontoMention.",
    "help.stages.2": "Importiere danach die Lösung, deren Formular das Control trägt.",
    "help.stages.3": "Lade die Einstellungen in der Entwicklungsumgebung herunter und lies die Datei hier unter „Spalten“ ein.",
    "help.stages.4": "Weise die Rollen zu. Auch sie wandern nicht mit der Lösung.",
    "help.stages.why": "Andersherum bricht der Import ab, weil das Formular ein Control nennt, das es dort noch nicht gibt.",
    "help.uninstall": "Vor dem Deinstallieren",
    "help.uninstall.intro": "Die Seite liest den Stand jedes Mal neu. Du kannst sie schließen und später weitermachen. Waren E-Mails eingeschaltet, vergehen bis zu gut {hours} Stunden, bis die letzte abgeschlossen ist.",
    "help.uninstall.download": "Lade zuerst unter „Spalten“ die Einstellungen herunter, falls du sie noch einmal brauchst. Schritt 1 ändert sie, und am Ende sind sie gelöscht.",
    "help.uninstall.found": "Das Control sitzt noch auf Formularen: {count}",
    "help.uninstall.nothing": "Das Control wurde auf keinem Formular gefunden.",
    "help.uninstall.partly": "Durchsucht wurden nur Tabellen, deren Einstellungen hier zu sehen sind. Prüfe die anderen im Formulardesigner.",
    "uninstall.unread": "Noch nicht gelesen.",
    "uninstall.unseen": "Nicht prüfbar. Erwähnungen sieht nur, wer alle Zeilen der Tabelle ayonto_text lesen darf, etwa ein Systemadministrator.",
    "uninstall.notReadable": "Nicht prüfbar. {reason}",
    "uninstall.locked": "Erst, wenn „{step}“ erledigt ist.",
    "uninstall.unsure": "Ob „{step}“ erledigt ist, war nicht zu prüfen. Sieh vorher nach.",
    "uninstall.already": "Hier ist nichts mehr zu tun: {step}",
    "uninstall.brokenOff": "Abgebrochen. {reason}",
    "uninstall.stopped": "Angehalten. Du kannst jederzeit weitermachen.",
    "uninstall.tooMany": "Nach {calls} Aufrufen angehalten, das Plug-in ist noch nicht fertig. Starte noch einmal, es geht dort weiter.",
    "uninstall.mentions": "Erwähnungen in allen Spalten ausschalten",
    "uninstall.mentions.open": "Eingeschaltet: {column}",
    "uninstall.mentions.done": "In keiner Spalte sind Erwähnungen eingeschaltet.",
    "uninstall.mentions.unknown": "Nicht prüfbar. Du siehst nicht alle Einstellungen.",
    "uninstall.mentions.title": "Erwähnungen ausschalten?",
    "uninstall.mentions.note": "Danach lässt sich niemand mehr erwähnen. Die Formatierung und alle anderen Einstellungen bleiben.",
    "uninstall.mentions.off": "Erwähnungen ausgeschaltet: {column}",
    "uninstall.mentions.unsuitable": "{column}: Die Spalte ist nicht mehr geeignet. Schalte sie unter „Spalten“ ganz aus.",
    "uninstall.mentions.finished": "Erwähnungen ausgeschaltet.",
    "uninstall.mentions.partly": "Nicht in jeder Spalte ausgeschaltet.",
    "uninstall.deliveries": "Offene Zustellungen abwarten",
    "uninstall.deliveries.open": "Offene Zustellungen: {count}. Meist dauert das nur einen Moment. Was nach {hours} Stunden noch offen ist, schließt das Aufräumen ab.",
    "uninstall.deliveries.done": "Keine Zustellung ist mehr offen.",
    "uninstall.shares": "Vergebene Lesezugriffe zurücknehmen",
    "uninstall.shares.open": "Von Erwähnungen vergeben: {count}. Ist die Lösung gelöscht, weiß niemand mehr, welche das waren.",
    "uninstall.shares.done": "Keine Erwähnung hält noch einen Lesezugriff.",
    "uninstall.shares.title": "Lesezugriffe zurücknehmen?",
    "uninstall.shares.line": "Zurückgenommen wird jeder Lesezugriff, den eine Erwähnung vergeben hat.",
    "uninstall.shares.kept": "Hat ihn seitdem jemand von Hand erweitert, bleibt er.",
    "uninstall.shares.note": "Wer einen Datensatz nur dadurch lesen konnte, sieht ihn danach nicht mehr. Das lässt sich nicht rückgängig machen.",
    "uninstall.shares.sum": "Zurückgenommen: {revoked}. Behalten, weil jemand sie erweitert hat: {kept}.",
    "uninstall.shares.finished": "Lesezugriffe zurückgenommen.",
    "uninstall.shares.stuck": "Das Plug-in meldet weitere Lesezugriffe, nimmt aber keinen mehr zurück. Die Seite hat deshalb aufgehört.",
    "uninstall.shares.doubt": "Ob der letzte Aufruf noch gewirkt hat, ist nicht bekannt. Dann waren es mehr als hier gezählt.",
    "uninstall.shares.internal": "Bricht es jedes Mal so ab, verhindert vermutlich ein anderes Plug-in das Zurücknehmen (Nachricht RevokeAccess). Welches, zeigt das Plug-in-Ablaufprotokoll.",
    "uninstall.mails": "E-Mails abschließen",
    "uninstall.mails.open": "E-Mails, die auf ihre Bestätigung warten: {count}. Das Aufräumen fragt nach. Es kann mehrere Läufe brauchen, höchstens gut {hours} Stunden lang.",
    "uninstall.mails.done": "Keine E-Mail wartet mehr auf ihre Bestätigung.",
    "uninstall.cleanup.title": "Aufräumen anstoßen?",
    "uninstall.cleanup.line": "Das Plug-in fragt offene Zustellungen und E-Mails noch einmal an und löscht abgelaufene Zeilen der Tabelle ayonto_text.",
    "uninstall.cleanup.versions": "Es leert auch formatierte Fassungen, die seit mehr als {days} Tagen nicht mehr zu ihrem Text gehören, und alle von Spalten, die nicht mehr geeignet sind.",
    "uninstall.cleanup.early": "Zustellungen, die noch keine {hours} Stunden offen sind, stößt es nicht an. Danach beginnt {minutes} Minuten lang kein neuer Lauf, auch nicht für die E-Mails.",
    "uninstall.cleanup.time": "Das kann mehrere Aufrufe brauchen. Dazwischen liegen {seconds} Sekunden.",
    "uninstall.cleanup.calls": "Das Aufräumen läuft. Aufrufe bisher: {calls}",
    "uninstall.cleanup.finished": "Der Lauf ist durch. Die Zustellung arbeitet jetzt im Hintergrund weiter. Sieh in ein paar Minuten mit „Neu prüfen“ nach.",
    "uninstall.cleanup.skipped": "Es begann kein neuer Lauf.",
    "uninstall.cleanup.elsewhere": "Zur selben Zeit hat jemand anderes aufgeräumt und den Lauf übernommen. Sieh in ein paar Minuten mit „Neu prüfen“ nach.",
    "uninstall.cleanup.other": "Gerade räumt schon jemand anderes auf. Versuche es in einer Minute noch einmal.",
    "uninstall.cleanup.next": "Ein neuer Lauf beginnt frühestens {time}.",
    "uninstall.delivery.off": "Der Schritt delivery ist nicht aktiv. Ohne ihn wird das nie fertig. Schalte ihn wieder ein.",
    "uninstall.forms": "Control von allen Formularen nehmen",
    "uninstall.forms.text": "Entferne es im Formulardesigner und veröffentliche die Formulare. Vorher lässt sich die Lösung nicht löschen.",
    "uninstall.own": "Eigenes auf der Tabelle ayonto_text entfernen",
    "uninstall.own.text": "Eigene Ansichten, Flows oder Berichte halten die Deinstallation sonst auf.",
    "uninstall.solution": "Lösung löschen",
    "uninstall.solution.text": "Erst, wenn alles darüber erledigt ist. Das löscht auch die Tabelle ayonto_text mit allen Einstellungen, Vorlagen und dem gespeicherten Markdown. Der reine Text in deinen Spalten bleibt.",
    "help.codes": "Was die Fehlercodes bedeuten",

    "reason.code": "{text} ({code})",
    "reason.otherCode": "Das Plug-in lehnt ab: {code}",
    "reason.noAnswer": "Dataverse hat nicht geantwortet.",
    "reason.noEffect": "Dataverse hat zugestimmt, aber nichts geändert.",
    "reason.noRight": "Dir fehlt das Recht dafür.",
    "reason.noTable": "Die Tabelle {table} gibt es hier nicht.",
    "reason.page": "In dieser Seite ist ein Fehler aufgetreten. Lade sie neu.",
    "reason.platform": "Dataverse meldet: {message}",
    "reason.status": "Dataverse meldet den Fehler {status}.",
    "reason.uncertain": "Dataverse hat nicht geantwortet. Ob die Änderung ankam, ist nicht sicher. Sieh nach, bevor du es noch einmal versuchst.",

    "code.NO_ANSWER_OF_PLUGIN": "Das Plug-in hat auf die Anfrage nicht geantwortet. Vermutlich ist ein Schritt inaktiv.",
    "code.INCOMPLETE": "Die Antwort des Plug-ins ist unvollständig.",
    "code.OTHER_HOST": "Eine Antwort nannte eine fremde Adresse. Sie wurde nicht aufgerufen.",
    "code.KEY_INDEX_INACTIVE": "Der Schlüssel der Tabelle ayonto_text ist nicht aktiv.",
    "code.PROTOCOL_CALLER": "Diese Anfrage darf nur das Plug-in selbst stellen.",
    "code.PROTOCOL_VERSION": "Seite und Plug-in passen nicht zusammen. Lade die Seite neu.",
    "code.PROTOCOL_KIND": "Das Plug-in kennt diese Art Anfrage nicht.",
    "code.PROTOCOL_FIELDS": "Der Anfrage fehlt eine Angabe, oder sie enthält eine zu viel.",
    "code.PROTOCOL_OWNER": "Die Anfrage gehört jemand anderem.",
    "code.PROTOCOL_WRITE": "Diese Zeile darf nur das Plug-in ändern.",
    "code.PROTOCOL_DELETE": "Diese Zeile darf nur das Plug-in löschen.",
    "code.PROTOCOL_RESTORE": "Gelöschte Zeilen lassen sich hier nicht wiederherstellen.",
    "code.LIMIT_REQUESTS": "Du hast gerade zu viele offene Anfragen. Warte zehn Minuten.",
    "code.CONCURRENT_UPDATE": "Jemand hat im selben Moment gespeichert. Versuche es noch einmal.",
    "code.INTERNAL": "Im Plug-in ist ein Fehler aufgetreten. Die Ablaufverfolgung nennt die Stelle.",
    "code.NOT_AVAILABLE": "Diese Funktion gibt es in dieser Version noch nicht.",
    "code.COLUMN_NOT_ENABLED": "Die Spalte ist nicht eingeschaltet.",
    "code.COLUMN_NOT_SUPPORTED": "Diese Spalte ist nicht geeignet, etwa wegen Rich-Text oder Spaltensicherheit.",
    "code.HOST_NOT_READABLE": "Du darfst den Datensatz oder die Spalte nicht lesen.",
    "code.HOST_NOT_WRITABLE": "Du darfst den Datensatz oder die Spalte nicht ändern.",
    "code.HOST_CREATE_DENIED": "Du darfst in dieser Tabelle keinen Datensatz anlegen.",
    "code.MARKDOWN_TOO_LONG": "Der Text ist zu lang.",
    "code.NAME_CONFLICT": "Es gibt schon einen Eintrag mit diesem Namen.",
    "code.DRAFT_OUTDATED": "Ein neuerer Entwurf hat diesen ersetzt.",
    "code.LIMIT_DRAFTS": "Du hast zu viele offene Entwürfe.",
    "code.LIMIT_DAILY_BYTES": "Die Datenmenge für heute ist erreicht.",
    "code.DRAFT_NOT_FOUND": "Den Entwurf gibt es nicht mehr.",
    "code.HASH_MISMATCH": "Text und Entwurf passen nicht zusammen.",
    "code.COMMIT_DENIED": "Der Entwurf durfte nicht übernommen werden.",
    "code.VERSION_CONFLICT": "Jemand anderes hat inzwischen gespeichert.",
    "code.BIND_DENIED": "Der Entwurf ließ sich dem neuen Datensatz nicht zuordnen.",
    "code.MENTIONS_DISABLED": "Erwähnungen sind für diese Spalte aus.",
    "code.RECIPIENT_INVALID": "Diese Person lässt sich nicht erwähnen.",
    "code.LIMIT_INITIATOR_HOUR": "Du hast in dieser Stunde zu viele Personen erwähnt.",
    "code.LIMIT_COOLDOWN": "Diese Person wurde gerade erst benachrichtigt.",
    "code.LIMIT_RECIPIENTS_FIELD": "In diesem Feld sind zu viele Personen erwähnt.",
    "code.IMAGES_DISABLED": "Bilder sind für diese Spalte aus.",
    "code.IMAGE_INVALID": "Das Bild ist beschädigt.",
    "code.IMAGE_TYPE_NOT_ALLOWED": "Dieser Bildtyp ist nicht erlaubt.",
    "code.IMAGE_TOO_LARGE": "Das Bild ist zu groß.",
    "code.LIMIT_IMAGES": "In diesem Feld sind zu viele Bilder.",
    "code.LIMIT_DRAFT_IMAGES": "Im Entwurf sind zu viele Bilder.",
    "code.IMAGE_NOT_FOUND": "Das Bild gibt es nicht mehr.",
    "code.ADMIN_REQUIRED": "Dafür brauchst du die Rolle „Ayonto Text – Verwaltung“.",
    "code.SETTINGS_INVALID": "Das Plug-in lehnt die Einstellungen ab. Ein Wert ist ungültig oder in dieser Version unbekannt, oder E-Mails sind an und ihr Absender fehlt (mentions.email.senderQueueId).",
  };

  /** @type {Record<keyof typeof GERMAN, string>} */
  const ENGLISH = {
    "page.title": "Ayonto Mention – Setup",
    "page.language": "Language",
    "page.areas": "Areas",
    "area.overview": "Overview",
    "area.columns": "Columns",
    "area.forms": "Forms",
    "area.access": "Access",
    "area.help": "Help",
    "environment.production": "Production",
    "environment.sandbox": "Sandbox",
    "environment.unknown": "Unknown kind of environment",

    "button.again": "Try again",
    "button.cleanUp": "Clean up …",
    "button.cleanUpNow": "Clean up",
    "button.mentionsOff": "Switch off …",
    "button.mentionsOffNow": "Switch off",
    "button.revoke": "Take back …",
    "button.revokeNow": "Take back",
    "button.stop": "Stop",
    "button.stopping": "Stopping …",
    "button.ask": "Read state",
    "button.cancel": "Cancel",
    "button.checkAgain": "Check again",
    "button.close": "Close",
    "button.copy": "Copy",
    "button.discard": "Discard",
    "button.download": "Download settings",
    "button.findForms": "Find affected forms",
    "button.giveNow": "Assign role",
    "button.openFile": "Read from file …",
    "button.repair": "Correct settings …",
    "button.repairNow": "Correct and publish",
    "button.save": "Save …",
    "button.saveNow": "Save",
    "button.takeNow": "Remove role",
    "button.takeOver": "Take over …",
    "button.takeOverNow": "Take over",

    "head.admin": "Administration",
    "head.check": "Check",
    "head.code": "Code",
    "head.column": "Column",
    "head.form": "Form",
    "head.forms": "Forms",
    "head.meaning": "Meaning",
    "head.members": "Members",
    "head.on": "On",
    "head.recordId": "Record ID",
    "head.recordTable": "Table name",
    "head.state": "State",
    "head.take": "Take over",
    "head.todo": "What to do",
    "head.unit": "Business unit",
    "head.user": "User",
    "head.whatChanges": "What changes",
    "head.who": "Team or person",

    "filter.all": "All",
    "filter.enabled": "Switched on",
    "filter.teams": "All teams",
    "filter.withRole": "With a role",

    "list.empty": "Nothing found.",
    "list.loading": "Reading …",
    "load.failed": "This could not be read. {reason}",
    "table.label": "Table",
    "table.loading": "Reading tables …",
    "table.placeholder": "Pick a table …",
    "name.column": "{label} ({table} · {field})",
    "line.column": "{column}",
    "readOnly": "Read only.",

    "busy.checking": "Checking …",
    "busy.comparing": "Comparing the file with this environment …",
    "busy.publishing": "Changing and publishing the form. This can take a few minutes …",
    "busy.reading": "Reading …",
    "busy.saving": "Saving …",
    "busy.working": "The plug-in is working …",

    "light.unknown": "not checkable",
    "light.warning": "Note",
    "light.bad": "Error",
    "light.good": "fine",
    "light.neutral": "open",
    "light.loading": "checking",

    "lock.note": "Every button that writes is locked. {reason}",
    "lock.steps": "At least one plug-in step is missing, inactive or set up wrongly.",
    "lock.key": "The key of the table is not ready.",
    "lock.plugin": "The plug-in did not answer a request.",

    "check.solution": "Solution AyontoMention",
    "check.steps": "Plug-in steps",
    "check.key": "Key",
    "check.roles": "Roles",
    "check.cleanup": "Clean-up",
    "check.forms": "Forms",
    "check.loading": "Checking …",
    "check.unknown": "{reason}",
    "check.unknown.short": "not checkable",
    "check.unknown.todo": "Have a system administrator take a look.",
    "solution.managed": "{version}, managed",
    "solution.unmanaged": "{version}, unmanaged",
    "solution.unmanaged.todo": "Test and production should have the managed solution.",
    "solution.missing": "You cannot see the solution.",
    "steps.active": "{active} of {all} active",
    "steps.counted": "{active} of {all} active.",
    "steps.inactive": "Not active: {names}.",
    "steps.inactive.todo": "Enable the steps in the Plug-in Registration Tool.",
    "steps.missing": "Missing: {names}.",
    "steps.missing.todo": "Import the solution AyontoMention once more.",
    "steps.misplaced": "Wrong stage or wrong mode: {names}.",
    "steps.misplaced.todo": "Set in the Plug-in Registration Tool: {places}.",
    "steps.noDelivery": "Mentions are not delivered. Formatting goes on working.",
    "key.status": "{name}: {status}",
    "key.missing": "{name} is missing.",
    "key.building.todo": "Dataverse is still building the key. Check again in a few minutes.",
    "key.failed.todo": "Reactivate the key in Power Apps, at the table ayonto_text under “Keys”.",
    "roles.good": "User and administration are there, member's privilege inheritance is on",
    "roles.missing": "Missing: {names}",
    "roles.missing.todo": "Import the solution AyontoMention once more.",
    "roles.notInherited": "Member's privilege inheritance is off.",
    "roles.notInherited.todo": "Set both roles to “Direct User (Basic) access level and Team privileges”. Otherwise a role that only a team has takes no effect.",
    "cleanup.last": "Last run {when}",
    "cleanup.none": "No run yet",
    "cleanup.overdue": "{run}, overdue",
    "cleanup.overdue.todo": "Open a field with Ayonto Mention, and the next run starts by itself.",
    "cleanup.overdueHidden": "{run}. Only administrators see whether the clean-up is overdue.",
    "cleanup.notNeeded": "Not needed yet, no column is switched on.",
    "cleanup.noColumn": "You cannot see which columns are switched on.",
    "cleanup.noColumn.todo": "Read the state of a column that is switched on under “Columns”.",
    "overview.note": "If a step is not as it should be or the key is not ready, every button that writes is locked. Only the step delivery locks nothing, because all it does is deliver mentions. Whoever may not read something sees “not checkable” and not red.",

    "columns.ask": "Read state: {column}",
    "columns.fileNote": "With a preview. Settings do not travel to the next environment with the solution.",
    "columns.formOne": "{all} form",
    "columns.forms": "{all} forms",
    "columns.formsWrong": "{all} forms, {wrong} wrong",
    "columns.listHidden": "Only system administrators see the list of all columns that are switched on. Pick the table and the column directly.",
    "columns.noForm": "on no form",
    "columns.none": "No matching text column found.",
    "columns.noneEnabled": "No column is set up yet. Pick a table above.",
    "columns.pickFirst": "Pick a table above.",
    "columns.save.title": "Save changes?",
    "columns.save.on": "Switch on: {column}",
    "columns.save.off": "Switch off: {column}",
    "columns.save.change": "Change: {column}",
    "columns.save.offNote": "Settings, templates and texts are kept when a column is switched off.",
    "columns.save.formattingOff":
      "Switching formatting off deletes nothing at first: a text nobody changes has its formatting back once it is switched on again. If a text is changed in the meantime, the formatting of the whole text can be lost: at once if the old or the new text mentions somebody, otherwise after {days} days at the earliest.",
    "columns.save.notifies": "From the moment you save, real people are notified as soon as somebody mentions them.",
    "columns.search": "Find a column …",
    "columns.switch": "Ayonto Mention for {column}",
    "columns.switchSetting": "{setting} for {column}",
    "columns.who": "Columns are switched by whoever has the role “Ayonto Text – Verwaltung” or is a system administrator.",
    "columns.listFailed": "The list of columns that are switched on could not be read; it is incomplete or old. {reason}",
    "columns.damagedRow": "At least one row with settings cannot be read.",
    "changes.one": "1 change",
    "changes.many": "{count} changes",
    "column.off": "off",
    "column.offKept": "off, settings are still there",
    "column.on": "switched on",
    "column.onButUnsuitable": "switched on, no effect",
    "column.plain": "simple text field",
    "column.nobodyTold": "nobody is notified",
    "column.unknown": "unknown",
    "column.willBeOff": "will be switched off",
    "column.willBeOn": "will be switched on",
    "unsuitable": "not suitable: {reason}",
    "unsuitable.audit": "the table lacks columns such as “Created By”",
    "unsuitable.elastic": "elastic table",
    "unsuitable.gone": "the column no longer exists here",
    "unsuitable.richText": "rich text",
    "unsuitable.secured": "column security",
    "unsuitable.table": "this kind of table is not supported",
    "unsuitable.virtual": "virtual table",

    "setting.enabled": "Column",
    "setting.markdown.enabled": "Formatting",
    "setting.mentions.enabled": "Mentions",
    "setting.mentions.graceSeconds": "Wait before notifying (seconds)",
    "setting.mentions.appId": "App for the link",
    "setting.mentions.inApp.enabled": "In-app notification",
    "setting.mentions.inApp.title": "Title in the app",
    "setting.mentions.inApp.body": "Text in the app",
    "setting.mentions.inApp.expiryDays": "Disappears after this many days",
    "setting.mentions.email.enabled": "E-mail",
    "setting.mentions.email.senderQueueId": "Sender of the e-mail",
    "setting.mentions.email.subject": "Subject of the e-mail",
    "setting.mentions.email.body": "Text of the e-mail",
    "setting.mentions.email.linkText": "Text of the link in the e-mail",
    "setting.mentions.teams.enabled": "Teams message",
    "setting.mentions.teams.title": "Title in Teams",
    "setting.mentions.teams.body": "Text in Teams",
    "setting.mentions.teams.linkText": "Text of the link in Teams",
    "setting.mentions.share.enabled": "Give read access to the record",
    "setting.mentions.maxPerInitiatorPerHour": "Mentions per person and hour",
    "setting.mentions.cooldownMinutes": "Cooldown (minutes)",
    "setting.mentions.maxRecipientsPerField": "Open mentions per field",
    "setting.mentions.retentionDays": "Retention (days)",
    "setting.images.enabled": "Images",
    "setting.images.maxBytes": "Largest image file (bytes)",
    "setting.images.maxPerField": "Images per field",
    "setting.images.allowedHosts": "Allowed image sources",
    "setting.templates": "Templates",

    "settings.title": "Settings: {column}",
    "settings.columnOff": "The column is off. Switch it on to change these settings. They stay stored either way.",
    "settings.mentionsOff": "Mentions are off for this column. What you see here takes effect once they are on.",
    "settings.nobodyTold": "Mentions are on, but the in-app notification and the e-mail are off: nobody is notified.",
    "settings.defaults": "An empty field means: the default text shown in grey counts, in the language of the person who is mentioned.",
    "settings.more": "More settings",
    "settings.placeholders": "Placeholders for “{setting}”:",
    "settings.insert": "Insert {name} into “{setting}”: {meaning}",
    "placeholder.actor": "who mentions",
    "placeholder.record": "name of the record",
    "placeholder.table": "table",
    "placeholder.field": "column",
    "hint.length": "At most {max} characters.",
    "hint.cut": "With its placeholders replaced, the delivery cuts it to {max}.",
    "hint.plain": "Plain text only, HTML arrives as text.",
    "hint.range": "{min} to {max}, default {default}.",
    "hint.graceSeconds": "This many seconds after the person is picked, the message goes out. Saving and leaving the field send it at once.",
    "hint.cooldownMinutes": "For this long, the same person is not notified again on the same record.",
    "hint.maxPerInitiatorPerHour": "The most people somebody can mention per full hour, counted over all columns.",
    "hint.maxRecipientsPerField": "The most open mentions one field has.",
    "hint.appId": "Id of the app in which the link opens the record. It is after appid= in the address bar of the app. Empty: no particular app.",
    "hint.senderQueueId": "Id of a queue of this environment. It is after id= in the address bar while the queue is open.",
    "hint.sender": "An active queue with an e-mail address.",
    "hint.senderFirst": "It takes a sender first. Without one, e-mail cannot be switched on.",
    "problem.length": "Too long: {count} characters, at most {max} are allowed.",
    "problem.number": "Enter a whole number from {min} to {max}.",
    "problem.queue": "This is not an id. It looks like this: 00000000-0000-0000-0000-000000000000.",
    "problem.senderMissing": "E-mail is on, and its sender is missing.",
    "warning.placeholder": "No placeholder, stays in the message as it is: {names}",
    "warning.app": "This does not look like the id of an app. The link in the message may then lead nowhere.",
    "sender.none": "No sender",
    "sender.choose": "Please choose",
    "sender.noneHere": "There is no active queue with an e-mail address here.",
    "sender.good": "The mailbox can send: address approved, sending set up, last test successful.",
    "sender.notTested": "The mailbox is set up but not tested yet. Test and enable it in the Power Platform admin center.",
    "sender.unreadable": "You cannot read the mailbox. A system administrator sees whether it can send.",
    "sender.notApproved": "The address of the mailbox is not approved.",
    "sender.noDelivery": "The mailbox does not use server-side synchronization for outgoing e-mail.",
    "sender.testFailed": "The last test of the mailbox failed.",
    "sender.sendingOff": "The mailbox is not enabled for outgoing e-mail.",
    "sender.mailboxOff": "The mailbox is deactivated.",
    "sender.queueOff": "The queue is deactivated.",
    "sender.noAddress": "The queue has no e-mail address.",
    "sender.gone": "This queue does not exist in this environment.",
    "sender.tested": "{text} Tested {date}.",
    "sender.uncheckable": "Not checkable. {reason}",
    "sender.warning": "Sender {sender}: {problem} As long as this is so, no e-mail is likely to go out.",
    "sender.short.good": "can send",
    "sender.short.notTested": "not tested",
    "sender.short.unreadable": "not checkable",
    "sender.short.notApproved": "not approved",
    "sender.short.noDelivery": "sending not set up",
    "sender.short.testFailed": "test failed",
    "sender.short.sendingOff": "sending switched off",
    "sender.short.mailboxOff": "mailbox deactivated",
    "sender.short.queueOff": "deactivated",
    "sender.short.noAddress": "no address",
    "sender.short.gone": "does not exist here",
    "share.what": "Whoever is mentioned gets read access to the record, if they lack it so far and the person who mentions them may share the record.",
    "share.children": "Dataverse can pass the access on to child records, say from an account to its activities. Look at the relationships of the table first.",
    "share.listed": "Dataverse passes the access to a record of the table {table} on to its child records in these tables: {names}. From there it can go further.",
    "share.none": "Dataverse passes the access to a record of the table {table} on to no other table.",
    "share.both": "{what} {children}",
    "share.check": "I have checked this.",

    "saved.all": "Saved.",
    "saved.some": "Not everything was saved as you wanted.",
    "saved.on": "Switched on: {column}",
    "saved.off": "Switched off: {column}",
    "saved.changed": "Changed: {column}",
    "saved.invalid": "Nothing saved yet. Correct this first:",
    "saved.invalid.line": "{column}, {setting}: {problem}",
    "saved.failed": "Not saved: {column}. {reason}",
    "saved.conflict": "Not saved: {column}. Somebody else has changed the settings in the meantime:",
    "saved.replaced": "Saved, but take care: {column}. Somebody else set up the same column for the first time at the same moment. Your settings replaced theirs.",
    "saved.uncertain": "Unclear: {column}. Dataverse did not answer. Click “Check again” before you try once more.",
    "saved.notTried": "Not tried: {column}",
    "conflict.nowOn": "The column is switched on now.",
    "conflict.nowOff": "The column is switched off now.",
    "conflict.sameContent": "Saved again without a change.",
    "difference": "{setting}: {before} → {after}",
    "difference.entries": "{setting}: {before} → {after}, content changed: {names}",
    "value.empty": "empty",
    "value.default": "default text",
    "value.entries": "{count} ({names})",
    "value.off": "off",
    "value.on": "on",
    "value.text": "“{text}”",
    "value.number": "{value}",

    "download.done": "Downloaded. Columns in the file: {count}",
    "download.nothing": "There are no settings to download.",
    "download.noVersion": "The version of the solution cannot be read. Without it no file is written.",
    "download.notRead": "Nothing was downloaded, because the current state could not be read. {reason}",
    "file.damaged": "The file is damaged. Nothing was taken over.",
    "file.empty": "The file has no columns.",
    "file.newerFormat": "The file comes from a newer version of this page.",
    "file.notJson": "This is not a settings file.",
    "file.otherFormat": "This is not a settings file of Ayonto Mention.",
    "file.tooLarge": "The file is too large.",
    "import.title": "Take over settings",
    "import.versions": "The file comes from version {file} of the solution. This environment has {here}.",
    "import.newer": "The file comes from a newer version. The plug-in refuses settings that do not exist here yet. Better update the solution first.",
    "import.new": "New in this environment",
    "import.changed": "Will be changed",
    "import.same": "Already the same",
    "import.noColumn": "This column does not exist here.",
    "import.noTable": "This table does not exist here.",
    "import.unknown": "Version {version} does not know these settings and will probably refuse them: {names}",
    "import.unknownRefused": "The plug-in refuses the settings because version {version} does not know these yet: {names}",
    "import.senderPick": "A queue only counts in its own environment. Choose the sender that counts here. Until then this column cannot be taken over.",
    "import.senderOnly": "The same already, except for the sender",
    "import.senderType": "A queue only counts in its own environment. See whether this one is right here, or enter the id of another one.",
    "import.save.title": "Take over settings?",
    "import.save.on": "Take over, switched on: {column}",
    "import.save.off": "Take over, switched off: {column}",
    "import.save.note": "The settings of the file replace the settings of this environment, templates included.",

    "forms.wrong": "{wrong} of {all} set up wrong",
    "forms.right": "{all} of {all} set up right",
    "forms.without": "Columns switched on without a form: {without}",
    "forms.open": "Go to the forms",
    "forms.pick.todo": "Pick a table under “Forms”.",
    "forms.noColumn": "No column is switched on yet.",
    "forms.noTable": "No column is switched on yet. Pick a table above to see its forms.",
    "forms.none": "Found on no form.",
    "forms.unreadable": "At least one form could not be evaluated.",
    "forms.unreadable.one": "This form could not be evaluated. Check it in the form designer.",
    "forms.pickNote": "Without a choice you see every table that has a column switched on.",
    "forms.who": "Forms are changed by whoever may customize, for example with the role “System Customizer”.",
    "forms.kind": "{kind} · {table}",
    "forms.columnOff": "column is not switched on",
    "forms.isRight": "right",
    "forms.isWrong": "wrong",
    "forms.places": "in {wrong} of {all} places",
    "forms.byHand": "One of the two settings is missing on this form or is there twice. Set it in the form designer.",
    "forms.byHand.short": "Set it in the form designer",
    "forms.notCustomizable": "The form is locked against customizing.",
    "forms.inDevelopment": "Correct it in the development environment",
    "forms.gone": "The form no longer exists.",
    "forms.changedMeanwhile": "Somebody has just changed the form. Nothing was written. Look at the new state and try again.",
    "forms.repaired": "“{form}” is set up right and published.",
    "forms.stillWrong": "“{form}” is published but not set up right yet. Check it in the form designer.",
    "forms.notPublished": "The form is changed but not published. Publish the table in Power Apps. {reason}",
    "forms.repair.title": "Correct “{form}”",
    "forms.repair.recordId": "Record ID is bound to {value}.",
    "forms.repair.recordTable": "Table name is set to the fixed value {value}.",
    "forms.repair.places": "The control is here {all} times, for example for web and phone, {wrong} of them wrong. Everything else stays as it is.",
    "forms.repair.onlyPublish": "The saved draft is right already. It only has to be published.",
    "forms.repair.openChanges": "The form has saved changes that are not published yet. They are published as well.",
    "forms.repair.publishes": "The whole table “{table}” is published, including other open changes to it.",
    "forms.repair.designer": "Close the form designer first. Otherwise it overwrites the correction the next time it saves.",
    "forms.repair.unmanaged":
      "It could not be determined whether the form is already customized here. In test and production this creates an unmanaged customization above the managed solution. Forms should be corrected in the development environment.",
    "forms.onlyManaged": "only from a managed solution",
    "forms.repair.nothingElse": "Everything else on the form stays as it is.",
    "forms.removedInDraft": "In the saved draft, the control was taken off a column of this form. Nothing was changed. Open the form in the form designer, check the draft and publish it there.",
    "formKind.card": "Card",
    "formKind.main": "Main form",
    "formKind.mobile": "Mobile form",
    "formKind.other": "Form",
    "formKind.quickCreate": "Quick create",
    "formKind.quickView": "Quick view",
    "parameter.missing": "missing",
    "parameter.twice": "there twice",
    "parameter.empty": "fixed, but empty",
    "parameter.fixed": "{value} (fixed)",
    "parameter.bound": "bound to {value}",
    "parameter.value": "{value}",
    "designer.title": "{column} is not on any form yet.",
    "designer.how":
      "Open a form of the table {table} in Power Apps, put the column {field} on it and choose the control “Ayonto Mention” under “Components”. Then enter:",
    "designer.recordId": "Record ID, bound to the column",
    "designer.recordTable": "Table name, as a fixed value",
    "designer.publish": "Save and publish the form, then check again here.",
    "copy.name": "Copy {value}",
    "copy.done": "{value} is copied.",
    "copy.failed": "Copying did not work. The value is {value}.",

    "access.search": "Find a team or person …",
    "access.note": "Teams can be switched here, people are only shown. The administration role asks once more. Access teams do not appear.",
    "access.who": "Roles are assigned by whoever may assign security roles in this environment.",
    "access.nobody": "Nobody has one of the two roles yet. You can assign them under “All teams”.",
    "access.more": "At most {count} teams and {count} people are shown. Search by name to see others.",
    "access.isDefault": "Default team",
    "access.disabled": "disabled",
    "access.direct": "assigned directly",
    "access.noCopy": "role is missing in this unit",
    "access.switch": "{role} for {team}",
    "access.give.title": "Assign role?",
    "access.take.title": "Remove role?",
    "access.give": "{team} gets the role “{role}”.",
    "access.take": "{team} loses the role “{role}”.",
    "access.members.count": "Members of the team: {count}",
    "access.members.unknown": "The number of members of the team cannot be read.",
    "access.defaultTeam": "This is the default team. Every user of the unit “{unit}” belongs to it.",
    "access.give.adminNote": "With this role every member switches columns on and off for the whole environment.",
    "access.give.adminCheck": "Every member of this team shall administer Ayonto Mention.",
    "access.take.note": "Whoever has the role only through this team loses access at once.",
    "access.take.copies": "The team has the role through {count} business units. All {count} assignments will be removed.",
    "access.take.foreign": "This page can only give back the role of the team's own unit “{unit}”.",
    "access.given": "{team} has the role “{role}” now.",
    "access.taken": "{team} no longer has the role “{role}”.",
    "access.takenPartly": "{team} still has the role “{role}”. {gone} of {count} assignments have been removed. {reason}",
    "access.failed": "Nothing has changed about the role “{role}” of {team}. {reason}",

    "dialog.where.production": "You are changing production: {name}",
    "dialog.where.sandbox": "Environment: {name}, sandbox",
    "dialog.where.unknown": "Environment: {name}. It could not be determined whether this is production.",

    "help.flow": "Set up in five steps",
    "help.flow.1": "Import the solution AyontoMention and wait until nothing in the overview is red any more.",
    "help.flow.2": "Under “Access”, assign the role “Ayonto Text – Benutzer” to the teams that work with the field.",
    "help.flow.3": "Under “Columns”, switch on the text columns that should get formatting or mentions.",
    "help.flow.4": "Put the control on the column in the form designer. The values to copy are under “Forms”.",
    "help.flow.5": "Check under “Forms” whether both settings are right, then open a record.",
    "help.stages": "Order for test and production",
    "help.stages.1": "Import the managed solution AyontoMention first.",
    "help.stages.2": "Then import the solution whose form carries the control.",
    "help.stages.3": "Download the settings in the development environment and read the file here under “Columns”.",
    "help.stages.4": "Assign the roles. They do not travel with the solution either.",
    "help.stages.why": "The other way round the import fails, because the form names a control that does not exist there yet.",
    "help.uninstall": "Before uninstalling",
    "help.uninstall.intro": "The page reads the state anew every time. You can close it and go on later. If e-mails were switched on, a good {hours} hours can pass until the last one is closed.",
    "help.uninstall.download": "First download the settings under “Columns” if you may need them again. Step 1 changes them, and in the end they are deleted.",
    "help.uninstall.found": "The control is still on forms: {count}",
    "help.uninstall.nothing": "The control was found on no form.",
    "help.uninstall.partly": "Only tables whose settings are visible here were searched. Check the others in the form designer.",
    "uninstall.unread": "Not read yet.",
    "uninstall.unseen": "Not checkable. Only somebody who may read every row of the table ayonto_text sees mentions, say a system administrator.",
    "uninstall.notReadable": "Not checkable. {reason}",
    "uninstall.locked": "Only once “{step}” is done.",
    "uninstall.unsure": "Whether “{step}” is done could not be checked. Take a look first.",
    "uninstall.already": "There is nothing left to do here: {step}",
    "uninstall.brokenOff": "Broken off. {reason}",
    "uninstall.stopped": "Stopped. You can go on at any time.",
    "uninstall.tooMany": "Stopped after {calls} calls, and the plug-in is not finished. Start again, it goes on from there.",
    "uninstall.mentions": "Switch mentions off in every column",
    "uninstall.mentions.open": "Switched on: {column}",
    "uninstall.mentions.done": "Mentions are switched on in no column.",
    "uninstall.mentions.unknown": "Not checkable. You do not see all settings.",
    "uninstall.mentions.title": "Switch mentions off?",
    "uninstall.mentions.note": "Nobody can be mentioned after that. The formatting and all other settings stay.",
    "uninstall.mentions.off": "Mentions switched off: {column}",
    "uninstall.mentions.unsuitable": "{column}: The column is no longer suitable. Switch it off altogether under “Columns”.",
    "uninstall.mentions.finished": "Mentions switched off.",
    "uninstall.mentions.partly": "Not switched off in every column.",
    "uninstall.deliveries": "Wait for open deliveries",
    "uninstall.deliveries.open": "Open deliveries: {count}. This usually takes a moment. The clean-up closes what is still open after {hours} hours.",
    "uninstall.deliveries.done": "No delivery is open any more.",
    "uninstall.shares": "Take back the read access that was granted",
    "uninstall.shares.open": "Granted by mentions: {count}. Once the solution is deleted, nobody knows any more which ones these were.",
    "uninstall.shares.done": "No mention holds read access any more.",
    "uninstall.shares.title": "Take back read access?",
    "uninstall.shares.line": "Every read access that a mention granted is taken back.",
    "uninstall.shares.kept": "Where somebody has extended it by hand since, it stays.",
    "uninstall.shares.note": "Whoever could read a record only because of it does not see it any more after that. This cannot be undone.",
    "uninstall.shares.sum": "Taken back: {revoked}. Kept, because somebody extended them: {kept}.",
    "uninstall.shares.finished": "Read access taken back.",
    "uninstall.shares.stuck": "The plug-in reports more read access but takes none back any more. That is why the page has stopped.",
    "uninstall.shares.doubt": "Whether the last call still worked is not known. If so, there were more than counted here.",
    "uninstall.shares.internal": "If it breaks off like this every time, another plug-in probably prevents it (message RevokeAccess). The plug-in trace log shows which one.",
    "uninstall.mails": "Close the e-mails",
    "uninstall.mails.open": "E-mails waiting for their confirmation: {count}. The clean-up asks for it. It can take several runs, for a good {hours} hours at most.",
    "uninstall.mails.done": "No e-mail is waiting for its confirmation any more.",
    "uninstall.cleanup.title": "Start the clean-up?",
    "uninstall.cleanup.line": "The plug-in asks once more for open deliveries and e-mails and deletes expired rows of the table ayonto_text.",
    "uninstall.cleanup.versions": "It also empties formatted versions that have not belonged to their text for more than {days} days, and all those of columns that are no longer suitable.",
    "uninstall.cleanup.early": "It does not ask for deliveries that have been open for less than {hours} hours. After it no new run starts for {minutes} minutes, not for the e-mails either.",
    "uninstall.cleanup.time": "This can take several calls, with {seconds} seconds in between.",
    "uninstall.cleanup.calls": "The clean-up is running. Calls so far: {calls}",
    "uninstall.cleanup.finished": "The run is through. The delivery now goes on in the background. Look again in a few minutes with “Check again”.",
    "uninstall.cleanup.skipped": "No new run has started.",
    "uninstall.cleanup.elsewhere": "Somebody else was cleaning up at the same time and took over the run. Look again in a few minutes with “Check again”.",
    "uninstall.cleanup.other": "Somebody else is cleaning up right now. Try again in a minute.",
    "uninstall.cleanup.next": "A new run starts {time} at the earliest.",
    "uninstall.delivery.off": "The step delivery is not active. Without it this never finishes. Switch it on again.",
    "uninstall.forms": "Take the control off every form",
    "uninstall.forms.text": "Remove it in the form designer and publish the forms. The solution cannot be deleted before that.",
    "uninstall.own": "Remove your own things on the table ayonto_text",
    "uninstall.own.text": "Your own views, flows or reports hold up the uninstallation otherwise.",
    "uninstall.solution": "Delete the solution",
    "uninstall.solution.text": "Only once everything above is done. This also deletes the table ayonto_text with all settings, templates and the stored Markdown. The plain text in your columns stays.",
    "help.codes": "What the error codes mean",

    "reason.code": "{text} ({code})",
    "reason.otherCode": "The plug-in refuses: {code}",
    "reason.noAnswer": "Dataverse did not answer.",
    "reason.noEffect": "Dataverse agreed but changed nothing.",
    "reason.noRight": "You lack the right to do this.",
    "reason.noTable": "The table {table} does not exist here.",
    "reason.page": "An error occurred in this page. Reload it.",
    "reason.platform": "Dataverse says: {message}",
    "reason.status": "Dataverse reports error {status}.",
    "reason.uncertain": "Dataverse did not answer. It is not certain whether the change arrived. Take a look before you try again.",

    "code.NO_ANSWER_OF_PLUGIN": "The plug-in did not answer the request. A step is probably inactive.",
    "code.INCOMPLETE": "The answer of the plug-in is incomplete.",
    "code.OTHER_HOST": "An answer named a foreign address. It was not called.",
    "code.KEY_INDEX_INACTIVE": "The key of the table ayonto_text is not active.",
    "code.PROTOCOL_CALLER": "Only the plug-in itself may send this request.",
    "code.PROTOCOL_VERSION": "The page and the plug-in do not match. Reload the page.",
    "code.PROTOCOL_KIND": "The plug-in does not know this kind of request.",
    "code.PROTOCOL_FIELDS": "The request lacks a value or has one too many.",
    "code.PROTOCOL_OWNER": "The request belongs to somebody else.",
    "code.PROTOCOL_WRITE": "Only the plug-in may change this row.",
    "code.PROTOCOL_DELETE": "Only the plug-in may delete this row.",
    "code.PROTOCOL_RESTORE": "Deleted rows cannot be restored here.",
    "code.LIMIT_REQUESTS": "You have too many open requests right now. Wait ten minutes.",
    "code.CONCURRENT_UPDATE": "Somebody saved at the same moment. Try again.",
    "code.INTERNAL": "An error occurred in the plug-in. The trace log names the place.",
    "code.NOT_AVAILABLE": "This version does not have this function yet.",
    "code.COLUMN_NOT_ENABLED": "The column is not switched on.",
    "code.COLUMN_NOT_SUPPORTED": "This column is not suitable, for example because of rich text or column security.",
    "code.HOST_NOT_READABLE": "You may not read the record or the column.",
    "code.HOST_NOT_WRITABLE": "You may not change the record or the column.",
    "code.HOST_CREATE_DENIED": "You may not create a record in this table.",
    "code.MARKDOWN_TOO_LONG": "The text is too long.",
    "code.NAME_CONFLICT": "There is an entry with this name already.",
    "code.DRAFT_OUTDATED": "A newer draft has replaced this one.",
    "code.LIMIT_DRAFTS": "You have too many open drafts.",
    "code.LIMIT_DAILY_BYTES": "The amount of data for today is used up.",
    "code.DRAFT_NOT_FOUND": "The draft no longer exists.",
    "code.HASH_MISMATCH": "The text and the draft do not match.",
    "code.COMMIT_DENIED": "The draft could not be taken over.",
    "code.VERSION_CONFLICT": "Somebody else has saved in the meantime.",
    "code.BIND_DENIED": "The draft could not be tied to the new record.",
    "code.MENTIONS_DISABLED": "Mentions are off for this column.",
    "code.RECIPIENT_INVALID": "This person cannot be mentioned.",
    "code.LIMIT_INITIATOR_HOUR": "You have mentioned too many people within this hour.",
    "code.LIMIT_COOLDOWN": "This person has been notified only just now.",
    "code.LIMIT_RECIPIENTS_FIELD": "Too many people are mentioned in this field.",
    "code.IMAGES_DISABLED": "Images are off for this column.",
    "code.IMAGE_INVALID": "The image is damaged.",
    "code.IMAGE_TYPE_NOT_ALLOWED": "This type of image is not allowed.",
    "code.IMAGE_TOO_LARGE": "The image is too large.",
    "code.LIMIT_IMAGES": "There are too many images in this field.",
    "code.LIMIT_DRAFT_IMAGES": "There are too many images in the draft.",
    "code.IMAGE_NOT_FOUND": "The image no longer exists.",
    "code.ADMIN_REQUIRED": "You need the role “Ayonto Text – Verwaltung” for this.",
    "code.SETTINGS_INVALID": "The plug-in refuses the settings. A value is invalid or unknown in this version, or e-mails are on and their sender is missing (mentions.email.senderQueueId).",
  };

  /** Codes of this page. The plug-in does not send them. */
  const LOCAL_CODES = ["NO_ANSWER_OF_PLUGIN", "INCOMPLETE", "OTHER_HOST"];

  // ---------------------------------------------------------------------------------------------
  // Settings: comparing them, and the file that carries them to another environment
  // ---------------------------------------------------------------------------------------------

  /** @param {unknown} value @returns {value is Record<string, unknown>} */
  function isObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }

  /**
   * Every value of the settings under its path, as the contract writes paths. A name that has a dot
   * itself is put in quotes, so it can never pass for a nested one.
   * @param {Record<string, unknown>} settings
   * @returns {Map<string, unknown>}
   */
  function pathsOf(settings) {
    const found = new Map();
    /** @param {Record<string, unknown>} object @param {string} prefix */
    const walk = (object, prefix) => {
      for (const [name, value] of Object.entries(object)) {
        const path = prefix + (name.includes(".") ? JSON.stringify(name) : name);
        if (isObject(value) && Object.keys(value).length > 0) {
          walk(value, `${path}.`);
        } else {
          found.set(path, value);
        }
      }
    };
    walk(settings, "");
    return found;
  }

  /**
   * The settings this version of the page, and so of the solution, does not know.
   * @param {Record<string, unknown>} settings
   */
  function unknownPaths(settings) {
    return [...pathsOf(settings).keys()].filter((path) => !Object.hasOwn(CONTRACT.settings, path));
  }

  /**
   * Whether two values of JSON say the same. The plug-in writes the fields of a template in its own
   * order, so the order of fields says nothing. The order of a list does.
   * @param {unknown} left @param {unknown} right @returns {boolean}
   */
  function isSame(left, right) {
    if (Array.isArray(left) && Array.isArray(right)) {
      return left.length === right.length && left.every((entry, index) => isSame(entry, right[index]));
    }
    if (isObject(left) && isObject(right)) {
      const names = Object.keys(left);
      return names.length === Object.keys(right).length && names.every((name) => Object.hasOwn(right, name) && isSame(left[name], right[name]));
    }
    return left === right;
  }

  /**
   * What differs between two complete settings. A value that is missing counts as its default, because
   * that is what the plug-in stores for it.
   * @param {Record<string, unknown>} before
   * @param {Record<string, unknown>} after
   * @returns {{path: string, before: unknown, after: unknown}[]}
   */
  function differencesOf(before, after) {
    const defaults = /** @type {Record<string, unknown>} */ (CONTRACT.settings);
    const [old, now] = [pathsOf(before), pathsOf(after)];
    /** @param {Map<string, unknown>} values @param {string} path */
    const valueOf = (values, path) => (values.has(path) ? values.get(path) : Object.hasOwn(defaults, path) ? defaults[path] : undefined);
    return [...new Set([...old.keys(), ...now.keys()])]
      .map((path) => ({ path, before: valueOf(old, path), after: valueOf(now, path) }))
      .filter((difference) => !isSame(difference.before, difference.after));
  }

  /** What counts for a setting: the value that is stored, or else its default. @param {Record<string, unknown>} settings @param {string} path @returns {unknown} */
  function valueAt(settings, path) {
    let value = /** @type {unknown} */ (settings);
    for (const name of path.split(".")) {
      value = isObject(value) && Object.hasOwn(value, name) ? value[name] : undefined;
    }
    return value === undefined ? /** @type {Record<string, unknown>} */ (CONTRACT.settings)[path] : value;
  }

  /** The same settings with other values in some places. Everything else stays, whatever it is. @param {Record<string, unknown>} settings @param {Map<string, unknown>} values */
  function withValues(settings, values) {
    const changed = structuredClone(settings);
    for (const [path, value] of values) {
      const names = path.split(".");
      const last = /** @type {string} */ (names.pop());
      let parent = changed;
      for (const name of names) {
        const inner = isObject(parent[name]) ? parent[name] : {};
        parent[name] = inner;
        parent = /** @type {Record<string, unknown>} */ (inner);
      }
      parent[last] = value;
    }
    return changed;
  }

  /** What is in a text and looks like a placeholder, and is none. @param {string} text @returns {string[]} */
  function unknownPlaceholders(text) {
    const known = CONTRACT.placeholders.map((name) => `{{${name}}}`);
    return [...new Set(text.match(/\{\{[^{}]*\}\}/g) ?? [])].filter((found) => !known.includes(found));
  }

  /**
   * Why the plug-in would refuse a value, or nothing.
   * @param {string} path @param {unknown} value @param {Record<string, unknown>} settings all of them, for what hangs together
   * @returns {Message | null}
   */
  function problemOf(path, value, settings) {
    if (path === SENDER && value === "" && ["enabled", "mentions.enabled", "mentions.email.enabled"].every((needed) => valueAt(settings, needed) === true)) {
      return { key: "problem.senderMissing" };
    }
    if (path === SENDER && value !== "" && !GUID.test(String(value))) {
      return { key: "problem.queue" };
    }
    const [min, max] = limitsOf(path);
    if (typeof (/** @type {Record<string, unknown>} */ (CONTRACT.settings)[path]) === "number") {
      return typeof value === "number" && value >= min && value <= max ? null : { key: "problem.number", values: { min, max } };
    }
    return typeof value === "string" && value.length > max ? { key: "problem.length", values: { count: value.length, max } } : null;
  }

  /** What the plug-in accepts and the person may still not want, or nothing. @param {string} path @param {unknown} value @returns {Message | null} */
  function doubtOf(path, value) {
    if (path === APP) {
      return value === "" || GUID.test(String(value).toLowerCase()) ? null : { key: "warning.app" };
    }
    const unknown = Object.hasOwn(CONTRACT.defaultTexts.de, path) ? unknownPlaceholders(String(value)) : [];
    return unknown.length > 0 ? { key: "warning.placeholder", values: { names: unknown.join(", ") } } : null;
  }

  /** @param {string} path @returns {number[]} */
  function limitsOf(path) {
    return /** @type {Record<string, number[]>} */ (CONTRACT.limits)[path] ?? [0, Infinity];
  }

  /** @param {string} left @param {string} right @returns {number} below 0 if `left` is the older version */
  function compareVersions(left, right) {
    const [a, b] = [left, right].map((version) => version.split(".").map(Number));
    for (let index = 0; index < 4; index += 1) {
      const difference = (a[index] || 0) - (b[index] || 0);
      if (difference !== 0) {
        return difference;
      }
    }
    return 0;
  }

  /**
   * @param {string} solutionVersion
   * @param {{table: string, field: string, settings: Record<string, unknown>}[]} columns
   */
  function writeSettingsFile(solutionVersion, columns) {
    return `${JSON.stringify({ format: FILE_FORMAT, formatVersion: FILE_FORMAT_VERSION, solutionVersion, columns }, null, 2)}\n`;
  }

  /**
   * Reads a settings file. Answers with a text key where it is none, and never with half of it.
   * @param {string} text
   * @returns {{problem: TextKey} | {problem: null, solutionVersion: string, columns: {table: string, field: string, settings: Record<string, unknown>}[]}}
   */
  function readSettingsFile(text) {
    let file;
    try {
      file = JSON.parse(text);
    } catch {
      return { problem: "file.notJson" };
    }
    if (!isObject(file) || file.format !== FILE_FORMAT || !Number.isInteger(file.formatVersion)) {
      return { problem: "file.otherFormat" };
    }
    if (file.formatVersion !== FILE_FORMAT_VERSION) {
      return { problem: "file.newerFormat" };
    }
    if (typeof file.solutionVersion !== "string" || !/^\d+(\.\d+){1,3}$/.test(file.solutionVersion) || !Array.isArray(file.columns)) {
      return { problem: "file.damaged" };
    }
    const seen = new Set();
    for (const column of file.columns) {
      if (!isObject(column) || !isName(column.table) || !isName(column.field) || !isObject(column.settings)) {
        return { problem: "file.damaged" };
      }
      seen.add(keyOf(column.table, column.field));
    }
    if (seen.size === 0) {
      return { problem: "file.empty" };
    }
    if (seen.size !== file.columns.length) {
      return { problem: "file.damaged" };
    }
    return { problem: null, solutionVersion: file.solutionVersion, columns: file.columns };
  }

  /** @param {unknown} value @returns {value is string} */
  function isName(value) {
    return typeof value === "string" && NAME.test(value);
  }

  /** @param {string} table @param {string} field */
  function keyOf(table, field) {
    return `${table}|${field}`;
  }

  // ---------------------------------------------------------------------------------------------
  // The XML of a form. It is read here as text with positions, because it is changed as text: only the
  // two values are replaced, and every other character stays what the form designer wrote.
  // ---------------------------------------------------------------------------------------------

  /**
   * @typedef {object} XmlElement
   * @property {string} name
   * @property {Record<string, string>} attributes
   * @property {XmlElement | null} parent
   * @property {XmlElement[]} children
   * @property {number} start where `<` stands
   * @property {number} inner where the content begins
   * @property {number} innerEnd where the content ends
   * @property {number} end after the last `>`
   */

  /** @param {string} text */
  function decodeXml(text) {
    /** @type {Record<string, string>} */
    const named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    return text.replace(/&(?:#x([0-9a-f]+)|#([0-9]+)|(amp|lt|gt|quot|apos));/gi, (_all, hex, decimal, name) =>
      name ? named[name.toLowerCase()] : String.fromCodePoint(parseInt(hex || decimal, hex ? 16 : 10)),
    );
  }

  /**
   * Every element with its position, in the order they begin. Null where the text is no XML this
   * function understands; nothing is changed then.
   * @param {string} xml
   * @returns {XmlElement[] | null}
   */
  function readXml(xml) {
    /** @type {XmlElement[]} */
    const all = [];
    /** @type {XmlElement[]} */
    const open = [];
    const skipped = [["<!--", "-->"], ["<![CDATA[", "]]>"], ["<?", "?>"]];
    let at = xml.indexOf("<");
    while (at !== -1) {
      const skip = skipped.find(([begin]) => xml.startsWith(begin, at));
      let end;
      if (skip) {
        end = xml.indexOf(skip[1], at + skip[0].length);
        if (end === -1) {
          return null;
        }
        end += skip[1].length;
      } else {
        end = endOfTag(xml, at);
        if (end === -1) {
          return null;
        }
        const tag = xml.slice(at + 1, end - 1);
        const name = /^\/?[A-Za-z_][^\s/>]*/.exec(tag)?.[0];
        if (!name) {
          return null;
        }
        if (name.startsWith("/")) {
          const element = open.pop();
          if (!element || element.name !== name.slice(1)) {
            return null;
          }
          element.innerEnd = at;
          element.end = end;
        } else {
          const parent = open[open.length - 1] ?? null;
          /** @type {Record<string, string>} */
          const attributes = {};
          for (const [, attribute, double, single] of tag.slice(name.length).matchAll(/([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
            attributes[attribute] = decodeXml(double ?? single);
          }
          const element = { name, attributes, parent, children: [], start: at, inner: end, innerEnd: end, end };
          all.push(element);
          parent?.children.push(element);
          if (!tag.endsWith("/")) {
            open.push(element);
          }
        }
      }
      at = xml.indexOf("<", end);
    }
    return open.length === 0 && all.length > 0 ? all : null;
  }

  /** Where a tag ends: after the first `>` that stands in no quotes. @param {string} xml @param {number} at */
  function endOfTag(xml, at) {
    let quote = "";
    for (let index = at + 1; index < xml.length; index += 1) {
      const character = xml[index];
      if (quote) {
        quote = character === quote ? "" : quote;
      } else if (character === '"' || character === "'") {
        quote = character;
      } else if (character === ">") {
        return index + 1;
      }
    }
    return -1;
  }

  /**
   * One parameter of the control as the form has it.
   * @typedef {object} Parameter
   * @property {boolean} right
   * @property {"missing" | "twice" | "bound" | "static"} kind
   * @property {string} value
   * @property {XmlElement | null} element
   */

  /**
   * One place where the control stands on a form. A control has one for every form factor.
   * @typedef {{column: string, recordId: Parameter, recordTable: Parameter, right: boolean, repairable: boolean}} Place
   */

  /**
   * Where the control stands on the form, and whether its two settings are right there.
   * @param {string} xml
   * @param {string} primaryId primary key column of the table
   * @param {string} table logical name of the table
   * @returns {Place[] | null} null where the XML could not be read
   */
  function placesOf(xml, primaryId, table) {
    if (!xml.includes(CONTROL)) {
      return [];
    }
    const elements = readXml(xml);
    if (!elements) {
      return null;
    }
    /** @param {string | undefined} id */
    const bare = (id) => (id ?? "").replace(/[{}]/g, "").toLowerCase();
    const fields = new Map(
      elements.filter(({ name }) => name === "control").map(({ attributes }) => [bare(attributes.uniqueid), attributes.datafieldname ?? ""]),
    );
    return elements
      .filter(({ name, attributes }) => name === "customControl" && attributes.name === CONTROL)
      .map((control) => {
        const parameters = control.children.filter(({ name }) => name === "parameters").flatMap(({ children }) => children);
        /** @param {string} name @param {boolean} fixed @param {string} expected @returns {Parameter} */
        const read = (name, fixed, expected) => {
          const found = parameters.filter((parameter) => parameter.name === name);
          if (found.length !== 1) {
            return { right: false, kind: found.length === 0 ? "missing" : "twice", value: "", element: null };
          }
          const [element] = found;
          const value = decodeXml(xml.slice(element.inner, element.innerEnd)).trim();
          const isStatic = element.attributes.static === "true";
          return { right: isStatic === fixed && value === expected, kind: isStatic ? "static" : "bound", value, element };
        };
        const field = parameters.find(({ name, attributes }) => name === "field" && attributes.static !== "true");
        const recordId = read("recordId", false, primaryId);
        const recordTable = read("recordTable", true, table);
        return {
          column: field ? decodeXml(xml.slice(field.inner, field.innerEnd)).trim() : (fields.get(bare(control.parent?.attributes.forControl)) ?? ""),
          recordId,
          recordTable,
          right: recordId.right && recordTable.right,
          repairable: recordId.element !== null && recordTable.element !== null,
        };
      });
  }

  /**
   * The same form with both values right in every place. Everything outside the two elements stays as
   * it is, character for character.
   * @param {string} xml
   * @param {string} primaryId
   * @param {string} table
   * @returns {string | null} null where that cannot be done by replacing the two values
   */
  function repairXml(xml, primaryId, table) {
    const places = placesOf(xml, primaryId, table);
    if (!places || !isName(primaryId) || !isName(table) || places.some(({ repairable }) => !repairable)) {
      return null;
    }
    const replacements = places
      .flatMap(({ recordId, recordTable }) => [
        { parameter: recordId, text: `<recordId type="SingleLine.Text">${primaryId}</recordId>` },
        { parameter: recordTable, text: `<recordTable static="true" type="SingleLine.Text">${table}</recordTable>` },
      ])
      .filter(({ parameter }) => !parameter.right)
      .map(({ parameter, text }) => ({ element: /** @type {XmlElement} */ (parameter.element), text }))
      .sort((left, right) => right.element.start - left.element.start);
    return replacements.reduce((text, { element, text: replacement }) => text.slice(0, element.start) + replacement + text.slice(element.end), xml);
  }

  // ---------------------------------------------------------------------------------------------
  // The Web API
  // ---------------------------------------------------------------------------------------------

  /** A call that did not succeed. */
  class CallError extends Error {
    /**
     * @param {string} message what the platform said, or nothing
     * @param {{status?: number, code?: string}} [details]
     */
    constructor(message, { status = 0, code = "" } = {}) {
      super(message);
      this.name = "CallError";
      /** 0: there was no answer, and what became of the call is not known. */
      this.status = status;
      /** The code of the plug-in, or a code of this page. Empty for an error of the platform. */
      this.code = code || (PLUGIN_CODE.exec(message)?.[1] ?? "");
      /** Whether the request this error ended may have worked, although nobody saw its answer. */
      this.doubt = false;
    }

    /** Whether the call may have done its work all the same. */
    get open() {
      return !this.code && (this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500);
    }
  }

  /** How many calls are waiting for their answer. */
  let openCalls = 0;

  /** Says to whoever cannot see it that the page is not finished yet. */
  function showBusy() {
    byId("main").setAttribute("aria-busy", String(openCalls > 0 || state.busy !== null));
  }

  /**
   * @param {string} method
   * @param {string} path below the root of the Web API, or the whole address of a next page
   * @param {{body?: unknown, headers?: Record<string, string>, seconds?: number, keepalive?: boolean}} [options]
   * @returns {Promise<any>} the parsed answer, or null where there is none
   */
  async function call(method, path, { body, headers = {}, seconds = CONTRACT.callTimeoutSeconds, keepalive = false } = {}) {
    const address = new URL(path, new URL(API, location.origin));
    if (address.origin !== location.origin) {
      throw new CallError("", { code: "OTHER_HOST" });
    }
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), seconds * 1000);
    openCalls += 1;
    showBusy();
    try {
      const response = await fetch(address, {
        method,
        keepalive,
        signal: stop.signal,
        headers: {
          Accept: "application/json",
          "OData-MaxVersion": "4.0",
          "OData-Version": "4.0",
          ...(body === undefined ? {} : { "Content-Type": "application/json; charset=utf-8" }),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      const text = await response.text();
      if (!response.ok) {
        throw new CallError(errorText(text), { status: response.status });
      }
      return text ? JSON.parse(text) : null;
    } catch (error) {
      if (error instanceof CallError) {
        throw error;
      }
      // No connection, no answer in time, or an answer that is not what the Web API gives.
      throw new CallError("");
    } finally {
      clearTimeout(timer);
      openCalls -= 1;
      showBusy();
    }
  }

  /** The message in the body of an error, which is JSON where the Web API itself answers. @param {string} text */
  function errorText(text) {
    try {
      return String(JSON.parse(text)?.error?.message ?? "");
    } catch {
      return "";
    }
  }

  /** @param {string} path @param {Record<string, string>} options @returns {string} the path with its query */
  function query(path, options) {
    return `${path}?${Object.entries(options).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("&")}`;
  }

  /** @param {string} value @returns {string} a text for a query, with its quotes */
  function quoted(value) {
    return `'${value.replaceAll("'", "''")}'`;
  }

  /** Every row of a query. @param {string} path @param {Record<string, string>} options @returns {Promise<any[]>} */
  function list(path, options) {
    return pages(query(path, options));
  }

  /** The rows of a page and of every page after it. @param {string} [next] @returns {Promise<any[]>} */
  async function pages(next) {
    const rows = [];
    while (next) {
      const page = await call("GET", next);
      if (!Array.isArray(page?.value)) {
        throw new CallError("");
      }
      rows.push(...page.value);
      next = page["@odata.nextLink"];
    }
    return rows;
  }

  /**
   * Runs a job for every item, a few at a time.
   * @template Item, Result
   * @param {Item[]} items
   * @param {(item: Item) => Promise<Result>} job
   * @returns {Promise<Result[]>}
   */
  async function forEach(items, job) {
    /** @type {Result[]} */
    const results = new Array(items.length);
    const waiting = items.map((_item, index) => index);
    const work = async () => {
      for (let index = waiting.shift(); index !== undefined; index = waiting.shift()) {
        results[index] = await job(items[index]);
      }
    };
    await Promise.all([work(), work(), work(), work()]);
    return results;
  }

  // ---------------------------------------------------------------------------------------------
  // Requests to the plug-in: a row that is created, read once and deleted (data contract, section 6)
  // ---------------------------------------------------------------------------------------------

  /** One request after the other. @type {Promise<unknown>} */
  let lastRequest = Promise.resolve();
  /** The row that is there right now. @type {string | null} */
  let openRequest = null;

  /** @typedef {keyof typeof CONTRACT.requestKinds} RequestKind */

  /**
   * @param {RequestKind} kind
   * @param {Record<string, unknown>} [inputs]
   * @returns {Promise<any>} the result of the plug-in
   */
  function request(kind, inputs = {}) {
    const run = lastRequest.then(() => sendRequest(kind, inputs));
    lastRequest = run.catch(() => undefined);
    return run;
  }

  /** @param {RequestKind} kind @param {Record<string, unknown>} inputs */
  async function sendRequest(kind, inputs) {
    const id = crypto.randomUUID();
    const once = CONTRACT.neverRetried.includes(kind);
    const seconds = Object.hasOwn(MOST_CALLS, kind) ? WORK_TIMEOUT_SECONDS : CONTRACT.callTimeoutSeconds;
    const row = {
      ayonto_textid: id,
      ayonto_key: `r|${id}`,
      ayonto_name: `r|${id}`,
      ayonto_kind: CONTRACT.rowKinds.request,
      ayonto_schemaversion: CONTRACT.schemaVersion,
      ayonto_requestkind: CONTRACT.requestKinds[kind],
      ...inputs,
    };
    openRequest = id;
    try {
      return resultOf((await createRequest(id, row, once, seconds)) ?? (await readRequest(id)));
    } catch (error) {
      if (error instanceof CallError && (error.code === "KEY_INDEX_INACTIVE" || error.code === "NO_ANSWER_OF_PLUGIN")) {
        state.stopped = error.code === "KEY_INDEX_INACTIVE" ? "lock.key" : "lock.plugin";
      }
      throw error;
    } finally {
      await deleteRequest(id);
      openRequest = null;
    }
  }

  /**
   * Creates the row. Where nobody knows whether that worked, the row is looked for before it is
   * created once more with the same id: a second one could do the work twice. If the second creation
   * fails, for whatever reason, it may have met the row of the first one, so it is looked for again.
   * @param {string} id
   * @param {Record<string, unknown>} row
   * @param {boolean} once whether the first try is the only one
   * @param {number} seconds how long the answer may take
   * @returns {Promise<any | null>} the row, if it was read on the way
   */
  async function createRequest(id, row, once, seconds) {
    let doubt = false;
    for (let last = once; ; last = true) {
      try {
        await call("POST", CONTRACT.entitySet, { body: row, seconds });
        return null;
      } catch (error) {
        if (!(error instanceof CallError) || (!last && !error.open && error.code !== "INTERNAL" && error.code !== "CONCURRENT_UPDATE")) {
          throw error;
        }
        doubt = doubt || error.open;
        // One look. What it does not find for any reason counts as not there.
        const found = error.open || last ? await readRequest(id, 1).catch(() => null) : null;
        if (found) {
          return found;
        }
        if (last) {
          error.doubt = doubt;
          throw error;
        }
      }
    }
  }

  /** The row with its result. It exists, so a read that fails is repeated. @param {string} id @param {number} [attempts] @returns {Promise<any>} */
  async function readRequest(id, attempts = CONTRACT.retrieveAttempts) {
    const path = query(`${CONTRACT.entitySet}(${id})`, { $select: "ayonto_requeststatus,ayonto_errorcode,ayonto_result" });
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await call("GET", path);
      } catch (error) {
        if (!(error instanceof CallError) || attempt >= attempts) {
          if (error instanceof CallError) {
            error.doubt = true;
          }
          throw error;
        }
      }
    }
  }

  /** A row that cannot be deleted expires after ten minutes, and the clean-up takes it. @param {string} id */
  async function deleteRequest(id) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        await call("DELETE", `${CONTRACT.entitySet}(${id})`);
        return;
      } catch (error) {
        if (!(error instanceof CallError) || !error.open) {
          return;
        }
      }
    }
  }

  /** @param {any} row @returns {any} */
  function resultOf(row) {
    const status = row.ayonto_requeststatus;
    if (status === CONTRACT.requestStatus.rejected) {
      throw new CallError("", { status: 200, code: String(row.ayonto_errorcode || "INTERNAL") });
    }
    if (status !== CONTRACT.requestStatus.done) {
      // Nobody worked on the row, so the steps of the plug-in are not active.
      throw new CallError("", { status: 200, code: "NO_ANSWER_OF_PLUGIN" });
    }
    try {
      const result = JSON.parse(row.ayonto_result);
      if (isObject(result)) {
        return result;
      }
    } catch {
      // Falls through: an answer that cannot be read is none.
    }
    throw incomplete();
  }

  /** The plug-in did the work, and its answer lacks something. */
  function incomplete() {
    const error = new CallError("", { status: 200, code: "INCOMPLETE" });
    error.doubt = true;
    return error;
  }

  /**
   * What the plug-in says about a column.
   * @typedef {object} ColumnState
   * @property {string} table
   * @property {string} field
   * @property {number} version 0 while the column has no settings
   * @property {boolean} enabled what is stored. The plug-in also asks whether the column is suitable.
   * @property {Record<string, unknown> | null} settings complete, templates included; null for whoever may not see them
   */

  /** @param {string} table @param {string} field @returns {Promise<ColumnState & {admin: boolean, cleanup: any}>} */
  async function readSettings(table, field) {
    const result = await request("settings.read", { ayonto_recordtable: table, ayonto_sourcefield: field });
    const { version, enabled, admin, templates, cleanup } = result;
    // Templates that are missing must not become „no templates“: the next save would delete them.
    if (!Number.isInteger(version) || typeof enabled !== "boolean" || typeof admin !== "boolean" || !Array.isArray(templates) || !isObject(cleanup) || (admin && !isObject(result.settings))) {
      throw incomplete();
    }
    const settings = admin ? { ...result.settings, templates } : null;
    const column = { table, field, version: result.version, enabled: settings ? settings.enabled === true : result.enabled, settings };
    state.rights.settings = result.admin ? "yes" : "no";
    state.columns.set(keyOf(table, field), column);
    settleChange(column);
    noteCleanup(column, result.cleanup, result.admin);
    return { ...column, admin: result.admin, cleanup };
  }

  /**
   * Saves the complete settings of a column, if they are still the ones `expected` has.
   *
   * @typedef {{outcome: "saved" | "replaced" | "uncertain"} | {outcome: "conflict", was: ColumnState | null, now: ColumnState}} Saved
   * `replaced`: there were no settings when the page looked, and somebody created some before it
   * saved. A first version cannot be named in the request, so the plug-in could not refuse.
   * `uncertain`: neither the request nor the look at the settings afterwards got an answer.
   *
   * @param {string} table
   * @param {string} field
   * @param {ColumnState | null} expected what the person decided on, or null if the page did not know the column
   * @param {(now: Record<string, unknown>) => Record<string, unknown>} change the settings to save, from the ones that are there
   * @returns {Promise<Saved>}
   */
  async function saveSettings(table, field, expected, change) {
    const now = await readSettings(table, field);
    if (!now.settings) {
      throw new CallError("", { status: 200, code: "ADMIN_REQUIRED" });
    }
    if (expected && now.version !== expected.version) {
      return { outcome: "conflict", was: expected, now };
    }
    const settings = change(now.settings);
    try {
      const { version } = await request("settings.save", {
        ayonto_recordtable: table,
        ayonto_sourcefield: field,
        ayonto_data: JSON.stringify(settings),
        // Dataverse refuses 0 as the version before the plug-in is asked, so a first version is not named.
        ...(now.version >= 1 ? { ayonto_version: now.version } : {}),
      });
      if (!Number.isInteger(version)) {
        throw incomplete();
      }
      state.columns.set(keyOf(table, field), { table, field, version, enabled: settings.enabled === true, settings });
      return { outcome: version === now.version + 1 ? "saved" : "replaced" };
    } catch (error) {
      if (!(error instanceof CallError) || (!error.doubt && error.code !== "VERSION_CONFLICT")) {
        throw error;
      }
      // Either somebody was faster, or nobody knows what became of the request. It is not sent again:
      // the settings themselves say what happened.
      let later;
      try {
        later = await readSettings(table, field);
      } catch {
        return { outcome: "uncertain" };
      }
      if (error.code !== "VERSION_CONFLICT") {
        if (later.version === now.version) {
          throw error;
        }
        if (later.settings && differencesOf(later.settings, settings).length === 0) {
          if (later.version === now.version + 1) {
            return { outcome: "saved" };
          }
          // Only a first save can come after somebody else's: every other one names its version.
          if (now.version === 0) {
            return { outcome: "replaced" };
          }
        }
      }
      return { outcome: "conflict", was: now, now: later };
    }
  }

  /** Takes the row of a request along when the page is closed in the middle of it. */
  function deleteOpenRequest() {
    if (openRequest) {
      call("DELETE", `${CONTRACT.entitySet}(${openRequest})`, { keepalive: true }).catch(() => undefined);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // What the page knows
  // ---------------------------------------------------------------------------------------------

  /** @typedef {keyof typeof GERMAN} TextKey */
  /** A sentence that is put together when it is shown, so that it follows the language. */
  /** A date is said as „vor 9 Tagen“, `{at}` as the time of the clock. @typedef {{key: TextKey, values?: Record<string, string | number | Message | Date | {at: Date}>}} Message */
  /** @typedef {"yes" | "no" | "unknown"} Right */
  /** @typedef {"loading" | "good" | "warning" | "bad" | "neutral" | "unknown"} Light */
  /** @typedef {{light: Light, text: Message | Message[], todo?: Message | Message[], link?: Area}} Check */
  /** @typedef {"overview" | "columns" | "forms" | "access" | "help"} Area */
  /** @typedef {{kind: "good" | "warning" | "bad" | "info", text: Message, lines?: Message[]}} Notice */
  /** @typedef {{logical: string, label: string, reason: TextKey | null}} ColumnInfo */
  /** @typedef {{logical: string, label: string, primaryId: string, columns: ColumnInfo[]}} TableInfo */
  /** @typedef {{id: string, name: string, type: number, xml: string, places: Place[] | null, customizable: boolean, layer: "open" | "managed" | "unknown"}} FormInfo */
  /** @typedef {{id: string, name: string, unit: string, unitName: string, isDefault: boolean, members: number | null, roles: Map<string, string[]>}} TeamInfo `roles` has the copies a team holds, by role */
  /** @typedef {{id: string, name: string, unitName: string, disabled: boolean, roles: Set<string>}} PersonInfo */
  /**
   * One column of a file. `asksSender`: the sender has to be chosen for this environment; `picked` is
   * the one that was, or null while none was.
   * @typedef {{table: string, field: string, settings: Record<string, unknown>, now: ColumnState | null, problem: Message | null, unknown: string[], asksSender: boolean, picked: string | null, differences: ReturnType<typeof differencesOf>, chosen: boolean}} ImportRow
   */
  /** A queue that can send e-mails. @typedef {{id: string, name: string, address: string, active: boolean, mailbox: Record<string, unknown> | "none" | "unreadable"}} Sender */
  /** @typedef {keyof typeof SENDER_LIGHTS} Verdict */

  /** @typedef {{table: string, field: string, values: Map<string, unknown>, seen: ColumnState | null}} Change */
  /** What a save does to one column. @typedef {{table: string, before: Record<string, unknown>, after: Record<string, unknown>, isNew: boolean}} Effect */

  /** How many there are, or why that is not known. @typedef {{count: number, problem: Message | null}} Count */
  /**
   * What stands in the way of uninstalling. Always read from the environment and never remembered.
   * @typedef {object} Stand
   * @property {ColumnState[]} mentioning the columns mentions are switched on in
   * @property {boolean} complete whether these are all of them
   * @property {Count} deliveries
   * @property {Count} shares
   * @property {Count} mails
   * @property {boolean | null} delivers whether the step runs that delivers; null: not known
   * @property {Date | null} nextRun when a new clean-up can begin; null: at once, or not known
   * @property {boolean} due whether the next call works at once, unless somebody else is at it
   */
  /** @typedef {"mentions" | "deliveries" | "shares" | "mails"} StepName */
  /** @typedef {{name: StepName, light: Light, texts: Message[]}} Step */
  /** Something the plug-in does in several calls. `wake` ends the wait between two of them. @typedef {{name: StepName, stopped: boolean, wake: () => void, said: Message | null}} Run */
  /** @template T @typedef {{status: "idle" | "loading" | "ready", value: T | null, problem: Message | null, running: Promise<void>}} Loaded */

  /** @template T @returns {Loaded<T>} */
  function nothing() {
    return { status: "idle", value: null, problem: null, running: Promise.resolve() };
  }

  const AREAS = /** @type {const} */ (["overview", "columns", "forms", "access", "help"]);
  const CHECKS = /** @type {const} */ (["solution", "steps", "key", "roles", "cleanup", "forms"]);

  const state = {
    language: /** @type {"de" | "en"} */ (navigator.language.toLowerCase().startsWith("de") ? "de" : "en"),
    area: /** @type {Area} */ ("overview"),
    environment: { name: "", type: /** @type {"loading" | "production" | "sandbox" | "unknown"} */ ("loading") },
    solutionVersion: "",
    checks: /** @type {Record<typeof CHECKS[number], Check>} */ ({}),
    rights: /** @type {{settings: Right, list: Right, forms: Right, access: Right}} */ ({
      settings: "unknown",
      list: "unknown",
      forms: "unknown",
      access: "unknown",
    }),
    /** Why nothing is written: what was proven, not what could not be found out. @type {TextKey | null} */
    stopped: null,
    /** Whether the overview is being read right now. */
    checking: false,
    /** What the page is busy with, or null. @type {Message | null} */
    busy: null,
    /** @type {Record<Area, Notice[]>} */
    notices: { overview: [], columns: [], forms: [], access: [], help: [] },

    /** Whether `columns` holds every column that has settings here. */
    columnsComplete: false,
    /** The id of SYSTEM, which owns every row of the plug-in, or null while it is not known. @type {string | null} */
    system: null,
    /** Why the list could not be read, where that has another reason than a right that is missing. @type {Message | null} */
    columnsProblem: null,
    /** Whether the list was asked for, whatever came of it. */
    columnsAsked: false,
    /** @type {Map<string, ColumnState>} */
    columns: new Map(),
    /**
     * What the person wants to be different, by column and there by the path of the setting. `seen` is
     * the state the wish starts from, or null while nobody knows what became of the last try to save it.
     * @type {Map<string, Change>}
     */
    changes: new Map(),
    /** The column whose settings are open. @type {{table: string, field: string} | null} */
    open: null,
    /** The active queues with an address. Read when somebody opens the settings of a column. @type {Loaded<Sender[]>} */
    senders: nothing(),
    /** Queues that are stored as a sender and are not among those; the value is null where there is none. @type {Map<string, Loaded<Sender>>} */
    otherSenders: new Map(),
    /** The tables a share of a record goes on to, by the table of the record. Read together with the senders. @type {Map<string, Loaded<string[]>>} */
    children: new Map(),
    /** The text a placeholder goes into: the one that had the focus last. @type {string} */
    textField: "mentions.inApp.title",
    /** @type {Loaded<{logical: string, label: string}[]>} */
    tables: nothing(),
    /** What the metadata say about a table; the value is null where there is none. @type {Map<string, Loaded<TableInfo>>} */
    tableInfo: new Map(),
    /** @type {Map<string, Loaded<FormInfo[]>>} */
    forms: new Map(),

    /** The table picked in „Spalten“ and in „Formulare“. Empty: every column that is switched on. */
    table: "",
    /** What is typed in the field for the table and is no table yet. */
    tableTyped: "",
    columnSearch: "",
    columnFilter: /** @type {"all" | "enabled"} */ ("all"),
    /** @type {{solutionVersion: string, rows: ImportRow[]} | null} */
    importing: null,
    /** How many files were opened. */
    imports: 0,

    /** @type {Loaded<{teams: TeamInfo[], people: PersonInfo[], copies: Map<string, string>}>} */
    access: nothing(),
    accessSearch: "",
    accessFilter: /** @type {"withRole" | "teams"} */ ("withRole"),

    /** The forms the control sits on. @type {Loaded<{forms: {name: string, table: string}[], everywhere: boolean}>} */
    carriers: nothing(),
    /** What is left to do before the solution is uninstalled, or null while nobody has asked. @type {Stand | null} */
    stand: null,
    /** What the plug-in is working through right now. @type {Run | null} */
    run: null,
  };

  // ---------------------------------------------------------------------------------------------
  // Finding out
  // ---------------------------------------------------------------------------------------------

  /** Something failed for a reason the page has words for already. */
  class KnownProblem extends Error {
    /** @param {Message} reason */
    constructor(reason) {
      super(reason.key);
      this.reason = reason;
    }
  }

  /** Why something failed, in plain words. @param {unknown} error @returns {Message} */
  function reasonOf(error) {
    if (error instanceof KnownProblem) {
      return error.reason;
    }
    if (!(error instanceof CallError)) {
      console.error(error);
      return { key: "reason.page" };
    }
    if (error.code) {
      const key = `code.${error.code}`;
      return Object.hasOwn(GERMAN, key)
        ? { key: "reason.code", values: { text: { key: /** @type {TextKey} */ (key) }, code: error.code } }
        : { key: "reason.otherCode", values: { code: error.code } };
    }
    if (error.status === 0) {
      return { key: "reason.noAnswer" };
    }
    if (error.status === 401 || error.status === 403) {
      return { key: "reason.noRight" };
    }
    return error.message ? { key: "reason.platform", values: { message: error.message } } : { key: "reason.status", values: { status: error.status } };
  }

  /**
   * Fills a slot that is empty, that failed, or that is to be filled again. Whoever asks while it is
   * being filled waits for the same answer.
   * @template T
   * @param {Loaded<T>} slot
   * @param {() => Promise<T | null>} load
   * @param {boolean} [again]
   * @returns {Promise<void>}
   */
  function fill(slot, load, again = false) {
    if (slot.status === "loading") {
      return again ? slot.running.then(() => fill(slot, load, true)) : slot.running;
    }
    if (slot.status === "ready" && !slot.problem && !again) {
      return slot.running;
    }
    slot.status = "loading";
    slot.running = (async () => {
      let [value, problem] = [/** @type {T | null} */ (null), /** @type {Message | null} */ (null)];
      try {
        value = await load();
      } catch (error) {
        problem = reasonOf(error);
      }
      Object.assign(slot, { status: "ready", value, problem });
      draw();
    })();
    draw();
    return slot.running;
  }

  /** The slot of a key, new if there is none. @template T @param {Map<string, Loaded<T>>} slots @param {string} key @returns {Loaded<T>} */
  function slotOf(slots, key) {
    let slot = slots.get(key);
    if (!slot) {
      slot = nothing();
      slots.set(key, slot);
    }
    return slot;
  }

  /** Everything the overview shows. Reads, and sends nothing but `settings.read`. */
  async function loadAll() {
    if (state.checking) {
      return;
    }
    state.checking = true;
    state.stopped = null;
    state.tableInfo.clear();
    state.forms.clear();
    state.access = nothing();
    forgetForSettings();
    for (const name of CHECKS) {
      state.checks[name] = { light: "loading", text: { key: "check.loading" } };
    }
    draw();
    try {
      await Promise.all([
        loadEnvironment(),
        check("solution", checkSolution),
        check("steps", checkSteps),
        check("key", checkKey),
        check("roles", checkRoles),
        loadRights().then(loadColumns),
      ]);
      await recheck();
    } finally {
      state.checking = false;
      draw();
    }
  }

  /**
   * One line of the overview. What cannot be read is „not checkable“ and never red.
   * @param {typeof CHECKS[number]} name
   * @param {() => Promise<Check>} ask
   */
  async function check(name, ask) {
    try {
      state.checks[name] = await ask();
    } catch (error) {
      state.checks[name] = { light: "unknown", text: { key: "check.unknown", values: { reason: reasonOf(error) } }, todo: { key: "check.unknown.todo" } };
    }
    draw();
  }

  async function loadEnvironment() {
    try {
      const { Detail } = await call("GET", "RetrieveCurrentOrganization(AccessType=Microsoft.Dynamics.CRM.EndpointAccessType'Default')");
      state.environment = {
        name: String(Detail.FriendlyName ?? ""),
        type: ORGANIZATION_TYPES.production.includes(Detail.OrganizationType)
          ? "production"
          : ORGANIZATION_TYPES.sandbox.includes(Detail.OrganizationType)
            ? "sandbox"
            : "unknown",
      };
    } catch {
      state.environment = { name: "", type: "unknown" };
    }
    draw();
  }

  /** @returns {Promise<Check>} */
  async function checkSolution() {
    const [solution] = await list("solutions", { $select: "version,ismanaged", $filter: `uniquename eq ${quoted(SOLUTION)}` });
    if (!solution) {
      return { light: "unknown", text: { key: "solution.missing" }, todo: { key: "check.unknown.todo" } };
    }
    state.solutionVersion = solution.version;
    return solution.ismanaged
      ? { light: "good", text: { key: "solution.managed", values: { version: solution.version } } }
      : { light: "warning", text: { key: "solution.unmanaged", values: { version: solution.version } }, todo: { key: "solution.unmanaged.todo" } };
  }

  /**
   * Where a query found nothing: does the person see any row of the table? If not, nothing is proven
   * missing, and the check ends as „not checkable“.
   * @param {string} entitySet @param {string} id
   */
  async function seesAny(entitySet, id) {
    if ((await call("GET", query(entitySet, { $select: id, $top: "1" }))).value.length === 0) {
      throw new KnownProblem({ key: "reason.noRight" });
    }
  }

  /** @returns {Promise<Check>} */
  async function checkSteps() {
    const expected = new Map(Object.entries(CONTRACT.steps));
    const steps = (await list("sdkmessageprocessingsteps", { $select: "name,statecode,stage,mode", $filter: `startswith(name,${quoted(STEP_PREFIX)})` })).map((step) => ({
      ...step,
      name: String(step.name).slice(STEP_PREFIX.length),
    }));
    /** @param {(step: any) => boolean} test */
    const namesOf = (test) => steps.filter(test).map(({ name }) => name);
    const active = namesOf(({ statecode }) => statecode === 0);
    const inactive = namesOf(({ statecode }) => statecode !== 0);
    // The plug-in knows a step by its stage and mode. At another place it fails, or does the work of another step.
    const misplaced = namesOf(({ name, stage, mode }) => {
      const place = expected.get(name);
      return place !== undefined && (stage !== place.stage || mode !== place.mode);
    });
    const missing = [...expected.keys()].filter((name) => !active.includes(name) && !inactive.includes(name));
    if (steps.length === 0) {
      await seesAny("sdkmessageprocessingsteps", "sdkmessageprocessingstepid");
    }
    const wrong = [...missing, ...inactive, ...misplaced];
    const count = { active: active.length, all: steps.length + missing.length };
    if (wrong.length === 0) {
      return { light: "good", text: { key: "steps.active", values: count } };
    }
    const onlyDelivery = wrong.every((name) => name === DELIVERY_STEP);
    if (!onlyDelivery) {
      state.stopped = "lock.steps";
    }
    const places = misplaced.map((name) => `${name}: ${registrationOf(expected.get(name))}`).join("; ");
    const problems = /** @type {const} */ ([
      ["steps.missing", missing],
      ["steps.inactive", inactive],
      ["steps.misplaced", misplaced],
    ]).filter(([, names]) => names.length > 0);
    return {
      light: "bad",
      text: [
        { key: "steps.counted", values: count },
        ...problems.map(([key, names]) => ({ key, values: { names: names.join(", ") } })),
        ...(onlyDelivery ? [/** @type {Message} */ ({ key: "steps.noDelivery" })] : []),
      ],
      todo: problems.map(([key]) => ({ key: /** @type {const} */ (`${key}.todo`), values: { places } })),
    };
  }

  /** Stage and mode in the words of the Plug-in Registration Tool, which is English everywhere. @param {{stage: number, mode: number} | undefined} place */
  function registrationOf(place) {
    const stage = place?.stage === 10 ? "PreValidation" : place?.stage === 20 ? "PreOperation" : "PostOperation";
    return `${stage}, ${place?.mode === 1 ? "Asynchronous" : "Synchronous"}`;
  }

  /** @returns {Promise<Check>} */
  async function checkKey() {
    const keys = await list(`EntityDefinitions(LogicalName=${quoted(CONTRACT.table)})/Keys`, { $select: "LogicalName,EntityKeyIndexStatus" });
    const status = keys.find(({ LogicalName }) => LogicalName === CONTRACT.key)?.EntityKeyIndexStatus;
    if (status === "Active") {
      return { light: "good", text: { key: "key.status", values: { name: CONTRACT.key, status } } };
    }
    state.stopped = state.stopped ?? "lock.key";
    return {
      light: "bad",
      text: status ? { key: "key.status", values: { name: CONTRACT.key, status } } : { key: "key.missing", values: { name: CONTRACT.key } },
      todo: { key: status === "Pending" || status === "InProgress" ? "key.building.todo" : status ? "key.failed.todo" : "steps.missing.todo" },
    };
  }

  /**
   * The copies of the two roles, one of each in every business unit.
   * @param {Record<string, string>} [more]
   * @returns {Promise<{role: keyof typeof CONTRACT.roles, row: any}[]>}
   */
  async function loadRoles(more = {}) {
    const rows = await list("roles", {
      $select: "roleid,name,isinherited,_parentrootroleid_value,_businessunitid_value",
      $filter: "startswith(name,'Ayonto Text')",
      ...more,
    });
    return rows.flatMap((row) => {
      // By their ids: anybody may have a role of their own with the same name.
      const found = roleNames().find((role) => [row.roleid, row._parentrootroleid_value].includes(CONTRACT.roles[role].id));
      return found ? [{ role: found, row }] : [];
    });
  }

  function roleNames() {
    return /** @type {(keyof typeof CONTRACT.roles)[]} */ (Object.keys(CONTRACT.roles));
  }

  /** @returns {Promise<Check>} */
  async function checkRoles() {
    const copies = await loadRoles();
    const missing = roleNames().filter((role) => !copies.some((copy) => copy.role === role));
    if (copies.length === 0) {
      await seesAny("roles", "roleid");
    }
    if (missing.length > 0) {
      return { light: "bad", text: { key: "roles.missing", values: { names: missing.map((role) => CONTRACT.roles[role].name).join(", ") } }, todo: { key: "roles.missing.todo" } };
    }
    return copies.every(({ row }) => row.isinherited === 1)
      ? { light: "good", text: { key: "roles.good" } }
      : { light: "warning", text: { key: "roles.notInherited" }, todo: { key: "roles.notInherited.todo" } };
  }

  /** What the person may do, as far as Dataverse says it. An answer that fails leaves the question open. */
  async function loadRights() {
    let me;
    try {
      me = (await call("GET", "WhoAmI")).UserId;
    } catch {
      return;
    }
    /** @param {string} privilege @returns {Promise<any[] | null>} */
    const ask = async (privilege) => {
      try {
        const path = `systemusers(${me})/Microsoft.Dynamics.CRM.RetrieveUserPrivilegeByPrivilegeName(PrivilegeName=@name)`;
        const { RolePrivileges } = await call("GET", query(path, { "@name": quoted(privilege) }));
        return Array.isArray(RolePrivileges) ? RolePrivileges : null;
      } catch {
        return null;
      }
    };
    /** @param {any[] | null} found @param {(privilege: any) => boolean} [enough] @returns {Right} */
    const right = (found, enough = () => true) => (found === null ? "unknown" : found.some(enough) ? "yes" : "no");
    const [settings, read, forms, access] = await Promise.all(["prvWriteayonto_Text", "prvReadayonto_Text", "prvWriteSystemForm", "prvAssignRole"].map(ask));
    state.rights = {
      settings: right(settings),
      // The rows with the settings belong to SYSTEM, so only a right that reaches the whole environment shows them.
      list: right(read, ({ Depth }) => Depth === "Global" || Depth === 3),
      forms: right(forms),
      access: right(access),
    };
    draw();
  }

  /** The columns that have settings, read from their rows. Only who may read every row sees them. */
  async function loadColumns() {
    state.columnsComplete = false;
    state.columnsProblem = null;
    try {
      const [rows, organizations] = await Promise.all([
        list(CONTRACT.entitySet, {
          $select: "ayonto_recordtable,ayonto_sourcefield,ayonto_data,ayonto_version,createdon,_ownerid_value,_createdby_value",
          $filter: `ayonto_kind eq ${CONTRACT.rowKinds.settings}`,
          $orderby: "createdon asc",
        }),
        list("organizations", { $select: "systemuserid" }),
      ]);
      const system = organizations[0]?.systemuserid;
      state.system = typeof system === "string" ? system : null;
      // Anybody with the user role can plant a row that calls itself settings. The plug-in ignores it
      // because SYSTEM neither owns nor created it, and so does the page.
      const own = rows.filter((row) => system && row._ownerid_value === system && row._createdby_value === system);
      const found = own.map(columnOfRow);
      // No row at all means that there are none only for somebody who would see them.
      if (system && !found.includes(null) && (own.length > 0 || state.rights.list === "yes")) {
        state.columns = new Map(found.flatMap((column) => (column ? [[keyOf(column.table, column.field), column]] : [])));
        state.columnsComplete = true;
        for (const { table, field } of [...state.changes.values()]) {
          settleChange(/** @type {ColumnState} */ (stateOfColumn(table, field)));
        }
      } else if (found.includes(null)) {
        state.columnsProblem = { key: "columns.damagedRow" };
      }
    } catch (error) {
      if (!(error instanceof CallError) || error.status !== 403) {
        state.columnsProblem = reasonOf(error);
      }
    }
    state.columnsAsked = true;
    draw();
  }

  /** @param {any} row @returns {ColumnState | null} */
  function columnOfRow(row) {
    try {
      const settings = JSON.parse(row.ayonto_data);
      const { ayonto_recordtable: table, ayonto_sourcefield: field, ayonto_version: version } = row;
      return isObject(settings) && isName(table) && isName(field) && Number.isInteger(version)
        ? { table, field, version, enabled: settings.enabled === true, settings }
        : null;
    } catch {
      return null;
    }
  }

  /** The columns that are switched on, as far as the page knows. The one switched on first comes first. */
  function enabledColumns() {
    return [...state.columns.values()].filter(({ enabled }) => enabled);
  }

  /** @returns {Promise<Check>} */
  async function checkCleanup() {
    if (state.stopped) {
      return { light: "unknown", text: { key: "check.unknown", values: { reason: { key: state.stopped } } } };
    }
    // Without a finished run the plug-in counts from the settings of the column it is asked for, so it
    // is asked for the one that has been switched on longest.
    const [column] = enabledColumns();
    if (!column) {
      return state.columnsComplete
        ? { light: "neutral", text: { key: "cleanup.notNeeded" } }
        : { light: "unknown", text: { key: "cleanup.noColumn" }, todo: { key: "cleanup.noColumn.todo" } };
    }
    const answer = await readSettings(column.table, column.field);
    // Switched off since the list was read: then the next one is asked.
    return answer.enabled ? state.checks.cleanup : checkCleanup();
  }

  /** Takes over what an answer says about the clean-up. @param {ColumnState} column @param {any} cleanup @param {boolean} admin */
  function noteCleanup(column, cleanup, admin) {
    if (!column.enabled || !isObject(cleanup)) {
      return;
    }
    const last = typeof cleanup.lastRunOn === "string" ? new Date(cleanup.lastRunOn) : null;
    /** @type {Message} */
    const run = last ? { key: "cleanup.last", values: { when: last } } : { key: "cleanup.none" };
    state.checks.cleanup = !admin
      ? { light: "neutral", text: { key: "cleanup.overdueHidden", values: { run } } }
      : cleanup.overdue === true
        ? { light: "warning", text: { key: "cleanup.overdue", values: { run } }, todo: { key: "cleanup.overdue.todo" } }
        : { light: "good", text: run };
  }

  // -- Tables and columns -------------------------------------------------------------------------

  /** @param {any} label @param {string} name */
  function labelOf(label, name) {
    return String(label?.UserLocalizedLabel?.Label || name);
  }

  function loadTables() {
    return fill(state.tables, async () => {
      const tables = await list("EntityDefinitions", { $select: "LogicalName,DisplayName,IsIntersect,IsPrivate" });
      return tables
        .filter((table) => !table.IsIntersect && !table.IsPrivate && isName(table.LogicalName) && table.LogicalName !== CONTRACT.table)
        .map((table) => ({ logical: table.LogicalName, label: labelOf(table.DisplayName, table.LogicalName) }))
        .sort((left, right) => left.label.localeCompare(right.label, state.language) || left.logical.localeCompare(right.logical));
    }).then(() => typeTable(state.tableTyped));
  }

  /** @param {string} table */
  async function loadTable(table) {
    const slot = slotOf(state.tableInfo, table);
    await fill(slot, () => readTable(table));
    return slot;
  }

  /**
   * The text columns of a table, each with the reason why the plug-in would refuse it. These are the
   * rules of the plug-in (data contract, section 6.5), asked beforehand; it asks them again itself.
   * @param {string} table
   * @returns {Promise<TableInfo | null>}
   */
  async function readTable(table) {
    const path = `EntityDefinitions(LogicalName=${quoted(table)})`;
    const select = "LogicalName,DisplayName,AttributeOf,IsValidForRead,IsSecured,Format,FormatName";
    let definition;
    try {
      definition = await call("GET", query(path, { $select: "LogicalName,DisplayName,TableType,DataProviderId,PrimaryIdAttribute" }));
    } catch (error) {
      if (error instanceof CallError && error.status === 404) {
        return null;
      }
      throw error;
    }
    const audit = ["createdby", "createdon", "modifiedby", "modifiedon"];
    const [lines, texts, present] = await Promise.all([
      list(`${path}/Attributes/Microsoft.Dynamics.CRM.StringAttributeMetadata`, { $select: select }),
      list(`${path}/Attributes/Microsoft.Dynamics.CRM.MemoAttributeMetadata`, { $select: select }),
      list(`${path}/Attributes`, { $select: "LogicalName" }),
    ]);
    const names = new Set(present.map(({ LogicalName }) => LogicalName));
    /** @type {TextKey | null} */
    const reason =
      definition.DataProviderId || definition.TableType === "Virtual"
        ? "unsuitable.virtual"
        : definition.TableType === "Elastic"
          ? "unsuitable.elastic"
          : definition.TableType !== "Standard" && definition.TableType !== "Activity"
            ? "unsuitable.table"
            : !audit.every((name) => names.has(name))
              ? "unsuitable.audit"
              : null;
    /** @param {unknown} format */
    const rich = (format) => String(format ?? "").toLowerCase() === "richtext";
    return {
      logical: table,
      label: labelOf(definition.DisplayName, table),
      primaryId: definition.PrimaryIdAttribute,
      columns: [...lines, ...texts]
        .filter((column) => !column.AttributeOf && column.IsValidForRead === true && isName(column.LogicalName))
        .map(
          /** @returns {ColumnInfo} */ (column) => ({
            logical: column.LogicalName,
            label: labelOf(column.DisplayName, column.LogicalName),
            reason: reason ?? (rich(column.Format) || rich(column.FormatName?.Value) ? "unsuitable.richText" : column.IsSecured !== false ? "unsuitable.secured" : null),
          }),
        )
        .sort((left, right) => left.label.localeCompare(right.label, state.language) || left.logical.localeCompare(right.logical)),
    };
  }

  // -- Forms --------------------------------------------------------------------------------------

  const FORM_SELECT = "formid,name,type,formxml,iscustomizable";

  /** @param {string} table @param {boolean} [again] */
  async function loadForms(table, again = false) {
    const slot = slotOf(state.forms, table);
    const load = async () => {
      const { value: info, problem } = await loadTable(table);
      if (!info) {
        throw new KnownProblem(problem ?? { key: "reason.noTable", values: { table } });
      }
      const rows = await list("systemforms", { $select: FORM_SELECT, $filter: `objecttypecode eq ${quoted(table)}`, $orderby: "name asc" });
      const forms = rows.map((row) => formOf(row, info)).filter(({ places }) => places === null || places.length > 0);
      await forEach(forms.filter(isWrong), async (form) => {
        form.layer = await layerOf(form.id);
      });
      return forms;
    };
    await fill(slot, load, again);
    return slot;
  }

  /** @param {any} row @param {TableInfo} info @returns {FormInfo} */
  function formOf(row, info) {
    return {
      id: row.formid,
      name: String(row.name ?? ""),
      type: row.type,
      xml: row.formxml ?? "",
      places: placesOf(row.formxml ?? "", info.primaryId, info.logical),
      customizable: row.iscustomizable?.Value !== false,
      layer: "unknown",
    };
  }

  /** @param {{places: Place[] | null}} form */
  function isWrong({ places }) {
    return places !== null && places.some(({ right }) => !right);
  }

  /**
   * Whether the form has an unmanaged layer already. Changing one that has none would create it, and
   * from then on it would lie above everything a managed solution brings.
   * @param {string} form
   * @returns {Promise<FormInfo["layer"]>}
   */
  async function layerOf(form) {
    try {
      const layers = await list("msdyn_componentlayers", {
        $select: "msdyn_solutionname",
        $filter: `msdyn_componentid eq ${quoted(form)} and msdyn_solutioncomponentname eq 'SystemForm'`,
      });
      return layers.length === 0 ? "unknown" : layers.some((layer) => layer.msdyn_solutionname === "Active") ? "open" : "managed";
    } catch {
      return "unknown";
    }
  }

  /** @returns {Promise<Check>} */
  async function checkForms() {
    const columns = enabledColumns();
    if (columns.length === 0) {
      return state.columnsComplete
        ? { light: "neutral", text: { key: "forms.noColumn" } }
        : { light: "unknown", text: { key: "cleanup.noColumn" }, todo: { key: "forms.pick.todo" }, link: "forms" };
    }
    const tables = [...new Set(columns.map(({ table }) => table))];
    const slots = await forEach(tables, (table) => loadForms(table));
    const problem = slots.find((slot) => slot.problem)?.problem;
    if (problem) {
      return { light: "unknown", text: { key: "check.unknown", values: { reason: problem } }, todo: { key: "check.unknown.todo" } };
    }
    const counts = columns.map(({ table, field }) => countForms(table, field));
    const all = counts.reduce((sum, count) => sum + count.all, 0);
    const wrong = counts.reduce((sum, count) => sum + count.wrong, 0);
    const without = counts.filter((count) => count.all === 0).length;
    if (wrong > 0) {
      return { light: "bad", text: { key: "forms.wrong", values: { wrong, all } }, todo: { key: "forms.open" }, link: "forms" };
    }
    if (slots.some(({ value }) => value?.some(({ places }) => places === null))) {
      return { light: "unknown", text: { key: "forms.unreadable" }, todo: { key: "forms.open" }, link: "forms" };
    }
    return without > 0
      ? { light: "warning", text: { key: "forms.without", values: { without } }, todo: { key: "forms.open" }, link: "forms" }
      : { light: "good", text: { key: "forms.right", values: { all } } };
  }

  /** On how many forms the control sits on a column. @param {string} table @param {string} field */
  function countForms(table, field) {
    const forms = (state.forms.get(table)?.value ?? []).filter(({ places }) => places?.some(({ column }) => column === field));
    return { all: forms.length, wrong: forms.filter(({ places }) => places?.some(({ column, right }) => column === field && !right)).length };
  }

  // -- Access -------------------------------------------------------------------------------------

  function loadAccess(again = false) {
    const load = async () => {
      const [copies, units, teams] = await Promise.all([
        loadRoles({ $expand: "teamroles_association($select=teamid),systemuserroles_association($select=systemuserid,fullname,isdisabled,_businessunitid_value)" }),
        list("businessunits", { $select: "businessunitid,name" }),
        // An access team is there to share a single row. It cannot hold a role.
        list("teams", { $select: "teamid,name,isdefault,_businessunitid_value", $filter: "teamtype ne 1", $orderby: "name asc" }),
      ]);
      const unitNames = new Map(units.map((unit) => [unit.businessunitid, String(unit.name ?? "")]));
      /** @type {Map<string, TeamInfo["roles"]>} */
      const rolesOfTeam = new Map();
      /** @type {Map<string, PersonInfo>} */
      const people = new Map();
      for (const { role, row } of copies) {
        for (const name of ["teamroles_association", "systemuserroles_association"]) {
          row[name].push(...(await pages(row[`${name}@odata.nextLink`])));
        }
        for (const { teamid } of row.teamroles_association) {
          const roles = rolesOfTeam.get(teamid) ?? new Map();
          rolesOfTeam.set(teamid, roles.set(role, [...(roles.get(role) ?? []), row.roleid]));
        }
        for (const user of row.systemuserroles_association) {
          const person = people.get(user.systemuserid) ?? {
            id: user.systemuserid,
            name: String(user.fullname ?? ""),
            unitName: unitNames.get(user._businessunitid_value) ?? "",
            disabled: user.isdisabled === true,
            roles: new Set(),
          };
          person.roles.add(role);
          people.set(person.id, person);
        }
      }
      return {
        // The copy of a role that belongs to a business unit; a team takes the one of its own.
        copies: new Map(copies.map(({ role, row }) => [`${role}|${row._businessunitid_value}`, row.roleid])),
        people: [...people.values()].sort((left, right) => left.name.localeCompare(right.name, state.language)),
        teams: teams.map((team) => ({
          id: team.teamid,
          name: String(team.name ?? ""),
          unit: team._businessunitid_value,
          unitName: unitNames.get(team._businessunitid_value) ?? "",
          isDefault: team.isdefault === true,
          members: null,
          roles: rolesOfTeam.get(team.teamid) ?? new Map(),
        })),
      };
    };
    return fill(state.access, load, again).then(countMembers);
  }

  /** The number of members of the teams that are shown and not counted yet. */
  async function countMembers() {
    const missing = shownTeams().filter(({ members }) => members === null);
    await forEach(missing, async (team) => {
      try {
        const path = query(`teams(${team.id})/teammembership_association`, { $select: "systemuserid", $count: "true" });
        // The number is of the whole team, and one member is enough to get it.
        const answer = await call("GET", path, { headers: { Prefer: "odata.maxpagesize=1" } });
        team.members = answer["@odata.count"] ?? -1;
      } catch {
        team.members = -1;
      }
    });
    if (missing.length > 0) {
      draw();
    }
  }

  function shownTeams() {
    const search = state.accessSearch.trim().toLowerCase();
    return (state.access.value?.teams ?? [])
      .filter(({ name, unitName }) => `${name} ${unitName}`.toLowerCase().includes(search))
      .filter(({ roles }) => state.accessFilter === "teams" || roles.size > 0)
      .slice(0, ACCESS_ROWS);
  }

  // -- Senders of e-mails ---------------------------------------------------------------------------

  /**
   * Asks for queues with their mailboxes. Dataverse refuses all of it to whoever may not read
   * mailboxes. The queues come without them then.
   * @template T @param {(options: Record<string, string>) => Promise<T>} ask @returns {Promise<T>}
   */
  async function withMailboxes(ask) {
    const $select = "queueid,name,emailaddress,statecode,_defaultmailbox_value";
    try {
      return await ask({ $select, $expand: `defaultmailbox($select=${Object.keys(MAILBOX).join()},testmailboxaccesscompletedon)` });
    } catch (error) {
      if (error instanceof CallError && error.status >= 400 && error.status !== 404) {
        return ask({ $select });
      }
      throw error;
    }
  }

  /** @param {any} row @returns {Sender} */
  function senderOfRow(row) {
    return {
      id: String(row.queueid).toLowerCase(),
      name: row.name ?? "",
      address: row.emailaddress ?? "",
      active: row.statecode === 0,
      mailbox: row.defaultmailbox ?? (row._defaultmailbox_value ? "unreadable" : "none"),
    };
  }

  /** @param {boolean} [again] */
  function loadSenders(again = false) {
    return fill(
      state.senders,
      async () => (await withMailboxes((options) => list("queues", { ...options, $filter: "statecode eq 0 and emailaddress ne null", $orderby: "name asc" }))).map(senderOfRow),
      again,
    );
  }

  /** What is known about these senders afterwards: where they are not in the list, each is looked up. @param {unknown[]} ids @param {boolean} [again] */
  async function lookUpSenders(ids, again = false) {
    if (again) {
      state.otherSenders.clear();
    }
    await loadSenders(again);
    const others = [...new Set(ids.map(String))].filter((id) => GUID.test(id) && state.senders.value?.every((sender) => sender.id !== id));
    await forEach(others, (id) =>
      fill(slotOf(state.otherSenders, id), async () => {
        try {
          return senderOfRow(await withMailboxes((options) => call("GET", query(`queues(${id})`, options))));
        } catch (error) {
          if (error instanceof CallError && error.status === 404) {
            return null;
          }
          throw error;
        }
      }),
    );
  }

  /** Whoever opens settings the next time gets what counts then. */
  function forgetForSettings() {
    state.senders = nothing();
    state.otherSenders.clear();
    state.children.clear();
  }

  /** What only the settings of a column need. Nothing of it is read before somebody opens them. @param {string} table @param {string} field @param {boolean} [again] */
  async function loadForSettings(table, field, again = false) {
    const { before, after } = effectOf(table, field);
    await Promise.all([lookUpSenders([valueAt(before, SENDER), valueAt(after, SENDER)], again), loadChildren(table, again)]);
  }

  // -- Where a share goes on to ---------------------------------------------------------------------

  /** @param {unknown} cascade what a relationship does @returns {boolean} */
  function passesOn(cascade) {
    if (!PASSES_ON.includes(cascade) && !KEEPS.includes(cascade)) {
      // Better no list than one that looks complete.
      throw incomplete();
    }
    return PASSES_ON.includes(cascade);
  }

  /**
   * The tables whose records are shared along with a record of this table. `Share` counts for the
   * child records there are, `Reparent` for those that come to the record later.
   * @param {string} table @param {boolean} [again]
   */
  function loadChildren(table, again = false) {
    return fill(
      slotOf(state.children, table),
      async () => {
        const rows = await list(`EntityDefinitions(LogicalName=${quoted(table)})/OneToManyRelationships`, { $select: "ReferencingEntity,CascadeConfiguration" });
        const passing = rows.filter(({ CascadeConfiguration: cascade }) => [passesOn(cascade?.Share), passesOn(cascade?.Reparent)].includes(true));
        return [...new Set(passing.map(({ ReferencingEntity }) => String(ReferencingEntity)))].sort();
      },
      again,
    );
  }

  /** What read access to a record of a table brings along, or the general warning where nobody can tell. @param {string} table @returns {Message} */
  function childrenOf(table) {
    const children = state.children.get(table)?.value;
    /** @param {string} name */
    const labelOfTable = (name) => state.tables.value?.find(({ logical }) => logical === name)?.label ?? name;
    if (!children) {
      return { key: "share.children" };
    }
    return children.length === 0
      ? { key: "share.none", values: { table: labelOfTable(table) } }
      : { key: "share.listed", values: { table: labelOfTable(table), names: children.map(labelOfTable).sort((left, right) => left.localeCompare(right, state.language)).join(", ") } };
  }

  /** Whether a queue can send, as far as its mailbox says. @param {Sender} sender @returns {Verdict} */
  function verdictOn({ active, address, mailbox }) {
    if (!active) {
      return "queueOff";
    }
    if (address === "") {
      return "noAddress";
    }
    if (typeof mailbox === "string") {
      return mailbox === "none" ? "noDelivery" : "unreadable";
    }
    const { statecode, emailrouteraccessapproval: approval, outgoingemaildeliverymethod: delivery, outgoingemailstatus: test, enabledforoutgoingemail: sending } = MAILBOX;
    /** @param {Record<string, number>} values @param {unknown} value */
    const isOneOf = (values, value) => Object.values(values).some((known) => known === value);
    if (mailbox.statecode === statecode.inactive) {
      return "mailboxOff";
    }
    if (isOneOf(approval, mailbox.emailrouteraccessapproval) && mailbox.emailrouteraccessapproval !== approval.approved) {
      return "notApproved";
    }
    if (isOneOf(delivery, mailbox.outgoingemaildeliverymethod) && mailbox.outgoingemaildeliverymethod !== delivery.serverSide) {
      return "noDelivery";
    }
    if (mailbox.outgoingemailstatus === test.failure) {
      return "testFailed";
    }
    if (mailbox.enabledforoutgoingemail === sending.no) {
      return "sendingOff";
    }
    // Something else than expected, or nothing: that is no proof of anything.
    if (mailbox.emailrouteraccessapproval !== approval.approved || mailbox.outgoingemaildeliverymethod !== delivery.serverSide) {
      return "unreadable";
    }
    return mailbox.outgoingemailstatus === test.success ? "good" : "notTested";
  }

  /** @param {string} id @returns {Sender | null} */
  function senderOf(id) {
    return state.senders.value?.find((sender) => sender.id === id) ?? state.otherSenders.get(id)?.value ?? null;
  }

  /** How the sender of a column stands, or nothing where it has none. @param {string} id @returns {{light: Light, text: Message, verdict: Verdict | null} | null} */
  function stateOfSender(id) {
    if (!GUID.test(id)) {
      return null;
    }
    const sender = senderOf(id);
    if (sender) {
      const verdict = verdictOn(sender);
      const tested = new Date(isObject(sender.mailbox) ? String(sender.mailbox.testmailboxaccesscompletedon ?? "") : "");
      const text = /** @type {Message} */ ({ key: `sender.${verdict}` });
      const hasDate = (verdict === "good" || verdict === "testFailed") && !Number.isNaN(tested.getTime());
      return { light: SENDER_LIGHTS[verdict], text: hasDate ? { key: "sender.tested", values: { text, date: tested } } : text, verdict };
    }
    const slot = state.senders.problem ? state.senders : state.otherSenders.get(id);
    if (slot?.problem) {
      return { light: "unknown", text: { key: "sender.uncheckable", values: { reason: slot.problem } }, verdict: null };
    }
    return slot?.status === "ready" ? { light: SENDER_LIGHTS.gone, text: { key: "sender.gone" }, verdict: "gone" } : { light: "loading", text: { key: "check.loading" }, verdict: null };
  }

  /** What a sender is called where it is only mentioned: never by its address. @param {string} id @returns {string} */
  function nameOfSender(id) {
    const name = senderOf(id)?.name;
    const same = (state.senders.value ?? []).filter((sender) => sender.name === name);
    return !name ? id : same.length > 1 ? `${name}, ${id}` : name;
  }

  // ---------------------------------------------------------------------------------------------
  // Changing something. Every one of these starts with a click and asks once more.
  // ---------------------------------------------------------------------------------------------

  /** @param {Area} area @param {Notice} notice */
  function tell(area, notice) {
    state.notices[area] = [notice];
    announce(notice.text);
    draw();
  }

  /**
   * Runs one thing the person started, and nothing beside it.
   * @template T
   * @param {Area} area
   * @param {Message} doing
   * @param {() => Promise<T>} job
   * @returns {Promise<T | null>} null where it failed; the page says why
   */
  async function busyWith(area, doing, job) {
    if (state.busy) {
      return null;
    }
    state.busy = doing;
    state.notices[area] = [];
    announce(doing, true);
    draw();
    try {
      return await job();
    } catch (error) {
      tell(area, { kind: "bad", text: reasonOf(error) });
      return null;
    } finally {
      state.busy = null;
      if (state.notices[area].length === 0) {
        announce(null);
      }
      draw();
      // Where the button that started it is locked or gone now, the result is the next thing to read.
      if (document.activeElement === document.body) {
        document.getElementById(`notice-${area}`)?.focus();
      }
    }
  }

  /**
   * The look at the result after something was written. Without it nobody knows what happened, and
   * that is what the page says then.
   * @template T @param {() => Promise<T>} look @returns {Promise<T>}
   */
  async function certain(look) {
    try {
      return await look();
    } catch (error) {
      throw error instanceof KnownProblem ? error : new KnownProblem({ key: "reason.uncertain" });
    }
  }

  // -- Columns ------------------------------------------------------------------------------------

  /** An app id is the same one in capitals. The plug-in takes it like that, so it can be stored that way. @param {string} path @param {unknown} left @param {unknown} right */
  function isSameValue(path, left, right) {
    return isSame(left, right) || (path === APP && String(left).toLowerCase() === String(right).toLowerCase());
  }

  /** Notes that a setting should have another value, or that it should stay as it is after all. @param {string} table @param {string} field @param {string} path @param {unknown} value */
  function wish(table, field, path, value) {
    const key = keyOf(table, field);
    const known = stateOfColumn(table, field);
    const change = state.changes.get(key);
    const values = new Map(change?.values);
    if (known && isSameValue(path, valueAt(settingsOf(known) ?? {}, path), value)) {
      values.delete(path);
    } else {
      values.set(path, value);
    }
    if (known && values.size > 0) {
      state.changes.set(key, { table, field, values, seen: change ? change.seen : known });
    } else {
      state.changes.delete(key);
    }
    draw();
  }

  /** Holds the wishes for a column against what was just read: they are fulfilled, or they start from there. @param {ColumnState} now */
  function settleChange(now) {
    const key = keyOf(now.table, now.field);
    const change = state.changes.get(key);
    const settings = settingsOf(now);
    if (!change || !settings) {
      return;
    }
    const values = new Map([...change.values].filter(([path, value]) => !isSame(valueAt(settings, path), value)));
    if (values.size > 0) {
      state.changes.set(key, { ...change, values, seen: now });
    } else {
      state.changes.delete(key);
    }
  }

  /** The settings of a column; the defaults where it has none yet, and null for whoever may not see them. @param {ColumnState} column @returns {Record<string, unknown> | null} */
  function settingsOf({ version, settings }) {
    return settings ?? (version === 0 ? {} : null);
  }

  /** The settings of a column as they are and as they should become. @param {string} table @param {string} field @returns {Effect} */
  function effectOf(table, field) {
    const known = stateOfColumn(table, field);
    const before = (known && settingsOf(known)) ?? {};
    return { table, before, after: withValues(before, state.changes.get(keyOf(table, field))?.values ?? new Map()), isNew: known?.version === 0 };
  }

  /** What has to be corrected before a column can be saved. @param {string} table @param {string} field @returns {{path: string, problem: Message}[]} */
  function problemsOf(table, field) {
    const { after } = effectOf(table, field);
    return EDITABLE.flatMap((path) => {
      const problem = problemOf(path, valueAt(after, path), after);
      return problem ? [{ path, problem }] : [];
    });
  }

  /** @param {Record<string, unknown>} settings whether a column with them registers mentions */
  function mentions(settings) {
    return valueAt(settings, "enabled") === true && valueAt(settings, "mentions.enabled") === true;
  }

  /** @param {Record<string, unknown>} settings whether anybody hears of a mention with them */
  function notifies(settings) {
    return mentions(settings) && CHANNELS.some((path) => valueAt(settings, path) === true);
  }

  /** @param {Record<string, unknown>} settings whether a mention sends an e-mail with them */
  function mails(settings) {
    return mentions(settings) && valueAt(settings, CHANNELS[1]) === true;
  }

  /** @param {Record<string, unknown>} settings whether a mention gives read access with them */
  function shares(settings) {
    return mentions(settings) && valueAt(settings, SHARE) === true;
  }

  /** What a save does to texts and to people. It stands in the question before it. @param {Effect[]} effects @returns {Message[]} */
  function consequencesOf(effects) {
    /** @param {(effect: Effect) => boolean} test @param {Message} text @returns {Message[]} */
    const when = (test, text) => (effects.some(test) ? [text] : []);
    /** @param {string} path @returns {(effect: Effect) => boolean} */
    const switchedOff = (path) => ({ before, after }) => valueAt(before, path) === true && valueAt(after, path) !== true;
    const texts = Object.keys(CONTRACT.defaultTexts.de);
    const unknown = effects.flatMap(({ before, after }) =>
      texts.filter((path) => !isSame(valueAt(before, path), valueAt(after, path))).flatMap((path) => unknownPlaceholders(String(valueAt(after, path)))),
    );
    return [
      ...when(switchedOff("enabled"), { key: "columns.save.offNote" }),
      ...when((effect) => !effect.isNew && switchedOff("markdown.enabled")(effect), { key: "columns.save.formattingOff", values: { days: CONTRACT.staleVersionDays } }),
      ...when(({ before, after }) => !notifies(before) && notifies(after), { key: "columns.save.notifies" }),
      ...when(({ before, after }) => mentions(after) && !notifies(after) && (!mentions(before) || notifies(before)), { key: "settings.nobodyTold" }),
      ...[...new Set(effects.filter(({ after }) => mails(after)).map(({ after }) => String(valueAt(after, SENDER))))].flatMap(senderWarningOf),
      ...(unknown.length > 0 ? [/** @type {Message} */ ({ key: "warning.placeholder", values: { names: [...new Set(unknown)].join(", ") } })] : []),
      // Last, because the box to tick stands right below it.
      ...when(gives, [...new Set(effects.filter(gives).map(({ table }) => table))].reduce(
        (what, table) => ({ key: "share.both", values: { what, children: childrenOf(table) } }),
        /** @type {Message} */ ({ key: "share.what" }),
      )),
    ];
  }

  /** What to say about a sender that is known to be unable to send. It hinders nothing: that can be old, or be put right later. @param {string} id @returns {Message[]} */
  function senderWarningOf(id) {
    const found = stateOfSender(id);
    return found?.light === "bad" ? [{ key: "sender.warning", values: { sender: nameOfSender(id), problem: found.text } }] : [];
  }

  /** Looks at what the question before a save warns about, where nobody has opened the settings of the column yet. @param {Effect[]} effects */
  async function lookBeforeSaving(effects) {
    const ids = effects.filter(({ after }) => mails(after)).map(({ after }) => String(valueAt(after, SENDER)));
    const tables = [...new Set(effects.filter(gives).map(({ table }) => table))];
    const [sendersOpen, childrenOpen] = [ids.some((id) => stateOfSender(id)?.light === "loading"), tables.some((table) => state.children.get(table)?.status !== "ready")];
    if (sendersOpen || childrenOpen) {
      await busyWith("columns", { key: "busy.checking" }, () => Promise.all([sendersOpen && lookUpSenders(ids), ...tables.map((table) => loadChildren(table))]));
    }
  }

  /** Whether read access is given from now on that was not given before. @param {Effect} effect */
  function gives({ before, after }) {
    return !shares(before) && shares(after);
  }

  /** What has to be ticked before a save, or nothing. @param {Effect[]} effects @returns {Message | undefined} */
  function checkOf(effects) {
    return effects.some(gives) ? { key: "share.check" } : undefined;
  }

  /** What is known about a column. With the complete list, a column that is not in it has no settings. @returns {ColumnState | null} @param {string} table @param {string} field */
  function stateOfColumn(table, field) {
    return state.columns.get(keyOf(table, field)) ?? (state.columnsComplete ? { table, field, version: 0, enabled: false, settings: null } : null);
  }

  /** The names of a column as sentences use them: „Beschreibung (account · description)“. @param {string} table @param {string} field @returns {Message} */
  function nameOf(table, field) {
    const label = state.tableInfo.get(table)?.value?.columns.find(({ logical }) => logical === field)?.label ?? field;
    return { key: "name.column", values: { label, table, field } };
  }

  /** What somebody else changed, line by line. @param {ColumnState | null} was @param {ColumnState} now @returns {Message[]} */
  function changesOf(was, now) {
    if (!was?.settings || !now.settings) {
      return [{ key: now.enabled ? "conflict.nowOn" : "conflict.nowOff" }];
    }
    const differences = differencesOf(was.settings, now.settings);
    return differences.length > 0 ? differences.map(lineOf) : [{ key: "conflict.sameContent" }];
  }

  /** @param {{path: string, before: unknown, after: unknown}} difference @returns {Message} */
  function lineOf({ path, before, after }) {
    const from = typeof before === "string" && typeof after === "string" ? firstDifference(before, after) : 0;
    const values = { setting: settingName(path), before: shown(before, from, path), after: shown(after, from, path) };
    const changed = Array.isArray(before) && Array.isArray(after) ? changedEntries(before, after) : [];
    return changed.length > 0 ? { key: "difference.entries", values: { ...values, names: changed.join(", ") } } : { key: "difference", values };
  }

  /** What a setting is called here. One this version does not know has nothing but its path. @param {string} path @returns {Message | string} */
  function settingName(path) {
    return Object.hasOwn(CONTRACT.settings, path) ? { key: /** @type {TextKey} */ (`setting.${path}`) } : path;
  }

  /** @param {string} left @param {string} right */
  function firstDifference(left, right) {
    let at = 0;
    while (at < left.length && left[at] === right[at]) {
      at += 1;
    }
    return at;
  }

  /** The names of the entries, such as templates, that are in both lists and not the same. @param {unknown[]} before @param {unknown[]} after */
  function changedEntries(before, after) {
    const old = new Map(before.filter(isObject).map((entry) => [entry.id, entry]));
    return after.filter(isObject).filter((entry) => old.has(entry.id) && !isSame(old.get(entry.id), entry)).map(({ name }) => String(name ?? "?"));
  }

  /** A setting as a person reads it. @param {unknown} value @param {number} [from] where a long text gets interesting @param {string} [path] @returns {Message} */
  function shown(value, from = 0, path = "") {
    if (value === "" && Object.hasOwn(CONTRACT.defaultTexts.de, path)) {
      return { key: "value.default" };
    }
    if (value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) {
      return { key: "value.empty" };
    }
    if (path === SENDER) {
      return { key: "value.text", values: { text: nameOfSender(String(value)) } };
    }
    if (typeof value === "boolean") {
      return { key: value ? "value.on" : "value.off" };
    }
    if (Array.isArray(value)) {
      return { key: "value.entries", values: { count: value.length, names: value.map((entry) => (isObject(entry) ? String(entry.name ?? "?") : String(entry))).join(", ") } };
    }
    if (typeof value === "number") {
      return { key: "value.number", values: { value } };
    }
    const text = typeof value === "string" ? value : JSON.stringify(value);
    const start = from > 60 ? from - 20 : 0;
    const part = text.slice(start, start + 80);
    return { key: "value.text", values: { text: `${start > 0 ? "…" : ""}${part}${start + 80 < text.length ? "…" : ""}` } };
  }

  /** What became of one column. @param {Message} column @param {TextKey} done what to say where it worked @param {Saved} saved @returns {{good: boolean, lines: Message[]}} */
  function reportOf(column, done, saved) {
    if (saved.outcome === "conflict") {
      return { good: false, lines: [{ key: "saved.conflict", values: { column } }, ...changesOf(saved.was, saved.now)] };
    }
    return saved.outcome === "saved"
      ? { good: true, lines: [{ key: done, values: { column } }] }
      : { good: false, lines: [{ key: saved.outcome === "replaced" ? "saved.replaced" : "saved.uncertain", values: { column } }] };
  }

  /** A column that was left alone because the one before it showed that nothing can be saved. @param {Message} column @returns {{good: boolean, lines: Message[]}} */
  function notTried(column) {
    return { good: false, lines: [{ key: "saved.notTried", values: { column } }] };
  }

  /** Leads to the first value that has to be corrected, and names all of them. Answers whether there are any. @param {Change[]} changes */
  function showProblems(changes) {
    const problems = changes.flatMap(({ table, field }) => problemsOf(table, field).map((problem) => ({ table, field, ...problem })));
    if (problems.length === 0) {
      return false;
    }
    const [{ table, field, path }] = problems;
    state.open = { table, field };
    loadForSettings(table, field);
    tell("columns", {
      kind: "bad",
      text: { key: "saved.invalid" },
      lines: problems.map(({ table, field, path, problem }) => ({ key: "saved.invalid.line", values: { column: nameOf(table, field), setting: settingName(path), problem } })),
    });
    focusSetting(path);
    return true;
  }

  async function saveColumns() {
    const changes = [...state.changes.values()];
    if (showProblems(changes)) {
      return;
    }
    const effects = changes.map(({ table, field }) => effectOf(table, field));
    const known = changes.map(({ table, field }) => stateOfColumn(table, field));
    await lookBeforeSaving(effects);
    const confirmed = await ask({
      title: { key: "columns.save.title" },
      lines: changes.map(({ table, field, values }, index) => ({
        text: { key: values.has("enabled") ? (values.get("enabled") ? "columns.save.on" : "columns.save.off") : "columns.save.change", values: { column: nameOf(table, field) } },
        lines: differencesOf(effects[index].before, effects[index].after)
          .filter(({ path }) => path !== "enabled")
          .map(lineOf),
      })),
      notes: consequencesOf(effects),
      check: checkOf(effects),
      confirm: { key: "button.saveNow" },
    });
    if (!confirmed) {
      return;
    }
    await busyWith("columns", { key: "busy.saving" }, async () => {
      const reports = [];
      for (const [index, { table, field, values, seen }] of changes.entries()) {
        const key = keyOf(table, field);
        const column = nameOf(table, field);
        if (state.stopped) {
          reports.push(notTried(column));
          continue;
        }
        try {
          // After a try that nobody knows the end of, the wish may be fulfilled already.
          const start = seen ?? (await readSettings(table, field));
          // The question was put together from what the page knew. If something else came of it by now,
          // such as read access somebody has switched on, nobody has agreed to that.
          const isAsAsked = start.settings === null || differencesOf(withValues(start.settings, values), effects[index].after).length === 0;
          /** @type {Saved} */
          const saved = isFulfilled(start, values)
            ? { outcome: "saved" }
            : isAsAsked
              ? await saveSettings(table, field, start, (now) => withValues(now, values))
              : { outcome: "conflict", was: known[index], now: start };
          reports.push(reportOf(column, values.has("enabled") ? (values.get("enabled") ? "saved.on" : "saved.off") : "saved.changed", saved));
          if (saved.outcome === "uncertain") {
            state.changes.set(key, { table, field, values, seen: null });
          } else if (saved.outcome !== "conflict") {
            state.changes.delete(key);
          }
        } catch (error) {
          reports.push({ good: false, lines: [/** @type {Message} */ ({ key: "saved.failed", values: { column, reason: reasonOf(error) } })] });
        }
      }
      tellReports("columns", reports);
    });
    await recheck();
  }

  /** @param {ColumnState} column @param {Map<string, unknown>} values */
  function isFulfilled(column, values) {
    const settings = settingsOf(column);
    return settings !== null && [...values].every(([path, value]) => isSame(valueAt(settings, path), value));
  }

  /** @param {Area} area @param {{good: boolean, lines: Message[]}[]} reports */
  function tellReports(area, reports) {
    const good = reports.every((report) => report.good);
    tell(area, { kind: good ? "good" : "warning", text: { key: good ? "saved.all" : "saved.some" }, lines: reports.flatMap(({ lines }) => lines) });
  }

  /** The two lines of the overview that hang on the columns. */
  async function recheck() {
    await check("cleanup", checkCleanup);
    await check("forms", checkForms);
  }

  /** Asks the plug-in for one column, where the list is not visible. @param {string} table @param {string} field */
  function askForColumn(table, field) {
    return busyWith("columns", { key: "busy.reading" }, async () => {
      await readSettings(table, field);
    }).then(recheck);
  }

  // -- Taking settings to another environment -----------------------------------------------------

  /** The columns a file can carry: every one that has settings, as far as the page may see them. */
  function columnsForFile() {
    return [...state.columns.values()].filter(({ version, settings }) => version > 0 && settings !== null);
  }

  function downloadSettings() {
    return busyWith("columns", { key: "busy.reading" }, async () => {
      // A file with an old state would carry it to the next environment, so everything is read again.
      const expected = state.columnsComplete;
      if (expected || state.columnsProblem) {
        await loadColumns();
        if (state.columnsProblem || (expected && !state.columnsComplete)) {
          throw new KnownProblem({ key: "download.notRead", values: { reason: state.columnsProblem ?? { key: "reason.noRight" } } });
        }
      }
      if (!state.columnsComplete) {
        for (const { table, field } of columnsForFile()) {
          await readSettings(table, field);
        }
      }
      const columns = columnsForFile().map(({ table, field, settings }) => ({ table, field, settings: /** @type {Record<string, unknown>} */ (settings) }));
      if (!state.solutionVersion || columns.length === 0) {
        throw new KnownProblem({ key: state.solutionVersion ? "download.nothing" : "download.noVersion" });
      }
      const address = URL.createObjectURL(new Blob([writeSettingsFile(state.solutionVersion, columns)], { type: "application/json" }));
      const link = el("a", { href: address, download: `${FILE_FORMAT}.json` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(address), 10000);
      tell("columns", {
        kind: "good",
        text: { key: "download.done", values: { count: columns.length } },
        lines: columns.map(({ table, field }) => ({ key: "line.column", values: { column: nameOf(table, field) } })),
      });
    });
  }

  /** Reads the file and shows what it would change. Nothing is saved here. @param {File} file */
  function openSettingsFile(file) {
    return busyWith("columns", { key: "busy.comparing" }, async () => {
      if (file.size > FILE_MAX_BYTES) {
        throw new KnownProblem({ key: "file.tooLarge" });
      }
      const read = readSettingsFile(await file.text());
      if (read.problem !== null) {
        throw new KnownProblem({ key: read.problem });
      }
      /** @type {ImportRow[]} */
      const rows = [];
      for (const { table, field, settings } of read.columns) {
        const row = { table, field, settings, now: null, problem: null, unknown: unknownPaths(settings), asksSender: false, picked: null, differences: [], chosen: false };
        rows.push(await compareWithHere(row));
      }
      state.importing = { solutionVersion: read.solutionVersion, rows };
      state.imports += 1;
    });
  }

  /** The settings of a row as they are saved: those of the file, with the sender that was chosen. @param {ImportRow} row */
  function settingsToTake({ settings, picked }) {
    return picked === null ? settings : withValues(settings, new Map([[SENDER, picked]]));
  }

  /** Whether the queues can be chosen from. Where they cannot be read, an id is typed. */
  function canChooseSender() {
    return state.senders.problem === null;
  }

  /** @param {ImportRow} row @param {string} sender */
  function pickSender(row, sender) {
    row.picked = sender;
    row.differences = differencesOf(row.now?.settings ?? {}, settingsToTake(row));
    row.chosen = canBeTaken(row) && row.unknown.length === 0;
    draw();
  }

  /** @param {ImportRow} row @returns {Promise<ImportRow>} */
  async function compareWithHere(row) {
    const { table, field, settings } = row;
    try {
      const { value: info, problem } = await loadTable(table);
      const column = info?.columns.find(({ logical }) => logical === field);
      if (problem || !column) {
        return { ...row, problem: problem ?? { key: info ? "import.noColumn" : "import.noTable" } };
      }
      if (column.reason && settings.enabled === true) {
        return { ...row, problem: { key: "unsuitable", values: { reason: { key: column.reason } } } };
      }
      const now = await readSettings(table, field);
      if (!now.settings) {
        return { ...row, problem: { key: "code.ADMIN_REQUIRED" } };
      }
      const differences = differencesOf(now.settings, settings);
      const isNews = differences.length > 0 || now.version === 0;
      const inFile = String(valueAt(settings, SENDER));
      const asksSender = isNews && (differences.some(({ path }) => path === SENDER) || (mails(settings) && inFile === ""));
      if (!asksSender) {
        return { ...row, now, differences, chosen: isNews && row.unknown.length === 0 };
      }
      await loadSenders();
      const isHere = state.senders.value?.some(({ id }) => id === inFile);
      return { ...row, now, differences, asksSender, picked: isHere || !canChooseSender() ? inFile : null, chosen: Boolean(isHere) && row.unknown.length === 0 };
    } catch (error) {
      return { ...row, problem: reasonOf(error) };
    }
  }

  /** @param {ImportRow} row */
  function canBeTaken(row) {
    const { now, problem, differences, asksSender, picked } = row;
    const settings = settingsToTake(row);
    const senderIsFine = !asksSender || (picked !== null && problemOf(SENDER, picked, settings) === null);
    return problem === null && now !== null && senderIsFine && (differences.length > 0 || now.version === 0);
  }

  async function takeSettingsOver() {
    const rows = (state.importing?.rows ?? []).filter((row) => row.chosen && canBeTaken(row));
    const effects = rows.map((row) => ({ table: row.table, before: (row.now && settingsOf(row.now)) ?? {}, after: settingsToTake(row), isNew: row.now?.version === 0 }));
    await lookBeforeSaving(effects);
    const confirmed = await ask({
      title: { key: "import.save.title" },
      lines: rows.map(({ table, field, settings }) => ({ key: settings.enabled === true ? "import.save.on" : "import.save.off", values: { column: nameOf(table, field) } })),
      notes: [{ key: "import.save.note" }, ...consequencesOf(effects)],
      check: checkOf(effects),
      confirm: { key: "button.takeOverNow" },
    });
    if (!confirmed) {
      return;
    }
    await busyWith("columns", { key: "busy.saving" }, async () => {
      const reports = [];
      for (const row of rows) {
        const { table, field, now, unknown } = row;
        const settings = settingsToTake(row);
        const column = nameOf(table, field);
        if (state.stopped) {
          reports.push(notTried(column));
          continue;
        }
        try {
          reports.push(reportOf(column, settings.enabled === true ? "saved.on" : "saved.off", await saveSettings(table, field, now, () => settings)));
          state.changes.delete(keyOf(table, field));
        } catch (error) {
          /** @type {Message} */
          const reason =
            error instanceof CallError && error.code === "SETTINGS_INVALID" && unknown.length > 0
              ? { key: "import.unknownRefused", values: { names: unknown.join(", "), version: state.solutionVersion } }
              : reasonOf(error);
          reports.push({ good: false, lines: [/** @type {Message} */ ({ key: "saved.failed", values: { column, reason } })] });
        }
      }
      state.importing = null;
      tellReports("columns", reports);
    });
    await recheck();
  }

  // -- Forms --------------------------------------------------------------------------------------

  /** @param {string} id @param {boolean} published */
  async function readForm(id, published) {
    const path = published ? "systemforms" : "systemforms/Microsoft.Dynamics.CRM.RetrieveUnpublishedMultiple()";
    const [row] = await list(path, { $select: FORM_SELECT, $filter: `formid eq ${id}` });
    if (!row) {
      throw new KnownProblem({ key: "forms.gone" });
    }
    return row;
  }

  /** @param {string} text */
  function isXml(text) {
    return new DOMParser().parseFromString(text, "application/xml").getElementsByTagName("parsererror").length === 0;
  }

  /**
   * Puts the two values right on one form and publishes its table.
   * @param {string} table
   * @param {FormInfo} form
   */
  async function repairForm(table, form) {
    const info = /** @type {TableInfo} */ (state.tableInfo.get(table)?.value);
    const plan = await busyWith("forms", { key: "busy.reading" }, async () => {
      // What the designer has saved and nobody has published yet is part of the form too.
      const draft = await readForm(form.id, false);
      const before = String(draft.formxml ?? "");
      const after = repairXml(before, info.primaryId, table);
      const places = placesOf(before, info.primaryId, table);
      if (places && form.places?.some(({ column }) => !places.some((place) => place.column === column))) {
        throw new KnownProblem({ key: "forms.removedInDraft" });
      }
      if (after === null || !places || !isXml(after) || !placesOf(after, info.primaryId, table)?.every(({ right }) => right)) {
        throw new KnownProblem({ key: "forms.byHand" });
      }
      return { before, after, places };
    });
    if (!plan) {
      return;
    }
    const { before, after, places } = plan;
    const wrong = places.filter(({ right }) => !right);
    const confirmed = await ask({
      title: { key: "forms.repair.title", values: { form: form.name } },
      lines:
        before === after
          ? [{ key: "forms.repair.onlyPublish" }]
          : [
              { key: "forms.repair.recordId", values: { value: info.primaryId } },
              { key: "forms.repair.recordTable", values: { value: table } },
              places.length > 1 ? { key: "forms.repair.places", values: { wrong: wrong.length, all: places.length } } : { key: "forms.repair.nothingElse" },
            ],
      notes: [
        ...(before !== form.xml ? [/** @type {Message} */ ({ key: "forms.repair.openChanges" })] : []),
        { key: "forms.repair.publishes", values: { table: info.label } },
        { key: "forms.repair.designer" },
        ...(form.layer === "unknown" ? [/** @type {Message} */ ({ key: "forms.repair.unmanaged" })] : []),
      ],
      confirm: { key: "button.repairNow" },
    });
    if (!confirmed) {
      return;
    }
    await busyWith("forms", { key: "busy.publishing" }, async () => {
      // Asked right before writing: between the question and the answer somebody may have saved the form.
      if (String((await readForm(form.id, false)).formxml ?? "") !== before) {
        throw new KnownProblem({ key: "forms.changedMeanwhile" });
      }
      if (before !== after) {
        try {
          // `If-Match: *` keeps a form that was deleted meanwhile from being created again.
          await call("PATCH", `systemforms(${form.id})`, { body: { formxml: after }, headers: { "If-Match": "*" }, seconds: PUBLISH_TIMEOUT_SECONDS });
        } catch (error) {
          if (!(error instanceof CallError) || !error.open) {
            throw error;
          }
          const saved = await certain(() => readForm(form.id, false));
          if (isWrong(formOf(saved, info))) {
            throw error;
          }
        }
      }
      /** @type {Message | null} */
      let problem = null;
      try {
        await call("POST", "PublishXml", {
          body: { ParameterXml: `<importexportxml><entities><entity>${table}</entity></entities></importexportxml>` },
          seconds: PUBLISH_TIMEOUT_SECONDS,
        });
      } catch (error) {
        problem = reasonOf(error);
      }
      // What counts is what is published now, whatever the calls said.
      const published = formOf(await certain(() => readForm(form.id, true)), info);
      await loadForms(table, true);
      if (published.places?.length && !isWrong(published)) {
        tell("forms", { kind: "good", text: { key: "forms.repaired", values: { form: form.name } } });
      } else {
        tell("forms", { kind: "bad", text: problem ? { key: "forms.notPublished", values: { reason: problem } } : { key: "forms.stillWrong", values: { form: form.name } } });
      }
    });
    await check("forms", checkForms);
  }

  // -- Access -------------------------------------------------------------------------------------

  /** @param {TeamInfo} team @param {keyof typeof CONTRACT.roles} role @param {boolean} give */
  async function changeRole(team, role, give) {
    const copies = state.access.value?.copies ?? new Map();
    // A team gets the copy of its own business unit. It may hold others, and all of them are taken away.
    const own = copies.get(`${role}|${team.unit}`);
    const every = [...copies].flatMap(([key, id]) => (key.startsWith(`${role}|`) ? [id] : []));
    const values = { role: CONTRACT.roles[role].name, team: team.name };
    const taken = give ? [] : (team.roles.get(role) ?? []);
    const confirmed = await ask({
      title: { key: give ? "access.give.title" : "access.take.title" },
      lines: [
        { key: give ? "access.give" : "access.take", values },
        team.members === null || team.members < 0 ? { key: "access.members.unknown" } : { key: "access.members.count", values: { count: membersOf(team.members) } },
      ],
      notes: [
        ...(team.isDefault ? [/** @type {Message} */ ({ key: "access.defaultTeam", values: { unit: team.unitName } })] : []),
        ...(give && role === "user" ? [] : [/** @type {Message} */ ({ key: give ? "access.give.adminNote" : "access.take.note" })]),
        ...(taken.length > 1 ? [/** @type {Message} */ ({ key: "access.take.copies", values: { count: taken.length } })] : []),
        ...(taken.some((id) => id !== own) ? [/** @type {Message} */ ({ key: "access.take.foreign", values: { unit: team.unitName } })] : []),
      ],
      check: give && role === "admin" ? { key: "access.give.adminCheck" } : undefined,
      confirm: { key: give ? "button.giveNow" : "button.takeNow" },
    });
    if (!confirmed || (give && !own)) {
      draw();
      return;
    }
    await busyWith("access", { key: "busy.saving" }, async () => {
      const path = `teams(${team.id})/teamroles_association`;
      const held = async () => (await list(path, { $select: "roleid" })).map(({ roleid }) => roleid).filter((id) => every.includes(id));
      /** @type {Message | null} */
      let problem = null;
      const before = give ? [] : await held();
      try {
        if (give) {
          await call("POST", `${path}/$ref`, { body: { "@odata.id": new URL(`${API}roles(${own})`, location.origin).href } });
        }
        for (const id of before) {
          await call("DELETE", `${path}(${id})/$ref`);
        }
      } catch (error) {
        problem = reasonOf(error);
      }
      // What the team has now, whatever the call said.
      const after = await certain(held);
      const gone = before.filter((id) => !after.includes(id)).length;
      if (after.length > 0) {
        team.roles.set(role, after);
      } else {
        team.roles.delete(role);
      }
      if ((after.length > 0) === give) {
        tell("access", { kind: "good", text: { key: give ? "access.given" : "access.taken", values } });
      } else if (gone > 0) {
        tell("access", { kind: "warning", text: { key: "access.takenPartly", values: { ...values, gone, count: before.length, reason: problem ?? "" } } });
      } else {
        tell("access", { kind: "bad", text: { key: "access.failed", values: { ...values, reason: problem ?? { key: "reason.noEffect" } } } });
      }
    });
  }

  // -- Before the solution is removed -------------------------------------------------------------

  /** The forms the control has to be taken from before the solution can be deleted. */
  function findFormsWithControl() {
    return fill(
      state.carriers,
      async () => {
        /** @param {any[]} rows */
        const named = (rows) => rows.map((row) => ({ name: String(row.name ?? ""), table: String(row.objecttypecode ?? "") }));
        try {
          return { forms: named(await list("systemforms", { $select: "formid,name,objecttypecode", $filter: `contains(formxml,${quoted(CONTROL)})`, $orderby: "objecttypecode asc" })), everywhere: true };
        } catch {
          // Not every environment searches in the XML of a form. Then the tables are asked that have settings.
          const tables = [...new Set([...state.columns.values()].map(({ table }) => table))];
          const slots = await forEach(tables, (table) => loadForms(table, true));
          return { forms: slots.flatMap(({ value }, index) => (value ?? []).map(({ name }) => ({ name, table: tables[index] }))), everywhere: false };
        }
      },
      true,
    );
  }

  /** How many mentions match. They belong to SYSTEM, so none at all is an answer only for somebody who would see them. @param {string[]} columns @param {number} status @returns {Promise<Count>} */
  async function countMentions(columns, status) {
    // The plug-in works on the rows of SYSTEM only. A planted one would stay open for good.
    const genuine = state.system ? ` and _ownerid_value eq ${state.system} and _createdby_value eq ${state.system}` : "";
    const filter = `ayonto_kind eq ${CONTRACT.rowKinds.mention}${genuine} and (${columns.map((column) => `${column} eq ${status}`).join(" or ")})`;
    try {
      // The number is of all of them, and one row is enough to get it.
      const answer = await call("GET", query(CONTRACT.entitySet, { $select: "ayonto_textid", $filter: filter, $count: "true" }), { headers: { Prefer: "odata.maxpagesize=1" } });
      const count = answer?.["@odata.count"];
      if (!Number.isInteger(count) || count < 0) {
        throw new CallError("");
      }
      return { count, problem: count === 0 && state.rights.list !== "yes" ? { key: "uninstall.unseen" } : null };
    } catch (error) {
      return { count: 0, problem: { key: "uninstall.notReadable", values: { reason: reasonOf(error) } } };
    }
  }

  /** Whether the step runs that delivers mentions and confirms e-mails. @returns {Promise<boolean | null>} */
  async function isDelivering() {
    try {
      const steps = await list("sdkmessageprocessingsteps", { $select: "statecode", $filter: `name eq ${quoted(STEP_PREFIX + DELIVERY_STEP)}` });
      return steps.length === 0 ? null : steps.some(({ statecode }) => statecode === 0);
    } catch {
      return null;
    }
  }

  /** What the environment says right now. Whatever cannot be read says so for itself. @returns {Promise<Stand>} */
  async function readStand() {
    const { columns, pending, sending, granted } = CONTRACT.mentionStatus;
    const [delivers] = await Promise.all([isDelivering(), loadColumns()]);
    // In this order. A delivery that finishes in between turns into a share or an e-mail, and counted the
    // other way round it would be missing in both.
    const deliveries = await countMentions(columns, pending);
    const [shares, mails] = await Promise.all([countMentions(["ayonto_sharestatus"], granted), countMentions(["ayonto_emailstatus"], sending)]);
    const known = [...state.columns.values()];
    let [nextRun, isDue] = [/** @type {Date | null} */ (null), false];
    if (known.length > 0 && [deliveries, mails].some(({ count, problem }) => count > 0 || problem) && !state.stopped) {
      try {
        const { due, lastRunOn } = (await readSettings(known[0].table, known[0].field)).cleanup;
        const last = typeof lastRunOn === "string" ? Date.parse(lastRunOn) : NaN;
        const next = new Date(last + CONTRACT.cleanupIntervalMinutes * 60000);
        // The plug-in names a run as due that is open or a day old. Then the next call works at once.
        nextRun = due === false && next.getTime() > Date.now() ? next : null;
        isDue = due === true;
      } catch {
        // Then the page does not name a time, and the plug-in says by itself whether a run begins.
      }
    }
    return { mentioning: known.filter(({ settings }) => settings && mentions(settings)), complete: state.columnsComplete, deliveries, shares, mails, delivers, nextRun, due: isDue };
  }

  /** The four steps the page can do something about, each with how far it is. @param {Stand} stand @returns {Step[]} */
  function stepsOf({ mentioning, complete, deliveries, shares, mails, delivers, nextRun }) {
    /** @param {StepName} name @param {Count} found @param {Message[]} [more] @returns {Step} */
    const counted = (name, { count, problem }, more = []) => ({
      name,
      light: problem ? "unknown" : count > 0 ? "warning" : "good",
      texts: problem
        ? [problem]
        : count > 0
          ? [{ key: /** @type {TextKey} */ (`uninstall.${name}.open`), values: { count: count < COUNT_LIMIT ? count : `${COUNT_LIMIT}+`, hours: name === "mails" ? longestHours() : CONTRACT.pendingDeliveryHours } }, ...more]
          : [{ key: /** @type {TextKey} */ (`uninstall.${name}.done`) }],
    });
    /** @type {Message[]} */
    const cleaning = [...(delivers === false ? [/** @type {Message} */ ({ key: "uninstall.delivery.off" })] : []), ...(nextRun ? [/** @type {Message} */ ({ key: "uninstall.cleanup.next", values: { time: { at: nextRun } } })] : [])];
    return [
      mentioning.length > 0
        ? { name: "mentions", light: "warning", texts: mentioning.map(({ table, field }) => ({ key: "uninstall.mentions.open", values: { column: nameOf(table, field) } })) }
        : { name: "mentions", light: complete ? "good" : "unknown", texts: [{ key: complete ? "uninstall.mentions.done" : "uninstall.mentions.unknown" }] },
      counted("deliveries", deliveries, cleaning),
      counted("shares", shares),
      counted("mails", mails, cleaning),
    ];
  }

  /** How long the last e-mail can take: the next clean-up after the time an e-mail has. */
  function longestHours() {
    return CONTRACT.emailConfirmationHours + CONTRACT.cleanupIntervalMinutes / 60;
  }

  /** @param {StepName} name @returns {Message} */
  function titleOf(name) {
    return { key: /** @type {const} */ (`uninstall.${name}`) };
  }

  /** Why a step cannot begin: it is done, or one before it is open for certain. @param {Step[]} steps @param {StepName} name @returns {Message | null} */
  function obstacleTo(steps, name) {
    const index = steps.findIndex((step) => step.name === name);
    const open = steps.slice(0, index).find(({ light }) => light === "warning");
    return open ? { key: "uninstall.locked", values: { step: titleOf(open.name) } } : steps[index].light === "good" ? { key: "uninstall.already", values: { step: titleOf(name) } } : null;
  }

  /** The steps before this one nobody could check. They lock nothing, but they are named. @param {Step[]} steps @param {StepName} name @returns {Message[]} */
  function doubtsBefore(steps, name) {
    return steps
      .slice(0, steps.findIndex((step) => step.name === name))
      .filter(({ light }) => light === "unknown")
      .map((step) => ({ key: "uninstall.unsure", values: { step: titleOf(step.name) } }));
  }

  function loadStand() {
    return busyWith("help", { key: "busy.reading" }, async () => {
      // The list of forms belongs to the state, too, once somebody has asked for it.
      const [stand] = await Promise.all([readStand(), state.carriers.value && findFormsWithControl()]);
      state.stand = stand;
    });
  }

  /** What each step asks before it begins, and what it does then. */
  const STEPS = {
    mentions: {
      /** @param {Stand} stand */
      question: ({ mentioning }) => ({
        title: /** @type {Message} */ ({ key: "uninstall.mentions.title" }),
        lines: mentioning.map(({ table, field }) => ({ text: { key: /** @type {const} */ ("columns.save.change"), values: { column: nameOf(table, field) } }, lines: [lineOf({ path: "mentions.enabled", before: true, after: false })] })),
        notes: [/** @type {Message} */ ({ key: "uninstall.mentions.note" })],
        confirm: /** @type {Message} */ ({ key: "button.mentionsOffNow" }),
      }),
      work: switchMentionsOff,
    },
    deliveries: { question: () => askToCleanUp({ key: "uninstall.cleanup.early", values: { hours: CONTRACT.pendingDeliveryHours, minutes: CONTRACT.cleanupIntervalMinutes } }), work: cleanUp },
    shares: {
      question: () => ({
        title: /** @type {Message} */ ({ key: "uninstall.shares.title" }),
        lines: [/** @type {Message} */ ({ key: "uninstall.shares.line" }), /** @type {Message} */ ({ key: "uninstall.shares.kept" })],
        notes: [/** @type {Message} */ ({ key: "uninstall.shares.note" })],
        confirm: /** @type {Message} */ ({ key: "button.revokeNow" }),
      }),
      work: revokeShares,
    },
    mails: { question: () => askToCleanUp(), work: cleanUp },
  };

  /** @param {...Message} notes */
  function askToCleanUp(...notes) {
    return {
      title: /** @type {Message} */ ({ key: "uninstall.cleanup.title" }),
      lines: [/** @type {Message} */ ({ key: "uninstall.cleanup.line" }), /** @type {Message} */ ({ key: "uninstall.cleanup.versions", values: { days: CONTRACT.staleVersionDays } }), /** @type {Message} */ ({ key: "uninstall.cleanup.time", values: { seconds: CONTRACT.cleanupCallGapSeconds } })],
      notes,
      confirm: /** @type {Message} */ ({ key: "button.cleanUpNow" }),
    };
  }

  /**
   * Reads the state once more, asks, works, and reads what has become of it. The state on the page may
   * be hours old, and a step that was done then may be open again.
   * @param {StepName} name
   */
  async function doStep(name) {
    const stand = await busyWith("help", { key: "busy.reading" }, async () => {
      const found = await readStand();
      state.stand = found;
      const obstacle = obstacleTo(stepsOf(found), name);
      if (obstacle || (name === "mentions" && found.mentioning.length === 0)) {
        tell("help", { kind: "info", text: obstacle ?? { key: "uninstall.mentions.unknown" } });
        return null;
      }
      return found;
    });
    if (!stand) {
      return;
    }
    const { question, work } = STEPS[name];
    const { notes, ...rest } = question(stand);
    if (!(await ask({ ...rest, notes: [...notes, ...doubtsBefore(stepsOf(stand), name)] }))) {
      return;
    }
    /** @type {Run} */
    const run = { name, stopped: false, wake: () => undefined, said: null };
    await busyWith("help", { key: "busy.working" }, async () => {
      state.run = run;
      draw();
      /** @type {{broken?: boolean, lines: Message[]}} */
      let end;
      try {
        end = { lines: await work(run, stand) };
      } catch (error) {
        end = { broken: true, lines: [{ key: "uninstall.brokenOff", values: { reason: reasonOf(error) } }, ...(run.said ? [run.said] : [])] };
        if (name === "shares" && error instanceof CallError) {
          end.lines.push(...(error.doubt ? [/** @type {Message} */ ({ key: "uninstall.shares.doubt" })] : []), ...(error.code === "INTERNAL" ? [/** @type {Message} */ ({ key: "uninstall.shares.internal" })] : []));
        }
      }
      state.run = null;
      state.stand = await readStand();
      const left = /** @type {Step} */ (stepsOf(state.stand).find((step) => step.name === name));
      const [text, ...lines] = end.lines;
      if (text.key === "uninstall.cleanup.skipped" && state.stand.due) {
        // A run could go on, so what stopped this call is another one a moment ago.
        lines.push({ key: "uninstall.cleanup.other" });
      }
      tell("help", { kind: end.broken ? "bad" : left.light === "good" ? "good" : left.light === "unknown" ? "info" : "warning", text, lines: [...lines, ...(left.light === "good" ? [] : left.texts)] });
    });
    await recheck();
  }

  /** Lets the call that is under way finish, and begins no other. */
  function stopRun() {
    if (state.run) {
      state.run.stopped = true;
      state.run.wake();
      draw();
    }
  }

  /** Says how far it is. @param {Run} run @param {Message} said */
  function progress(run, said) {
    run.said = said;
    announce(said, true);
    draw();
  }

  /** Waits between two calls, or until somebody stops. @param {Run} run @param {number} seconds @returns {Promise<void>} */
  function pause(run, seconds) {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, seconds * 1000);
      run.wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  /** One column after the other, each as if somebody had changed this one setting. @param {Run} run @param {Stand} stand @returns {Promise<Message[]>} */
  async function switchMentionsOff(run, { mentioning }) {
    const reports = [];
    for (const column of mentioning) {
      const name = nameOf(column.table, column.field);
      if (run.stopped || state.stopped) {
        reports.push(notTried(name));
        continue;
      }
      try {
        reports.push(reportOf(name, "uninstall.mentions.off", await saveSettings(column.table, column.field, column, (now) => withValues(now, new Map([["mentions.enabled", false]])))));
      } catch (error) {
        const unsuitable = error instanceof CallError && error.code === "COLUMN_NOT_SUPPORTED";
        reports.push({ good: false, lines: [/** @type {Message} */ (unsuitable ? { key: "uninstall.mentions.unsuitable", values: { column: name } } : { key: "saved.failed", values: { column: name, reason: reasonOf(error) } })] });
      }
    }
    const done = reports.every(({ good }) => good);
    return [{ key: done ? "uninstall.mentions.finished" : run.stopped ? "uninstall.stopped" : "uninstall.mentions.partly" }, ...reports.flatMap(({ lines }) => lines)];
  }

  /** @param {Run} run @returns {Promise<Message[]>} */
  async function revokeShares(run) {
    const sum = { revoked: 0, kept: 0 };
    for (let calls = 1; ; calls += 1) {
      const { state: reached, revoked, kept } = await request("shares.revoke");
      if (!["running", "done"].includes(reached) || ![revoked, kept].every((number) => Number.isInteger(number) && number >= 0)) {
        throw incomplete();
      }
      sum.revoked += revoked;
      sum.kept += kept;
      /** @type {Message} */
      const said = { key: "uninstall.shares.sum", values: { ...sum } };
      progress(run, said);
      if (reached === "done") {
        return [{ key: "uninstall.shares.finished" }, said];
      }
      if (revoked + kept === 0) {
        return [{ key: "uninstall.shares.stuck" }, said];
      }
      if (run.stopped || calls === MOST_CALLS["shares.revoke"]) {
        return [run.stopped ? { key: "uninstall.stopped" } : { key: "uninstall.tooMany", values: { calls } }, said];
      }
    }
  }

  /** @param {Run} run @returns {Promise<Message[]>} */
  async function cleanUp(run) {
    let skipped = false;
    for (let calls = 1; ; calls += 1) {
      const { state: reached } = await request("cleanup.run");
      if (!["running", "finished", "skipped"].includes(reached)) {
        throw incomplete();
      }
      /** @type {Message} */
      const said = { key: "uninstall.cleanup.calls", values: { calls } };
      progress(run, said);
      // Somebody else called within the last seconds. The run this page began may still be open, so it
      // asks once more. A second refusal in a row means that the run is through.
      const isOver = reached === "finished" || (reached === "skipped" && (calls === 1 || skipped));
      skipped = reached === "skipped";
      if (isOver) {
        return [{ key: reached === "finished" ? "uninstall.cleanup.finished" : calls === 1 ? "uninstall.cleanup.skipped" : "uninstall.cleanup.elsewhere" }];
      }
      if (!run.stopped && calls < MOST_CALLS["cleanup.run"]) {
        await pause(run, CONTRACT.cleanupCallGapSeconds);
      }
      if (run.stopped || calls === MOST_CALLS["cleanup.run"]) {
        return [run.stopped ? { key: "uninstall.stopped" } : { key: "uninstall.tooMany", values: { calls } }, said];
      }
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Showing it
  // ---------------------------------------------------------------------------------------------

  /** @param {TextKey} key @returns {string} */
  function textOf(key) {
    return (state.language === "de" ? GERMAN : ENGLISH)[key];
  }

  /** @param {Message} message @returns {string} */
  function say({ key, values = {} }) {
    return textOf(key).replace(/\{(\w+)\}/g, (_all, name) => {
      const value = values[name];
      if (value instanceof Date) {
        return agoOf(value);
      }
      return typeof value !== "object" ? String(value) : "at" in value ? timeOf(value.at) : say(value);
    });
  }

  /** „am 25. Dez., 00:10“ @param {Date} date */
  function timeOf(date) {
    const day = date.toDateString() === new Date().toDateString() ? {} : /** @type {const} */ ({ day: "numeric", month: "short" });
    const words = new Intl.DateTimeFormat(state.language, { ...day, hour: "2-digit", minute: "2-digit" }).format(date);
    return state.language === "de" ? `${"day" in day ? "am" : "um"} ${words}` : `${"day" in day ? "on" : "at"} ${words}`;
  }

  /** „vor 9 Tagen“ @param {Date} date */
  function agoOf(date) {
    const minutes = Math.round((date.getTime() - Date.now()) / 60000);
    const words = new Intl.RelativeTimeFormat(state.language, { numeric: "auto" });
    return Math.abs(minutes) < 60 ? words.format(minutes, "minute") : Math.abs(minutes) < 1440 ? words.format(Math.round(minutes / 60), "hour") : words.format(Math.round(minutes / 1440), "day");
  }

  /**
   * One element. Texts become text nodes, so nothing an environment calls something can become markup.
   * @template {keyof HTMLElementTagNameMap} Tag
   * @param {Tag} tag
   * @param {Record<string, unknown>} [attributes] `on…` takes a function; `true` sets an attribute without a value, `false` and `null` leave it out
   * @param {...(Node | string | Message | null | undefined | false)} children
   * @returns {HTMLElementTagNameMap[Tag]}
   */
  function el(tag, attributes = {}, ...children) {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) {
      if (typeof value === "function") {
        element.addEventListener(name.slice(2), /** @type {EventListener} */ (value));
      } else if (value !== false && value !== null && value !== undefined) {
        element.setAttribute(name, value === true ? "" : String(value));
      }
    }
    for (const child of children) {
      if (child) {
        element.append(child instanceof Node || typeof child === "string" ? child : say(child));
      }
    }
    return element;
  }

  /** @param {string} id */
  function byId(id) {
    return /** @type {HTMLElement} */ (document.getElementById(id));
  }

  let statusTimer = 0;

  /**
   * What a screen reader says when something happens. It is seen for a moment too; whatever matters
   * for longer stands in a notice.
   * @param {Message | null} message @param {boolean} [stays] until the next one
   */
  function announce(message, stays = false) {
    clearTimeout(statusTimer);
    byId("status").textContent = message ? say(message) : "";
    if (message && !stays) {
      statusTimer = setTimeout(() => announce(null), 8000);
    }
  }

  /** @type {Map<string, {signature: string, node: HTMLElement}>} */
  const kept = new Map();

  /**
   * Builds a part only when something it shows has changed. A search field that is being typed into is
   * not replaced under the person's hands that way.
   * @param {string} name @param {unknown[]} parts @param {() => HTMLElement} build
   */
  function keep(name, parts, build) {
    const signature = JSON.stringify([state.language, ...parts]);
    const old = kept.get(name);
    if (old && old.signature === signature) {
      return old.node;
    }
    const node = build();
    kept.set(name, { signature, node });
    return node;
  }

  /**
   * Puts the parts into an element. One that is there already is not touched: a field that is moved
   * loses the focus, and with it the letter that is being put together from two keys.
   * @param {HTMLElement} parent @param {(Node | null)[]} parts
   */
  function place(parent, parts) {
    const nodes = parts.filter((part) => part !== null);
    for (const child of [...parent.childNodes]) {
      if (!nodes.includes(child)) {
        child.remove();
      }
    }
    for (const [index, node] of nodes.entries()) {
      if (parent.childNodes[index] !== node) {
        parent.insertBefore(node, parent.childNodes[index] ?? null);
      }
    }
  }

  /** The element that had the focus and could not get it back, say because it is locked right now. */
  let focusWanted = "";

  /** What a draw is asked for while it is under way: taking a field away can make it report a change. */
  let drawing = { now: false, again: false };

  function draw() {
    if (drawing.now) {
      drawing.again = true;
      return;
    }
    drawing = { now: true, again: false };
    try {
      drawPage();
    } finally {
      drawing.now = false;
    }
    if (drawing.again) {
      draw();
    }
  }

  function drawPage() {
    const active = document.activeElement;
    const id = active?.id || (active === document.body ? focusWanted : "");
    const selection = active instanceof HTMLInputElement && active.type === "search" ? [active.selectionStart, active.selectionEnd] : null;

    drawFrame();
    const areas = { overview: drawOverview, columns: drawColumns, forms: drawForms, access: drawAccess, help: drawHelp };
    place(byId(`panel-${state.area}`), areas[state.area]());

    // What was redrawn has lost the focus. Its successor has the same id.
    if (id && document.activeElement?.id !== id) {
      const next = document.getElementById(id);
      next?.focus({ preventScroll: true });
      if (selection && next instanceof HTMLInputElement) {
        next.setSelectionRange(selection[0], selection[1]);
      }
    }
    focusWanted = document.activeElement?.id === id ? "" : id;
  }

  function drawFrame() {
    const { name, type } = state.environment;
    document.documentElement.lang = state.language;
    document.title = textOf("page.title");
    byId("title").textContent = textOf("page.title");
    byId("host").textContent = location.host;
    byId("environment").textContent = name;
    byId("environment-type").textContent = type === "loading" ? "" : textOf(`environment.${type}`);
    byId("header").className = `header is-${type}`;
    showBusy();
    byId("language").setAttribute("aria-label", textOf("page.language"));
    byId("tabs").setAttribute("aria-label", textOf("page.areas"));
    for (const button of /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll("[data-language]"))) {
      button.setAttribute("aria-pressed", String(button.dataset.language === state.language));
    }
    for (const area of AREAS) {
      const tab = byId(`tab-${area}`);
      tab.textContent = textOf(`area.${area}`);
      tab.setAttribute("aria-selected", String(area === state.area));
      tab.tabIndex = area === state.area ? 0 : -1;
      byId(`panel-${area}`).hidden = area !== state.area;
    }
  }

  // -- Pieces -------------------------------------------------------------------------------------

  /**
   * @param {string} id @param {Message | string} label @param {() => void} action
   * @param {{primary?: boolean, small?: boolean, disabled?: boolean, name?: string, after?: Message}} [options] `after`: what the label means, in the button too
   */
  function button(id, label, action, { primary = false, small = false, disabled = false, name, after } = {}) {
    return el(
      "button",
      { type: "button", id, class: `button${primary ? " is-primary" : ""}${small ? " is-small" : ""}`, disabled, "aria-label": name, onclick: action },
      typeof label === "string" ? el("code", {}, label) : label,
      after,
    );
  }

  /** @param {string} id @param {Message} label @param {boolean} on @param {() => void} action */
  function chip(id, label, on, action) {
    return el("button", { type: "button", id, class: "chip", "aria-pressed": String(on), onclick: action }, label);
  }

  /** @param {string} id @param {string} name what it switches, for whoever does not see the row @param {boolean} on @param {boolean} disabled @param {(on: boolean) => void} action */
  function toggle(id, name, on, disabled, action) {
    const input = el("input", { type: "checkbox", role: "switch", id, "aria-label": name, disabled, onchange: () => action(input.checked) });
    input.checked = on;
    return el("span", { class: "switch" }, input, el("span"));
  }

  /** @param {Notice["kind"]} kind @param {...(Node | string | Message | null | false)} children */
  function note(kind, ...children) {
    return el("div", { class: `note is-${kind}` }, ...children);
  }

  /** @param {Area} area */
  function notesOf(area) {
    return state.notices[area].map(({ kind, text, lines = [] }) => {
      const shown = note(kind, el("p", {}, text), lines.length > 0 && el("ul", {}, ...lines.map((line) => el("li", {}, line))));
      shown.id = `notice-${area}`;
      shown.tabIndex = -1;
      return shown;
    });
  }

  /** Why nothing can be changed in an area, or nothing. @param {Right} right @param {TextKey} who @returns {HTMLElement | null} */
  function readOnlyNote(right, who) {
    if (state.stopped) {
      return note("bad", el("p", {}, { key: "lock.note", values: { reason: { key: state.stopped } } }));
    }
    return right === "no" ? note("warning", el("p", {}, el("strong", {}, { key: "readOnly" }), " ", { key: who })) : null;
  }

  /** @param {Right} right */
  function mayWrite(right) {
    const checked = state.checks.steps.light !== "loading" && state.checks.key.light !== "loading";
    return checked && !state.stopped && !state.busy && right !== "no";
  }

  /** @param {(TextKey | null)[]} heads @param {(Node | null)[]} rows @param {TextKey} empty */
  function table(heads, rows, empty) {
    return el(
      "div",
      { class: "table-wrap" },
      el(
        "table",
        {},
        el("thead", {}, el("tr", {}, ...heads.map((head) => (head ? el("th", { scope: "col" }, { key: head }) : el("td"))))),
        el("tbody", {}, ...(rows.length > 0 ? rows : [el("tr", { class: "is-muted" }, el("td", { colspan: heads.length }, { key: empty }))])),
      ),
    );
  }

  /** @param {Light} light @param {...(Node | string | Message)} children */
  function lightOf(light, ...children) {
    return el("span", { class: `light is-${light}` }, el("span", {}, ...children));
  }

  /** The table to work with. Empty: everything that is switched on. @param {"columns" | "forms"} area */
  function tablePicker(area) {
    const tables = state.tables.value ?? [];
    const current = tables.find(({ logical }) => logical === state.table);
    const id = `${area}-table`;
    const input = el("input", {
      type: "search",
      id,
      class: "search",
      list: `${id}-list`,
      autocomplete: "off",
      "aria-label": textOf("table.label"),
      placeholder: textOf(state.tables.status === "loading" ? "table.loading" : "table.placeholder"),
      oninput: () => (input.value === "" ? pickTable("") : typeTable(input.value)),
      // A name typed by hand counts when it is finished: it may be the beginning of another one.
      onchange: () => typeTable(input.value, true),
    });
    input.value = state.tableTyped || (current ? tableShownAs(current) : state.table);
    return el("span", {}, input, el("datalist", { id: `${id}-list` }, ...tables.map((table) => el("option", { value: tableShownAs(table) }))));
  }

  /** @param {{logical: string, label: string}} table */
  function tableShownAs({ logical, label }) {
    return `${label} · ${logical}`;
  }

  /** Takes what was typed for a table, if it names one. The list may arrive later than the text. @param {string} text @param {boolean} [finished] */
  function typeTable(text, finished = false) {
    state.tableTyped = text;
    const typed = text.trim().toLowerCase();
    const found = (state.tables.value ?? []).find(
      (table) => tableShownAs(table).toLowerCase() === typed || (finished && (table.logical === typed || table.label.toLowerCase() === typed)),
    );
    if (found) {
      pickTable(found.logical);
    }
  }

  /** @param {string} table */
  function pickTable(table) {
    state.tableTyped = "";
    if (state.table !== table) {
      state.table = table;
      state.columnSearch = "";
      state.open = null;
      draw();
      loadArea();
    }
  }

  /** @param {Loaded<unknown>} slot */
  function failureOf(slot) {
    return slot.problem ? note("bad", el("p", {}, { key: "load.failed", values: { reason: slot.problem } }), button("retry", { key: "button.again" }, loadArea, { small: true })) : null;
  }

  // -- Overview -----------------------------------------------------------------------------------

  /** One text after the other, each with a space before it. @param {Message | Message[]} texts */
  function sentences(texts) {
    return [texts].flat().flatMap((text) => [" ", text]);
  }

  function drawOverview() {
    const rows = CHECKS.map((name) => {
      const { light, text, todo, link } = state.checks[name];
      const next = todo ? sentences(todo) : ["–"];
      return el(
        "tr",
        { id: `check-${name}`, "data-light": light },
        el("th", { scope: "row", class: "nowrap" }, lightOf(light, { key: `check.${name}` })),
        el("td", {}, el("span", { class: `badge is-${light}`, hidden: light === "good" || light === "neutral" || light === "loading" }, { key: `light.${light}` }), ...sentences(text)),
        el("td", {}, ...(link && todo ? [el("a", { id: `check-${name}-link`, href: `#${link}`, onclick: (/** @type {Event} */ event) => (event.preventDefault(), show(link)) }, ...next)] : next)),
      );
    });
    return [
      ...notesOf("overview"),
      state.stopped ? readOnlyNote("yes", "readOnly") : null,
      table(["head.check", "head.state", "head.todo"], rows, "list.empty"),
      el("div", { class: "bar" }, button("overview-again", { key: "button.checkAgain" }, loadAll, { disabled: state.busy !== null || state.checking })),
      note("info", el("p", {}, { key: "overview.note" })),
    ];
  }

  // -- Columns ------------------------------------------------------------------------------------

  function drawColumns() {
    if (state.importing) {
      return drawImport(state.importing);
    }
    const right = state.rights.settings;
    const search = keep("columns-search", [state.table], () => {
      const input = el("input", {
        type: "search",
        id: "columns-search",
        class: "search",
        "aria-label": textOf("columns.search"),
        placeholder: textOf("columns.search"),
        oninput: () => {
          state.columnSearch = input.value;
          draw();
        },
      });
      input.value = state.columnSearch;
      return input;
    });
    const picker = keep("columns-picker", [state.table, state.tables.status], () => tablePicker("columns"));
    const slot = state.table ? slotOf(state.tableInfo, state.table) : null;
    const changes = [...state.changes.values()].reduce((sum, { values }) => sum + values.size, 0);
    /** @type {TextKey} */
    let empty = "columns.none";
    if (!state.table) {
      empty = state.columnsComplete ? "columns.noneEnabled" : "columns.pickFirst";
    } else if (slot?.status !== "ready") {
      empty = "list.loading";
    }
    return [
      ...notesOf("columns"),
      readOnlyNote(right, "columns.who"),
      keep("columns-bar", [state.table, state.tables.status, state.columnFilter, changes, mayWrite(right)], () =>
        el(
          "div",
          { class: "bar" },
          picker,
          search,
          chip("columns-all", { key: "filter.all" }, state.columnFilter === "all", () => setColumnFilter("all")),
          chip("columns-enabled", { key: "filter.enabled" }, state.columnFilter === "enabled", () => setColumnFilter("enabled")),
          el(
            "div",
            { class: "bar-right" },
            el("span", { id: "changes" }, changes === 1 ? { key: "changes.one" } : { key: "changes.many", values: { count: changes } }),
            button("columns-discard", { key: "button.discard" }, discardChanges, { disabled: changes === 0 || state.busy !== null }),
            button("columns-save", { key: "button.save" }, saveColumns, { primary: true, disabled: changes === 0 || !mayWrite(right) }),
          ),
        ),
      ),
      slot ? failureOf(slot) : null,
      listNote(),
      table(["head.on", "head.column", "setting.markdown.enabled", "setting.mentions.enabled", "head.forms", "head.state"], shownColumns().map(drawColumn), empty),
      drawSettings(),
      el(
        "div",
        { class: "bar" },
        button("settings-download", { key: "button.download" }, downloadSettings, { disabled: columnsForFile().length === 0 || state.busy !== null }),
        button("settings-open", { key: "button.openFile" }, () => byId("settings-file").click(), { disabled: !mayWrite(right) }),
        drawFileInput(),
        el("span", { class: "muted" }, { key: "columns.fileNote" }),
        againButton("columns"),
      ),
    ];
  }

  /** Why not every column that is switched on is shown, or nothing. */
  function listNote() {
    if (!state.columnsAsked || state.columnsComplete) {
      return null;
    }
    return note("warning", el("p", {}, state.columnsProblem ? { key: "columns.listFailed", values: { reason: state.columnsProblem } } : { key: "columns.listHidden" }));
  }

  function drawFileInput() {
    const input = el("input", {
      type: "file",
      id: "settings-file",
      class: "file",
      accept: ".json,application/json",
      tabindex: "-1",
      "aria-label": textOf("button.openFile"),
      onchange: () => {
        const file = input.files?.[0];
        input.value = "";
        if (file) {
          openSettingsFile(file);
        }
      },
    });
    return input;
  }

  /** @param {"all" | "enabled"} filter */
  function setColumnFilter(filter) {
    state.columnFilter = filter;
    draw();
  }

  function discardChanges() {
    state.changes.clear();
    draw();
  }

  /** The columns to show: those of the table that was picked, or every one with settings here. @returns {{table: string, column: ColumnInfo}[]} */
  function shownColumns() {
    const search = state.columnSearch.trim().toLowerCase();
    const known = [...state.columns.values()].filter(({ version }) => version > 0);
    const all = state.table
      ? (state.tableInfo.get(state.table)?.value?.columns ?? []).map((column) => ({ table: state.table, column }))
      : known.map(({ table, field }) => ({ table, column: infoOf(table, field) }));
    return all
      .filter(({ table, column }) => `${column.label} ${column.logical} ${state.table ? "" : table}`.toLowerCase().includes(search))
      .filter(({ table, column }) => state.columnFilter === "all" || stateOfColumn(table, column.logical)?.enabled || state.changes.has(keyOf(table, column.logical)));
  }

  /** What the metadata say about a column, or that they say nothing. @param {string} table @param {string} field @returns {ColumnInfo} */
  function infoOf(table, field) {
    const slot = state.tableInfo.get(table);
    const found = slot?.value?.columns.find(({ logical }) => logical === field);
    return found ?? { logical: field, label: field, reason: slot?.status === "ready" && !slot.problem ? "unsuitable.gone" : null };
  }

  /** @param {{table: string, column: ColumnInfo}} shown */
  function drawColumn({ table, column }) {
    const key = keyOf(table, column.logical);
    const id = `column-${table}-${column.logical}`;
    const now = stateOfColumn(table, column.logical);
    const change = state.changes.get(key);
    const settings = now && settingsOf(now);
    const { after } = effectOf(table, column.logical);
    const on = settings ? valueAt(after, "enabled") === true : (now?.enabled ?? false);
    // Switching off always works. Switching on takes a column the plug-in would accept.
    const possible = now !== null && (now.enabled || change !== undefined || column.reason === null);
    const forms = state.forms.get(table);
    const count = countForms(table, column.logical);
    const isOpen = state.open?.table === table && state.open.field === column.logical;
    const label = [column.label, el("span", { class: "sub" }, `${table} · ${column.logical}`)];
    /** What the column does while it is on. Off, it shows what is stored. @param {"markdown.enabled" | "mentions.enabled"} path */
    const part = (path) =>
      settings && (column.reason === null || now.version > 0)
        ? toggle(
            `${id}-${path.split(".")[0]}`,
            say({ key: "columns.switchSetting", values: { setting: settingName(path), column: nameOf(table, column.logical) } }),
            valueAt(after, path) === true,
            !on || column.reason !== null || !mayWrite(state.rights.settings),
            (value) => wish(table, column.logical, path, value),
          )
        : "–";
    return el(
      "tr",
      { id, class: change ? "is-changed" : column.reason && !now?.enabled ? "is-muted" : null },
      el(
        "td",
        {},
        toggle(`${id}-switch`, say({ key: "columns.switch", values: { column: nameOf(table, column.logical) } }), on, !possible || !mayWrite(state.rights.settings), (enabled) =>
          wish(table, column.logical, "enabled", enabled),
        ),
      ),
      el(
        "th",
        { scope: "row" },
        ...(settings && (column.reason === null || now.version > 0)
          ? [
              el(
                "button",
                {
                  type: "button",
                  id: `${id}-open`,
                  class: "opener",
                  "aria-expanded": String(isOpen),
                  "aria-controls": isOpen ? "settings" : null,
                  "aria-label": say({ key: "settings.title", values: { column: nameOf(table, column.logical) } }),
                  onclick: () => (isOpen ? closeSettings() : openSettings(table, column.logical)),
                },
                ...label,
              ),
            ]
          : label),
      ),
      el("td", {}, part("markdown.enabled")),
      el("td", {}, part("mentions.enabled")),
      el(
        "td",
        {},
        forms?.status !== "ready"
          ? "–"
          : forms.problem
            ? { key: "check.unknown.short" }
            : count.wrong > 0
              ? { key: "columns.formsWrong", values: count }
              : count.all > 0
                ? { key: count.all === 1 ? "columns.formOne" : "columns.forms", values: count }
                : now?.enabled
                  ? { key: "columns.noForm" }
                  : "–",
      ),
      el("td", {}, ...drawColumnState(table, column, now, change)),
    );
  }

  /**
   * @param {string} table @param {ColumnInfo} column @param {ColumnState | null} now @param {Change | undefined} change
   * @returns {Node[]}
   */
  function drawColumnState(table, column, now, change) {
    /** @param {string} kind @param {Message} text */
    const badge = (kind, text) => el("span", { class: `badge is-${kind}` }, text);
    if (change) {
      const others = change.values.size - (change.values.has("enabled") ? 1 : 0);
      return [
        ...(change.values.has("enabled") ? [badge("warning", { key: change.values.get("enabled") ? "column.willBeOn" : "column.willBeOff" }), document.createTextNode(" ")] : []),
        ...(others > 0 ? [badge("warning", others === 1 ? { key: "changes.one" } : { key: "changes.many", values: { count: others } })] : []),
      ];
    }
    if (column.reason) {
      const text = el("span", {}, { key: "unsuitable", values: { reason: { key: column.reason } } });
      return now?.enabled ? [badge("warning", { key: "column.onButUnsuitable" }), document.createTextNode(" "), text] : [text];
    }
    if (!now) {
      return [
        el("span", { class: "muted" }, { key: "column.unknown" }),
        document.createTextNode(" "),
        button(`column-${table}-${column.logical}-ask`, { key: "button.ask" }, () => askForColumn(table, column.logical), {
          small: true,
          disabled: state.stopped !== null || state.busy !== null,
          name: say({ key: "columns.ask", values: { column: nameOf(table, column.logical) } }),
        }),
      ];
    }
    if (!now.enabled) {
      return [now.version > 0 ? el("span", {}, { key: "column.offKept" }) : el("span", { class: "muted" }, { key: "column.off" })];
    }
    const settings = settingsOf(now);
    /** @type {Message | null} */
    let more = null;
    if (settings && !mentions(settings) && valueAt(settings, "markdown.enabled") !== true) {
      more = { key: "column.plain" };
    } else if (settings && mentions(settings) && !notifies(settings)) {
      more = { key: "column.nobodyTold" };
    }
    return [badge("good", { key: "column.on" }), ...(more ? [el("span", { class: "sub is-text" }, more)] : [])];
  }

  // -- The settings of one column -------------------------------------------------------------------

  /** @param {string} path */
  function settingId(path) {
    return `setting-${path.replaceAll(".", "-")}`;
  }

  /** @param {string} table @param {string} field */
  function openSettings(table, field) {
    state.open = { table, field };
    state.textField = SECTIONS[0].fields[0];
    draw();
    byId("settings-title").focus();
    loadForSettings(table, field);
  }

  function closeSettings() {
    const { table, field } = state.open ?? {};
    state.open = null;
    draw();
    // The search can have hidden the row that opened them.
    (document.getElementById(`column-${table}-${field}-open`) ?? byId("columns-search")).focus();
  }

  /** Leads to one setting, wherever it is. @param {string} path */
  function focusSetting(path) {
    const input = byId(settingId(path));
    const more = input.closest("details");
    if (more) {
      more.open = true;
    }
    input.focus();
    if (document.activeElement !== input) {
      // Locked while something is read. The next draw that finds it open hands it the focus.
      /** @type {HTMLElement | null} */ (document.activeElement)?.blur();
      focusWanted = input.id;
    }
  }

  /**
   * The settings of the column that is open. The fields are built once and then only brought up to
   * date: one that is typed into must not be replaced.
   */
  function drawSettings() {
    const { table, field } = state.open ?? { table: "", field: "" };
    const known = state.open && stateOfColumn(table, field);
    if (!known || !settingsOf(known)) {
      return null;
    }
    // Somebody else may have stored another sender by now: whichever is shown is looked up.
    const sender = String(valueAt(effectOf(table, field).after, SENDER));
    if (GUID.test(sender) && state.senders.value && !senderOf(sender) && !state.otherSenders.has(sender)) {
      lookUpSenders([sender]);
    }
    const panel = keep("settings", [table, field, say(nameOf(table, field))], () => buildSettings(table, field));
    refreshSettings(panel, table, field);
    return panel;
  }

  /** @param {string} table @param {string} field */
  function buildSettings(table, field) {
    /** @param {string} path */
    const nameOfSetting = (path) => /** @type {Message} */ (settingName(path));
    /** @param {string} path */
    const input = (path) => {
      const id = settingId(path);
      const texts = /** @type {Record<string, string>} */ (CONTRACT.defaultTexts[state.language]);
      const control = el(LONG_TEXTS.includes(path) ? "textarea" : "input", {
        id,
        class: "input",
        "data-path": path,
        autocomplete: "off",
        inputmode: isNumber(path) ? "numeric" : null,
        rows: LONG_TEXTS.includes(path) ? 3 : null,
        placeholder: texts[path] ?? null,
        "aria-describedby": `${id}-note ${id}-hint`,
        oninput: () => wish(table, field, path, valueIn(control)),
        onfocus: () => {
          if (Object.hasOwn(texts, path) && state.textField !== path) {
            state.textField = path;
            draw();
          }
        },
      });
      return el(
        "div",
        { class: "setting" },
        el("label", { for: id }, nameOfSetting(path)),
        control,
        el("p", { id: `${id}-note`, class: "setting-note" }),
        el("p", { id: `${id}-hint`, class: "hint" }, ...hintsOf(path).flatMap((hint) => [hint, " "])),
      );
    };
    /** @param {string} path */
    const head = (path) => {
      const control = toggle(settingId(path), say(nameOfSetting(path)), false, false, (on) => wish(table, field, path, on));
      control.firstElementChild?.setAttribute("data-path", path);
      return el("h3", {}, control, el("span", {}, nameOfSetting(path)));
    };
    /** @param {typeof SECTIONS[number]} section */
    const group = ({ toggle: path, fields }) => {
      if (path === null) {
        return el("details", { class: "setting-more" }, el("summary", { id: "settings-more" }, { key: "settings.more" }), el("div", { class: "setting-groups" }, ...fields.map(input)));
      }
      return el(
        "div",
        { class: "setting-group", role: "group", "aria-label": say(nameOfSetting(path)) },
        head(path),
        path === CHANNELS[1] && el("p", { id: "settings-sender-first", class: "hint" }, { key: "hint.senderFirst" }),
        path === SHARE && note("warning", el("p", {}, { key: "share.what" }), el("p", { id: "settings-children" })),
        ...fields.map((path) => (path === SENDER ? el("div", { id: "settings-sender", class: "setting" }) : input(path))),
      );
    };
    const [inApp, email, share, more] = SECTIONS;
    return el(
      "div",
      { id: "settings", class: "settings", role: "region", "aria-labelledby": "settings-title" },
      el("h2", { id: "settings-title", tabindex: "-1" }, { key: "settings.title", values: { column: nameOf(table, field) } }),
      el("div", { id: "settings-state" }),
      el("div", { id: "settings-placeholders" }),
      el("p", { class: "hint" }, { key: "settings.defaults" }),
      el("div", { class: "setting-groups" }, group(inApp), group(email)),
      group(share),
      group(more),
      el("div", { id: "settings-buttons" }),
    );
  }

  /** The queues to choose from, and `current` even if it is none of them. @param {string} current @returns {{value: string, text: string}[]} */
  function senderOptions(current) {
    const listed = state.senders.value ?? [];
    /** @param {(string | Message)[]} parts */
    const line = (...parts) => parts.map((part) => (typeof part === "string" ? part : say(part))).filter(Boolean).join(" · ");
    /** @param {Sender} sender @returns {string} */
    const textOfSender = (sender) => line(sender.name || sender.id, sender.address, /** @type {Message} */ ({ key: `sender.short.${verdictOn(sender)}` }));
    const options = listed.map((sender) => ({ value: sender.id, text: textOfSender(sender) }));
    if (GUID.test(current) && listed.every(({ id }) => id !== current)) {
      const other = senderOf(current);
      options.unshift({ value: current, text: other ? textOfSender(other) : stateOfSender(current)?.verdict === "gone" ? line(current, { key: "sender.short.gone" }) : current });
    }
    return options;
  }

  /**
   * The choice of a sender, or a field for its id where the queues cannot be read.
   * @param {string} id @param {{value: string, text: string}[] | null} options null: to be typed @param {Record<string, unknown>} attributes
   */
  function senderInput(id, options, attributes) {
    return options === null
      ? el("input", { id, class: "input", autocomplete: "off", ...attributes })
      : el("select", { id, class: "input", ...attributes }, ...options.map(({ value, text }) => el("option", { value }, text)));
  }

  /** The sender in the settings of a column. @param {string} table @param {string} field @param {string} current */
  function drawSender(table, field, current) {
    const id = settingId(SENDER);
    const options = canChooseSender() ? [{ value: "", text: textOf("sender.none") }, ...senderOptions(current)] : null;
    const found = stateOfSender(current);
    const noneHere = state.senders.value?.length === 0;
    return [
      keep("settings-sender-label", [table, field], () => el("label", { for: id }, { key: `setting.${SENDER}` })),
      keep("settings-sender-input", [table, field, options], () => {
        const input = /** @type {HTMLSelectElement | HTMLInputElement} */ (
          senderInput(id, options, { "data-path": SENDER, "aria-describedby": `${id}-state ${id}-note ${id}-hint`, oninput: () => wish(table, field, SENDER, valueIn(input)) })
        );
        return input;
      }),
      keep("settings-sender-state", [table, field, found, state.busy !== null], () =>
        el(
          "p",
          { id: `${id}-state`, class: "setting-note bar" },
          found && lightOf(found.light, found.text),
          found && button("sender-again", { key: "button.checkAgain" }, () => loadForSettings(table, field, true), { small: true, disabled: found.light === "loading" || state.busy !== null }),
        ),
      ),
      keep("settings-sender-note", [table, field], () => el("p", { id: `${id}-note`, class: "setting-note" })),
      keep("settings-sender-hint", [table, field, options === null, noneHere], () => el("p", { id: `${id}-hint`, class: "hint" }, { key: options === null ? "hint.senderQueueId" : noneHere ? "sender.noneHere" : "hint.sender" })),
    ];
  }

  /** @param {string} path */
  function isNumber(path) {
    return typeof (/** @type {Record<string, unknown>} */ (CONTRACT.settings)[path]) === "number";
  }

  /** What stands below a field: what it is for and what it takes. @param {string} path @returns {Message[]} */
  function hintsOf(path) {
    const own = `hint.${path.split(".").at(-1)}`;
    const [min, max] = limitsOf(path);
    const cut = /** @type {Record<string, number>} */ (CONTRACT.cut)[path];
    return [
      ...(Object.hasOwn(GERMAN, own) ? [{ key: /** @type {TextKey} */ (own) }] : []),
      ...(isNumber(path) ? [{ key: /** @type {const} */ ("hint.range"), values: { min, max, default: /** @type {Record<string, any>} */ (CONTRACT.settings)[path] } }] : []),
      ...(Object.hasOwn(CONTRACT.defaultTexts.de, path) ? [{ key: /** @type {const} */ ("hint.length"), values: { max } }] : []),
      ...(cut ? [{ key: /** @type {const} */ ("hint.cut"), values: { max: cut } }] : []),
      ...(path === "mentions.email.body" ? [{ key: /** @type {const} */ ("hint.plain") }] : []),
    ];
  }

  /** What is typed in a field, as the setting takes it. What is no number stays as it was typed, and is named as wrong. @param {HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement} input @returns {string | number} */
  function valueIn(input) {
    const path = String(input.dataset.path);
    if (isNumber(path)) {
      return /^\s*\d{1,9}\s*$/.test(input.value) ? Number(input.value) : input.value;
    }
    // An id as an address bar has it, too: in capitals, in braces.
    return path === SENDER || path === APP ? input.value.trim().replace(/^\{|\}$/g, "").toLowerCase() : input.value;
  }

  /** @param {HTMLElement} panel @param {string} table @param {string} field */
  function refreshSettings(panel, table, field) {
    const { after } = effectOf(table, field);
    const isOn = valueAt(after, "enabled") === true;
    const locked = !isOn || infoOf(table, field).reason !== null || !mayWrite(state.rights.settings);
    const noSender = valueAt(after, SENDER) === "" && valueAt(after, CHANNELS[1]) !== true;
    /** @param {string} id */
    const inside = (id) => /** @type {HTMLElement} */ (panel.querySelector(`#${id}`));

    place(inside("settings-sender"), drawSender(table, field, String(valueAt(after, SENDER))));
    for (const input of /** @type {NodeListOf<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>} */ (panel.querySelectorAll("[data-path]"))) {
      const path = String(input.dataset.path);
      const value = valueAt(after, path);
      if (input.type === "checkbox") {
        /** @type {HTMLInputElement} */ (input).checked = value === true;
        input.disabled = locked || (path === CHANNELS[1] && noSender);
        continue;
      }
      // Only where something else than the typing changed it, or the cursor would jump.
      if (!isSameValue(path, valueIn(input), value)) {
        input.value = String(value);
      }
      const problem = problemOf(path, value, after);
      if (input instanceof HTMLSelectElement) {
        input.disabled = locked || state.senders.value === null;
      } else {
        // A wrong value stays open: nothing of the column can be saved before it is put right.
        input.readOnly = locked && problem === null;
      }
      const doubt = problem ?? doubtOf(path, value);
      input.setAttribute("aria-invalid", String(problem !== null));
      const shown = inside(`${input.id}-note`);
      shown.className = `setting-note is-${problem ? "bad" : "warning"}`;
      shown.textContent = doubt ? say(doubt) : "";
    }
    inside("settings-sender-first").hidden = !noSender;
    inside("settings-children").textContent = say(state.children.get(table)?.status === "loading" ? { key: "check.loading" } : childrenOf(table));

    /** @type {TextKey | null} */
    const why = !isOn ? "settings.columnOff" : !mentions(after) ? "settings.mentionsOff" : !notifies(after) ? "settings.nobodyTold" : null;
    place(inside("settings-state"), [keep("settings-state", [why], () => (why ? note(why === "settings.nobodyTold" ? "warning" : "info", el("p", {}, { key: why })) : el("span")))]);

    const setting = /** @type {Message} */ (settingName(state.textField));
    place(inside("settings-placeholders"), [
      keep("settings-placeholders", [state.textField, locked], () =>
        el(
          "div",
          { class: "bar" },
          el("span", { class: "muted" }, { key: "settings.placeholders", values: { setting } }),
          ...CONTRACT.placeholders.map((name) => {
            const meaning = /** @type {Message} */ ({ key: `placeholder.${name}` });
            return button(`insert-${name}`, `{{${name}}}`, () => insertPlaceholder(name), { small: true, disabled: locked, name: say({ key: "settings.insert", values: { name: `{{${name}}}`, setting, meaning } }), after: meaning });
          }),
        ),
      ),
    ]);
    const mayBeSaved = state.changes.size > 0 && mayWrite(state.rights.settings);
    place(inside("settings-buttons"), [
      keep("settings-buttons", [mayBeSaved], () =>
        el(
          "div",
          { class: "bar" },
          button("settings-save", { key: "button.save" }, saveColumns, { primary: true, disabled: !mayBeSaved }),
          button("settings-close", { key: "button.close" }, closeSettings),
        ),
      ),
    ]);
  }

  /** Writes a placeholder where the cursor is, in the text that had the focus last. @param {string} name */
  function insertPlaceholder(name) {
    const input = /** @type {HTMLInputElement | HTMLTextAreaElement} */ (byId(settingId(state.textField)));
    input.setRangeText(`{{${name}}}`, input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length, "end");
    input.focus();
    input.dispatchEvent(new Event("input"));
  }

  /** @param {{solutionVersion: string, rows: ImportRow[]}} importing */
  function drawImport({ solutionVersion, rows }) {
    const chosen = rows.filter((row) => row.chosen && canBeTaken(row)).length;
    const newer = state.solutionVersion && compareVersions(solutionVersion, state.solutionVersion) > 0;
    return [
      ...notesOf("columns"),
      el("h2", {}, { key: "import.title" }),
      el("p", {}, { key: "import.versions", values: { file: solutionVersion, here: state.solutionVersion || "?" } }),
      newer ? note("warning", el("p", {}, { key: "import.newer" })) : null,
      table(["head.take", "head.column", "head.whatChanges"], rows.map(drawImportRow), "list.empty"),
      el(
        "div",
        { class: "bar" },
        button("import-cancel", { key: "button.cancel" }, () => {
          state.importing = null;
          draw();
        }, { disabled: state.busy !== null }),
        button("import-save", { key: "button.takeOver" }, takeSettingsOver, { primary: true, disabled: chosen === 0 || !mayWrite(state.rights.settings) }),
      ),
    ];
  }

  /** @param {ImportRow} row */
  function drawImportRow(row) {
    const { table, field, problem, unknown, asksSender, picked, differences: all, now } = row;
    // As long as nobody chose, the one of the file is no answer.
    const differences = all.filter(({ path }) => path !== SENDER || !asksSender || picked !== null);
    const id = `import-${table}-${field}`;
    const input = el("input", {
      type: "checkbox",
      id,
      "aria-label": say(nameOf(table, field)),
      disabled: !canBeTaken(row) || state.busy !== null,
      onchange: () => {
        row.chosen = input.checked;
        draw();
      },
    });
    input.checked = row.chosen;
    return el(
      "tr",
      { id: `${id}-row`, class: problem ? "is-muted" : null },
      el("td", {}, input),
      el("th", { scope: "row" }, infoOf(table, field).label, el("span", { class: "sub" }, `${table} · ${field}`)),
      el(
        "td",
        {},
        problem ?? { key: now?.version === 0 ? "import.new" : differences.length > 0 ? "import.changed" : all.length > 0 ? "import.senderOnly" : "import.same" },
        differences.length > 0 && !problem && el("ul", {}, ...differences.map((difference) => el("li", {}, lineOf(difference)))),
        unknown.length > 0 && note("warning", el("p", {}, { key: "import.unknown", values: { names: unknown.join(", "), version: state.solutionVersion || "?" } })),
        ...(asksSender ? drawImportSender(row, `${id}-sender`) : []),
      ),
    );
  }

  /** @param {ImportRow} row @param {string} id */
  function drawImportSender(row, id) {
    const { table, field, picked } = row;
    const byHand = !canChooseSender();
    const current = picked ?? (byHand ? "" : NOT_CHOSEN);
    const options = byHand
      ? null
      : [
          ...(picked === null ? [{ value: NOT_CHOSEN, text: textOf("sender.choose") }] : []),
          ...(mails(row.settings) ? [] : [{ value: "", text: textOf("sender.none") }]),
          ...senderOptions(current),
        ];
    const input = /** @type {HTMLSelectElement | HTMLInputElement} */ (
      // The number of the import, because the input holds on to its row.
      keep(id, [options, state.imports], () => {
        const input = /** @type {HTMLSelectElement | HTMLInputElement} */ (
          senderInput(id, options, { "data-path": SENDER, "aria-label": say({ key: "columns.switchSetting", values: { setting: { key: `setting.${SENDER}` }, column: nameOf(table, field) } }), oninput: () => pickSender(row, String(valueIn(input))) })
        );
        return input;
      })
    );
    if (valueIn(input) !== current) {
      input.value = current;
    }
    input.disabled = state.busy !== null;
    const found = stateOfSender(current);
    const problem = picked === null ? null : problemOf(SENDER, picked, settingsToTake(row));
    return [
      el("div", { class: "setting" }, el("label", { for: id }, { key: `setting.${SENDER}` }), input),
      problem && el("p", { class: "setting-note is-bad" }, problem),
      found && el("p", { class: "setting-note" }, lightOf(found.light, found.text)),
      (picked === null || byHand) && note("warning", el("p", {}, { key: byHand ? "import.senderType" : "import.senderPick" })),
    ];
  }

  // -- Forms --------------------------------------------------------------------------------------

  function drawForms() {
    const tables = tablesOfForms();
    const rows = tables.flatMap((table) => (state.forms.get(table)?.value ?? []).flatMap((form) => drawForm(table, form)));
    const loading = tables.some((table) => state.forms.get(table)?.status !== "ready") || !state.columnsAsked;
    const failed = tables.map((table) => state.forms.get(table)).find((slot) => slot?.problem);
    return [
      ...notesOf("forms"),
      readOnlyNote(state.rights.forms, "forms.who"),
      keep("forms-bar", [state.table, state.tables.status], () =>
        el("div", { class: "bar" }, tablePicker("forms"), el("span", { class: "muted" }, { key: "forms.pickNote" })),
      ),
      failed ? failureOf(failed) : null,
      state.table ? null : listNote(),
      table(["head.form", "head.column", "head.recordId", "head.recordTable", "head.state", null], rows, loading ? "list.loading" : tables.length === 0 ? "forms.noTable" : "forms.none"),
      el("div", { class: "bar" }, againButton("forms")),
      ...columnsWithoutForm(tables).map(drawDesignerHelp),
    ];
  }

  /** The tables whose forms are shown: the one that was picked, or every one with a column switched on. */
  function tablesOfForms() {
    return state.table ? [state.table] : [...new Set(enabledColumns().map(({ table }) => table))];
  }

  /** @param {string} table @param {FormInfo} form @returns {HTMLElement[]} */
  function drawForm(table, form) {
    const name = el(
      "th",
      { scope: "row" },
      form.name,
      el("span", { class: "sub" }, { key: "forms.kind", values: { kind: kindOfForm(form.type), table } }),
      form.layer === "managed" && el("span", { class: "sub" }, { key: "forms.onlyManaged" }),
    );
    if (!form.places) {
      return [el("tr", { id: `form-${form.id}` }, name, el("td", { colspan: 5 }, { key: "forms.unreadable.one" }))];
    }
    const columns = [...new Set(form.places.map(({ column }) => column))];
    return columns.map((column, index) => {
      const places = (form.places ?? []).filter((place) => place.column === column);
      const wrong = places.filter(({ right }) => !right);
      const shownPlace = wrong[0] ?? places[0];
      const enabled = stateOfColumn(table, column)?.enabled;
      return el(
        "tr",
        { id: `form-${form.id}-${column}`, "data-right": String(wrong.length === 0) },
        index === 0 ? name : el("th", { scope: "row" }, form.name),
        el("td", {}, column || "?", enabled === false && el("span", { class: "sub" }, { key: "forms.columnOff" })),
        drawParameter(shownPlace.recordId, "recordId"),
        drawParameter(shownPlace.recordTable, "recordTable"),
        el(
          "td",
          {},
          el("span", { class: `badge is-${wrong.length > 0 ? "bad" : "good"}` }, { key: wrong.length > 0 ? "forms.isWrong" : "forms.isRight" }),
          wrong.length > 0 && places.length > 1 && el("span", { class: "sub" }, { key: "forms.places", values: { wrong: wrong.length, all: places.length } }),
        ),
        el("td", {}, wrong.length > 0 && drawRepair(table, form, column)),
      );
    });
  }

  /** @param {Parameter} parameter @param {"recordId" | "recordTable"} name */
  function drawParameter({ right, kind, value }, name) {
    /** @type {Message} */
    const text =
      kind === "missing" || kind === "twice"
        ? { key: `parameter.${kind}` }
        : kind === "static"
          ? { key: value ? "parameter.fixed" : "parameter.empty", values: { value } }
          : { key: name === "recordId" ? "parameter.value" : "parameter.bound", values: { value: value || "?" } };
    return el("td", { class: right ? null : "wrong" }, text);
  }

  /** @param {string} table @param {FormInfo} form @param {string} column */
  function drawRepair(table, form, column) {
    /** @type {TextKey | null} */
    const obstacle = !form.places?.every(({ repairable }) => repairable)
      ? "forms.byHand.short"
      : !form.customizable
        ? "forms.notCustomizable"
        : form.layer === "managed"
          ? "forms.inDevelopment"
          : null;
    return obstacle
      ? el("span", { class: "muted" }, { key: obstacle })
      : button(`repair-${form.id}-${column}`, { key: "button.repair" }, () => repairForm(table, form), {
          primary: true,
          disabled: !mayWrite(state.rights.forms),
          name: say({ key: "forms.repair.title", values: { form: form.name } }),
        });
  }

  /** @param {number} type @returns {Message} */
  function kindOfForm(type) {
    /** @type {Record<number, TextKey>} */
    const kinds = { 2: "formKind.main", 5: "formKind.mobile", 6: "formKind.quickView", 7: "formKind.quickCreate", 11: "formKind.card", 12: "formKind.main" };
    return { key: kinds[type] ?? "formKind.other" };
  }

  /** The columns that are switched on and sit on no form. @param {string[]} tables */
  function columnsWithoutForm(tables) {
    return enabledColumns().filter(({ table, field }) => tables.includes(table) && state.forms.get(table)?.status === "ready" && !state.forms.get(table)?.problem && countForms(table, field).all === 0);
  }

  /** @param {ColumnState} column */
  function drawDesignerHelp({ table, field }) {
    const primaryId = state.tableInfo.get(table)?.value?.primaryId ?? "";
    /** @param {string} name @param {TextKey} text @param {string} value */
    const line = (name, text, value) =>
      el("li", {}, { key: text }, " ", el("code", {}, value), " ", button(`copy-${table}-${field}-${name}`, { key: "button.copy" }, () => copy(value), { small: true, name: say({ key: "copy.name", values: { value } }) }));
    return note(
      "info",
      el("p", {}, el("strong", {}, { key: "designer.title", values: { column: nameOf(table, field) } })),
      el("p", {}, { key: "designer.how", values: { table, field } }),
      el("ul", {}, line("id", "designer.recordId", primaryId), line("table", "designer.recordTable", table)),
      el("p", {}, { key: "designer.publish" }),
    );
  }

  /** @param {string} value */
  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value);
      announce({ key: "copy.done", values: { value } });
    } catch {
      announce({ key: "copy.failed", values: { value } });
    }
  }

  // -- Access -------------------------------------------------------------------------------------

  function drawAccess() {
    const { value, status } = state.access;
    const search = state.accessSearch.trim().toLowerCase();
    const teams = shownTeams();
    const people = (value?.people ?? []).filter(({ name, unitName }) => `${name} ${unitName}`.toLowerCase().includes(search));
    const all = (value?.teams.length ?? 0) + (value?.people.length ?? 0);
    const input = keep("access-search", [], () => {
      const field = el("input", {
        type: "search",
        id: "access-search",
        class: "search",
        "aria-label": textOf("access.search"),
        placeholder: textOf("access.search"),
        oninput: () => {
          state.accessSearch = field.value;
          draw();
          countMembers();
        },
      });
      field.value = state.accessSearch;
      return field;
    });
    return [
      ...notesOf("access"),
      readOnlyNote(state.rights.access, "access.who"),
      keep("access-bar", [state.accessFilter], () =>
        el(
          "div",
          { class: "bar" },
          input,
          chip("access-with-role", { key: "filter.withRole" }, state.accessFilter === "withRole", () => setAccessFilter("withRole")),
          chip("access-teams", { key: "filter.teams" }, state.accessFilter === "teams", () => setAccessFilter("teams")),
        ),
      ),
      failureOf(state.access),
      table(
        ["head.who", "head.unit", "head.members", "head.user", "head.admin"],
        [...teams.map(drawTeam), ...(state.accessFilter === "withRole" ? people.slice(0, ACCESS_ROWS).map(drawPerson) : [])],
        status !== "ready" ? "list.loading" : all === 0 || search ? "list.empty" : "access.nobody",
      ),
      teams.length === ACCESS_ROWS || people.length > ACCESS_ROWS ? el("p", { class: "muted" }, { key: "access.more", values: { count: ACCESS_ROWS } }) : null,
      el("div", { class: "bar" }, againButton("access")),
      note("info", el("p", {}, { key: "access.note" })),
    ];
  }

  /** @param {"withRole" | "teams"} filter */
  function setAccessFilter(filter) {
    state.accessFilter = filter;
    draw();
    countMembers();
  }

  /** Dataverse counts to 5000 and not further. @param {number} count */
  function membersOf(count) {
    return count >= COUNT_LIMIT ? `${COUNT_LIMIT}+` : String(count);
  }

  /** @param {TeamInfo} team */
  function drawTeam(team) {
    return el(
      "tr",
      { id: `team-${team.id}` },
      el("th", { scope: "row" }, team.name, team.isDefault && el("span", { class: "sub" }, { key: "access.isDefault" })),
      el("td", {}, team.unitName),
      el("td", {}, team.members === null ? "…" : team.members < 0 ? { key: "check.unknown.short" } : membersOf(team.members)),
      ...roleNames().map((role) => {
        const possible = state.access.value?.copies.has(`${role}|${team.unit}`);
        const name = say({ key: "access.switch", values: { role: CONTRACT.roles[role].name, team: team.name } });
        return el(
          "td",
          {},
          toggle(`team-${team.id}-${role}`, name, team.roles.has(role), (!possible && !team.roles.has(role)) || !mayWrite(state.rights.access), (give) => changeRole(team, role, give)),
          !possible && !team.roles.has(role) && el("span", { class: "sub" }, { key: "access.noCopy" }),
        );
      }),
    );
  }

  /** @param {PersonInfo} person */
  function drawPerson(person) {
    return el(
      "tr",
      { id: `person-${person.id}` },
      el("td", {}, person.name, person.disabled && el("span", { class: "sub" }, { key: "access.disabled" })),
      el("td", {}, person.unitName),
      el("td", {}, "–"),
      ...roleNames().map((role) => el("td", {}, person.roles.has(role) ? el("span", { class: "badge" }, { key: "access.direct" }) : "–")),
    );
  }

  // -- Help ---------------------------------------------------------------------------------------

  function drawHelp() {
    /** @param {TextKey[]} keys */
    const steps = (keys) => el("ol", {}, ...keys.map((key) => el("li", {}, { key })));
    return [
      el("h2", {}, { key: "help.flow" }),
      steps(["help.flow.1", "help.flow.2", "help.flow.3", "help.flow.4", "help.flow.5"]),
      el("h2", {}, { key: "help.stages" }),
      steps(["help.stages.1", "help.stages.2", "help.stages.3", "help.stages.4"]),
      el("p", {}, { key: "help.stages.why" }),
      ...drawUninstall(),
      el("h2", {}, { key: "help.codes" }),
      table(
        ["head.code", "head.meaning"],
        Object.keys(GERMAN)
          .filter((key) => /^code\.[A-Z]/.test(key) && !LOCAL_CODES.includes(key.slice(5)))
          .map((key) => el("tr", {}, el("th", { scope: "row" }, el("code", {}, key.slice(5))), el("td", {}, { key: /** @type {TextKey} */ (key) }))),
        "list.empty",
      ),
    ];
  }

  /** What to do before the solution is uninstalled: four steps with a button, and three by hand. */
  function drawUninstall() {
    const steps = state.stand ? stepsOf(state.stand) : null;
    const busy = state.busy !== null || state.checking;
    /** @type {[StepName, TextKey][]} */
    const actions = [
      ["mentions", "button.mentionsOff"],
      ["deliveries", "button.cleanUp"],
      ["shares", "button.revoke"],
      ["mails", "button.cleanUp"],
    ];
    /** @param {string} name @param {Message} title @param {Light} light @param {...(Node | null)} parts */
    const item = (name, title, light, ...parts) => el("li", { id: `uninstall-${name}-step` }, lightOf(light, el("strong", {}, title)), ...parts);
    /** @param {Message} text */
    const line = (text) => el("p", {}, text);
    return [
      el("h2", {}, { key: "help.uninstall" }),
      el("p", {}, { key: "help.uninstall.intro", values: { hours: longestHours() } }),
      el("p", {}, { key: "help.uninstall.download" }),
      ...notesOf("help"),
      el("div", { class: "bar" }, button("uninstall-check", { key: steps ? "button.checkAgain" : "button.ask" }, loadStand, { disabled: busy })),
      el(
        "ol",
        { class: "steps" },
        ...actions.map(([name, label]) => {
          const step = steps?.find((candidate) => candidate.name === name);
          if (!steps || !step) {
            return item(name, titleOf(name), "neutral", line({ key: "uninstall.unread" }));
          }
          const obstacle = step.light === "good" ? null : obstacleTo(steps, name);
          const runs = state.run?.name === name ? state.run : null;
          return item(
            name,
            titleOf(name),
            step.light,
            ...step.texts.map(line),
            ...(obstacle ? [obstacle] : step.light === "good" ? [] : doubtsBefore(steps, name)).map(line),
            runs?.said ? line(runs.said) : null,
            // One button for both: whoever starts it with the keyboard has the way to stop it in hand.
            runs
              ? el("div", { class: "bar" }, button(`uninstall-${name}`, { key: runs.stopped ? "button.stopping" : "button.stop" }, stopRun, { disabled: runs.stopped }))
              : step.light === "good"
                ? null
                : el("div", { class: "bar" }, button(`uninstall-${name}`, { key: label }, () => doStep(name), { disabled: busy || obstacle !== null || !mayWrite(state.rights.settings) || (name === "mentions" && step.light !== "warning") })),
          );
        }),
        drawCarriers(item),
        item("own", { key: "uninstall.own" }, "neutral", line({ key: "uninstall.own.text" })),
        item("solution", { key: "uninstall.solution" }, "neutral", line({ key: "uninstall.solution.text" })),
      ),
    ];
  }

  /** The forms the control is still on. @param {(name: string, title: Message, light: Light, ...parts: (Node | null)[]) => HTMLElement} item */
  function drawCarriers(item) {
    const { value, status, problem } = state.carriers;
    return item(
      "forms",
      { key: "uninstall.forms" },
      !value ? "neutral" : value.forms.length > 0 ? "warning" : value.everywhere ? "good" : "unknown",
      el("p", {}, { key: "uninstall.forms.text" }),
      problem ? note("bad", el("p", {}, { key: "load.failed", values: { reason: problem } })) : null,
      value ? el("p", {}, { key: value.forms.length > 0 ? "help.uninstall.found" : "help.uninstall.nothing", values: { count: value.forms.length } }) : null,
      value && value.forms.length > 0 ? el("ul", { id: "uninstall-forms" }, ...value.forms.map(({ name, table }) => el("li", {}, name, " ", el("code", {}, table)))) : null,
      value && !value.everywhere ? el("p", {}, { key: "help.uninstall.partly" }) : null,
      el("div", { class: "bar" }, button("uninstall-find", { key: "button.findForms" }, findFormsWithControl, { disabled: status === "loading" })),
    );
  }

  // -- The question before something is changed ----------------------------------------------------

  /**
   * Asks, and answers whether the person said yes. The environment stands in every question.
   * @param {{title: Message, lines: (Message | {text: Message, lines: Message[]})[], notes?: Message[], check?: Message, confirm: Message}} question
   * @returns {Promise<boolean>}
   */
  function ask({ title, lines, notes = [], check, confirm }) {
    const dialog = /** @type {HTMLDialogElement} */ (byId("dialog"));
    const { name, type } = state.environment;
    focusWanted = document.activeElement?.id ?? "";
    return new Promise((resolve) => {
      const opener = focusWanted;
      /** @param {boolean} answer */
      const finish = (answer) => {
        dialog.onclose = null;
        dialog.close();
        // The button that asked may have been drawn anew since.
        document.getElementById(opener)?.focus();
        resolve(answer);
      };
      const yes = button("dialog-confirm", confirm, () => finish(true), { primary: true, disabled: check !== undefined });
      const agreed = el("input", { type: "checkbox", id: "dialog-check", onchange: () => (yes.disabled = !agreed.checked) });
      dialog.replaceChildren(
        el("h2", { id: "dialog-title" }, title),
        el("p", { class: `where is-${type}` }, { key: `dialog.where.${type === "loading" ? "unknown" : type}`, values: { name: name || location.host } }),
        el("ul", {}, ...lines.map((line) => ("text" in line ? el("li", {}, line.text, line.lines.length > 0 && el("ul", {}, ...line.lines.map((inner) => el("li", {}, inner)))) : el("li", {}, line)))),
        ...notes.map((text) => note("warning", el("p", {}, text))),
        ...(check ? [el("label", { class: "check" }, agreed, el("span", {}, check))] : []),
        el("div", { class: "dialog-buttons" }, button("dialog-cancel", { key: "button.cancel" }, () => finish(false)), yes),
      );
      // Escape closes the dialog too, and that is a no. The browser reports a close a moment later, and
      // by then the next question may be open: that one is not meant.
      dialog.onclose = () => dialog.open || finish(false);
      dialog.showModal();
      byId("dialog-cancel").focus();
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------------------------------

  /** What an area needs and does not have yet. */
  function loadArea() {
    if (state.area === "columns" || state.area === "forms") {
      loadTables();
      if (state.table) {
        loadTable(state.table);
        loadForms(state.table);
      }
      for (const { table } of state.columns.values()) {
        loadTable(table);
      }
      if (state.area === "columns" && state.open) {
        loadForSettings(state.open.table, state.open.field);
      }
      if (state.importing?.rows.some(({ asksSender }) => asksSender)) {
        loadSenders();
      }
      if (state.area === "forms" && !state.table) {
        tablesOfForms().forEach((table) => loadForms(table));
      }
    } else if (state.area === "access") {
      loadAccess();
    } else if (state.area === "help" && state.stand && !state.busy) {
      // Read once, and perhaps changed in another area since. What the last run came to stays readable:
      // somebody who went elsewhere while it worked has not seen it yet.
      const said = state.notices.help;
      loadStand().then(() => {
        if (state.notices.help.length === 0) {
          state.notices.help = said;
          draw();
        }
      });
    }
  }

  /** Reads again what an area shows. @param {"columns" | "forms" | "access"} area */
  async function loadAgain(area) {
    await busyWith(area, { key: "busy.reading" }, async () => {
      if (area === "access") {
        return loadAccess(true);
      }
      if (area === "forms") {
        await forEach(tablesOfForms(), (table) => loadForms(table, true));
        return;
      }
      if (state.table) {
        state.tableInfo.delete(state.table);
        loadTable(state.table);
      }
      const asked = [...state.columns.values()];
      await loadColumns();
      if (state.open) {
        await loadForSettings(state.open.table, state.open.field, true);
      } else {
        forgetForSettings();
      }
      for (const { table, field } of state.columnsComplete || state.stopped ? [] : asked) {
        await readSettings(table, field);
      }
    });
    if (area !== "access") {
      await recheck();
    }
  }

  /** @param {"columns" | "forms" | "access"} area */
  function againButton(area) {
    return button(`${area}-again`, { key: "button.checkAgain" }, () => loadAgain(area), { disabled: state.busy !== null });
  }

  /** @param {Area} area */
  function show(area) {
    state.area = area;
    history.replaceState(null, "", `#${area}`);
    draw();
    byId(`tab-${area}`).focus();
    loadArea();
  }

  function start() {
    const wanted = AREAS.find((area) => `#${area}` === location.hash);
    state.area = wanted ?? "overview";
    for (const name of CHECKS) {
      state.checks[name] = { light: "loading", text: { key: "check.loading" } };
    }

    byId("language").addEventListener("click", ({ target }) => {
      const language = /** @type {HTMLElement} */ (target).dataset.language;
      if (language === "de" || language === "en") {
        state.language = language;
        draw();
      }
    });
    byId("tabs").addEventListener("click", ({ target }) => {
      const area = AREAS.find((name) => name === /** @type {HTMLElement} */ (target).dataset.area);
      if (area) {
        show(area);
      }
    });
    byId("tabs").addEventListener("keydown", (event) => {
      const at = AREAS.indexOf(state.area);
      /** @type {Record<string, number>} */
      const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: AREAS.length - 1 };
      if (Object.hasOwn(next, event.key)) {
        event.preventDefault();
        show(/** @type {Area} */ (AREAS.at(next[event.key] % AREAS.length)));
      }
    });
    addEventListener("beforeunload", (event) => {
      if (state.changes.size > 0 || state.busy) {
        event.preventDefault();
      }
    });
    addEventListener("pagehide", deleteOpenRequest);

    loadAll().then(loadArea);
    loadArea();
  }

  if (typeof document === "undefined") {
    // Read by the tests, which hold the statements above against the contract and try the functions
    // that need no page.
    module.exports = { CONTRACT, GERMAN, ENGLISH, LOCAL_CODES, EDITABLE, SECTIONS, differencesOf, unknownPaths, valueAt, withValues, problemOf, doubtOf, verdictOn, MAILBOX, SENDER_LIGHTS, passesOn, MOST_CALLS, compareVersions, readSettingsFile, writeSettingsFile, placesOf, repairXml };
  } else {
    start();
  }
})();
