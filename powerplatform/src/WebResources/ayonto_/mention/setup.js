/*
 * The setup page of Ayonto Mention: leads through the five steps until a field works, switches columns
 * on and off and sets what they do, checks the settings of the control on the forms, hands out the two
 * roles and clears up before the solution is uninstalled.
 *
 * People read „field“ for what the code calls a column.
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
    rowKinds: { settings: 141440001, fieldstate: 141440002, mention: 141440004, request: 141440006 },
    requestKinds: { "settings.read": 141440001, "settings.save": 141440010, "cleanup.run": 141440011, "shares.revoke": 141440013 },
    requestStatus: { pending: 141440001, done: 141440002, rejected: 141440003 },
    /** A request nobody may send a second time by itself, whatever became of the first. */
    neverRetried: ["cleanup.run"],
    /** Where a mention says how far its delivery is, and the values that mean that something is still to come. */
    mentionStatus: { columns: ["ayonto_inappstatus", "ayonto_emailstatus", "ayonto_teamsstatus", "ayonto_sharestatus"], pending: 141440002, sending: 141440006, granted: 141440004 },
    /** Where a mention says that a message of it was accepted, and the value that says so. */
    delivery: { columns: ["ayonto_inappstatus", "ayonto_emailstatus", "ayonto_teamsstatus"], delivered: 141440003 },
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
  /** Whether people may add images. It counts only together with formatting. */
  const IMAGES = "images.enabled";
  /** Microsoft's table of the rich text editor, where the control keeps every image. */
  const IMAGE_TABLE = "msdyn_richtextfile";
  /** What tells a person that somebody mentioned them. Teams follows with a release of its own. */
  const CHANNELS = ["mentions.inApp.enabled", "mentions.email.enabled"];
  /** The switches in the list of columns, the main switch first. */
  const SWITCHES = /** @type {const} */ (["enabled", "markdown.enabled", "mentions.enabled"]);
  /**
   * The settings of a column, in the sections the page shows them in. What is missing here on purpose:
   * Teams and the retention, which do nothing yet, the limits for images, which Microsoft's table
   * sets itself, and templates.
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
  const EDITABLE = [...SWITCHES, IMAGES, ...SECTIONS.flatMap(({ toggle, fields }) => [...(toggle ? [toggle] : []), ...fields])];
  const CONTROL = "ayonto_Ayonto.AyontoMentionControl";
  /** Where forms are designed. A page of an environment cannot name its own one there without guessing. */
  const POWER_APPS = "https://make.powerapps.com/";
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
  /** Most teams the third step offers. More of them are found by their name. */
  const OFFERED_TEAMS = 6;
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
    "page.name": "Ayonto Mention einrichten",
    "page.language": "Sprache",
    "page.areas": "Bereiche",
    "area.overview": "Start",
    "area.columns": "Felder",
    "area.forms": "Formulare",
    "area.access": "Zugriff",
    "area.help": "Hilfe",
    "environment.production": "Produktion",
    "environment.sandbox": "Sandbox",
    "environment.unknown": "Art der Umgebung unbekannt",

    "button.again": "Noch einmal versuchen",
    "button.another": "Weiteres Feld einrichten",
    "button.first": "Erstes Feld einrichten",
    "button.change": "Ändern",
    "button.goOn": "Weiter",
    "button.checkNow": "Jetzt prüfen",
    "button.cleanUp": "Aufräumen …",
    "button.cleanUpNow": "Aufräumen",
    "button.mentionsOff": "Ausschalten …",
    "button.mentionsOffNow": "Ausschalten",
    "button.revoke": "Zurücknehmen …",
    "button.revokeNow": "Zurücknehmen",
    "button.stop": "Anhalten",
    "button.stopping": "Wird angehalten …",
    "button.cancel": "Abbrechen",
    "button.copy": "Kopieren",
    "button.discard": "Verwerfen",
    "button.download": "Einstellungen herunterladen",
    "button.downloadNext": "Für die nächste Umgebung herunterladen",
    "button.findForms": "Betroffene Formulare suchen",
    "button.giveNow": "Berechtigen",
    "button.guide": "Anleitung",
    "button.openFile": "Einstellungsdatei einlesen …",
    "start.fileFrom": "Die Datei lädst du in der anderen Umgebung unter „Felder“ herunter.",
    "button.repair": "Korrigieren …",
    "button.repairNow": "Korrigieren und veröffentlichen",
    "button.save": "Speichern …",
    "button.saveNow": "Speichern",
    "button.switchOn": "Einschalten …",
    "button.switchOnNow": "Einschalten",
    "button.takeNow": "Wegnehmen",
    "button.takeOver": "Übernehmen …",
    "button.takeOverNow": "Übernehmen",

    "head.check": "Prüfpunkt",
    "head.code": "Code",
    "head.column": "Feld",
    "head.form": "Formular",
    "head.forms": "Formulare",
    "head.meaning": "Bedeutung",
    "head.recordId": "Datensatz-ID",
    "head.recordTable": "Tabellenname",
    "head.state": "Stand",
    "head.take": "Übernehmen",
    "head.todo": "Was zu tun ist",
    "head.whatChanges": "Was sich ändert",
    "head.who": "Team",

    "filter.teams": "Alle Teams",
    "filter.withRole": "Mit Zugriff",

    "list.empty": "Nichts gefunden.",
    "list.loading": "Wird gelesen …",
    "load.failed": "Das ließ sich nicht lesen. {reason}",
    "table.label": "Tabelle",
    "table.loading": "Tabellen werden gelesen …",
    "table.placeholder": "Tabelle wählen …",
    "name.column": "{label} ({table})",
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

    "lock.note": "Gerade lässt sich nichts ändern, weil mit der Installation etwas nicht stimmt.",
    "lock.open": "Was zu tun ist",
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
    "roles.notInherited.todo": "Öffne im Power Platform Admin Center die Umgebung, dann „Einstellungen“ → „Benutzer + Berechtigungen“ → „Sicherheitsrollen“. Stelle bei beiden Rollen „Rechtevererbung des Mitglieds“ auf „Direkte Benutzer-Zugriffsebene (Basic) und Teamrechte“. Sonst wirkt eine Rolle nicht, die nur ein Team hat.",
    "roles.nobody": "Noch darf kein Team und keine Person die Felder benutzen. Systemadministratoren dürfen es immer.",
    "roles.nobody.todo": "Team berechtigen",
    "cleanup.last": "Letzter Lauf {when}",
    "cleanup.none": "Noch kein Lauf",
    "cleanup.overdue": "{run}, überfällig",
    "cleanup.overdue.todo": "Öffne ein Feld mit Ayonto Mention, der nächste Lauf startet dabei von selbst.",
    "cleanup.overdueHidden": "{run}. Ob das Aufräumen überfällig ist, sieht nur die Verwaltung.",
    "cleanup.notNeeded": "Noch nicht nötig, es ist kein Feld eingeschaltet.",
    "cleanup.noColumn": "Welche Felder eingeschaltet sind, ist für dich nicht zu sehen.",
    "cleanup.noColumn.todo": "Öffne unter „Felder“ ein eingeschaltetes Feld und klicke auf „Jetzt prüfen“.",
    "overview.note":
      "Stimmt ein Schritt nicht oder ist der Schlüssel nicht bereit, sind alle Knöpfe zum Schreiben gesperrt. Nur der Schritt delivery sperrt nichts, denn er stellt nur Erwähnungen zu. Wer etwas nicht lesen darf, sieht „nicht prüfbar“ statt Rot.",

    "plain.askAdmin": "Bitte eine Systemadministratorin oder einen Systemadministrator um Hilfe. Die Einzelheiten stehen ganz unten unter „Technische Prüfung ansehen“.",
    "plain.cleanup": "Das regelmäßige Aufräumen ist überfällig.",
    "plain.key": "Ein Teil der Installation ist nicht bereit.",
    "plain.keyBuilding": "Die Installation ist noch nicht ganz fertig.",
    "plain.notInherited": "Die Mitglieder berechtigter Teams können die Felder noch nicht benutzen.",
    "plain.roles": "Ein Teil der Installation fehlt: die Rollen, mit denen du Teams berechtigst.",
    "plain.silent": "Ayonto Mention hat auf eine Anfrage nicht geantwortet.",
    "plain.steps": "Ein Teil von Ayonto Mention fehlt oder ist ausgeschaltet.",
    "plain.unmanaged": "Hier ist eine Fassung von Ayonto Mention für die Entwicklung installiert.",
    "plain.unmanaged.todo": "In der Entwicklung ist das in Ordnung. In Test und Produktion gehört die verwaltete Lösung.",
    "plain.wait": "Warte einige Minuten und prüfe dann noch einmal.",

    "start.checking": "Der Stand wird geprüft …",
    "start.broken": "Mit der Installation stimmt etwas nicht.",
    "start.first": "Noch {count} Schritte, dann ist dein erstes Feld fertig.",
    "start.another": "Noch {count} Schritte, dann ist dein nächstes Feld fertig.",
    "start.aField": "Noch {count} Schritte, dann ist ein Feld fertig.",
    "start.more": "Noch {count} Schritte.",
    "start.last": "Nur noch ein Schritt.",
    "start.done": "Fertig. Das Feld ist eingerichtet.",
    "start.done.all": "Wer die Felder benutzen darf, kann sofort damit arbeiten.",
    "start.done.team": "{team} kann „{field}“ ab sofort nutzen.",
    "start.doneMany": "Fertig. Alle Felder sind eingerichtet.",
    "start.noRights": "Zum Einrichten fehlen dir die Rechte.",
    "start.unchecked": "Die Installation ließ sich nicht vollständig prüfen.",
    "start.almost.one": "Fast fertig. Ein Punkt ist noch zu prüfen.",
    "start.almost.many": "Fast fertig. {count} Punkte sind noch zu prüfen.",
    "start.almost.lead": "Was du mit deinen Rechten nicht siehst, steht unten.",
    "start.notAll": "Der Stand ließ sich nicht vollständig prüfen.",
    "start.notAll.lead": "Was sich nicht prüfen ließ, steht unten.",
    "start.noImages": "Fast fertig. Bilder lassen sich nicht einfügen.",
    "start.noMail": "Fast fertig. E-Mails gehen noch nicht raus.",
    "start.noMail.lead": "Warum, steht unten.",
    "start.mailOpen": "Fast fertig. Ob E-Mails hinausgehen, ist noch zu prüfen.",
    "start.doneThese": "Fertig. Diese Felder sind eingerichtet.",
    "start.readyButCheck": "Eingerichtet, mit offenen Punkten",
    "start.already": "Dieses Feld ist schon eingeschaltet.",
    "stage.failed": "nicht gelesen",
    "start.ready": "Schon fertig",
    "start.readyButTeam": "Wartet nur noch auf ein Team",
    "start.readyButSetting": "Wartet nur noch auf eine Einstellung",
    "start.elsewhere": "Fast fertig. Jetzt ist jemand anderes dran.",
    "start.elsewhere.lead": "Unten steht, was noch fehlt.",
    "start.setting": "Fast fertig. Eine Einstellung fehlt noch.",
    "start.setting.lead": "Wie du sie umstellst, steht unten.",
    "start.setting.still": "Die Einstellung ist noch nicht umgestellt.",
    "stage.waiting": "wartet auf jemand anderen",
    "team.ask": "Dir fehlt das Recht dafür. Bitte jemanden, der in dieser Umgebung Sicherheitsrollen vergeben darf, ein Team zu berechtigen.",
    "team.ask.goOn": "Mach inzwischen mit Schritt 4 weiter.",
    "team.ask.members": "Bitte jemanden, der Teams verwalten darf, Mitglieder hinzuzufügen.",
    "team.ask.setting": "Bitte jemanden, der in dieser Umgebung Sicherheitsrollen bearbeiten darf, diese Einstellung zu setzen.",
    "roles.empty.todo": "Füge einem berechtigten Team Mitglieder hinzu.",
    "team.stillNone": "Noch darf kein Team die Felder benutzen.",
    "trial.waits": "Ausprobieren geht, sobald ein Team die Felder benutzen darf.",
    "trial.waits.members": "Ausprobieren geht, sobald ein berechtigtes Team Mitglieder hat.",
    "card.noTeam": "Noch keines",
    "card.unclear": "Ob die letzte Änderung gespeichert ist, ist unklar.",
    "card.unseen": "Was das Feld kann, siehst du mit deinen Rechten nicht.",
    "card.unchecked": "Was das Feld kann, ließ sich nicht prüfen.",
    "card.noSender": "Für E-Mails ist kein Absender gewählt.",
    "card.sender": "Absender {sender}: {problem}",
    "card.wrong": "Noch nicht richtig eingestellt: {forms}.",
    "card.wrong.open": "In „Formulare“ ansehen",
    "start.waiting": "Danach geht es weiter mit: {columns}",
    "start.technical": "Technische Prüfung ansehen",
    "stage.installation": "Installation",
    "stage.field": "Textfeld einschalten",
    "stage.team": "Team berechtigen",
    "stage.form": "Feld auf das Formular setzen",
    "stage.trial": "Ausprobieren",
    "stage.allGood": "Alles in Ordnung",
    "stage.isDone": "erledigt",
    "stage.form.one": "Formular „{form}“",
    "stage.team.one": "{team}",
    "stage.team.many": "{count} Teams",
    "stage.trial.done": "Hat geklappt",
    "stage.goOn": "Du kannst trotzdem weitermachen.",
    "stage.installation.unknown": "Ob die Installation vollständig ist, siehst du mit deinen Rechten nicht.",
    "stage.field.unknown": "Welche Felder eingeschaltet sind, siehst du mit deinen Rechten nicht.",
    "stage.team.unknown": "Welche Teams die Felder benutzen dürfen, siehst du mit deinen Rechten nicht.",
    "stage.team.uncounted": "Ob die berechtigten Teams Mitglieder haben, siehst du mit deinen Rechten nicht.",
    "stage.team.unchecked": "Ob die Mitglieder berechtigter Teams die Felder benutzen können, siehst du mit deinen Rechten nicht.",
    "stage.form.unknown": "Ob das Feld auf einem Formular sitzt, siehst du mit deinen Rechten nicht.",
    "start.table": "In welcher Tabelle?",
    "start.field": "Welches Textfeld?",
    "start.choose": "Bitte wählen",
    "start.noField": "In dieser Tabelle gibt es kein weiteres Textfeld, das sich eignet.",
    "start.about.markdown": "Fett, Listen und Links, direkt im Feld.",
    "start.about.mentions": "Wer erwähnt wird, bekommt eine Nachricht in der App.",
    "start.about.mentions.email": "Wer erwähnt wird, bekommt eine E-Mail.",
    "start.about.mentions.both": "Wer erwähnt wird, bekommt eine Nachricht in der App und eine E-Mail.",
    "start.about.mentions.none": "Nachrichten sind für dieses Feld ausgeschaltet. Von einer Erwähnung erfährt niemand.",
    "start.willBeOn": "Eingeschaltet werden: {functions}.",
    "start.message": "{way}.",
    "start.message.asBefore": "{way} (so war es zuletzt eingestellt).",
    "start.message.inApp": "Nachricht: in der App",
    "start.message.email": "Nachricht: per E-Mail",
    "start.message.both": "Nachricht: in der App und per E-Mail",
    "start.nothing": "Schalte mindestens eines davon ein.",
    "start.pickFirst": "Wähle zuerst Tabelle und Feld.",
    "start.idle": "Eingeschaltet, aber ohne Wirkung: {columns}.",
    "start.idle.open": "Ansehen",
    "start.who": "Wer arbeitet mit dem Feld?",
    "start.others": "Alle anderen sehen weiter ein gewöhnliches Textfeld. Ihr Text geht nicht verloren.",
    "start.give": "{team} berechtigen …",
    "start.teamSearch": "Team suchen …",
    "start.moreTeams": "Es gibt weitere Teams. Suche nach dem Namen.",
    "start.noTeams": "Hier gibt es kein Team, das sich berechtigen lässt. Lege im Power Platform Admin Center eines an.",
    "start.emptyTeams": "Darf die Felder benutzen, hat aber keine Mitglieder: {teams}",
    "people.one": "1 Person",
    "people.many": "{count} Personen",
    "people.unknown": "Anzahl nicht lesbar",
    "trial.app": "Im App-Designer unter **Einstellungen → Features** die **In-App-Benachrichtigungen** einschalten.",
    "trial.open": "In der App einen Datensatz der Tabelle „{table}“ öffnen.",
    "trial.mention": "In „{field}“ ein **@** tippen, eine Person auswählen und speichern.",
    "trial.format": "In „{field}“ ein Wort fett setzen und speichern.",
    "trial.real": "Die Person bekommt eine echte Nachricht. Sag ihr kurz Bescheid.",
    "trial.nothing": "Noch ist nichts zu sehen. Speichere den Datensatz, warte einen Moment und prüfe dann noch einmal. Hilft das nicht, sieh unter „Hilfe“ nach.",
    "trial.unseen": "Ob das Feld schon benutzt wird, siehst du mit deinen Rechten nicht. Bitte prüfe es selbst:",
    "card.can": "Kann",
    "card.both": "Formatieren und erwähnen",
    "card.formats": "Formatieren",
    "card.formats.images": "Formatieren und Bilder einfügen",
    "card.both.images": "Formatieren, Bilder einfügen und erwähnen",
    "card.mentions": "Erwähnen",
    "card.told": "Nachricht",
    "card.told.app": "In der App",
    "card.told.email": "Per E-Mail",
    "card.told.both": "In der App und per E-Mail",
    "card.told.none": "Keine",
    "card.teams": "Teams, für alle Felder",
    "card.table": "in der Tabelle {table}",
    "card.change": "{column} ändern",

    "preview.field": "So sieht das Feld danach aus",
    "preview.style": "Normaler Text",
    "preview.bold": "F",
    "preview.italic": "K",
    "preview.mention": "@ Erwähnen",
    "preview.title": "Besuch am Donnerstag",
    "preview.text": "Der Kunde möchte den Vertrag **verlängern**.",
    "preview.task": "bereitet das Angebot vor.",
    "preview.message": "So kommt es an",
    "preview.open": "Öffnen",
    "preview.noSender": "Noch kein Absender",
    "preview.none": "Keine Nachricht",

    "columns.ask": "Jetzt prüfen: {column}",
    "columns.fileNote": "Einstellungen wandern nicht mit der Lösung in die nächste Umgebung. Vor dem Übernehmen siehst du, was sich ändert.",
    "columns.formOne": "Das Feld sitzt auf 1 Formular.",
    "columns.formMany": "Das Feld sitzt auf {all} Formularen.",
    "columns.forms": "{all} Formulare",
    "columns.formsWrong": "Auf einem Formular stimmt etwas nicht ({wrong} von {all}).",
    "columns.listHidden": "Die Liste aller eingeschalteten Felder sehen nur Systemadministratoren. Wähle Tabelle und Feld selbst.",
    "columns.noForm": "Das Feld sitzt noch auf keinem Formular.",
    "columns.none": "Kein passendes Textfeld gefunden.",
    "columns.own": "Deine Felder",
    "columns.ofTable": "Felder der Tabelle {table}",
    "columns.inTable": "Textfeld in der Tabelle {table}",
    "columns.more": "Alle Felder einer Tabelle ansehen",
    "columns.backToOwn": "Zurück zu deinen Feldern",
    "columns.pick": "Wähle ein Feld aus der Liste.",
    "columns.on.title": "„{column}“ einschalten?",
    "columns.on.kept": "Vorhandene Texte bleiben, wie sie sind.",
    "columns.on.imagesDropped": "„Bilder einfügen“ wartet unter „Felder“ und wird verworfen: Ohne „Text formatieren“ geht das nicht.",
    "columns.on.imagesGone": "„Bilder einfügen“ war vorgemerkt und ist verworfen: Ohne „Text formatieren“ geht das nicht.",
    "columns.noneEnabled": "Noch ist kein Feld eingerichtet.",
    "columns.pickFirst": "Wähle unten eine Tabelle.",
    "columns.save.title": "Änderungen speichern?",
    "columns.save.one": "Die Änderungen gelten sofort für alle, die mit dem Feld „{column}“ arbeiten.",
    "columns.save.many": "Die Änderungen gelten sofort für alle, die mit diesen Feldern arbeiten.",
    "columns.save.on": "Einschalten: {column}",
    "columns.save.off": "Ausschalten: {column}",
    "columns.save.change": "Ändern: {column}",
    "columns.save.offNote": "Beim Ausschalten bleiben Einstellungen, Vorlagen und Texte erhalten.",
    "columns.save.stops": "Ausgeschaltet werden: {functions}.",
    "columns.save.stopsAt": "Bei {column} werden ausgeschaltet: {functions}.",
    "columns.save.formattingOff":
      "Formatierung auszuschalten löscht zunächst nichts: Ein Text, den niemand ändert, hat seine Formatierung nach dem Wiedereinschalten zurück. Wird er in der Zwischenzeit geändert, kann sie für den ganzen Text verloren gehen: sofort, wenn im alten oder neuen Text jemand erwähnt ist, sonst frühestens nach {days} Tagen.",
    "columns.save.nobodyTold": "Nachrichten in der App und per E-Mail sind aus. So erfährt niemand von einer Erwähnung.",
    "columns.save.notifies": "Ab dann bekommen echte Personen eine Nachricht, sobald jemand sie erwähnt.",
    "columns.save.images": "Wer die Tabelle „{table}“ lesen darf, kann jedes eingefügte Bild öffnen, auch ohne Zugriff auf den Datensatz.",
    "columns.search": "Feld suchen …",
    "columns.switchSetting": "{setting} für {column}",
    "columns.who": "Nur Systemadministratoren und wer die Rolle „Ayonto Text – Verwaltung“ hat, können Felder einrichten.",
    "columns.listFailed": "Die Liste der eingeschalteten Felder ließ sich nicht lesen, sie ist unvollständig oder veraltet. {reason}",
    "columns.damagedRow": "Mindestens eine Einstellungszeile ist nicht lesbar.",
    "changes.one": "1 Änderung",
    "changes.many": "{count} Änderungen",
    "changes.unsaved": "Noch nicht gespeichert",
    "column.isOnAlready": "schon eingeschaltet",
    "column.noEffect": "Das Feld ist eingeschaltet, wirkt aber nicht: {reason}.",
    "column.off": "aus",
    "column.offKept": "aus, Einstellungen sind noch da",
    "column.on": "eingeschaltet",
    "column.switch": "Eingeschaltet",
    "column.onButUnsuitable": "eingeschaltet, wirkt nicht",
    "column.plain": "einfaches Textfeld",
    "column.nobodyTold": "niemand wird benachrichtigt",
    "column.unknown": "Stand unbekannt",
    "column.unknownYet": "Ob das Feld eingeschaltet ist, ist noch nicht gelesen.",
    "column.willBeOff": "wird ausgeschaltet",
    "column.willBeOn": "wird eingeschaltet",
    "unsuitable": "nicht geeignet: {reason}",
    "unsuitable.audit": "der Tabelle fehlen Angaben wie „Erstellt von“",
    "unsuitable.elastic": "diese Art Tabelle geht nicht",
    "unsuitable.gone": "das Feld gibt es hier nicht mehr",
    "unsuitable.richText": "hat schon einen eigenen Editor",
    "unsuitable.secured": "ist besonders geschützt",
    "unsuitable.table": "diese Art Tabelle wird nicht unterstützt",
    "unsuitable.virtual": "virtuelle Tabelle",

    "setting.enabled": "Feld",
    "setting.markdown.enabled": "Text formatieren",
    "setting.mentions.enabled": "Personen mit @ erwähnen",
    "setting.mentions.graceSeconds": "Wartezeit vor der Nachricht (Sekunden)",
    "setting.mentions.appId": "App für den Link",
    "setting.mentions.inApp.enabled": "Nachricht in der App",
    "setting.mentions.inApp.title": "Überschrift der Nachricht",
    "setting.mentions.inApp.body": "Text der Nachricht",
    "setting.mentions.inApp.expiryDays": "Verschwindet aus der App nach (Tagen)",
    "setting.mentions.email.enabled": "Nachricht per E-Mail",
    "setting.mentions.email.senderQueueId": "Absender der E-Mail",
    "setting.mentions.email.subject": "Betreff der E-Mail",
    "setting.mentions.email.body": "Text der E-Mail",
    "setting.mentions.email.linkText": "Text des Links in der E-Mail",
    "setting.mentions.teams.enabled": "Teams-Nachricht",
    "setting.mentions.teams.title": "Titel in Teams",
    "setting.mentions.teams.body": "Text in Teams",
    "setting.mentions.teams.linkText": "Text des Links in Teams",
    "setting.mentions.share.enabled": "Datensatz lesen lassen",
    "setting.mentions.maxPerInitiatorPerHour": "Erwähnungen je Person und Stunde",
    "setting.mentions.cooldownMinutes": "Pause bis zur nächsten Nachricht (Minuten)",
    "setting.mentions.maxRecipientsPerField": "Erwähnte Personen je Feld",
    "setting.mentions.retentionDays": "Aufbewahrung (Tage)",
    "setting.images.enabled": "Bilder einfügen",
    "setting.images.maxBytes": "Größte Bilddatei (Bytes)",
    "setting.images.maxPerField": "Bilder je Feld",
    "setting.images.allowedHosts": "Erlaubte Bildquellen",
    "setting.templates": "Vorlagen",

    "sentence.mentions.graceSeconds": "Die Nachricht geht {value} Sekunden nach der Auswahl hinaus.",
    "sentence.mentions.inApp.expiryDays": "Sie verschwindet nach {value} Tagen aus der App.",
    "sentence.mentions.cooldownMinutes": "Dieselbe Person bekommt frühestens nach {value} Minuten die nächste Nachricht.",
    "sentence.mentions.maxPerInitiatorPerHour": "Eine Person kann in einer Stunde höchstens {value} andere erwähnen.",
    "sentence.mentions.maxRecipientsPerField": "In einem Feld lassen sich höchstens {value} Personen erwähnen.",

    "settings.columnOff": "Das Feld ist aus. Schalte es ein, um die Einstellungen zu ändern. Gespeichert bleiben sie auch so.",
    "settings.nobodyTold": "Beides ist aus. So erfährt niemand von einer Erwähnung.",
    "settings.defaults": "Ein leeres Feld heißt: Es gilt der Standardtext, der grau darin steht, in der Sprache der erwähnten Person.",
    "settings.more": "Weitere Einstellungen",
    "settings.what": "Was soll das Feld können?",
    "settings.how": "Wie erfährt die Person davon?",
    "settings.inApp": "In der App",
    "settings.email": "Per E-Mail",
    "settings.about.mentions": "Wer erwähnt wird, erfährt davon.",
    "settings.about.images": "PNG, JPG und GIF bis 10 MB. Wer in dieser Umgebung die Tabelle „{table}“ lesen darf, kann jedes Bild öffnen.",
    "settings.images.needsFormat": "Geht nur zusammen mit „Text formatieren“.",
    "settings.images.noTable": "In dieser Umgebung fehlt die Tabelle „{table}“. Bilder lassen sich dann nicht einfügen.",
    "images.table": "Rich-Text-Anhang",
    "settings.about.inApp": "Als Nachricht unter der Glocke.",
    "settings.about.email": "Kommt von einer Warteschlange (gemeinsames Postfach).",
    "settings.about.share": "Wer ihn bisher nicht öffnen darf, bekommt Lesezugriff.",
    "settings.texts": "Texte anpassen",
    "settings.technical": "Technische Angaben",
    "settings.placeholders": "Einfügen in „{setting}“:",
    "settings.insert": "{meaning} einfügen in „{setting}“",
    "placeholder.actor": "Person",
    "placeholder.record": "Datensatz",
    "placeholder.table": "Tabelle",
    "placeholder.field": "Feld",
    "hint.length": "Höchstens {max} Zeichen.",
    "hint.cut": "Mit eingesetzten Platzhaltern kürzt die Zustellung auf {max}.",
    "hint.plain": "Nur reiner Text, HTML kommt als Text an.",
    "hint.range": "{min} bis {max}, Vorgabe {default}.",
    "hint.graceSeconds": "Beim Speichern und beim Verlassen des Felds geht sie sofort hinaus.",
    "hint.cooldownMinutes": "Gemeint ist derselbe Datensatz.",
    "hint.maxPerInitiatorPerHour": "Über alle Felder gezählt.",
    "hint.maxRecipientsPerField": "Gezählt werden Erwähnungen, die noch offen sind.",
    "hint.appId": "Id der App, in der der Link den Datensatz öffnet. Sie steht hinter appid= in der Adresszeile der App. Leer: keine bestimmte App.",
    "hint.senderQueueId": "Id einer Warteschlange dieser Umgebung. Sie steht hinter id= in der Adresszeile, wenn die Warteschlange geöffnet ist.",
    "hint.sender": "Eine aktive Warteschlange mit E-Mail-Adresse.",
    "problem.length": "Zu lang: {count} Zeichen, erlaubt sind höchstens {max}.",
    "problem.number": "Trage eine ganze Zahl von {min} bis {max} ein.",
    "problem.queue": "Das ist keine Id. Sie sieht so aus: 00000000-0000-0000-0000-000000000000.",
    "problem.senderMissing": "E-Mail ist an, und der Absender fehlt.",
    "warning.placeholder": "Kein Platzhalter und bleibt so in der Nachricht stehen: {names}",
    "warning.app": "Das sieht nicht wie die Id einer App aus. Der Link in der Nachricht führt dann womöglich nirgendwohin.",
    "sender.none": "Kein Absender",
    "sender.choose": "Bitte wählen",
    "sender.noneHere": "Hier gibt es keine aktive Warteschlange mit E-Mail-Adresse.",
    "sender.good": "Kann E-Mails senden.",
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
    "saved.waiting.one": "Noch nicht gespeichert: 1 andere Änderung an diesem Feld. Sie wartet unter „Felder“.",
    "saved.waiting.many": "Noch nicht gespeichert: {count} andere Änderungen an diesem Feld. Sie warten unter „Felder“.",
    "saved.together": "Noch nichts gespeichert. Zum Einschalten gehört auch, was hier schon wartet. Prüfe es und speichere.",
    "saved.invalid": "Noch nichts gespeichert. Berichtige zuerst:",
    "saved.invalid.line": "{column}, {setting}: {problem}",
    "saved.failed": "Nicht gespeichert: {column}. {reason}",
    "saved.conflict": "Nicht gespeichert: {column}. Jemand anderes hat die Einstellungen inzwischen geändert:",
    "columns.save.meanwhile": "{column}: Seit dem letzten Lesen ist auch das anders:",
    "saved.replaced": "Gespeichert, aber mit Vorsicht: {column}. Jemand anderes hat dasselbe Feld im selben Moment zum ersten Mal eingerichtet. Diese Einstellungen hat deine Speicherung ersetzt.",
    "saved.uncertain": "Unklar: {column}. Dataverse hat nicht geantwortet. Klicke auf „Jetzt prüfen“, bevor du es noch einmal versuchst.",
    "saved.notTried": "Nicht versucht: {column}",
    "conflict.nowOn": "Das Feld ist jetzt eingeschaltet.",
    "conflict.nowOff": "Das Feld ist jetzt ausgeschaltet.",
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

    "download.done": "Heruntergeladen. Felder in der Datei: {count}",
    "download.nothing": "Es gibt keine Einstellungen zum Herunterladen.",
    "download.noVersion": "Die Version der Lösung ist nicht lesbar. Ohne sie entsteht keine Datei.",
    "download.notRead": "Nichts heruntergeladen, weil sich der aktuelle Stand nicht lesen ließ. {reason}",
    "file.damaged": "Die Datei ist beschädigt. Es wurde nichts übernommen.",
    "file.empty": "Die Datei enthält keine Felder.",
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
    "import.noColumn": "Dieses Feld gibt es hier nicht.",
    "import.noTable": "Diese Tabelle gibt es hier nicht.",
    "import.unknown": "Version {version} kennt diese Einstellungen nicht und wird sie wohl ablehnen: {names}",
    "import.unknownRefused": "Das Plug-in lehnt die Einstellungen ab, weil Version {version} diese noch nicht kennt: {names}",
    "import.senderPick": "Eine Warteschlange gilt nur in ihrer eigenen Umgebung. Wähle den Absender, der hier gilt. Vorher lässt sich dieses Feld nicht übernehmen.",
    "import.senderOnly": "Bis auf den Absender schon gleich",
    "import.senderType": "Eine Warteschlange gilt nur in ihrer eigenen Umgebung. Sieh nach, ob diese hier stimmt, oder trage die Id einer anderen ein.",
    "import.save.title": "Einstellungen übernehmen?",
    "import.save.on": "Übernehmen, eingeschaltet: {column}",
    "import.save.off": "Übernehmen, ausgeschaltet: {column}",
    "import.save.note": "Die Einstellungen der Datei ersetzen die Einstellungen dieser Umgebung, auch die Vorlagen.",

    "forms.wrong": "{wrong} von {all} falsch eingestellt",
    "forms.right": "{all} von {all} richtig eingestellt",
    "forms.without": "Eingeschaltete Felder ohne Formular: {without}",
    "forms.title": "Formulare",
    "forms.title.good": "Alle Formulare sind richtig eingestellt",
    "forms.title.one": "Ein Formular braucht dich noch",
    "forms.title.many": "{count} Formulare brauchen dich noch",
    "forms.lead": "Alle Formulare der Tabellen, in denen du ein Feld eingeschaltet hast.",
    "forms.lead.table": "Alle Formulare der Tabelle {table}, auf denen Ayonto Mention sitzt.",
    "forms.more": "Formulare einer anderen Tabelle ansehen",
    "forms.guide.name": "Anleitung für {column}",
    "forms.guide.more": "„{column}“ auf ein weiteres Formular setzen",
    "forms.repair.name": "Formular „{form}“ korrigieren …",
    "forms.notFound": "„{column}“ trägt noch auf keinem Formular der Tabelle {table} die Komponente Ayonto Mention. Geh die Punkte noch einmal durch und speichere das Formular.",
    "forms.notFoundUnreadable": "„{column}“ wurde auf keinem Formular der Tabelle {table} mit der Komponente Ayonto Mention gefunden. Mindestens ein Formular ließ sich aber nicht auswerten.",
    "forms.onlyDraft": "Auf dem Formular „{form}“ ist alles gespeichert, aber noch nicht veröffentlicht. Klicke im Formulardesigner auf „Speichern und veröffentlichen“ und prüfe dann noch einmal.",
    "forms.open": "Zu den Formularen",
    "forms.pick.todo": "Wähle unter „Formulare“ eine Tabelle.",
    "forms.noColumn": "Noch ist kein Feld eingeschaltet.",
    "forms.noTable": "Noch ist kein Feld eingeschaltet.",
    "forms.none": "Auf keinem Formular gefunden.",
    "forms.unreadable": "Mindestens ein Formular ließ sich nicht auswerten.",
    "forms.unreadable.one": "Dieses Formular ließ sich nicht auswerten. Prüfe es im Formulardesigner.",
    "forms.pickNote": "Ohne Auswahl erscheinen alle Tabellen mit eingeschalteten Feldern.",
    "forms.passOn": "Nur wer Anpassungen vornehmen darf, kann Formulare ändern. Gib diese Anleitung an so jemanden weiter.",
    "forms.who": "Nur wer Anpassungen vornehmen darf, etwa mit der Rolle „Systemanpasser“, kann Formulare ändern.",
    "forms.columnOff": "Das Feld ist nicht eingeschaltet.",
    "forms.isRight": "Richtig eingestellt",
    "forms.isPlain": "Noch ein gewöhnliches Textfeld",
    "forms.isWrong.both": "Zwei Werte stimmen nicht",
    "forms.isWrong.one": "Ein Wert stimmt nicht",
    "forms.values": "Werte ansehen",
    "forms.places": "an {wrong} von {all} Stellen",
    "forms.byHand": "Auf diesem Formular fehlt eine der beiden Einstellungen oder sie steht doppelt. Stelle sie im Formulardesigner ein.",
    "forms.byHand.short": "Im Formulardesigner einstellen.",
    "forms.notCustomizable": "Das Formular ist gegen Anpassungen gesperrt.",
    "forms.inDevelopment": "In der Entwicklungsumgebung korrigieren.",
    "forms.gone": "Das Formular gibt es nicht mehr.",
    "forms.changedMeanwhile": "Jemand hat das Formular gerade geändert. Es wurde nichts geschrieben. Sieh dir den neuen Stand an und versuche es noch einmal.",
    "forms.repaired": "„{form}“ ist richtig eingestellt und veröffentlicht.",
    "forms.stillWrong": "„{form}“ ist veröffentlicht, aber noch nicht richtig eingestellt. Prüfe es im Formulardesigner.",
    "forms.notPublished": "Das Formular ist geändert, aber nicht veröffentlicht. Veröffentliche die Tabelle in Power Apps. {reason}",
    "forms.repair.title": "Formular „{form}“ korrigieren?",
    "forms.repair.recordId": "Datensatz-ID wird an {value} gebunden.",
    "forms.repair.recordTable": "Tabellenname wird fest auf {value} gesetzt.",
    "forms.repair.places": "Die Komponente steht hier {all}-mal, etwa für Web und Smartphone, davon {wrong}-mal falsch. Alles andere bleibt, wie es ist.",
    "forms.repair.onlyPublish": "Der gespeicherte Entwurf ist schon richtig. Er wird nur noch veröffentlicht.",
    "forms.repair.openChanges": "Das Formular hat gespeicherte Änderungen, die noch nicht veröffentlicht sind. Sie werden mit veröffentlicht.",
    "forms.repair.publishes": "Veröffentlicht wird die ganze Tabelle „{table}“, auch andere offene Änderungen an ihr.",
    "forms.repair.designer": "Schließe vorher den Formulardesigner. Sonst überschreibt er die Korrektur beim nächsten Speichern.",
    "forms.repair.unmanaged":
      "Ob das Formular hier schon angepasst ist, war nicht festzustellen. In Test und Produktion entsteht dabei eine nicht verwaltete Anpassung, die über der verwalteten Lösung liegt. Formulare gehören in der Entwicklungsumgebung korrigiert.",
    "forms.onlyManaged": "nur aus verwalteter Lösung",
    "forms.repair.nothingElse": "Alles andere am Formular bleibt, wie es ist.",
    "forms.removedInDraft": "Im gespeicherten Entwurf ist die Komponente von einem Feld dieses Formulars entfernt worden. Es wurde nichts geändert. Öffne das Formular im Formulardesigner, prüfe den Entwurf und veröffentliche ihn dort.",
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
    "designer.openApps": "Power Apps öffnen",
    "designer.1": ", dann **Tabellen → {table} → Formulare**.",
    "designer.2": "Ein Formular öffnen und das Feld **{field}** anklicken. Fehlt es dort, zuerst einfügen.",
    "designer.3": "Rechts unter **Komponenten** die Komponente **Ayonto Mention** hinzufügen.",
    "designer.4": "Diese zwei Werte eintragen:",
    "designer.5": "Speichern und veröffentlichen.",
    "designer.byHand": "Stattdessen hier von Hand einsetzen",
    "designer.bySolution": "Das Formular kommt mit einer Lösung",
    "designer.solution": "Am sichersten kommt das Formular mit eurer Lösung hierher.",
    "designer.solution.1": "In der Entwicklungsumgebung diese Seite öffnen und dort Schritt 4 erledigen.",
    "designer.solution.2": "Dort eure Lösung mit dem Formular exportieren.",
    "designer.solution.3": "Die Lösung hier importieren.",
    "designer.recordId": "„An Tabellenspalte binden“ wählen und diese Spalte suchen",
    "designer.recordTable": "im Feld „Statischer Wert“ eintippen",
    "copy.name": "{value} kopieren",
    "copy.done": "{value} ist kopiert.",
    "copy.failed": "Kopieren ging nicht. Der Wert ist {value}.",

    "access.search": "Team oder Person suchen …",
    "access.title": "Wer darf mit den Feldern arbeiten?",
    "access.lead": "Gilt für alle eingeschalteten Felder. Alle anderen sehen ein gewöhnliches Textfeld.",
    "access.may.user": "Felder benutzen",
    "access.may.admin": "Felder einrichten",
    "access.person": "Person",
    "access.role": "Rolle in Dataverse: {role}",
    "access.give.user": "Alle Mitglieder dürfen danach die Felder benutzen.",
    "access.give.admin": "Alle Mitglieder dürfen danach die Felder einrichten.",
    "access.give.unchecked.user": "Ob die Mitglieder die Felder damit benutzen können, ließ sich nicht prüfen.",
    "access.give.unchecked.admin": "Ob die Mitglieder die Felder damit einrichten können, ließ sich nicht prüfen.",
    "access.give.notInherited.admin": "Die Mitglieder berechtigter Teams können die Felder noch nicht einrichten.",
    "access.inheritance.unchecked": "Ob die Mitglieder berechtigter Teams die Felder benutzen können, ließ sich nicht prüfen.",
    "access.take.user": "Die Mitglieder dürfen die Felder danach nicht mehr benutzen.",
    "access.take.admin": "Die Mitglieder dürfen die Felder danach nicht mehr einrichten.",
    "access.note": "Einzelne Personen berechtigst du im Power Platform Admin Center. Zugriffsteams erscheinen hier nicht.",
    "access.who": "Nur wer in der Umgebung Sicherheitsrollen vergeben darf, kann Teams berechtigen.",
    "access.nobody": "Noch darf kein Team die Felder benutzen. Schalte unten mindestens eines ein. Systemadministratoren arbeiten auch ohne diese Einstellung.",
    "access.more": "Es erscheinen höchstens {count} Teams und {count} Personen. Suche nach dem Namen, um weitere zu sehen.",
    "access.isDefault": "Standardteam",
    "access.disabled": "deaktiviert",
    "access.direct": "direkt zugewiesen",
    "access.noCopy": "Die Rolle fehlt in dieser Einheit.",
    "access.switch": "{may}: {team}",
    "access.give.title": "{team} berechtigen?",
    "access.take.title": "{team} den Zugriff nehmen?",
    "access.members.count": "Mitglieder des Teams: {count}",
    "access.members.unknown": "Wie viele Mitglieder das Team hat, ist nicht lesbar.",
    "access.defaultTeam": "Das ist das Standardteam. Zu ihm gehören alle Benutzer der Einheit „{unit}“.",
    "access.give.adminNote": "Alle Mitglieder schalten dann Felder für die ganze Umgebung ein und aus.",
    "access.give.adminCheck": "Alle Mitglieder dieses Teams sollen Ayonto Mention verwalten.",
    "access.take.note": "Wer nur über dieses Team Zugriff hat, verliert ihn sofort.",
    "access.take.copies": "Das Team hat die Rolle über {count} Unternehmenseinheiten. Alle {count} Zuweisungen werden entzogen.",
    "access.take.foreign": "Zurückgeben kann diese Seite nur die Rolle der eigenen Einheit „{unit}“.",
    "access.given.user": "{team} darf jetzt die Felder benutzen.",
    "access.given.admin": "{team} darf jetzt die Felder einrichten.",
    "access.givenButSetting.user": "{team} hat die Rolle. Eine Einstellung fehlt noch: Erst dann dürfen die Mitglieder die Felder benutzen. {how}",
    "access.givenButSetting.admin": "{team} hat die Rolle. Eine Einstellung fehlt noch: Erst dann dürfen die Mitglieder die Felder einrichten. {how}",
    "access.givenUnchecked.user": "{team} hat die Rolle. Ob die Mitglieder die Felder damit benutzen können, ließ sich nicht prüfen.",
    "access.givenUnchecked.admin": "{team} hat die Rolle. Ob die Mitglieder die Felder damit einrichten können, ließ sich nicht prüfen.",
    "access.taken.user": "{team} darf die Felder nicht mehr benutzen.",
    "access.taken.admin": "{team} darf die Felder nicht mehr einrichten.",
    "access.takenPartly": "{team}: „{may}“ ist noch eingeschaltet. Entzogen sind {gone} von {count} Zuweisungen der Rolle. {reason}",
    "access.failed": "{team}: An „{may}“ hat sich nichts geändert. {reason}",

    "dialog.where.production": "Du änderst die Produktion: **{name}**",
    "dialog.where.sandbox": "Umgebung: **{name}**, Sandbox",
    "dialog.where.unknown": "Umgebung: **{name}**. Ob das die Produktion ist, war nicht festzustellen.",

    "help.title": "Wobei brauchst du Hilfe?",
    "help.lead": "Tippe ein Stichwort oder einen Fehlercode ein.",
    "help.search": "Suchen",
    "help.search.example": "zum Beispiel Nachricht",
    "help.nothing": "Dazu gibt es hier nichts. Versuche ein anderes Wort.",
    "help.toFields": "Zu den Feldern",
    "help.toAccess": "Zum Zugriff",
    "help.toForms": "Zu den Formularen",
    "help.plain": "Das Feld sieht aus wie ein gewöhnliches Textfeld",
    "help.plain.1": "Das Feld ist nicht eingeschaltet.",
    "help.plain.2": "Die Person gehört zu keinem Team, das die Felder benutzen darf.",
    "help.plain.3": "Auf dem Formular fehlt die Komponente, oder ihre Werte stimmen nicht.",
    "help.message": "Eine Nachricht kommt nicht an",
    "help.message.2": "Bei E-Mail: Prüfe unter „Felder“ das Postfach des Absenders.",
    "help.message.3": "Dieselbe Person bekommt zum selben Datensatz nicht sofort die nächste Nachricht. Die Pause steht unter „Felder“ bei den weiteren Einstellungen.",
    "help.list": "Beim @ erscheint keine Liste",
    "help.list.1": "Das Erwähnen ist für dieses Feld aus.",
    "help.list.2": "Ein @ mitten im Wort öffnet keine Liste. Setze ein Leerzeichen davor.",
    "help.marks": "Lesen, Bearbeiten und die Formatzeichen",
    "help.marks.text": "Lesen und Bearbeiten geschieht im selben Feld. Klicke hinein und schreibe los. Wer die Formatzeichen sehen will, klickt in der Leiste auf „Formatzeichen zeigen“.",
    "help.images": "Bilder im Text",
    "help.images.text": "Mit „Bilder einfügen“ unter „Felder“ sind PNG, JPG und GIF bis 10 MB erlaubt. Jedes Bild liegt in der Tabelle „{table}“ (msdyn_richtextfile). Wer sie lesen darf, kann jedes Bild öffnen, auch ohne Zugriff auf den Datensatz.",
    "help.images.name": "Im gewöhnlichen Text steht dafür „[Bild: Dateiname (Kennung)]“. Mit der Kennung findest du das Bild in der Tabelle.",
    "help.images.kept": "Ein eingefügtes Bild bleibt gespeichert, auch wenn du es wieder aus dem Text nimmst oder Ayonto Mention entfernst.",
    "help.images.photos": "Fotos werden unverändert abgelegt, samt Aufnahmeort, wenn das Telefon ihn speichert.",
    "help.text": "Was steht im gewöhnlichen Text?",
    "help.text.text": "Im Datensatz bleibt immer reiner Text, auch beim Drucken und beim PDF-Export. Die Formatierung liegt getrennt davon.",
    "help.next": "Einstellungen in die nächste Umgebung bringen",
    "help.next.1": "Importiere dort zuerst Ayonto Mention als verwaltete Lösung.",
    "help.next.2": "Importiere danach eure Lösung mit den Formularen.",
    "help.next.3": "Lade die Einstellungen hier unter „Felder“ herunter und lies die Datei dort unter „Felder“ ein.",
    "help.next.4": "Berechtige dort zum Schluss die Teams. Auch das wandert nicht mit der Lösung.",
    "help.next.why": "Andersherum bricht der Import ab, weil das Formular eine Komponente nennt, die es dort noch nicht gibt.",

    "help.uninstall": "Ayonto Mention entfernen",
    "help.uninstall.intro": "Die Seite liest den Stand jedes Mal neu. Du kannst sie schließen und später weitermachen. Waren E-Mails eingeschaltet, vergehen bis zu gut {hours} Stunden, bis die letzte abgeschlossen ist.",
    "help.uninstall.download": "Lade zuerst unter „Felder“ die Einstellungen herunter, falls du sie noch einmal brauchst. Schritt 1 ändert sie, und am Ende sind sie gelöscht.",
    "help.uninstall.found": "Ayonto Mention sitzt noch auf Formularen: {count}",
    "help.uninstall.nothing": "Ayonto Mention wurde auf keinem Formular gefunden.",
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
    "uninstall.mentions": "Erwähnungen in allen Feldern ausschalten",
    "uninstall.mentions.open": "Eingeschaltet: {column}",
    "uninstall.mentions.done": "In keinem Feld sind Erwähnungen eingeschaltet.",
    "uninstall.mentions.unknown": "Nicht prüfbar. Du siehst nicht alle Einstellungen.",
    "uninstall.mentions.title": "Erwähnungen ausschalten?",
    "uninstall.mentions.note": "Danach lässt sich niemand mehr erwähnen. Die Formatierung und alle anderen Einstellungen bleiben.",
    "uninstall.mentions.off": "Erwähnungen ausgeschaltet: {column}",
    "uninstall.mentions.unsuitable": "{column}: Das Feld ist nicht mehr geeignet. Schalte es unter „Felder“ ganz aus.",
    "uninstall.mentions.finished": "Erwähnungen ausgeschaltet.",
    "uninstall.mentions.partly": "Nicht in jedem Feld ausgeschaltet.",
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
    "uninstall.cleanup.versions": "Es leert auch formatierte Fassungen, die seit mehr als {days} Tagen nicht mehr zu ihrem Text gehören, und alle von Feldern, die nicht mehr geeignet sind.",
    "uninstall.cleanup.early": "Zustellungen, die noch keine {hours} Stunden offen sind, stößt es nicht an. Danach beginnt {minutes} Minuten lang kein neuer Lauf, auch nicht für die E-Mails.",
    "uninstall.cleanup.time": "Das kann mehrere Aufrufe brauchen. Dazwischen liegen {seconds} Sekunden.",
    "uninstall.cleanup.calls": "Das Aufräumen läuft. Aufrufe bisher: {calls}",
    "uninstall.cleanup.finished": "Der Lauf ist durch. Die Zustellung arbeitet jetzt im Hintergrund weiter. Sieh in ein paar Minuten mit „Jetzt prüfen“ nach.",
    "uninstall.cleanup.skipped": "Es begann kein neuer Lauf.",
    "uninstall.cleanup.elsewhere": "Zur selben Zeit hat jemand anderes aufgeräumt und den Lauf übernommen. Sieh in ein paar Minuten mit „Jetzt prüfen“ nach.",
    "uninstall.cleanup.other": "Gerade räumt schon jemand anderes auf. Versuche es in einer Minute noch einmal.",
    "uninstall.cleanup.next": "Ein neuer Lauf beginnt frühestens {time}.",
    "uninstall.delivery.off": "Die Zustellung ist ausgeschaltet. Ohne sie wird das nie fertig. Schalte sie wieder ein. Welcher Schritt fehlt, steht bei „Start“ unter „Technische Prüfung ansehen“.",
    "uninstall.forms": "Ayonto Mention von allen Formularen nehmen",
    "uninstall.forms.text": "Entferne es im Formulardesigner und veröffentliche die Formulare. Vorher lässt sich die Lösung nicht löschen.",
    "uninstall.own": "Eigenes auf der Tabelle ayonto_text entfernen",
    "uninstall.own.text": "Eigene Ansichten, Flows oder Berichte halten die Deinstallation sonst auf.",
    "uninstall.solution": "Lösung löschen",
    "uninstall.solution.text": "Erst, wenn alles darüber erledigt ist. Das löscht auch die Tabelle ayonto_text mit allen Einstellungen, Vorlagen und der gespeicherten Formatierung. Der reine Text in deinen Feldern bleibt. Eingefügte Bilder bleiben in der Tabelle „{table}“.",
    "help.codes": "Fehlercodes",

    "reason.code": "{text} ({code})",
    "reason.otherCode": "Das Plug-in lehnt ab: {code}",
    "reason.noAnswer": "Dataverse hat nicht geantwortet.",
    "reason.noEffect": "Dataverse hat zugestimmt, aber nichts geändert.",
    "reason.noRight": "Dir fehlt das Recht dafür.",
    "reason.signedOut": "Deine Anmeldung ist abgelaufen. Lade die Seite neu.",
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
    "code.COLUMN_NOT_ENABLED": "Das Feld ist nicht eingeschaltet.",
    "code.COLUMN_NOT_SUPPORTED": "Dieses Feld ist nicht geeignet, etwa weil es schon einen eigenen Editor hat oder besonders geschützt ist.",
    "code.HOST_NOT_READABLE": "Du darfst den Datensatz oder das Feld nicht lesen.",
    "code.HOST_NOT_WRITABLE": "Du darfst den Datensatz oder das Feld nicht ändern.",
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
    "code.MENTIONS_DISABLED": "Erwähnungen sind für dieses Feld aus.",
    "code.RECIPIENT_INVALID": "Diese Person lässt sich nicht erwähnen.",
    "code.LIMIT_INITIATOR_HOUR": "Du hast in dieser Stunde zu viele Personen erwähnt.",
    "code.LIMIT_COOLDOWN": "Diese Person wurde gerade erst benachrichtigt.",
    "code.LIMIT_RECIPIENTS_FIELD": "In diesem Feld sind zu viele Personen erwähnt.",
    "code.IMAGES_DISABLED": "Bilder sind für dieses Feld aus.",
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
    "page.name": "Set up Ayonto Mention",
    "page.language": "Language",
    "page.areas": "Areas",
    "area.overview": "Start",
    "area.columns": "Fields",
    "area.forms": "Forms",
    "area.access": "Access",
    "area.help": "Help",
    "environment.production": "Production",
    "environment.sandbox": "Sandbox",
    "environment.unknown": "Unknown kind of environment",

    "button.again": "Try again",
    "button.another": "Set up another field",
    "button.first": "Set up the first field",
    "button.change": "Change",
    "button.goOn": "Go on",
    "button.checkNow": "Check now",
    "button.cleanUp": "Clean up …",
    "button.cleanUpNow": "Clean up",
    "button.mentionsOff": "Switch off …",
    "button.mentionsOffNow": "Switch off",
    "button.revoke": "Take back …",
    "button.revokeNow": "Take back",
    "button.stop": "Stop",
    "button.stopping": "Stopping …",
    "button.cancel": "Cancel",
    "button.copy": "Copy",
    "button.discard": "Discard",
    "button.download": "Download settings",
    "button.downloadNext": "Download for the next environment",
    "button.findForms": "Find affected forms",
    "button.giveNow": "Give access",
    "button.guide": "Guide",
    "button.openFile": "Read in a settings file …",
    "start.fileFrom": "You download the file in the other environment under “Fields”.",
    "button.repair": "Correct …",
    "button.repairNow": "Correct and publish",
    "button.save": "Save …",
    "button.saveNow": "Save",
    "button.switchOn": "Switch on …",
    "button.switchOnNow": "Switch on",
    "button.takeNow": "Take away",
    "button.takeOver": "Take over …",
    "button.takeOverNow": "Take over",

    "head.check": "Check",
    "head.code": "Code",
    "head.column": "Field",
    "head.form": "Form",
    "head.forms": "Forms",
    "head.meaning": "Meaning",
    "head.recordId": "Record id",
    "head.recordTable": "Table name",
    "head.state": "State",
    "head.take": "Take over",
    "head.todo": "What to do",
    "head.whatChanges": "What changes",
    "head.who": "Team",

    "filter.teams": "All teams",
    "filter.withRole": "With access",

    "list.empty": "Nothing found.",
    "list.loading": "Reading …",
    "load.failed": "This could not be read. {reason}",
    "table.label": "Table",
    "table.loading": "Reading tables …",
    "table.placeholder": "Pick a table …",
    "name.column": "{label} ({table})",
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

    "lock.note": "Nothing can be changed right now, because something is wrong with the installation.",
    "lock.open": "What to do",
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
    "roles.notInherited.todo": "In the Power Platform admin center, open the environment, then “Settings” → “Users + permissions” → “Security roles”. Set “Member's privilege inheritance” of both roles to “Direct User (Basic) access level and Team privileges”. Otherwise a role that only a team has takes no effect.",
    "roles.nobody": "No team and no person can use the fields yet. System administrators always can.",
    "roles.nobody.todo": "Give a team access",
    "cleanup.last": "Last run {when}",
    "cleanup.none": "No run yet",
    "cleanup.overdue": "{run}, overdue",
    "cleanup.overdue.todo": "Open a field with Ayonto Mention, and the next run starts by itself.",
    "cleanup.overdueHidden": "{run}. Only administrators see whether the clean-up is overdue.",
    "cleanup.notNeeded": "Not needed yet, no field is switched on.",
    "cleanup.noColumn": "You cannot see which fields are switched on.",
    "cleanup.noColumn.todo": "Open a field that is switched on under “Fields” and choose “Check now”.",
    "overview.note": "If a step is not as it should be or the key is not ready, every button that writes is locked. Only the step delivery locks nothing, because all it does is deliver mentions. Whoever may not read something sees “not checkable” and not red.",

    "plain.askAdmin": "Ask a system administrator for help. The details are at the very bottom under “Show the technical checks”.",
    "plain.cleanup": "The regular clean-up is overdue.",
    "plain.key": "A part of the installation is not ready.",
    "plain.keyBuilding": "The installation is not quite finished yet.",
    "plain.notInherited": "Members of teams with access cannot use the fields yet.",
    "plain.roles": "A part of the installation is missing: the roles you give teams access with.",
    "plain.silent": "Ayonto Mention did not answer a request.",
    "plain.steps": "A part of Ayonto Mention is missing or switched off.",
    "plain.unmanaged": "A development version of Ayonto Mention is installed here.",
    "plain.unmanaged.todo": "That is fine in development. Test and production should have the managed solution.",
    "plain.wait": "Wait a few minutes and then check again.",

    "start.checking": "Checking the state …",
    "start.broken": "Something is wrong with the installation.",
    "start.first": "{count} more steps, and your first field is ready.",
    "start.another": "{count} more steps, and your next field is ready.",
    "start.aField": "{count} more steps, and a field is ready.",
    "start.more": "{count} more steps.",
    "start.last": "Just one more step.",
    "start.done": "Done. The field is set up.",
    "start.done.all": "Whoever has access can work with it right away.",
    "start.done.team": "{team} can use “{field}” from now on.",
    "start.doneMany": "Done. All fields are set up.",
    "start.noRights": "You lack the rights to set this up.",
    "start.unchecked": "The installation could not be checked completely.",
    "start.almost.one": "Almost done. One point is still to be checked.",
    "start.almost.many": "Almost done. {count} points are still to be checked.",
    "start.almost.lead": "What your rights do not let you see is listed below.",
    "start.notAll": "Not everything could be checked.",
    "start.notAll.lead": "What could not be checked is listed below.",
    "start.noImages": "Almost done. Images cannot be added.",
    "start.noMail": "Almost done. E-mails do not go out yet.",
    "start.noMail.lead": "It says below why.",
    "start.mailOpen": "Almost done. Whether e-mails go out is still to be checked.",
    "start.doneThese": "Done. These fields are set up.",
    "start.readyButCheck": "Set up, with open points",
    "start.already": "This field is switched on already.",
    "stage.failed": "not read",
    "start.ready": "Already finished",
    "start.readyButTeam": "Only waiting for a team",
    "start.readyButSetting": "Only waiting for a setting",
    "start.elsewhere": "Almost done. Now it is somebody else's turn.",
    "start.elsewhere.lead": "What is still missing is listed below.",
    "start.setting": "Almost done. One setting is still missing.",
    "start.setting.lead": "Below it says how to change it.",
    "start.setting.still": "The setting has not been changed yet.",
    "stage.waiting": "waiting for somebody else",
    "team.ask": "You lack the right for this. Ask somebody who may assign security roles in this environment to give a team access.",
    "team.ask.goOn": "Go on with step 4 meanwhile.",
    "team.ask.members": "Ask somebody who may manage teams to add members.",
    "team.ask.setting": "Ask somebody who may edit security roles in this environment to change this setting.",
    "roles.empty.todo": "Add members to a team with access.",
    "team.stillNone": "No team has access yet.",
    "trial.waits": "You can try it as soon as a team has access.",
    "trial.waits.members": "You can try it as soon as a team with access has members.",
    "card.noTeam": "None yet",
    "card.unclear": "It is unclear whether the last change was saved.",
    "card.unseen": "With your rights you cannot see what the field can do.",
    "card.unchecked": "What the field can do could not be checked.",
    "card.noSender": "No sender is chosen for e-mails.",
    "card.sender": "Sender {sender}: {problem}",
    "card.wrong": "Not set up right yet: {forms}.",
    "card.wrong.open": "Take a look in “Forms”",
    "start.waiting": "After that, this is next: {columns}",
    "start.technical": "Show the technical checks",
    "stage.installation": "Installation",
    "stage.field": "Switch on a text field",
    "stage.team": "Give a team access",
    "stage.form": "Put the field on the form",
    "stage.trial": "Try it out",
    "stage.allGood": "All fine",
    "stage.isDone": "done",
    "stage.form.one": "Form “{form}”",
    "stage.team.one": "{team}",
    "stage.team.many": "{count} teams",
    "stage.trial.done": "It worked",
    "stage.goOn": "You can go on all the same.",
    "stage.installation.unknown": "With your rights you cannot see whether the installation is complete.",
    "stage.field.unknown": "With your rights you cannot see which fields are switched on.",
    "stage.team.unknown": "With your rights you cannot see which teams have access.",
    "stage.team.uncounted": "With your rights you cannot see whether the teams with access have members.",
    "stage.team.unchecked": "With your rights you cannot see whether members of teams with access can use the fields.",
    "stage.form.unknown": "With your rights you cannot see whether the field is on a form.",
    "start.table": "In which table?",
    "start.field": "Which text field?",
    "start.choose": "Please choose",
    "start.noField": "This table has no other text field that is suitable.",
    "start.about.markdown": "Bold, lists and links, right in the field.",
    "start.about.mentions": "Whoever is mentioned gets a message in the app.",
    "start.about.mentions.email": "Whoever is mentioned gets an e-mail.",
    "start.about.mentions.both": "Whoever is mentioned gets a message in the app and an e-mail.",
    "start.about.mentions.none": "Messages are switched off for this field. Nobody hears about a mention.",
    "start.willBeOn": "Switching on: {functions}.",
    "start.message": "{way}.",
    "start.message.asBefore": "{way} (as it was set last time).",
    "start.message.inApp": "Message: in the app",
    "start.message.email": "Message: by e-mail",
    "start.message.both": "Message: in the app and by e-mail",
    "start.nothing": "Switch on at least one of them.",
    "start.pickFirst": "Pick a table and a field first.",
    "start.idle": "Switched on, but without any effect: {columns}.",
    "start.idle.open": "Take a look",
    "start.who": "Who works with the field?",
    "start.others": "Everybody else goes on seeing an ordinary text field. Their text is not lost.",
    "start.give": "Give {team} access …",
    "start.teamSearch": "Find a team …",
    "start.moreTeams": "There are more teams. Search by name.",
    "start.noTeams": "There is no team here to give access to. Create one in the Power Platform admin center.",
    "start.emptyTeams": "Has access, but has no members: {teams}",
    "people.one": "1 person",
    "people.many": "{count} people",
    "people.unknown": "number not readable",
    "trial.app": "In the app designer, under **Settings → Features**, switch on **In-app notifications**.",
    "trial.open": "In the app, open a record of the table “{table}”.",
    "trial.mention": "In “{field}”, type an **@**, pick a person and save.",
    "trial.format": "In “{field}”, make a word bold and save.",
    "trial.real": "The person gets a real message. Let them know.",
    "trial.nothing": "Nothing to be seen yet. Save the record, wait a moment and check again. If that does not help, look under “Help”.",
    "trial.unseen": "With your rights you cannot see whether the field is in use yet. Please check it yourself:",
    "card.can": "Can",
    "card.both": "Format and mention",
    "card.formats": "Format",
    "card.formats.images": "Format and add images",
    "card.both.images": "Format, add images and mention",
    "card.mentions": "Mention",
    "card.told": "Message",
    "card.told.app": "In the app",
    "card.told.email": "By e-mail",
    "card.told.both": "In the app and by e-mail",
    "card.told.none": "None",
    "card.teams": "Teams, for all fields",
    "card.table": "in the table {table}",
    "card.change": "Change {column}",

    "preview.field": "This is what the field looks like then",
    "preview.style": "Normal text",
    "preview.bold": "B",
    "preview.italic": "I",
    "preview.mention": "@ Mention",
    "preview.title": "Visit on Thursday",
    "preview.text": "The customer wants to **renew** the contract.",
    "preview.task": "is preparing the offer.",
    "preview.message": "This is how it arrives",
    "preview.open": "Open",
    "preview.noSender": "No sender yet",
    "preview.none": "No message",

    "columns.ask": "Check now: {column}",
    "columns.fileNote": "Settings do not travel to the next environment with the solution. Before anything is taken over, you see what changes.",
    "columns.formOne": "The field is on 1 form.",
    "columns.formMany": "The field is on {all} forms.",
    "columns.forms": "{all} forms",
    "columns.formsWrong": "Something is wrong on a form ({wrong} of {all}).",
    "columns.listHidden": "Only system administrators see the list of all fields that are switched on. Pick the table and the field yourself.",
    "columns.noForm": "The field is on no form yet.",
    "columns.none": "No matching text field found.",
    "columns.own": "Your fields",
    "columns.ofTable": "Fields of the table {table}",
    "columns.inTable": "Text field in the table {table}",
    "columns.more": "Show all fields of a table",
    "columns.backToOwn": "Back to your fields",
    "columns.pick": "Pick a field from the list.",
    "columns.on.title": "Switch on “{column}”?",
    "columns.on.kept": "Texts that are there already stay as they are.",
    "columns.on.imagesDropped": "“Add images” is waiting under “Fields” and will be dropped: it needs “Format text”.",
    "columns.on.imagesGone": "“Add images” was waiting and has been dropped: it needs “Format text”.",
    "columns.noneEnabled": "No field is set up yet.",
    "columns.pickFirst": "Pick a table below.",
    "columns.save.title": "Save changes?",
    "columns.save.one": "The changes count at once for everybody who works with the field “{column}”.",
    "columns.save.many": "The changes count at once for everybody who works with these fields.",
    "columns.save.on": "Switch on: {column}",
    "columns.save.off": "Switch off: {column}",
    "columns.save.change": "Change: {column}",
    "columns.save.offNote": "Settings, templates and texts are kept when a field is switched off.",
    "columns.save.stops": "Switching off: {functions}.",
    "columns.save.stopsAt": "Switching off for {column}: {functions}.",
    "columns.save.formattingOff":
      "Switching formatting off deletes nothing at first: a text nobody changes has its formatting back once it is switched on again. If a text is changed in the meantime, the formatting of the whole text can be lost: at once if the old or the new text mentions somebody, otherwise after {days} days at the earliest.",
    "columns.save.nobodyTold": "Messages in the app and by e-mail are off. So nobody hears about a mention.",
    "columns.save.notifies": "From then on, real people get a message as soon as somebody mentions them.",
    "columns.save.images": "Anyone who may read the table “{table}” can open every added image, even without access to the record.",
    "columns.search": "Find a field …",
    "columns.switchSetting": "{setting} for {column}",
    "columns.who": "Only system administrators and whoever has the role “Ayonto Text – Verwaltung” can set up fields.",
    "columns.listFailed": "The list of fields that are switched on could not be read; it is incomplete or old. {reason}",
    "columns.damagedRow": "At least one row with settings cannot be read.",
    "changes.one": "1 change",
    "changes.many": "{count} changes",
    "changes.unsaved": "Not saved yet",
    "column.isOnAlready": "switched on already",
    "column.noEffect": "The field is switched on but has no effect: {reason}.",
    "column.off": "off",
    "column.offKept": "off, settings are still there",
    "column.on": "switched on",
    "column.switch": "Switched on",
    "column.onButUnsuitable": "switched on, no effect",
    "column.plain": "simple text field",
    "column.nobodyTold": "nobody is notified",
    "column.unknown": "state unknown",
    "column.unknownYet": "Whether the field is switched on has not been read yet.",
    "column.willBeOff": "will be switched off",
    "column.willBeOn": "will be switched on",
    "unsuitable": "not suitable: {reason}",
    "unsuitable.audit": "the table lacks details such as “Created By”",
    "unsuitable.elastic": "this kind of table does not work",
    "unsuitable.gone": "the field no longer exists here",
    "unsuitable.richText": "has an editor of its own already",
    "unsuitable.secured": "is specially protected",
    "unsuitable.table": "this kind of table is not supported",
    "unsuitable.virtual": "virtual table",

    "setting.enabled": "Field",
    "setting.markdown.enabled": "Format text",
    "setting.mentions.enabled": "Mention people with @",
    "setting.mentions.graceSeconds": "Wait before the message (seconds)",
    "setting.mentions.appId": "App for the link",
    "setting.mentions.inApp.enabled": "Message in the app",
    "setting.mentions.inApp.title": "Title of the message",
    "setting.mentions.inApp.body": "Text of the message",
    "setting.mentions.inApp.expiryDays": "Disappears from the app after (days)",
    "setting.mentions.email.enabled": "Message by e-mail",
    "setting.mentions.email.senderQueueId": "Sender of the e-mail",
    "setting.mentions.email.subject": "Subject of the e-mail",
    "setting.mentions.email.body": "Text of the e-mail",
    "setting.mentions.email.linkText": "Text of the link in the e-mail",
    "setting.mentions.teams.enabled": "Teams message",
    "setting.mentions.teams.title": "Title in Teams",
    "setting.mentions.teams.body": "Text in Teams",
    "setting.mentions.teams.linkText": "Text of the link in Teams",
    "setting.mentions.share.enabled": "Let them read the record",
    "setting.mentions.maxPerInitiatorPerHour": "Mentions per person and hour",
    "setting.mentions.cooldownMinutes": "Pause before the next message (minutes)",
    "setting.mentions.maxRecipientsPerField": "Mentioned people per field",
    "setting.mentions.retentionDays": "Retention (days)",
    "setting.images.enabled": "Add images",
    "setting.images.maxBytes": "Largest image file (bytes)",
    "setting.images.maxPerField": "Images per field",
    "setting.images.allowedHosts": "Allowed image sources",
    "setting.templates": "Templates",

    "sentence.mentions.graceSeconds": "The message goes out {value} seconds after the person is picked.",
    "sentence.mentions.inApp.expiryDays": "It disappears from the app after {value} days.",
    "sentence.mentions.cooldownMinutes": "The same person gets the next message after {value} minutes at the earliest.",
    "sentence.mentions.maxPerInitiatorPerHour": "One person can mention at most {value} others within an hour.",
    "sentence.mentions.maxRecipientsPerField": "At most {value} people can be mentioned in one field.",

    "settings.columnOff": "The field is off. Switch it on to change the settings. They stay stored either way.",
    "settings.nobodyTold": "Both are off. Nobody learns about a mention this way.",
    "settings.defaults": "An empty field means: the default text shown in grey counts, in the language of the person who is mentioned.",
    "settings.more": "More settings",
    "settings.what": "What should the field be able to do?",
    "settings.how": "How does the person learn about it?",
    "settings.inApp": "In the app",
    "settings.email": "By e-mail",
    "settings.about.mentions": "Whoever is mentioned learns about it.",
    "settings.about.images": "PNG, JPG and GIF up to 10 MB. Anyone who may read the table “{table}” in this environment can open every image.",
    "settings.images.needsFormat": "Works only together with “Format text”.",
    "settings.images.noTable": "This environment lacks the table “{table}”. Images cannot be added without it.",
    "images.table": "Rich Text Attachment",
    "settings.about.inApp": "As a message under the bell.",
    "settings.about.email": "Comes from a queue (a shared mailbox).",
    "settings.about.share": "Whoever may not open it so far gets read access.",
    "settings.texts": "Adapt the texts",
    "settings.technical": "Technical details",
    "settings.placeholders": "Insert into “{setting}”:",
    "settings.insert": "{meaning}, insert into “{setting}”",
    "placeholder.actor": "Person",
    "placeholder.record": "Record",
    "placeholder.table": "Table",
    "placeholder.field": "Field",
    "hint.length": "At most {max} characters.",
    "hint.cut": "With its placeholders replaced, the delivery cuts it to {max}.",
    "hint.plain": "Plain text only, HTML arrives as text.",
    "hint.range": "{min} to {max}, default {default}.",
    "hint.graceSeconds": "Saving and leaving the field send it at once.",
    "hint.cooldownMinutes": "This is about the same record.",
    "hint.maxPerInitiatorPerHour": "Counted over all fields.",
    "hint.maxRecipientsPerField": "Mentions that are still open are counted.",
    "hint.appId": "Id of the app in which the link opens the record. It is after appid= in the address bar of the app. Empty: no particular app.",
    "hint.senderQueueId": "Id of a queue of this environment. It is after id= in the address bar while the queue is open.",
    "hint.sender": "An active queue with an e-mail address.",
    "problem.length": "Too long: {count} characters, at most {max} are allowed.",
    "problem.number": "Enter a whole number from {min} to {max}.",
    "problem.queue": "This is not an id. It looks like this: 00000000-0000-0000-0000-000000000000.",
    "problem.senderMissing": "E-mail is on, and its sender is missing.",
    "warning.placeholder": "No placeholder, stays in the message as it is: {names}",
    "warning.app": "This does not look like the id of an app. The link in the message may then lead nowhere.",
    "sender.none": "No sender",
    "sender.choose": "Please choose",
    "sender.noneHere": "There is no active queue with an e-mail address here.",
    "sender.good": "Can send e-mails.",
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
    "saved.waiting.one": "Not saved yet: 1 other change to this field. It is waiting in “Fields”.",
    "saved.waiting.many": "Not saved yet: {count} other changes to this field. They are waiting in “Fields”.",
    "saved.together": "Nothing saved yet. Switching the field on also needs what is already waiting here. Check it and save.",
    "saved.invalid": "Nothing saved yet. Correct this first:",
    "saved.invalid.line": "{column}, {setting}: {problem}",
    "saved.failed": "Not saved: {column}. {reason}",
    "saved.conflict": "Not saved: {column}. Somebody else has changed the settings in the meantime:",
    "columns.save.meanwhile": "{column}: since it was last read, this is different too:",
    "saved.replaced": "Saved, but take care: {column}. Somebody else set up the same field for the first time at the same moment. Your settings replaced theirs.",
    "saved.uncertain": "Unclear: {column}. Dataverse did not answer. Click “Check now” before you try once more.",
    "saved.notTried": "Not tried: {column}",
    "conflict.nowOn": "The field is switched on now.",
    "conflict.nowOff": "The field is switched off now.",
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

    "download.done": "Downloaded. Fields in the file: {count}",
    "download.nothing": "There are no settings to download.",
    "download.noVersion": "The version of the solution cannot be read. Without it no file is written.",
    "download.notRead": "Nothing was downloaded, because the current state could not be read. {reason}",
    "file.damaged": "The file is damaged. Nothing was taken over.",
    "file.empty": "The file has no fields.",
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
    "import.noColumn": "This field does not exist here.",
    "import.noTable": "This table does not exist here.",
    "import.unknown": "Version {version} does not know these settings and will probably refuse them: {names}",
    "import.unknownRefused": "The plug-in refuses the settings because version {version} does not know these yet: {names}",
    "import.senderPick": "A queue only counts in its own environment. Choose the sender that counts here. Until then this field cannot be taken over.",
    "import.senderOnly": "The same already, except for the sender",
    "import.senderType": "A queue only counts in its own environment. See whether this one is right here, or enter the id of another one.",
    "import.save.title": "Take over settings?",
    "import.save.on": "Take over, switched on: {column}",
    "import.save.off": "Take over, switched off: {column}",
    "import.save.note": "The settings of the file replace the settings of this environment, templates included.",

    "forms.wrong": "{wrong} of {all} set up wrong",
    "forms.right": "{all} of {all} set up right",
    "forms.without": "Fields switched on without a form: {without}",
    "forms.title": "Forms",
    "forms.title.good": "All forms are set up right",
    "forms.title.one": "One form still needs you",
    "forms.title.many": "{count} forms still need you",
    "forms.lead": "All forms of the tables in which you have switched on a field.",
    "forms.lead.table": "All forms of the table {table} that carry Ayonto Mention.",
    "forms.more": "Show the forms of another table",
    "forms.guide.name": "Guide for {column}",
    "forms.guide.more": "Put “{column}” on another form",
    "forms.repair.name": "Correct … the form “{form}”",
    "forms.notFound": "“{column}” does not carry the component Ayonto Mention on any form of the table {table} yet. Go through the points once more and save the form.",
    "forms.notFoundUnreadable": "“{column}” was found with the component Ayonto Mention on no form of the table {table}. At least one form could not be evaluated, though.",
    "forms.onlyDraft": "On the form “{form}” everything is saved but not published yet. Click “Save and publish” in the form designer and then check again.",
    "forms.open": "Go to the forms",
    "forms.pick.todo": "Pick a table under “Forms”.",
    "forms.noColumn": "No field is switched on yet.",
    "forms.noTable": "No field is switched on yet.",
    "forms.none": "Found on no form.",
    "forms.unreadable": "At least one form could not be evaluated.",
    "forms.unreadable.one": "This form could not be evaluated. Check it in the form designer.",
    "forms.pickNote": "Without a choice you see every table that has a field switched on.",
    "forms.passOn": "Only somebody who may customize can change forms. Pass these instructions on to them.",
    "forms.who": "Only somebody who may customize, for example with the role “System Customizer”, can change forms.",
    "forms.columnOff": "The field is not switched on.",
    "forms.isRight": "Set up right",
    "forms.isPlain": "Still an ordinary text field",
    "forms.isWrong.both": "Two values are wrong",
    "forms.isWrong.one": "One value is wrong",
    "forms.values": "Show the values",
    "forms.places": "in {wrong} of {all} places",
    "forms.byHand": "One of the two settings is missing on this form or is there twice. Set it in the form designer.",
    "forms.byHand.short": "Set it in the form designer.",
    "forms.notCustomizable": "The form is locked against customizing.",
    "forms.inDevelopment": "Correct it in the development environment.",
    "forms.gone": "The form no longer exists.",
    "forms.changedMeanwhile": "Somebody has just changed the form. Nothing was written. Look at the new state and try again.",
    "forms.repaired": "“{form}” is set up right and published.",
    "forms.stillWrong": "“{form}” is published but not set up right yet. Check it in the form designer.",
    "forms.notPublished": "The form is changed but not published. Publish the table in Power Apps. {reason}",
    "forms.repair.title": "Correct the form “{form}”?",
    "forms.repair.recordId": "Record id is bound to {value}.",
    "forms.repair.recordTable": "Table name is set to the fixed value {value}.",
    "forms.repair.places": "The component is here {all} times, for example for web and phone, {wrong} of them wrong. Everything else stays as it is.",
    "forms.repair.onlyPublish": "The saved draft is right already. It only has to be published.",
    "forms.repair.openChanges": "The form has saved changes that are not published yet. They are published as well.",
    "forms.repair.publishes": "The whole table “{table}” is published, including other open changes to it.",
    "forms.repair.designer": "Close the form designer first. Otherwise it overwrites the correction the next time it saves.",
    "forms.repair.unmanaged":
      "It could not be determined whether the form is already customized here. In test and production this creates an unmanaged customization above the managed solution. Forms should be corrected in the development environment.",
    "forms.onlyManaged": "only from a managed solution",
    "forms.repair.nothingElse": "Everything else on the form stays as it is.",
    "forms.removedInDraft": "In the saved draft, the component was taken off a field of this form. Nothing was changed. Open the form in the form designer, check the draft and publish it there.",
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
    "designer.openApps": "Open Power Apps",
    "designer.1": ", then **Tables → {table} → Forms**.",
    "designer.2": "Open a form and click the field **{field}**. If it is not there, add it first.",
    "designer.3": "On the right, under **Components**, add the component **Ayonto Mention**.",
    "designer.4": "Enter these two values:",
    "designer.5": "Save and publish.",
    "designer.byHand": "Put it in by hand here instead",
    "designer.bySolution": "The form comes with a solution",
    "designer.solution": "The safest way for the form to get here is with your solution.",
    "designer.solution.1": "Open this page in the development environment and do step 4 there.",
    "designer.solution.2": "Export your solution with the form there.",
    "designer.solution.3": "Import the solution here.",
    "designer.recordId": "choose “Bind to table column” and find this column",
    "designer.recordTable": "type it into “Static value”",
    "copy.name": "Copy {value}",
    "copy.done": "{value} is copied.",
    "copy.failed": "Copying did not work. The value is {value}.",

    "access.search": "Find a team or person …",
    "access.title": "Who may work with the fields?",
    "access.lead": "This goes for all fields that are switched on. Everybody else sees an ordinary text field.",
    "access.may.user": "Use fields",
    "access.may.admin": "Set up fields",
    "access.person": "Person",
    "access.role": "Role in Dataverse: {role}",
    "access.give.user": "Every member may use the fields after that.",
    "access.give.admin": "Every member may set up the fields after that.",
    "access.give.unchecked.user": "Whether the members can use the fields with it could not be checked.",
    "access.give.unchecked.admin": "Whether the members can set up the fields with it could not be checked.",
    "access.give.notInherited.admin": "Members of teams with access cannot set up the fields yet.",
    "access.inheritance.unchecked": "Whether members of teams with access can use the fields could not be checked.",
    "access.take.user": "The members may no longer use the fields after that.",
    "access.take.admin": "The members may no longer set up the fields after that.",
    "access.note": "Give single people access in the Power Platform admin center. Access teams do not appear here.",
    "access.who": "Only somebody who may assign security roles in this environment can give teams access.",
    "access.nobody": "No team has access yet. Switch on at least one below. System administrators work without this setting too.",
    "access.more": "At most {count} teams and {count} people are shown. Search by name to see others.",
    "access.isDefault": "Default team",
    "access.disabled": "disabled",
    "access.direct": "assigned directly",
    "access.noCopy": "The role is missing in this unit.",
    "access.switch": "{may}: {team}",
    "access.give.title": "Give {team} access?",
    "access.take.title": "Take access away from {team}?",
    "access.members.count": "Members of the team: {count}",
    "access.members.unknown": "The number of members of the team cannot be read.",
    "access.defaultTeam": "This is the default team. Every user of the unit “{unit}” belongs to it.",
    "access.give.adminNote": "Every member then switches fields on and off for the whole environment.",
    "access.give.adminCheck": "Every member of this team shall administer Ayonto Mention.",
    "access.take.note": "Whoever has access only through this team loses it at once.",
    "access.take.copies": "The team has the role through {count} business units. All {count} assignments will be removed.",
    "access.take.foreign": "This page can only give back the role of the team's own unit “{unit}”.",
    "access.given.user": "{team} can use the fields now.",
    "access.given.admin": "{team} can set up the fields now.",
    "access.givenButSetting.user": "{team} has the role. One setting is still missing: only then can its members use the fields. {how}",
    "access.givenButSetting.admin": "{team} has the role. One setting is still missing: only then can its members set up the fields. {how}",
    "access.givenUnchecked.user": "{team} has the role. Whether its members can use the fields with it could not be checked.",
    "access.givenUnchecked.admin": "{team} has the role. Whether its members can set up the fields with it could not be checked.",
    "access.taken.user": "{team} can no longer use the fields.",
    "access.taken.admin": "{team} can no longer set up the fields.",
    "access.takenPartly": "{team}: “{may}” is still switched on. {gone} of {count} assignments of the role have been removed. {reason}",
    "access.failed": "{team}: nothing has changed about “{may}”. {reason}",

    "dialog.where.production": "You are changing production: **{name}**",
    "dialog.where.sandbox": "Environment: **{name}**, sandbox",
    "dialog.where.unknown": "Environment: **{name}**. It could not be determined whether this is production.",

    "help.title": "What do you need help with?",
    "help.lead": "Type a word or an error code.",
    "help.search": "Search",
    "help.search.example": "for example message",
    "help.nothing": "There is nothing about that here. Try another word.",
    "help.toFields": "Go to the fields",
    "help.toAccess": "Go to the access",
    "help.toForms": "Go to the forms",
    "help.plain": "The field looks like an ordinary text field",
    "help.plain.1": "The field is not switched on.",
    "help.plain.2": "The person belongs to no team that has access.",
    "help.plain.3": "The form lacks the component, or its values are wrong.",
    "help.message": "A message does not arrive",
    "help.message.2": "For e-mail: check the mailbox of the sender under “Fields”.",
    "help.message.3": "The same person does not get the next message about the same record at once. The pause is under “Fields”, with the other settings.",
    "help.list": "No list appears after the @",
    "help.list.1": "Mentioning is off for this field.",
    "help.list.2": "An @ in the middle of a word opens no list. Put a space before it.",
    "help.marks": "Reading, editing and the formatting marks",
    "help.marks.text": "Reading and editing happen in the same field. Click into it and start writing. Whoever wants to see the formatting marks clicks “Show formatting marks” in the toolbar.",
    "help.images": "Images in the text",
    "help.images.text": "With “Add images” under “Fields”, PNG, JPG and GIF up to 10 MB are allowed. Every image is kept in the table “{table}” (msdyn_richtextfile). Anyone who may read it can open every image, even without access to the record.",
    "help.images.name": "In its place the ordinary text holds “[Bild: file name (identifier)]”. The identifier finds the image in the table.",
    "help.images.kept": "An added image stays stored, even when you take it out of the text again or remove Ayonto Mention.",
    "help.images.photos": "Photos are stored as they are, including the place they were taken if the phone records it.",
    "help.text": "What does the ordinary text hold?",
    "help.text.text": "The record always keeps plain text, in print and in a PDF export too. The formatting is stored apart from it.",
    "help.next": "Bring the settings to the next environment",
    "help.next.1": "First import Ayonto Mention there as a managed solution.",
    "help.next.2": "Then import your solution with the forms.",
    "help.next.3": "Download the settings here under “Fields” and read the file there under “Fields”.",
    "help.next.4": "Finally, give the teams access there. This does not travel with the solution either.",
    "help.next.why": "The other way round the import fails, because the form names a component that does not exist there yet.",

    "help.uninstall": "Remove Ayonto Mention",
    "help.uninstall.intro": "The page reads the state anew every time. You can close it and go on later. If e-mails were switched on, a good {hours} hours can pass until the last one is closed.",
    "help.uninstall.download": "First download the settings under “Fields” if you may need them again. Step 1 changes them, and in the end they are deleted.",
    "help.uninstall.found": "Ayonto Mention is still on forms: {count}",
    "help.uninstall.nothing": "Ayonto Mention was found on no form.",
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
    "uninstall.mentions": "Switch mentions off in every field",
    "uninstall.mentions.open": "Switched on: {column}",
    "uninstall.mentions.done": "Mentions are switched on in no field.",
    "uninstall.mentions.unknown": "Not checkable. You do not see all settings.",
    "uninstall.mentions.title": "Switch mentions off?",
    "uninstall.mentions.note": "Nobody can be mentioned after that. The formatting and all other settings stay.",
    "uninstall.mentions.off": "Mentions switched off: {column}",
    "uninstall.mentions.unsuitable": "{column}: The field is no longer suitable. Switch it off altogether under “Fields”.",
    "uninstall.mentions.finished": "Mentions switched off.",
    "uninstall.mentions.partly": "Not switched off in every field.",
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
    "uninstall.cleanup.versions": "It also empties formatted versions that have not belonged to their text for more than {days} days, and all those of fields that are no longer suitable.",
    "uninstall.cleanup.early": "It does not ask for deliveries that have been open for less than {hours} hours. After it no new run starts for {minutes} minutes, not for the e-mails either.",
    "uninstall.cleanup.time": "This can take several calls, with {seconds} seconds in between.",
    "uninstall.cleanup.calls": "The clean-up is running. Calls so far: {calls}",
    "uninstall.cleanup.finished": "The run is through. The delivery now goes on in the background. Look again in a few minutes with “Check now”.",
    "uninstall.cleanup.skipped": "No new run has started.",
    "uninstall.cleanup.elsewhere": "Somebody else was cleaning up at the same time and took over the run. Look again in a few minutes with “Check now”.",
    "uninstall.cleanup.other": "Somebody else is cleaning up right now. Try again in a minute.",
    "uninstall.cleanup.next": "A new run starts {time} at the earliest.",
    "uninstall.delivery.off": "The delivery is switched off. Without it this never finishes. Switch it on again. Which step is missing is on “Start” under “Show the technical checks”.",
    "uninstall.forms": "Take Ayonto Mention off every form",
    "uninstall.forms.text": "Remove it in the form designer and publish the forms. The solution cannot be deleted before that.",
    "uninstall.own": "Remove your own things on the table ayonto_text",
    "uninstall.own.text": "Your own views, flows or reports hold up the uninstallation otherwise.",
    "uninstall.solution": "Delete the solution",
    "uninstall.solution.text": "Only once everything above is done. This also deletes the table ayonto_text with all settings, templates and the stored formatting. The plain text in your fields stays. Added images stay in the table “{table}”.",
    "help.codes": "Error codes",

    "reason.code": "{text} ({code})",
    "reason.otherCode": "The plug-in refuses: {code}",
    "reason.noAnswer": "Dataverse did not answer.",
    "reason.noEffect": "Dataverse agreed but changed nothing.",
    "reason.noRight": "You lack the right to do this.",
    "reason.signedOut": "Your sign-in has expired. Reload the page.",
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
    "code.COLUMN_NOT_ENABLED": "The field is not switched on.",
    "code.COLUMN_NOT_SUPPORTED": "This field is not suitable, for example because it has an editor of its own or is specially protected.",
    "code.HOST_NOT_READABLE": "You may not read the record or the field.",
    "code.HOST_NOT_WRITABLE": "You may not change the record or the field.",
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
    "code.MENTIONS_DISABLED": "Mentions are off for this field.",
    "code.RECIPIENT_INVALID": "This person cannot be mentioned.",
    "code.LIMIT_INITIATOR_HOUR": "You have mentioned too many people within this hour.",
    "code.LIMIT_COOLDOWN": "This person has been notified only just now.",
    "code.LIMIT_RECIPIENTS_FIELD": "Too many people are mentioned in this field.",
    "code.IMAGES_DISABLED": "Images are off for this field.",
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
    byId("main").setAttribute("aria-busy", String(openCalls > 0 || state.busy !== null || state.checking));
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
          // „A record with this key exists“ means the row of the first try: the answer is what got lost.
          const told = doubt && error.status === 412 ? new CallError("") : error;
          told.doubt = doubt;
          throw told;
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
    noLongerUnclear(column);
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
        state.unclear.add(keyOf(table, field));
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
  /**
   * `plain` says the same without the words of Dataverse, for the first step. The technical ones are
   * in the list below the steps.
   * @typedef {{light: Light, text: Message | Message[], todo?: Message | Message[], link?: Area, plain?: Plain, failed?: Message}} Check
   */
  /** @typedef {{text: Message, todo: Message}} Plain */
  /** @typedef {"overview" | "columns" | "forms" | "access" | "help"} Area */
  /**
   * `stays`: still there after „Start“ moved on to the next step, because it says more than the step does.
   * `again`: it asks to check again, so the button for that sits on it.
   * @typedef {{kind: "good" | "warning" | "bad" | "info", text: Message, lines?: Message[], stays?: boolean, again?: boolean}} Notice
   */
  /** @typedef {{logical: string, label: string, reason: TextKey | null}} ColumnInfo */
  /** @typedef {{logical: string, label: string, primaryId: string, columns: ColumnInfo[]}} TableInfo */
  /** @typedef {{id: string, name: string, type: number, xml: string, places: Place[] | null, customizable: boolean, layer: "open" | "managed" | "unknown"}} FormInfo */
  /** @typedef {{id: string, name: string, unit: string, unitName: string, isDefault: boolean, members: number | null, roles: Map<string, string[]>, countProblem?: Message | null}} TeamInfo `roles` has the copies a team holds, by role; `countProblem`: why its members could not be counted */
  /** @typedef {{id: string, name: string, unitName: string, disabled: boolean, roles: Set<string>}} PersonInfo */
  /**
   * One column of a file. `asksSender`: the sender has to be chosen for this environment; `picked` is
   * the one that was, or null while none was.
   * @typedef {{table: string, field: string, settings: Record<string, unknown>, now: ColumnState | null, problem: Message | null, unknown: string[], asksSender: boolean, picked: string | null, differences: ReturnType<typeof differencesOf>, chosen: boolean}} ImportRow
   */
  /** A queue that can send e-mails. @typedef {{id: string, name: string, address: string, active: boolean, mailbox: Record<string, unknown> | "none" | "unreadable"}} Sender */
  /** @typedef {keyof typeof SENDER_LIGHTS} Verdict */

  /** @typedef {{table: string, field: string, values: Map<string, unknown>, seen: ColumnState | null}} Change */
  /** What a save does to one column. @typedef {{table: string, field: string, before: Record<string, unknown>, after: Record<string, unknown>, isNew: boolean}} Effect */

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
  /** The five steps of „Start“. @typedef {typeof STAGES[number]} StageName */
  /** `unknown`: this person cannot see it. Then it holds nobody up. `failed`: reading it went wrong; the step stays. `waiting`: somebody else has to do it. @typedef {"done" | "open" | "unknown" | "loading" | "failed" | "waiting"} StageState */
  /** @template T @typedef {{status: "idle" | "loading" | "ready", value: T | null, problem: Message | null, running: Promise<void>}} Loaded */

  /** @template T @returns {Loaded<T>} */
  function nothing() {
    return { status: "idle", value: null, problem: null, running: Promise.resolve() };
  }

  const AREAS = /** @type {const} */ (["overview", "columns", "forms", "access", "help"]);
  /** What stands in the address. The names from before lead to the same place. @type {Record<Area, string>} */
  const ADDRESSES = { overview: "start", columns: "fields", forms: "forms", access: "access", help: "help" };
  const CHECKS = /** @type {const} */ (["solution", "steps", "key", "roles", "cleanup", "forms"]);
  /** What has to be there before anything works. */
  const INSTALLATION = /** @type {const} */ (["solution", "steps", "key", "roles"]);
  const STAGES = /** @type {const} */ (["installation", "field", "team", "form", "trial"]);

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
    /** Whether everything is being read right now. */
    checking: false,
    /** What the page is busy with, or null. @type {Message | null} */
    busy: null,
    /** @type {Record<Area, Notice[]>} */
    notices: { overview: [], columns: [], forms: [], access: [], help: [] },

    /** Whether `columns` holds every column that has settings here. */
    columnsComplete: false,
    /** Columns whose last save nobody knows the end of. What the page knows of them may be old. */
    unclear: /** @type {Set<string>} */ (new Set()),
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
    /** The column somebody has picked in „Felder“. @type {{table: string, field: string} | null} */
    open: null,
    /** The active queues with an address. Read when a column sends e-mails. @type {Loaded<Sender[]>} */
    senders: nothing(),
    /** Queues that are stored as a sender and are not among those; the value is null where there is none. @type {Map<string, Loaded<Sender>>} */
    otherSenders: new Map(),
    /** The tables a share of a record goes on to, by the table of the record. Read when a column gives read access. @type {Map<string, Loaded<string[]>>} */
    children: new Map(),
    /** Microsoft's table for images. Read when a column is shown. @type {Loaded<{exists: boolean, label: string}>} */
    imageTable: nothing(),
    /** The text a placeholder goes into: the one that had the focus last. @type {string} */
    textField: "mentions.inApp.title",
    /** @type {Loaded<{logical: string, label: string}[]>} */
    tables: nothing(),
    /** What the metadata say about a table; the value is null where there is none. @type {Map<string, Loaded<TableInfo>>} */
    tableInfo: new Map(),
    /** @type {Map<string, Loaded<boolean>>} one column read on its own, where the list is not visible */
    columnReads: new Map(),
    /** @type {Map<string, Loaded<FormInfo[]>>} */
    forms: new Map(),
    /** Whether somebody has used a column: a formatted text or a message that was accepted is there. @type {Map<string, Loaded<boolean>>} */
    trials: new Map(),

    /** What the second step is about to switch on. */
    picked: { table: "", field: "", "markdown.enabled": true, "mentions.enabled": true },
    /** Whether „Start“ sets up another column although the others are finished. */
    adding: false,
    /** The column somebody asked „Start“ to go on with. @type {{table: string, field: string} | null} */
    guided: null,
    /** @type {{table: string, field: string} | null} the column whose step 4 „Formulare“ asked for, whether or not it is its turn */
    guideAt: null,
    /** The team picked in the third step, by its id. Empty: the first one that is offered. */
    team: "",
    teamSearch: "",
    /** Whether the form comes with a solution. null: as it is usual for this kind of environment. @type {boolean | null} */
    bySolution: null,
    /** The parts that are folded out, by their id. Drawing them again must not shut them. @type {Set<string>} */
    unfolded: new Set(),

    /** The table picked in „Felder“ and in „Formulare“. Empty: every column that is switched on. */
    table: "",
    /** What is typed in the field for the table and is no table yet. */
    tableTyped: "",
    columnSearch: "",
    /** `from`: where the person came from and goes back to. @type {{solutionVersion: string, rows: ImportRow[], from: Area} | null} */
    importing: null,
    /** How many files were opened. */
    imports: 0,

    /** @type {Loaded<{teams: TeamInfo[], people: PersonInfo[], copies: Map<string, string>}>} */
    access: nothing(),
    accessSearch: "",
    /** null: every team as long as none has a role, and after that those that have one. @type {"withRole" | "teams" | null} */
    accessFilter: null,
    helpSearch: "",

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

  /** Whether a read went wrong for another reason than a missing right. Only that is worth another try. @param {Message} reason */
  function isFailedRead(reason) {
    return reason.key !== "reason.noRight";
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
    if (error.status === 401) {
      return { key: "reason.signedOut" };
    }
    if (error.status === 403) {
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

  /** Everything „Start“ shows. Reads, and sends nothing but `settings.read`. */
  async function loadAll() {
    if (state.checking) {
      return;
    }
    state.checking = true;
    state.stopped = null;
    state.tableInfo.clear();
    state.columnReads.clear();
    state.forms.clear();
    state.trials.clear();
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
        loadRights().then(readColumns),
        loadAccess(),
      ]);
      await recheck();
    } finally {
      state.checking = false;
      draw();
    }
  }

  /**
   * One line of the technical checks. What cannot be read is „not checkable“ and never red.
   * @param {typeof CHECKS[number]} name
   * @param {() => Promise<Check>} ask
   */
  async function check(name, ask) {
    try {
      state.checks[name] = await ask();
    } catch (error) {
      const reason = reasonOf(error);
      state.checks[name] = { light: "unknown", text: { key: "check.unknown", values: { reason } }, todo: { key: "check.unknown.todo" }, failed: isFailedRead(reason) ? reason : undefined };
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
      : {
          light: "warning",
          text: { key: "solution.unmanaged", values: { version: solution.version } },
          todo: { key: "solution.unmanaged.todo" },
          plain: { text: { key: "plain.unmanaged" }, todo: { key: "plain.unmanaged.todo" } },
        };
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
      plain: { text: { key: onlyDelivery ? "steps.noDelivery" : "plain.steps" }, todo: { key: missing.length > 0 ? "steps.missing.todo" : "plain.askAdmin" } },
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
    const isBuilding = status === "Pending" || status === "InProgress";
    return {
      light: "bad",
      text: status ? { key: "key.status", values: { name: CONTRACT.key, status } } : { key: "key.missing", values: { name: CONTRACT.key } },
      todo: { key: isBuilding ? "key.building.todo" : status ? "key.failed.todo" : "steps.missing.todo" },
      plain: { text: { key: isBuilding ? "plain.keyBuilding" : "plain.key" }, todo: { key: isBuilding ? "plain.wait" : status ? "plain.askAdmin" : "steps.missing.todo" } },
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
      return { light: "bad", text: { key: "roles.missing", values: { names: missing.map((role) => CONTRACT.roles[role].name).join(", ") } }, todo: { key: "roles.missing.todo" }, plain: { text: { key: "plain.roles" }, todo: { key: "roles.missing.todo" } } };
    }
    return copies.every(({ row }) => row.isinherited === 1)
      ? { light: "good", text: { key: "roles.good" } }
      : { light: "warning", text: { key: "roles.notInherited" }, todo: { key: "roles.notInherited.todo" }, plain: { text: { key: "plain.notInherited" }, todo: { key: "roles.notInherited.todo" } } };
  }

  /**
   * The roles together with who has them: while a column is switched on, a role nobody has is worth a
   * word. Whoever is a system administrator works without one, so it does not say that nobody can.
   * @returns {Check}
   */
  function rolesWithHolders() {
    const found = state.checks.roles;
    const empty = emptyTeamsText();
    return found.light === "good" && enabledColumns().length > 0 && stateOfTeam() === "open"
      ? { light: "warning", text: empty ?? { key: "roles.nobody" }, todo: { key: empty ? "roles.empty.todo" : "roles.nobody.todo" }, link: "access" }
      : found;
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
  async function loadColumns(rereads = false) {
    state.columnsComplete = false;
    // The problem of the last read stays until the answer is there: a page drawn meanwhile must not take
    // what it knew for new.
    /** @type {Message | null} */
    let problem = null;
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
        for (const column of state.columns.values()) {
          noLongerUnclear(column);
        }
        state.unclear.clear();
        for (const { table, field } of [...state.changes.values()]) {
          settleChange(/** @type {ColumnState} */ (stateOfColumn(table, field)));
        }
      } else if (found.includes(null)) {
        problem = { key: "columns.damagedRow" };
      }
    } catch (error) {
      if (!(error instanceof CallError) || error.status !== 403) {
        problem = reasonOf(error);
      }
    }
    state.columnsProblem = problem ?? (rereads && !state.columnsComplete ? state.columnsProblem : null);
    state.columnsAsked = true;
    draw();
    return problem;
  }

  /**
   * The list once more. Where it stays incomplete, every column the page knows is read on its own: what it
   * knew before is no knowledge about now.
   */
  async function readColumns() {
    const asked = [...state.columns.values()];
    const problem = await loadColumns(true);
    if (state.columnsComplete || state.stopped) {
      return;
    }
    try {
      for (const { table, field } of asked) {
        await readSettings(table, field);
      }
      state.columnsProblem = problem;
    } catch (error) {
      state.columnsProblem = reasonOf(error);
    }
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
        ? { light: "warning", text: { key: "cleanup.overdue", values: { run } }, todo: { key: "cleanup.overdue.todo" }, plain: { text: { key: "plain.cleanup" }, todo: { key: "cleanup.overdue.todo" } } }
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
  /** The forms as the designer has saved them, published or not. */
  const DRAFTS = "systemforms/Microsoft.Dynamics.CRM.RetrieveUnpublishedMultiple()";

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

  /**
   * Whether somebody has used a column already. Its rows belong to SYSTEM. A planted one is no proof, and
   * a message counts once it was accepted: nobody can say whether it was read.
   * @param {ColumnState} column @param {boolean} [again]
   */
  function loadTrial({ table, field }, again = false) {
    return fill(
      slotOf(state.trials, keyOf(table, field)),
      async () => {
        const { columns, delivered } = CONTRACT.delivery;
        const genuine = state.system ? ` and _ownerid_value eq ${state.system} and _createdby_value eq ${state.system}` : "";
        /** @param {string} filter */
        const isThere = async (filter) =>
          (await call("GET", query(CONTRACT.entitySet, { $select: "ayonto_textid", $filter: `${filter}${genuine} and ayonto_recordtable eq ${quoted(table)} and ayonto_sourcefield eq ${quoted(field)}`, $top: "1" }))).value.length > 0;
        return (
          (await isThere(`ayonto_kind eq ${CONTRACT.rowKinds.fieldstate}`)) ||
          (await isThere(`ayonto_kind eq ${CONTRACT.rowKinds.mention} and (${columns.map((column) => `${column} eq ${delivered}`).join(" or ")})`))
        );
      },
      again,
    );
  }

  /** The last step of every column that has come that far: on a form, right or not, or one nobody can see. */
  async function loadTrials() {
    const tried = workingColumns().filter((column) => ["done", "unknown"].includes(stateOfForm(column)) || countForms(column.table, column.field).all > 0);
    await forEach(tried, (column) => loadTrial(column));
  }

  /** On how many forms the control sits on a column. @param {string} table @param {string} field */
  function countForms(table, field) {
    const forms = formsWith({ table, field });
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

  /** The number of members of the teams that have a role or are shown, and are not counted yet. */
  async function countMembers() {
    const holders = (state.access.value?.teams ?? []).filter(({ roles }) => roles.size > 0).slice(0, ACCESS_ROWS);
    const shown = state.area === "access" ? shownTeams() : offeredTeams();
    const missing = [...new Set([...holders, ...shown])].filter(({ members }) => members === null);
    await forEach(missing, async (team) => {
      try {
        const path = query(`teams(${team.id})/teammembership_association`, { $select: "systemuserid", $count: "true" });
        // The number is of the whole team, and one member is enough to get it.
        const answer = await call("GET", path, { headers: { Prefer: "odata.maxpagesize=1" } });
        team.members = answer["@odata.count"] ?? -1;
      } catch (error) {
        team.members = -1;
        team.countProblem = reasonOf(error);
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
      .filter(({ roles }) => accessFilter() === "teams" || roles.size > 0)
      .slice(0, ACCESS_ROWS);
  }

  /** Which teams „Zugriff“ shows. As long as none has a role, the ones to choose from are of use and an empty list is not. */
  function accessFilter() {
    return state.accessFilter ?? ((state.access.value?.teams ?? []).some(({ roles }) => roles.size > 0) ? "withRole" : "teams");
  }

  /** The teams the third step offers: those that can have the role, the ones that hold everybody last. */
  function offeredTeams() {
    const { teams = [], copies } = state.access.value ?? {};
    const search = state.teamSearch.trim().toLowerCase();
    return teams
      .filter(({ name, unit }) => copies?.has(`user|${unit}`) && name.toLowerCase().includes(search))
      .sort((left, right) => Number(left.isDefault) - Number(right.isDefault))
      .slice(0, OFFERED_TEAMS);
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

  /** Whoever needs them the next time gets what counts then. */
  function forgetForSettings() {
    state.senders = nothing();
    state.otherSenders.clear();
    state.children.clear();
    state.imageTable = nothing();
  }

  /** Whether Microsoft's table for images is there, and what it is called here. Reading that takes no right of its own. */
  function loadImageTable() {
    return fill(state.imageTable, async () => {
      try {
        const found = await call("GET", query(`EntityDefinitions(LogicalName=${quoted(IMAGE_TABLE)})`, { $select: "LogicalName,DisplayName" }));
        return { exists: true, label: String(found.DisplayName?.UserLocalizedLabel?.Label ?? "") };
      } catch (error) {
        if (error instanceof CallError && error.status === 404) {
          return { exists: false, label: "" };
        }
        throw error;
      }
    });
  }

  /** What the environment calls that table, or the name Microsoft gives it. */
  function imageTableName() {
    return state.imageTable.value?.label || textOf("images.table");
  }

  /** What only the settings of a column need, and only once e-mail or read access is on. @param {string} table @param {string} field @param {boolean} [again] */
  async function loadForSettings(table, field, again = false) {
    const { before, after } = effectOf(table, field);
    await Promise.all([
      valueAt(after, CHANNELS[1]) === true && lookUpSenders([valueAt(before, SENDER), valueAt(after, SENDER)], again),
      valueAt(after, SHARE) === true && loadChildren(table, again),
    ]);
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
    // After a try nobody knows the end of, what the page knows may be old: the wish is kept as it was said.
    if (known && change?.seen !== null && !state.unclear.has(key) && isSameValue(path, valueAt(settingsOf(known) ?? {}, path), value)) {
      values.delete(path);
    } else {
      values.set(path, value);
    }
    // Without formatting the switch for images is locked. A wish to switch it on would be stuck there.
    if (path === "markdown.enabled" && value !== true && values.get(IMAGES) === true) {
      values.delete(IMAGES);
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

  /** What waits to be saved for a column. @param {string} table @param {string} field @returns {Map<string, unknown>} */
  function waitingFor(table, field) {
    return state.changes.get(keyOf(table, field))?.values ?? new Map();
  }

  /** What was saved, or decided otherwise, waits no more; the rest goes on waiting. @param {string} table @param {string} field @param {string[]} paths */
  function noLongerWaiting(table, field, paths) {
    const key = keyOf(table, field);
    const change = state.changes.get(key);
    if (!change) {
      return;
    }
    const values = new Map([...change.values].filter(([path]) => !paths.includes(path)));
    if (values.size > 0) {
      // Against the state as it is now: what the page itself just saved is nobody else's change.
      state.changes.set(key, { ...change, values, seen: stateOfColumn(table, field) });
    } else {
      state.changes.delete(key);
    }
  }

  /** The settings of a column as they are and as they should become. @param {string} table @param {string} field @returns {Effect} */
  function effectOf(table, field, values = waitingFor(table, field)) {
    const known = stateOfColumn(table, field);
    const before = (known && settingsOf(known)) ?? {};
    return { table, field, before, after: withValues(before, values), isNew: known?.version === 0 };
  }

  /** What has to be corrected before a column can be saved. @param {string} table @param {string} field @returns {{path: string, problem: Message}[]} */
  function problemsOf(table, field, values = waitingFor(table, field)) {
    const { after } = effectOf(table, field, values);
    return EDITABLE.flatMap((path) => {
      const problem = problemOf(path, valueAt(after, path), after);
      return problem ? [{ path, problem }] : [];
    });
  }

  /** @param {Record<string, unknown>} settings whether people can add images with them */
  function takesImages(settings) {
    return ["enabled", "markdown.enabled", IMAGES].every((path) => valueAt(settings, path) === true);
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
      ...when(({ before, after }) => !takesImages(before) && takesImages(after), {
        key: state.imageTable.value?.exists === false ? "settings.images.noTable" : "columns.save.images",
        values: { table: imageTableName() },
      }),
      ...effects.flatMap((effect) => stopsOf(effect, effects.length > 1)),
      ...when(({ before, after }) => !notifies(before) && notifies(after), { key: "columns.save.notifies" }),
      ...when(({ before, after }) => mentions(after) && !notifies(after) && (!mentions(before) || notifies(before)), { key: "columns.save.nobodyTold" }),
      ...[...new Set(effects.filter(({ after }) => mails(after)).map(({ after }) => String(valueAt(after, SENDER))))].flatMap(senderWarningOf),
      ...(unknown.length > 0 ? [/** @type {Message} */ ({ key: "warning.placeholder", values: { names: [...new Set(unknown)].join(", ") } })] : []),
      // Last, because the box to tick stands right below it.
      ...when(gives, [...new Set(effects.filter(gives).map(({ table }) => table))].reduce(
        (what, table) => ({ key: "share.both", values: { what, children: childrenOf(table) } }),
        /** @type {Message} */ ({ key: "share.what" }),
      )),
    ];
  }

  /**
   * What a column does no more after a save, named. Switching the whole column off is said in words of its
   * own, and a column without settings does nothing yet.
   * @param {Effect} effect @param {boolean} named whether the column has to be named @returns {Message[]}
   */
  function stopsOf({ table, field, before, after, isNew }, named) {
    // A column that is off afterwards does nothing at all, and the page says that in other words.
    if (isNew || valueAt(after, "enabled") !== true) {
      return [];
    }
    /** @param {Record<string, unknown>} settings */
    const does = (settings) => {
      const formats = valueAt(settings, "markdown.enabled") === true;
      const mentioning = valueAt(settings, "mentions.enabled") === true;
      return new Map([
        ["markdown.enabled", formats],
        [IMAGES, formats && valueAt(settings, IMAGES) === true],
        ["mentions.enabled", mentioning],
        ...[...CHANNELS, SHARE].map((path) => /** @type {[string, boolean]} */ ([path, mentioning && valueAt(settings, path) === true])),
      ]);
    };
    const later = does(after);
    // Without mentions there are no messages and no read access, so these are not named on their own.
    const byMention = /** @type {string[]} */ ([...CHANNELS, SHARE]);
    const functions = [...does(before)]
      .filter(([path, on]) => on && !later.get(path) && (later.get("mentions.enabled") || !byMention.includes(path)))
      .map(([path]) => textOf(/** @type {TextKey} */ (`setting.${path}`)))
      .join(", ");
    if (functions === "") {
      return [];
    }
    return [named ? { key: "columns.save.stopsAt", values: { column: nameOf(table, field), functions } } : { key: "columns.save.stops", values: { functions } }];
  }

  /** What to say about a sender that is known to be unable to send. It hinders nothing: that can be old, or be put right later. @param {string} id @returns {Message[]} */
  function senderWarningOf(id) {
    const found = stateOfSender(id);
    return found?.light === "bad" ? [{ key: "sender.warning", values: { sender: nameOfSender(id), problem: found.text } }] : [];
  }

  /** Looks at what the question before a save warns about, where nobody has opened the settings of the column yet. @param {Area} area @param {Effect[]} effects */
  async function lookBeforeSaving(area, effects) {
    const ids = effects.filter(({ after }) => mails(after)).map(({ after }) => String(valueAt(after, SENDER)));
    const tables = [...new Set(effects.filter(gives).map(({ table }) => table))];
    const [sendersOpen, childrenOpen] = [ids.some((id) => stateOfSender(id)?.light === "loading"), tables.some((table) => state.children.get(table)?.status !== "ready")];
    const tableOpen = effects.some(({ after }) => takesImages(after)) && !state.imageTable.value;
    if (sendersOpen || childrenOpen || tableOpen) {
      await busyWith(area, { key: "busy.checking" }, () => Promise.all([sendersOpen && lookUpSenders(ids), tableOpen && loadImageTable(), ...tables.map((table) => loadChildren(table))]));
    }
  }

  /** Which way a mention is told with these settings. @param {Record<string, unknown>} settings @returns {"inApp" | "email" | "both" | "none"} */
  function wayOfTelling(settings) {
    const [inApp, email] = CHANNELS.map((path) => valueAt(settings, path) === true);
    return inApp && email ? "both" : email ? "email" : inApp ? "inApp" : "none";
  }

  /**
   * What „Start“ leaves a field with. Some of it may have been stored long ago and comes back to life with
   * the field, so the question says what counts afterwards, not only what was picked just now.
   * @param {Effect} effect @returns {Message[]}
   */
  function outcomeOf({ after, isNew }) {
    const [, formatting, mentioning] = SWITCHES;
    const offered = /** @type {const} */ ([formatting, IMAGES, mentioning]);
    // Without Microsoft's table nothing takes images, whatever is stored.
    const images = takesImages(after) && state.imageTable.value?.exists !== false;
    const functions = offered.filter((path) => (path === IMAGES ? images : valueAt(after, path) === true));
    /** @type {Message[]} */
    const lines = [{ key: "start.willBeOn", values: { functions: functions.map((path) => textOf(`setting.${path}`)).join(", ") } }];
    const way = wayOfTelling(after);
    // Where there is no way at all, the warning below says so.
    if (mentions(after) && way !== "none") {
      lines.push({ key: isNew ? "start.message" : "start.message.asBefore", values: { way: { key: `start.message.${way}` } } });
    }
    return lines;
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

  /** What a table is called here. Its name in the database only helps where two are called the same. @param {string} table */
  function labelOfTable(table) {
    const label = state.tableInfo.get(table)?.value?.label ?? state.tables.value?.find(({ logical }) => logical === table)?.label ?? table;
    const isShared = (state.tables.value ?? []).some((other) => other.label === label && other.logical !== table);
    return isShared ? `${label} · ${table}` : label;
  }

  /** What a column is called within its table, and its name in the database where another one has the same label. @param {string} table @param {string} field */
  function labelOfColumn(table, field) {
    const { label } = infoOf(table, field);
    const isShared = state.tableInfo.get(table)?.value?.columns.some((other) => other.label === label && other.logical !== field);
    return isShared ? `${label} · ${field}` : label;
  }

  /** The names of a column as sentences use them: „Beschreibung (Firma)“. @param {string} table @param {string} field @returns {Message} */
  function nameOf(table, field) {
    return { key: "name.column", values: { label: labelOfColumn(table, field), table: labelOfTable(table) } };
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

  /** What became of one column. @typedef {{good: boolean, lines: Message[], again?: boolean}} Report */

  /** @param {Message} column @param {TextKey} done what to say where it worked @param {Saved} saved @returns {Report} */
  function reportOf(column, done, saved) {
    if (saved.outcome === "conflict") {
      return { good: false, lines: [{ key: "saved.conflict", values: { column } }, ...changesOf(saved.was, saved.now)] };
    }
    return saved.outcome === "saved"
      ? { good: true, lines: [{ key: done, values: { column } }] }
      : { good: false, lines: [{ key: saved.outcome === "replaced" ? "saved.replaced" : "saved.uncertain", values: { column } }], again: saved.outcome === "uncertain" };
  }

  /** How a save of these values is reported. @param {Map<string, unknown>} values @returns {TextKey} */
  function doneOf(values) {
    return values.has("enabled") ? (values.get("enabled") ? "saved.on" : "saved.off") : "saved.changed";
  }

  /** A column that was left alone because the one before it showed that nothing can be saved. @param {Message} column @returns {Report} */
  function notTried(column) {
    return { good: false, lines: [{ key: "saved.notTried", values: { column } }] };
  }

  /** Leads to the first value that has to be corrected, and names all of them. Answers whether there are any. @param {Change[]} changes */
  function showProblems(changes) {
    const problems = changes.flatMap(({ table, field, values }) => problemsOf(table, field, values).map((problem) => ({ table, field, ...problem })));
    if (problems.length === 0) {
      return false;
    }
    const [{ table, field, path }] = problems;
    state.open = { table, field };
    tell("columns", {
      kind: "bad",
      text: { key: "saved.invalid" },
      lines: problems.map(({ table, field, path, problem }) => ({ key: "saved.invalid.line", values: { column: nameOf(table, field), setting: settingName(path), problem } })),
    });
    focusSetting(path);
    return true;
  }

  /**
   * Saves what is wished for, after a question.
   * @param {Change} [only] exactly these values of one column. Whatever else waits, for it or for others, stays in „Felder“.
   * @param {() => void} [done] what follows at once, before the rest of the page is read again
   * @returns {Promise<boolean>} whether the person said yes
   */
  async function saveColumns(only, done) {
    const { area } = state;
    const pickedRan = isPickedRunning();
    const unclear = only ? [] : [...state.changes.values()].filter(({ table, field, seen }) => seen === null || state.unclear.has(keyOf(table, field)));
    /** What the last try had brought already. @type {Report[]} */
    const brought = [];
    /** What the try did not concern and is different by now. @type {{text: Message, lines: Message[]}[]} */
    const meanwhile = [];
    if (unclear.length > 0) {
      const knew = new Map(unclear.map(({ table, field }) => [keyOf(table, field), stateOfColumn(table, field)]));
      if (!(await readUnclear(area, unclear))) {
        return false;
      }
      for (const { table, field, values } of unclear) {
        const [was, now] = [knew.get(keyOf(table, field)), stateOfColumn(table, field)];
        const [before, after] = [was && settingsOf(was), now && settingsOf(now)];
        const others = before && after ? differencesOf(before, after).filter(({ path }) => !values.has(path)) : [];
        // Nobody is named for it: it can be an older try of the page itself.
        if (others.length > 0) {
          meanwhile.push({ text: { key: "columns.save.meanwhile", values: { column: nameOf(table, field) } }, lines: others.map(lineOf) });
        }
        if (!state.changes.has(keyOf(table, field))) {
          brought.push(reportOf(nameOf(table, field), doneOf(values), { outcome: "saved" }));
        }
      }
      // The last try brought everything that was wished for.
      if (state.changes.size === 0) {
        leaveRunningPick(pickedRan);
        tellReports(area, [...brought, ...meanwhile.map(({ text, lines }) => ({ good: true, lines: [text, ...lines] }))]);
        await recheck();
        return true;
      }
    }
    const changes = only ? [only] : [...state.changes.values()];
    // Somebody who went elsewhere while this was read is asked nothing.
    if (state.area !== area || showProblems(changes)) {
      return false;
    }
    const effects = changes.map(({ table, field, values }) => effectOf(table, field, values));
    const known = changes.map(({ table, field }) => stateOfColumn(table, field));
    await lookBeforeSaving(area, effects);
    if (state.area !== area) {
      return false;
    }
    const [first] = changes;
    const names = { column: nameOf(first.table, first.field) };
    // What „Start“ switches on without formatting cannot take images: the wish for them goes with it.
    const dropsImages = Boolean(only) && valueAt(effects[0].after, "markdown.enabled") !== true && waitingFor(first.table, first.field).get(IMAGES) === true;
    const confirmed = await ask({
      title: only ? { key: "columns.on.title", values: names } : { key: "columns.save.title" },
      lead: { key: only ? "columns.on.kept" : changes.length === 1 ? "columns.save.one" : "columns.save.many", values: names },
      // On „Start“ it is one field and what it can do afterwards. „Felder“ lists every change.
      lines: only
        ? [...outcomeOf(effects[0]), ...(dropsImages ? [/** @type {Message} */ ({ key: "columns.on.imagesDropped" })] : [])]
        : [
            ...changes.map(({ table, field, values }, index) => ({
              text: /** @type {Message} */ ({ key: values.has("enabled") ? (values.get("enabled") ? "columns.save.on" : "columns.save.off") : "columns.save.change", values: { column: nameOf(table, field) } }),
              lines: differencesOf(effects[index].before, effects[index].after)
                .filter(({ path }) => path !== "enabled")
                .map(lineOf),
            })),
            ...meanwhile,
          ],
      notes: consequencesOf(effects),
      check: checkOf(effects),
      confirm: { key: only ? "button.switchOnNow" : "button.saveNow" },
    });
    if (!confirmed) {
      return false;
    }
    await busyWith(area, { key: "busy.saving" }, async () => {
      const reports = [...brought];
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
          reports.push(reportOf(column, doneOf(values), saved));
          if (saved.outcome === "uncertain") {
            const kept = new Map([...waitingFor(table, field), ...values]);
            if (dropsImages) {
              kept.delete(IMAGES);
            }
            state.changes.set(key, { table, field, values: kept, seen: null });
          } else if (saved.outcome !== "conflict") {
            noLongerWaiting(table, field, dropsImages ? [...values.keys(), IMAGES] : [...values.keys()]);
          }
        } catch (error) {
          reports.push({ good: false, lines: [/** @type {Message} */ ({ key: "saved.failed", values: { column, reason: reasonOf(error) } })] });
        }
      }
      // „Start“ saves a part of what may wait for its column. The page says how much of the rest is left.
      // The three values its question showed are not the rest: what was wished for them is answered now,
      // or waits on because the try did not bring it, which the report says anyway.
      const shownAtStart = /** @type {readonly string[]} */ (SWITCHES);
      const left = only ? [...waitingFor(only.table, only.field).keys()].filter((path) => !shownAtStart.includes(path)).length : 0;
      if (left > 0) {
        /** @type {Message} */
        const waiting = left === 1 ? { key: "saved.waiting.one" } : { key: "saved.waiting.many", values: { count: left } };
        reports.push({ good: true, lines: [waiting] });
      }
      done?.();
      if (!only) {
        leaveRunningPick(pickedRan);
      }
      tellReports(area, reports, left > 0);
    });
    await recheck();
    return true;
  }

  /**
   * Reads the columns nobody knows the last try of. Before that nobody is asked about them: the own try must
   * not be taken for somebody else's change.
   * @param {Area} area @param {{table: string, field: string}[]} unclear @returns {Promise<boolean>} whether all of them were read
   */
  async function readUnclear(area, unclear) {
    const read = await busyWith(area, { key: "busy.reading" }, async () => {
      for (const { table, field } of unclear) {
        await readSettings(table, field);
      }
      return true;
    });
    return read === true;
  }

  /** @param {ColumnState} column @param {Map<string, unknown>} values */
  function isFulfilled(column, values) {
    const settings = settingsOf(column);
    return settings !== null && [...values].every(([path, value]) => isSame(valueAt(settings, path), value));
  }

  /** @param {Area} area @param {Report[]} reports @param {boolean} [stays] */
  function tellReports(area, reports, stays = false) {
    const good = reports.every((report) => report.good);
    tell(area, { kind: good ? "good" : "warning", text: { key: good ? "saved.all" : "saved.some" }, lines: reports.flatMap(({ lines }) => lines), stays, again: reports.some(({ again }) => again) });
  }

  /** What hangs on the columns: two of the checks, and whether anybody has used them. */
  async function recheck() {
    await check("cleanup", checkCleanup);
    await check("forms", checkForms);
    await loadTrials();
  }

  /**
   * Asks the plug-in for one column, where the list is not visible. Each column has its own read, so that
   * a second pick does not get lost while the first is answered, and one that went wrong can be tried again.
   * @param {string} table @param {string} field
   */
  function askForColumn(table, field) {
    const read = async () => {
      await readSettings(table, field);
      return true;
    };
    return fill(slotOf(state.columnReads, keyOf(table, field)), read).then(recheck);
  }

  // -- Taking settings to another environment -----------------------------------------------------

  /** The columns a file can carry: every one that has settings, as far as the page may see them. */
  function columnsForFile() {
    return [...state.columns.values()].filter(({ version, settings }) => version > 0 && settings !== null);
  }

  function downloadSettings() {
    const { area } = state;
    return busyWith(area, { key: "busy.reading" }, async () => {
      // A file with an old state would carry it to the next environment, so everything is read again.
      const expected = state.columnsComplete;
      if (expected || state.columnsProblem) {
        await loadColumns();
        if (state.columnsProblem || (expected && !state.columnsComplete)) {
          throw new KnownProblem({ key: "download.notRead", values: { reason: state.columnsProblem ?? { key: "reason.noRight" } } });
        }
        // Somebody may have switched a field on since: „Start“ needs its forms and its name.
        await recheck();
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
      tell(area, {
        kind: "good",
        text: { key: "download.done", values: { count: columns.length } },
        lines: columns.map(({ table, field }) => ({ key: "line.column", values: { column: nameOf(table, field) } })),
      });
    });
  }

  /** Reads the file and shows what it would change. Nothing is saved here. @param {File} file */
  async function openSettingsFile(file) {
    const { area } = state;
    state.importing = null;
    await busyWith(area, { key: "busy.comparing" }, async () => {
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
      state.importing = { solutionVersion: read.solutionVersion, rows, from: area };
      state.imports += 1;
    });
    if (state.importing && state.area !== "columns") {
      show("columns");
    }
  }

  /** Ends the look at a file, and leads back to where it was opened. */
  function leaveImport() {
    const from = state.importing?.from ?? "columns";
    state.importing = null;
    if (from === state.area) {
      draw();
    } else {
      show(from);
    }
    return from;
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
    const effects = rows.map((row) => ({ table: row.table, field: row.field, before: (row.now && settingsOf(row.now)) ?? {}, after: settingsToTake(row), isNew: row.now?.version === 0 }));
    await lookBeforeSaving("columns", effects);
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
      const pickedRan = isPickedRunning();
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
          const saved = await saveSettings(table, field, now, () => settings);
          reports.push(reportOf(column, settings.enabled === true ? "saved.on" : "saved.off", saved));
          // What waits for the column is answered only where the file arrived.
          const change = state.changes.get(keyOf(table, field));
          if (saved.outcome === "saved" || saved.outcome === "replaced") {
            state.changes.delete(keyOf(table, field));
          } else if (saved.outcome === "uncertain" && change) {
            change.seen = null;
          }
        } catch (error) {
          /** @type {Message} */
          const reason =
            error instanceof CallError && error.code === "SETTINGS_INVALID" && unknown.length > 0
              ? { key: "import.unknownRefused", values: { names: unknown.join(", "), version: state.solutionVersion } }
              : reasonOf(error);
          reports.push({ good: false, lines: [/** @type {Message} */ ({ key: "saved.failed", values: { column, reason } })] });
        }
      }
      leaveRunningPick(pickedRan);
      tellReports(leaveImport(), reports);
    });
    // Where the page has left the focus: on the tab it led back to.
    const { area } = state;
    await recheck();
    if (area === "overview" && state.notices.overview.every(({ kind }) => kind === "good")) {
      // The message stays: a file can hold more fields than the steps speak of.
      focusNextStep(`tab-${area}`);
    } else if (isFocusFree(area, `tab-${area}`)) {
      document.getElementById(`notice-${area}`)?.focus();
    }
  }

  // -- Forms --------------------------------------------------------------------------------------

  /** @param {string} id @param {boolean} published */
  async function readForm(id, published) {
    const [row] = await list(published ? "systemforms" : DRAFTS, { $select: FORM_SELECT, $filter: `formid eq ${id}` });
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
    const { area } = state;
    const info = /** @type {TableInfo} */ (state.tableInfo.get(table)?.value);
    const plan = await busyWith(area, { key: "busy.reading" }, async () => {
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
    await busyWith(area, { key: "busy.publishing" }, async () => {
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
        tell(area, { kind: "good", text: { key: "forms.repaired", values: { form: form.name } } });
      } else {
        tell(area, { kind: "bad", text: problem ? { key: "forms.notPublished", values: { reason: problem } } : { key: "forms.stillWrong", values: { form: form.name } } });
      }
    });
    await recheck();
    goOn(area);
  }

  /**
   * Looks whether a form carries the control by now. If none does, the drafts say whether it is only the
   * publishing that is missing: that is easily forgotten, and nothing on the form tells.
   * @param {ColumnState} column
   */
  async function lookForForm({ table, field }) {
    const { area } = state;
    await busyWith(area, { key: "busy.checking" }, async () => {
      const { value: published, problem } = await loadForms(table, true);
      // The step itself says that the forms could not be read.
      if (problem) {
        return;
      }
      const placed = countForms(table, field);
      if (placed.all > 0 && placed.wrong === 0) {
        return;
      }
      const info = /** @type {TableInfo} */ (state.tableInfo.get(table)?.value);
      // Still wrong: either nobody has published what is right by now, or it is not right yet.
      const [stillWrong] = formsWith({ table, field }).filter(({ places }) => places?.some(({ column, right }) => column === field && !right));
      if (stillWrong) {
        const saved = formOf(await readForm(stillWrong.id, false), info);
        const isSaved = saved.places?.some(({ column }) => column === field) && saved.places.every(({ column, right }) => column !== field || right);
        tell(area, { kind: "warning", text: { key: isSaved ? "forms.onlyDraft" : "forms.stillWrong", values: { form: stillWrong.name } } });
        return;
      }
      const drafts = (await list(DRAFTS, { $select: FORM_SELECT, $filter: `objecttypecode eq ${quoted(table)}` })).map((row) => formOf(row, info));
      const draft = drafts.find(({ places }) => places?.some(({ column }) => column === field));
      const names = { column: labelOfColumn(table, field), table: labelOfTable(table) };
      tell(
        area,
        draft
          ? { kind: "warning", text: { key: "forms.onlyDraft", values: { form: draft.name } } }
          : { kind: "warning", text: { key: published?.some(({ places }) => places === null) ? "forms.notFoundUnreadable" : "forms.notFound", values: names } },
      );
    });
    await recheck();
    goOn(area);
  }

  // -- Access -------------------------------------------------------------------------------------

  /** @param {TeamInfo} team @param {keyof typeof CONTRACT.roles} role @param {boolean} give */
  async function changeRole(team, role, give) {
    const { area } = state;
    // The list keeps showing what it shows: the team that was just switched must not take the others away.
    state.accessFilter = area === "access" ? accessFilter() : state.accessFilter;
    const copies = state.access.value?.copies ?? new Map();
    // A team gets the copy of its own business unit. It may hold others, and all of them are taken away.
    const own = copies.get(`${role}|${team.unit}`);
    const every = [...copies].flatMap(([key, id]) => (key.startsWith(`${role}|`) ? [id] : []));
    const values = { may: /** @type {Message} */ ({ key: `access.may.${role}` }), team: team.name };
    const taken = give ? [] : (team.roles.get(role) ?? []);
    const reaches = inheritance();
    /** @type {TextKey} */
    const promise = !give
      ? `access.take.${role}`
      : reaches === "yes"
        ? `access.give.${role}`
        : reaches === "unknown"
          ? `access.give.unchecked.${role}`
          : role === "user" ? "plain.notInherited" : "access.give.notInherited.admin";
    const confirmed = await ask({
      title: { key: give ? "access.give.title" : "access.take.title", values },
      lines: [
        { key: promise },
        team.members === null || team.members < 0 ? { key: "access.members.unknown" } : { key: "access.members.count", values: { count: membersOf(team.members) } },
      ],
      notes: [
        ...(give && reaches === "no" ? [/** @type {Message} */ ({ key: "roles.notInherited.todo" })] : []),
        ...(team.isDefault ? [/** @type {Message} */ ({ key: "access.defaultTeam", values: { unit: team.unitName } })] : []),
        ...(!give ? [/** @type {Message} */ ({ key: "access.take.note" })] : role === "admin" && reaches === "yes" ? [/** @type {Message} */ ({ key: "access.give.adminNote" })] : []),
        ...(taken.length > 1 ? [/** @type {Message} */ ({ key: "access.take.copies", values: { count: taken.length } })] : []),
        ...(taken.some((id) => id !== own) ? [/** @type {Message} */ ({ key: "access.take.foreign", values: { unit: team.unitName } })] : []),
      ],
      small: { key: "access.role", values: { role: CONTRACT.roles[role].name } },
      check: give && role === "admin" ? { key: "access.give.adminCheck" } : undefined,
      confirm: { key: give ? "button.giveNow" : "button.takeNow" },
    });
    if (!confirmed || (give && !own)) {
      draw();
      return;
    }
    await busyWith(area, { key: "busy.saving" }, async () => {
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
      // The roles are read again: whether the role reaches the members is said from what counts now.
      if (give && after.length > 0) {
        await check("roles", checkRoles);
      }
      if (give && after.length > 0 && inheritance() === "no") {
        // The role is there, and no member gets anything by it yet.
        tell(area, { kind: "warning", text: { key: /** @type {TextKey} */ (`access.givenButSetting.${role}`), values: { ...values, how: { key: "roles.notInherited.todo" } } } });
      } else if (give && after.length > 0 && inheritance() === "unknown") {
        tell(area, { kind: "warning", text: { key: /** @type {TextKey} */ (`access.givenUnchecked.${role}`), values } });
      } else if (give && after.length > 0 && role === "user" && team.members === 0) {
        tell(area, { kind: "warning", text: { key: "start.emptyTeams", values: { teams: team.name } } });
      } else if ((after.length > 0) === give) {
        tell(area, { kind: "good", text: { key: /** @type {TextKey} */ (`access.${give ? "given" : "taken"}.${role}`), values } });
      } else if (gone > 0) {
        tell(area, { kind: "warning", text: { key: "access.takenPartly", values: { ...values, gone, count: before.length, reason: problem ?? "" } } });
      } else {
        tell(area, { kind: "bad", text: { key: "access.failed", values: { ...values, reason: problem ?? { key: "reason.noEffect" } } } });
      }
    });
    goOn(area);
  }

  // -- The five steps -----------------------------------------------------------------------------

  /** Whether a column is switched on and does nothing, because both of its switches are off. @param {ColumnState} column */
  function isPlain(column) {
    const settings = settingsOf(column);
    return settings !== null && !mentions(settings) && valueAt(settings, "markdown.enabled") !== true;
  }

  /** The columns that are switched on and do something. The others cannot be finished on „Start“. */
  function workingColumns() {
    return enabledColumns().filter((column) => infoOf(column.table, column.field).reason === null && !isPlain(column));
  }

  /** @returns {StageState} */
  function stateOfInstallation() {
    const lights = INSTALLATION.map((name) => state.checks[name].light);
    if (state.stopped || lights.includes("bad")) {
      return "open";
    }
    if (lights.includes("loading")) {
      return "loading";
    }
    return INSTALLATION.some((name) => state.checks[name].failed) ? "failed" : lights.includes("unknown") ? "unknown" : "done";
  }

  /** The teams and people that can work with the fields. A person who is disabled and a team without members help nobody. */
  function holders() {
    const { teams = [], people = [] } = state.access.value ?? {};
    return { teams: teams.filter(({ roles, members }) => roles.size > 0 && members !== 0), people: people.filter(({ disabled }) => !disabled) };
  }

  /** What a step comes to where its read came back empty-handed. @param {Message} problem @returns {StageState} */
  function stateOfProblem(problem) {
    return isFailedRead(problem) ? "failed" : "unknown";
  }

  /** Whether anybody has one of the two roles. @returns {StageState} */
  function stateOfTeam() {
    const { value, problem } = state.access;
    if (!value) {
      return problem ? stateOfProblem(problem) : "loading";
    }
    // Whoever does not even see the roles cannot say that nobody has them.
    if (value.copies.size === 0) {
      return "unknown";
    }
    const { teams, people } = holders();
    if (people.length > 0 || teams.some(({ members }) => members !== null && members >= 0)) {
      return "done";
    }
    if (teams.some(({ members }) => members === null)) {
      return "loading";
    }
    // A team has a role, and how many are in it could not be read.
    const unread = teams.map(({ countProblem }) => countProblem).find(Boolean);
    return unread ? stateOfProblem(unread) : teams.length > 0 ? "done" : "open";
  }

  /** Whether the control sits on a form, and right wherever it does. What was known counts while it is read again. @param {{table: string, field: string}} column @returns {StageState} */
  function stateOfForm({ table, field }) {
    const slot = state.forms.get(table);
    if (!slot?.value) {
      return slot?.problem ? stateOfProblem(slot.problem) : "loading";
    }
    const { all, wrong } = countForms(table, field);
    return all > 0 && wrong === 0 ? "done" : "open";
  }

  /** @param {{table: string, field: string}} column @returns {StageState} */
  function stateOfTrial({ table, field }) {
    const slot = state.trials.get(keyOf(table, field));
    if (!slot || slot.value === null) {
      return slot?.problem ? stateOfProblem(slot.problem) : "loading";
    }
    // Nothing found is an answer only for somebody who would see it. Where asking for the rights went
    // wrong, nobody knows whether this person would.
    return slot.value ? "done" : state.rights.list === "yes" ? "open" : state.rights.list === "no" ? "unknown" : "failed";
  }

  /** Whether a team's role reaches its members. It does only where both roles hand it on. @returns {"yes" | "no" | "unknown"} */
  function inheritance() {
    const [{ key }] = [state.checks.roles.text].flat();
    return key === "roles.good" ? "yes" : key === "roles.notInherited" ? "no" : "unknown";
  }

  function hasTeamWithRole() {
    return (state.access.value?.teams ?? []).some(({ roles }) => roles.size > 0);
  }

  /** A team has a role and its members get nothing by it. Without a team the setting matters to nobody yet. */
  function isSettingMissing() {
    return inheritance() === "no" && hasTeamWithRole();
  }

  /** What to say of the teams that have a role and nobody in them, or nothing. @returns {Message | null} */
  function emptyTeamsText() {
    const empty = (state.access.value?.teams ?? []).filter(({ roles, members }) => roles.size > 0 && members === 0);
    return empty.length > 0 ? { key: "start.emptyTeams", values: { teams: empty.map(({ name }) => name).join(", ") } } : null;
  }

  /** Step 3 as far as this person can do something about it: whether anybody has a role. @returns {StageState} */
  function accessStep() {
    const found = stateOfTeam();
    return found === "open" && state.rights.access === "no" ? "waiting" : found;
  }

  /** Step 3 as it is shown: a tick only where no team's role is kept from its members, as far as anybody can tell. @returns {StageState} */
  function teamStep() {
    const found = accessStep();
    const reaches = inheritance();
    if (found !== "done" || reaches === "yes" || !hasTeamWithRole()) {
      return found;
    }
    if (reaches === "no") {
      // Whoever may not change roles either can only ask somebody who may.
      return state.rights.access === "no" ? "waiting" : "open";
    }
    const { light, failed } = state.checks.roles;
    return light === "loading" ? "loading" : failed ? "failed" : "unknown";
  }

  /** The forms a column sits on, apart by whether both values are right there. @param {{table: string, field: string}} column */
  function formsOf(column) {
    const isRightOn = (/** @type {FormInfo} */ { places }) => places?.every((place) => place.column !== column.field || place.right) === true;
    const forms = formsWith(column);
    return { right: forms.filter(isRightOn), wrong: forms.filter((form) => !isRightOn(form)) };
  }

  /**
   * Step 4. A column that has worked is not sent back because a further form is not right; its card names
   * that form. Where no form is right, the step is open again.
   * @param {ColumnState} column @returns {StageState}
   */
  function formStep(column) {
    const found = stateOfForm(column);
    return found === "open" && stateOfTrial(column) === "done" && formsOf(column).right.length > 0 ? "done" : found;
  }

  /** Step 5, which nobody can do while no team has a role. A proof that is there stays one. @param {ColumnState} column @returns {StageState} */
  function trialStep(column) {
    const found = stateOfTrial(column);
    return teamStep() === "waiting" && found !== "done" ? "waiting" : found;
  }

  /** Whether nothing is left for this person to do for a column, as far as they can see. @param {ColumnState} column */
  function isFinished(column) {
    // A missing setting holds no column back: once nothing else is open, „Start“ says it once, for all of them.
    // A read that failed, though, is one to try again, in the step it belongs to.
    const team = teamStep() === "failed" || teamStep() === "loading" ? teamStep() : accessStep();
    return [team, formStep(column), trialStep(column)].every((found) => found === "done" || found === "unknown" || found === "waiting");
  }

  /** @param {{table: string, field: string}} column */
  function isAskedFor({ table, field }) {
    return state.guideAt?.table === table && state.guideAt.field === field;
  }

  /** Whether the field that is picked in step 2 runs already. That step says so, and saves nothing. */
  function isPickedRunning() {
    const { table, field } = state.picked;
    return field !== "" && stateOfColumn(table, field)?.enabled === true;
  }

  /** The column „Start“ is about: the one somebody asked for, or the first that is not finished. @returns {ColumnState | null} */
  function columnAtWork() {
    if (state.adding || isPickedRunning()) {
      return null;
    }
    const asked = enabledColumns().find(isAskedFor);
    if (asked && stateOfForm(asked) !== "done") {
      return asked;
    }
    const open = workingColumns().filter((column) => !isFinished(column));
    return open.find(({ table, field }) => table === state.guided?.table && field === state.guided.field) ?? open[0] ?? null;
  }

  /** Whether that a field is on is old knowledge: the list could not be read, or nobody knows whether the last change was saved. @param {ColumnState | null} column */
  function isOldOn(column) {
    return state.columnsProblem !== null || (column !== null && state.unclear.has(keyOf(column.table, column.field)));
  }

  /** How far each step is. @param {ColumnState | null} column @returns {Record<StageName, StageState>} */
  function stagesOf(column) {
    const form = column ? formStep(column) : "open";
    return {
      installation: stateOfInstallation(),
      // Whoever neither sees the list nor may change it has to leave the rest to somebody else.
      field: column ? "done" : !state.columnsAsked ? "loading" : state.rights.settings === "no" && !state.columnsComplete ? "unknown" : "open",
      team: teamStep(),
      form,
      // Nobody has looked yet as long as there is no form to try it on. What was tried stays tried.
      trial: column && (stateOfTrial(column) === "done" || form === "done" || form === "unknown") ? trialStep(column) : "open",
    };
  }

  /** The step to do next, or nothing where all are done. @param {Record<StageName, StageState>} stages @returns {StageName | undefined} */
  function nextOf(stages) {
    return stages.field === "unknown" && stages.installation !== "open" ? undefined : STAGES.find((name) => stages[name] === "open" || stages[name] === "loading" || stages[name] === "failed");
  }

  /** Whether at least one column is set up and none is waiting. */
  function isAllDone() {
    const found = stateOfInstallation();
    return !state.adding && !isPickedRunning() && (found === "done" || found === "unknown") && workingColumns().length > 0 && columnAtWork() === null;
  }

  /** Leads to the next step after one was done on „Start“. What went wrong is read first. @param {Area} area */
  function goOn(area) {
    if (area !== "overview" || state.area !== "overview" || state.notices.overview.some(({ kind }) => kind !== "good")) {
      return;
    }
    // The step itself says that it is done.
    state.notices.overview = state.notices.overview.filter(({ stays }) => stays);
    draw();
    focusNextStep();
  }

  /**
   * The one rule for every jump of the focus after something was read or saved: its area is still open, and
   * nobody is working elsewhere by now. `left` names where the page itself has left the focus.
   * @param {Area} area @param {...string} left
   */
  function isFocusFree(area, ...left) {
    const held = document.activeElement;
    return state.area === area && (!held || held === document.body || held.id === `notice-${area}` || left.includes(held.id));
  }

  /** Leads the focus to the step that is next on „Start“, by that rule. @param {...string} left */
  function focusNextStep(...left) {
    if (!isFocusFree("overview", ...left)) {
      return;
    }
    const next = nextOf(stagesOf(columnAtWork()));
    byId(isAllDone() || !next ? "start-title" : `stage-${next}-title`).focus();
  }

  /**
   * Switches on the column that was picked. Only the three things the step shows are saved: whatever else
   * waits for the same column was not part of the question, so it goes on waiting in „Felder“.
   */
  async function switchFieldOn() {
    const { table, field } = state.picked;
    const key = keyOf(table, field);
    // A file that was only looked at has changed nothing yet, and it would cover what this leads to.
    state.importing = null;
    const unclear = state.changes.get(key)?.seen === null || state.unclear.has(key);
    if (unclear && !(await readUnclear("overview", [{ table, field }]))) {
      return;
    }
    // Somebody who went elsewhere while this was read is asked nothing.
    if (state.area !== "overview") {
      return;
    }
    const known = stateOfColumn(table, field);
    // Where it runs by now, step 2 says so. Where the last try had switched it on as picked, „Start“ has left
    // step 2 with that read, and goes on as after any switching on.
    if (!known || known.enabled) {
      if (known && state.picked.field === "") {
        goOn("overview");
      } else if (known && isFocusFree("overview", "start-on")) {
        // „Einschalten …“ is gone with what was read: what goes on from here takes over.
        document.getElementById("start-next")?.focus();
      }
      return;
    }
    /** @type {[string, boolean][]} */
    const shownHere = [["enabled", true], ["markdown.enabled", state.picked["markdown.enabled"]], ["mentions.enabled", state.picked["mentions.enabled"]]];
    const stored = settingsOf(known) ?? {};
    const values = new Map(shownHere.filter(([path, value]) => !isSameValue(path, valueAt(stored, path), value)));
    if (problemsOf(table, field, values).length > 0) {
      // Something that was stored long ago stands in the way, and only „Felder“ can put it right.
      const dropsImages = !state.picked["markdown.enabled"] && waitingFor(table, field).get(IMAGES) === true;
      for (const [path, value] of shownHere) {
        wish(table, field, path, value);
      }
      openColumn(table, field);
      if (!showProblems([{ table, field, values: waitingFor(table, field), seen: known }])) {
        // What puts it right already waits there, so everything is saved in one go.
        tell("columns", { kind: "info", text: { key: "saved.together" } });
      }
      const [notice] = state.notices.columns;
      if (dropsImages && notice) {
        tell("columns", { ...notice, lines: [...(notice.lines ?? []), { key: "columns.on.imagesGone" }] });
      }
      return;
    }
    const saved = await saveColumns({ table, field, values, seen: known }, () => {
      const now = stateOfColumn(table, field);
      if (!now?.enabled) {
        return;
      }
      // A wish is answered where the column holds what the step showed. Where somebody else was faster, or
      // nobody knows what became of the try, the column may hold something else, and the wish goes on waiting.
      const held = settingsOf(now) ?? {};
      noLongerWaiting(table, field, shownHere.filter(([path, value]) => isSameValue(path, valueAt(held, path), value)).map(([path]) => path));
      // What was picked meanwhile stays picked.
      if (state.picked.table === table && state.picked.field === field) {
        leaveStepTwo(table, field);
      }
    });
    if (saved) {
      goOn("overview");
    }
  }

  /** Step 2 is done with this column, and „Start“ goes on with it. @param {string} table @param {string} field */
  function leaveStepTwo(table, field) {
    Object.assign(state, { adding: false, guided: { table, field } });
    state.picked = { ...state.picked, table: "", field: "" };
  }

  /** What the page itself has just switched on is not picked in step 2 any more: „Start“ goes on with it. @param {boolean} ran whether it ran before */
  function leaveRunningPick(ran) {
    if (!ran && isPickedRunning()) {
      leaveStepTwo(state.picked.table, state.picked.field);
    }
  }

  /**
   * A column nobody knew the last try of has been read. Where it runs by now as step 2 shows it picked, the
   * page itself has switched it on, and „Start“ goes on with it. Anything else stays picked: step 2 then
   * says that the field is on, and nothing that was chosen there is dropped without a word.
   * @param {ColumnState} column
   */
  function noLongerUnclear(column) {
    const { table, field, enabled } = column;
    if (!state.unclear.delete(keyOf(table, field)) || !enabled || state.picked.table !== table || state.picked.field !== field) {
      return;
    }
    const held = settingsOf(column) ?? {};
    if (isSameValue("markdown.enabled", valueAt(held, "markdown.enabled"), state.picked["markdown.enabled"]) && isSameValue("mentions.enabled", valueAt(held, "mentions.enabled"), state.picked["mentions.enabled"])) {
      leaveStepTwo(table, field);
    }
  }

  /** Looks whether somebody has used the column by now. @param {ColumnState} column */
  async function lookForTrial(column) {
    await busyWith("overview", { key: "busy.checking" }, async () => {
      await loadTrial(column, true);
      if (stateOfTrial(column) === "open") {
        tell("overview", { kind: "warning", text: { key: "trial.nothing" } });
      }
    });
    goOn("overview");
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
    // The list may hold a field that is new to the page: its forms and its name are read along with it.
    await recheck();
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
  function say({ key, values }) {
    return fillIn(textOf(key), values);
  }

  /** @param {string} text @param {Message["values"]} [values] @returns {string} */
  function fillIn(text, values = {}) {
    return text.replace(/\{(\w+)\}/g, (_all, name) => {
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

  /**
   * A sentence with words in bold. They stand between two `**` in the text of this page; what an
   * environment calls something is put in afterwards and stays what it is.
   * @param {Message} message @returns {Node[]}
   */
  function rich({ key, values }) {
    return textOf(key).split("**").map((part, index) => (index % 2 === 1 ? el("strong", {}, fillIn(part, values)) : document.createTextNode(fillIn(part, values))));
  }

  /** A small drawing from lines and dots of this page. @param {number} size @param {string[]} lines @param {[number, number, number][]} [dots] */
  function icon(size, lines, dots = []) {
    const space = "http://www.w3.org/2000/svg";
    /** @param {string} tag @param {Record<string, string | number>} attributes */
    const shape = (tag, attributes) => {
      const element = document.createElementNS(space, tag);
      Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, String(value)));
      return element;
    };
    const svg = shape("svg", { viewBox: `0 0 ${size} ${size}`, width: size, height: size, class: "icon", "aria-hidden": "true" });
    svg.append(...lines.map((d) => shape("path", { d })), ...dots.map(([cx, cy, r]) => shape("circle", { cx, cy, r })));
    return svg;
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
    for (const area of AREAS) {
      // What another area showed goes: the same form or team may stand here under the same id.
      place(byId(`panel-${area}`), area === state.area ? areas[area]() : []);
    }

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
    byId("title").textContent = textOf("page.name");
    byId("settings-file").setAttribute("aria-label", textOf("button.openFile"));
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
   * @param {{primary?: boolean, plain?: boolean, small?: boolean, disabled?: boolean, name?: string, describedBy?: string}} [options]
   */
  function button(id, label, action, { primary = false, plain = false, small = false, disabled = false, name, describedBy } = {}) {
    return el(
      "button",
      { type: "button", id, class: `button${primary ? " is-primary" : ""}${plain ? " is-plain" : ""}${small ? " is-small" : ""}`, disabled, "aria-label": name, "aria-describedby": describedBy, onclick: action },
      typeof label === "string" ? el("code", {}, label) : label,
    );
  }

  /** @param {string} id @param {Message} label @param {boolean} on @param {() => void} action */
  function chip(id, label, on, action) {
    return el("button", { type: "button", id, class: "chip", "aria-pressed": String(on), onclick: action }, label);
  }

  /** @param {string} id @param {string | null} name what it switches, where no label says so @param {boolean} on @param {boolean} disabled @param {(on: boolean) => void} action */
  function toggle(id, name, on, disabled, action) {
    const input = el("input", { type: "checkbox", role: "switch", id, "aria-label": name, disabled, onchange: () => action(input.checked) });
    input.checked = on;
    return el("span", { class: "switch" }, input, el("span"));
  }

  /** A switch with its name beside it, and below what it does. @param {HTMLElement} control @param {Message} name @param {Message} [about] */
  function choice(control, name, about) {
    const input = /** @type {HTMLInputElement} */ (control.firstElementChild);
    if (about) {
      input.setAttribute("aria-describedby", `${input.id}-about`);
    }
    return el("div", { class: "choice" }, control, el("div", {}, el("label", { for: input.id }, name), about && el("p", { id: `${input.id}-about`, class: "muted" }, about)));
  }

  /**
   * A part that folds. What somebody has folded out stays so when it is drawn again.
   * @param {string} id @param {Message} title
   * @param {{card?: boolean, open?: boolean}} options `open`: folded out for now, whatever the person did
   * @param {...(Node | null | false)} children
   */
  function fold(id, title, { card = false, open = false }, ...children) {
    const details = el(
      "details",
      {
        id,
        class: card ? "fold card" : "fold",
        open: open || state.unfolded.has(id),
        ontoggle: () => {
          if (!open && details.isConnected) {
            state.unfolded[details.open ? "add" : "delete"](id);
          }
        },
      },
      el("summary", { id: `${id}-head` }, card ? el("h2", {}, title) : title),
      el("div", { class: "fold-body" }, ...children),
    );
    return details;
  }

  /** @param {string} id @param {Area} area @param {Message} label @param {() => void} [before] */
  function areaLink(id, area, label, before) {
    return el("a", { id, href: `#${ADDRESSES[area]}`, onclick: (/** @type {Event} */ event) => (event.preventDefault(), before?.(), show(area)) }, label);
  }

  /** What an area is about, and a sentence on it. @param {string} id @param {Message} title @param {Message} [lead] */
  function headOf(id, title, lead) {
    return el("div", { class: "head" }, el("h1", { id, tabindex: "-1" }, title), lead && el("p", { class: "lead" }, lead));
  }

  /** @param {Notice["kind"]} kind @param {...(Node | string | Message | null | false)} children */
  function note(kind, ...children) {
    return el("div", { class: `note is-${kind}` }, ...children);
  }

  /** @param {Area} area */
  function notesOf(area) {
    return state.notices[area].map(({ kind, text, lines = [], again }) => {
      const shown = note(
        kind,
        el("p", {}, text),
        lines.length > 0 && el("ul", {}, ...lines.map((line) => el("li", {}, line))),
        again ? button(`notice-${area}-again`, { key: "button.checkNow" }, () => checkAfterDoubt(area), { small: true, disabled: state.busy !== null || state.checking }) : null,
      );
      shown.id = `notice-${area}`;
      shown.tabIndex = -1;
      return shown;
    });
  }

  /** Why nothing can be changed in an area, or nothing. @param {Right} right @param {TextKey} who @returns {HTMLElement | null} */
  function readOnlyNote(right, who) {
    if (state.stopped) {
      return note("bad", el("p", {}, { key: "lock.note" }, " ", areaLink("lock-start", "overview", { key: "lock.open" })));
    }
    return right === "no" ? note("warning", el("p", {}, el("strong", {}, { key: "readOnly" }), " ", { key: who })) : null;
  }

  /** @param {Right} right */
  function mayWrite(right) {
    const checked = state.checks.steps.light !== "loading" && state.checks.key.light !== "loading";
    return checked && !state.stopped && !state.busy && right !== "no";
  }

  /** @param {(TextKey | null)[]} heads @param {(Node | null)[]} rows @param {TextKey} empty @param {string} [look] */
  function table(heads, rows, empty, look = "") {
    return el(
      "div",
      { class: `table-wrap ${look}` },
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

  /** A state in words, with a mark that says the same without the colour. @param {boolean} good @param {...(Node | string | Message | null | false)} children */
  function mark(good, ...children) {
    return el("span", { class: `mark is-${good ? "good" : "warning"}` }, good ? icon(14, ["M2.5 7.5l3 3 6-7"]) : el("span", { class: "mark-sign", "aria-hidden": "true" }, "!"), el("span", {}, ...children));
  }

  /** The table to work with. Empty: everything that is switched on. @param {"columns" | "forms"} area */
  function tablePicker(area) {
    const tables = state.tables.value ?? [];
    const current = tables.find(({ logical }) => logical === state.table);
    const id = `${area}-table`;
    const input = el("input", {
      type: "search",
      id,
      class: "input search",
      list: `${id}-list`,
      autocomplete: "off",
      "aria-label": textOf("table.label"),
      placeholder: textOf(state.tables.status === "loading" ? "table.loading" : "table.placeholder"),
      oninput: () => (input.value === "" ? pickTable("") : typeTable(input.value)),
      // A name typed by hand counts when it is finished: it may be the beginning of another one.
      onchange: () => typeTable(input.value, true),
    });
    input.value = state.tableTyped || (current ? tableShownAs(current) : state.table);
    return el("span", { class: "picker" }, input, el("datalist", { id: `${id}-list` }, ...tables.map((table) => el("option", { value: tableShownAs(table) }))));
  }

  /** @param {{logical: string, label: string}} table */
  function tableShownAs({ logical }) {
    return labelOfTable(logical);
  }

  /** Takes what was typed for a table, if it names one. The list may arrive later than the text. @param {string} text @param {boolean} [finished] */
  function typeTable(text, finished = false) {
    state.tableTyped = text;
    const typed = text.trim().toLowerCase();
    const found = (state.tables.value ?? []).find(
      (table) => tableShownAs(table).toLowerCase() === typed || (finished && table.logical === typed),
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

  // -- Start ----------------------------------------------------------------------------------------

  /** One text after the other, each with a space before it. @param {Message | Message[]} texts */
  function sentences(texts) {
    return [texts].flat().flatMap((text) => [" ", text]);
  }

  function drawOverview() {
    if (state.checking) {
      return [headOf("start-title", { key: "start.checking" }), drawProgress(null, undefined), drawStages(null, null, undefined), drawChecks()];
    }
    const column = columnAtWork();
    const stages = stagesOf(column);
    if (isAllDone()) {
      return drawFinished();
    }
    const next = nextOf(stages);
    const left = STAGES.filter((name) => stages[name] === "open" || stages[name] === "loading" || stages[name] === "failed").length;
    const finished = workingColumns().filter(isFinished);
    /** @type {TextKey} */
    let title = left === 1 ? "start.last" : "start.more";
    if (next === undefined || (next === "field" && state.rights.settings === "no")) {
      title = "start.noRights";
    } else if (next === "installation") {
      title = stages.installation === "loading" ? "start.checking" : stages.installation === "failed" ? "start.unchecked" : "start.broken";
    } else if (next === "field") {
      // Without the whole list nobody knows whether other fields are set up already.
      title = finished.length > 0 ? "start.another" : state.columnsComplete ? "start.first" : "start.aField";
    }
    const waiting = workingColumns().filter((other) => other !== column && !isFinished(other));
    return [
      headOf("start-title", { key: title, values: { count: left } }),
      // Where the list could not be read, that a field is on is old knowledge: no green part of the bar either.
      drawProgress(isOldOn(column) ? { ...stages, field: "unknown" } : stages, next),
      ...notesOf("overview"),
      // Step 2 says it where it is its turn.
      next !== "field" && state.columnsProblem ? listNote() : null,
      drawStages(column, stages, next),
      column && waiting.length > 0 ? el("p", { id: "start-waiting", class: "muted" }, { key: "start.waiting", values: { columns: namesOf(waiting) } }) : null,
      ...(finished.length > 0 ? [el("h2", {}, { key: headingOfFinished(finished) }), ...finished.map(drawFinishedColumn)] : []),
      drawChecks(),
    ];
  }

  /** What stands above the fields that are done with, while another one is set up. @param {ColumnState[]} columns @returns {TextKey} */
  function headingOfFinished(columns) {
    askForCards(columns);
    const found = new Set(columns.flatMap(reservationsOf));
    const reading = found.delete("loading");
    if (found.size === 0) {
      return reading ? "start.checking" : "start.ready";
    }
    // „Waits only for …“ is said where that is the one thing there is.
    const only = found.size === 1 ? [...found][0] : null;
    return only === "waiting" ? "start.readyButTeam" : only === "setting" ? "start.readyButSetting" : "start.readyButCheck";
  }

  /** @param {ColumnState[]} columns */
  function namesOf(columns) {
    return columns.map(({ table, field }) => say(nameOf(table, field))).join(", ");
  }

  /** How far it is, for the eye. The steps below say the same. @param {Record<StageName, StageState> | null} stages @param {StageName | undefined} next */
  function drawProgress(stages, next) {
    return el("div", { class: "progress", "aria-hidden": "true" }, ...STAGES.map((name) => el("span", { class: name === next ? "is-next" : stages?.[name] === "done" ? "is-done" : null })));
  }

  /** @param {ColumnState | null} column @param {Record<StageName, StageState> | null} stages null while all of it is being read @param {StageName | undefined} next */
  function drawStages(column, stages, next) {
    return el(
      "ol",
      { class: "stages", role: "list" },
      ...STAGES.map((name, index) => {
        const found = stages?.[name] ?? (name === "installation" ? "loading" : "open");
        const isNext = name === next;
        const body = stages ? bodyOf(name, found, isNext, column) : [];
        if (stages && found === "unknown" && next && body.length > 0) {
          body.push(el("p", {}, { key: "stage.goOn" }));
        }
        const problem = found === "failed" || (name === "installation" && isNext && found === "open");
        const passed = found === "done" || found === "unknown" || found === "waiting";
        const isAsked = name === "form" && column !== null && isAskedFor(column);
        // No tick where „on“ is old knowledge, and none where a form of the table cannot be read.
        const isUnsure = found === "done" && ((name === "field" && isOldOn(column)) || (name === "form" && column !== null && hasUnreadableForm(column.table)));
        const isTicked = found === "done" && !isUnsure;
        const look = problem ? "is-wrong" : isNext ? "is-next" : isTicked ? "is-done" : isUnsure || found === "unknown" ? "is-unknown" : found === "waiting" || isAsked ? "is-open" : "is-later";
        return el(
          "li",
          { id: `stage-${name}`, class: `stage ${look}`, "data-state": found, "aria-current": isNext ? "step" : null },
          el(
            "div",
            { class: "stage-head" },
            el("span", { class: "stage-dot", "aria-hidden": "true" }, isTicked ? icon(14, ["M2.5 7.5l3 3 6-7"]) : problem ? "!" : isUnsure || found === "unknown" ? "?" : String(index + 1)),
            el("h2", { id: `stage-${name}-title`, tabindex: "-1" }, { key: `stage.${name}` }),
            isTicked && el("span", { class: "unseen" }, { key: "stage.isDone" }),
            (passed || found === "loading" || problem) && el("span", { class: "stage-short" }, shortOf(name, isUnsure ? "unknown" : found, column)),
          ),
          body.some(Boolean) && el("div", { class: "stage-body" }, ...body),
        );
      }),
    );
  }

  /** What a step came to, in a few words. @param {StageName} name @param {StageState} found @param {ColumnState | null} column @returns {Message} */
  function shortOf(name, found, column) {
    if (found !== "done") {
      return { key: found === "loading" ? "light.loading" : found === "unknown" ? "light.unknown" : found === "failed" ? "stage.failed" : found === "waiting" ? "stage.waiting" : "light.bad" };
    }
    if (name === "field" && column) {
      return nameOf(column.table, column.field);
    }
    if (name === "team") {
      const { teams, people } = holders();
      if (teams.length === 0) {
        return people.length === 1 ? { key: "people.one" } : { key: "people.many", values: { count: people.length } };
      }
      return teams.length === 1 ? { key: "stage.team.one", values: { team: teams[0].name } } : { key: "stage.team.many", values: { count: teams.length } };
    }
    if (name === "form" && column) {
      const forms = formsWith(column);
      return forms.length === 1 ? { key: "stage.form.one", values: { form: forms[0].name } } : { key: "columns.forms", values: { all: forms.length } };
    }
    return { key: name === "trial" ? "stage.trial.done" : hintsOfInstallation().length > 0 ? "light.warning" : "stage.allGood" };
  }

  /** The forms the control sits on a column of. @param {{table: string, field: string}} column */
  function formsWith({ table, field }) {
    return (state.forms.get(table)?.value ?? []).filter(({ places }) => places?.some(({ column }) => column === field));
  }

  /** What a step says that this person cannot see. @param {StageName} name @returns {Message} */
  function unknownText(name) {
    if (name === "team" && (state.access.value?.copies.size ?? 0) > 0) {
      // The teams are there to see. What is not is how many are in them, or whether their role reaches them.
      if (holders().teams.some(({ countProblem }) => countProblem)) {
        return { key: "stage.team.uncounted" };
      }
      if (inheritance() === "unknown") {
        // Where a role is missing, it is not the reader's rights that are in the way.
        return { key: [state.checks.roles.text].flat()[0].key === "roles.missing" ? "access.inheritance.unchecked" : "stage.team.unchecked" };
      }
    }
    return { key: /** @type {TextKey} */ (`stage.${name}.unknown`) };
  }

  /**
   * What there is to do in a step, or what this person cannot see of it.
   * @param {StageName} name @param {StageState} found @param {boolean} isNext @param {ColumnState | null} column @returns {(Node | null | false)[]}
   */
  function bodyOf(name, found, isNext, column) {
    if (name === "installation") {
      return drawInstallation();
    }
    if (found === "failed") {
      return [failedRead(name, column)];
    }
    if (found === "waiting") {
      if (name !== "team") {
        return [el("p", {}, { key: emptyTeamsText() ? "trial.waits.members" : "trial.waits" })];
      }
      const goOnWithForm = column !== null && stateOfForm(column) === "open";
      return accessStep() === "waiting" ? askForTeam(goOnWithForm) : askForSetting(goOnWithForm);
    }
    if (found === "unknown" && (name === "field" || name === "team" || name === "form")) {
      const who = /** @type {const} */ ({ field: "columns.who", team: "access.who", form: "forms.who" });
      return [el("p", {}, unknownText(name)), el("p", {}, { key: who[name] }), name === "field" ? wayBack() : null];
    }
    if (!isNext && !(name === "form" && column && isAskedFor(column))) {
      return [];
    }
    if (found === "loading") {
      return [el("p", { class: "muted" }, { key: "busy.checking" })];
    }
    if (name === "field") {
      return drawFieldStage();
    }
    if (name === "team") {
      // Where a team has a role already, the one thing left for this step is the setting.
      return isSettingMissing() && stateOfTeam() === "done" ? drawSettingStage() : drawTeamStage();
    }
    return !column ? [] : name === "form" ? drawFormStage(column, isNext) : drawTrialStage(column);
  }

  /**
   * Step 3 for somebody who may not do it: whom to ask, and a look whether it has happened.
   * @param {boolean} goOnWithForm whether step 4 is there to go on with @returns {(Node | null)[]}
   */
  function askForTeam(goOnWithForm) {
    const again = async () => {
      await busyWith("overview", { key: "busy.checking" }, async () => {
        await loadAccess(true);
        if (accessStep() === "waiting") {
          tell("overview", { kind: "warning", text: emptyTeamsText() ?? { key: "team.stillNone" } });
        }
      });
      goOn("overview");
    };
    const empty = emptyTeamsText();
    return [
      empty ? note("warning", el("p", {}, empty)) : null,
      el("p", {}, { key: empty ? "team.ask.members" : "team.ask" }, goOnWithForm ? " " : null, goOnWithForm ? { key: "team.ask.goOn" } : null),
      el("div", { class: "bar" }, button("start-team-check", { key: "button.checkNow" }, again, { disabled: state.busy !== null })),
    ];
  }

  /**
   * Why a step could not be read, and another try. After it the focus goes where the page goes on, because
   * the button is gone then.
   * @param {StageName} name @param {ColumnState | null} column @returns {Node}
   */
  function failedRead(name, column) {
    const reason =
      name === "team"
        ? (state.access.problem ?? holders().teams.map(({ countProblem }) => countProblem).find(Boolean) ?? state.checks.roles.failed)
        : name === "form" && column
          ? state.forms.get(column.table)?.problem
          : column
            ? state.trials.get(keyOf(column.table, column.field))?.problem
            : null;
    const again = async () => {
      if (name === "team") {
        await Promise.all([loadAccess(true), check("roles", checkRoles)]);
      } else if (name === "form" && column) {
        await loadForms(column.table, true);
        await recheck();
      } else if (name === "trial" && column && state.rights.list !== "unknown") {
        await loadTrial(column, true);
      } else {
        await loadAll();
      }
      focusNextStep(`retry-${name}`);
    };
    return note("bad", el("p", {}, { key: "load.failed", values: { reason: reason ?? { key: "reason.noAnswer" } } }), button(`retry-${name}`, { key: "button.again" }, again, { small: true, disabled: state.busy !== null }));
  }

  // The first step

  /** What is wrong with the installation or worth a word, without the words of Dataverse. */
  function hintsOfInstallation() {
    return [...INSTALLATION, /** @type {const} */ ("cleanup")].flatMap((name) => {
      const { plain } = state.checks[name];
      // The members' inheritance is a matter of step 3, where it keeps a team's role from counting.
      return plain && plain.text.key !== "plain.notInherited" ? [{ name, ...plain }] : [];
    });
  }

  /** @returns {(Node | null)[]} */
  function drawInstallation() {
    const hints = hintsOfInstallation();
    if (state.stopped === "lock.plugin") {
      hints.unshift({ name: "steps", text: { key: "plain.silent" }, todo: { key: "plain.askAdmin" } });
    }
    const failed = INSTALLATION.map((name) => state.checks[name].failed).find(Boolean);
    const unknown = INSTALLATION.some((name) => state.checks[name].light === "unknown");
    return [
      ...hints.map(({ name, text, todo }) => el("div", { class: "hinted", "data-hint": name }, el("p", {}, mark(false, el("strong", {}, text))), el("p", {}, todo))),
      failed
        ? note("bad", el("p", {}, { key: "load.failed", values: { reason: failed } }), button("retry-installation", { key: "button.again" }, async () => {
            await loadAll();
            focusNextStep("retry-installation");
          }, { small: true, disabled: state.busy !== null || state.checking }))
        : unknown
          ? el("p", {}, { key: "stage.installation.unknown" }, " ", { key: "check.unknown.todo" })
          : null,
      stateOfInstallation() === "open"
        ? el("div", { class: "bar" }, button("start-again", { key: "button.checkNow" }, async () => {
            await loadAll();
            focusNextStep("start-again");
          }, { primary: true, disabled: state.busy !== null }))
        : null,
    ];
  }

  /** Every check with its state as Dataverse calls it, for whoever has to put it right. */
  function drawChecks() {
    const rows = CHECKS.map((name) => {
      const { light, text, todo, link } = name === "roles" ? rolesWithHolders() : state.checks[name];
      const next = todo ? sentences(todo) : ["–"];
      return el(
        "tr",
        { id: `check-${name}`, "data-light": light },
        el("th", { scope: "row" }, lightOf(light, { key: `check.${name}` })),
        el("td", {}, el("span", { class: `badge is-${light}`, hidden: light === "good" || light === "neutral" || light === "loading" }, { key: `light.${light}` }), ...sentences(text)),
        el("td", { class: todo ? null : "is-nothing" }, ...(link && todo ? [areaLink(`check-${name}-link`, link, /** @type {Message} */ ([todo].flat()[0]))] : next)),
      );
    });
    return fold(
      "checks",
      { key: "start.technical" },
      {},
      table(["head.check", "head.state", "head.todo"], rows, "list.empty", "is-stacked"),
      el("div", { class: "bar" }, button("overview-again", { key: "button.checkNow" }, loadAll, { disabled: state.busy !== null || state.checking })),
      el("p", { class: "muted" }, { key: "overview.note" }),
    );
  }

  // The second step

  /** @param {string} id @param {{value: string, text: string, disabled?: boolean}[]} options @param {string} value @param {boolean} disabled @param {(value: string) => void} action */
  function selectOf(id, options, value, disabled, action) {
    const select = el("select", { id, class: "input", disabled, onchange: () => action(select.value) }, ...options.map((option) => el("option", { value: option.value, disabled: option.disabled }, option.text)));
    select.value = value;
    return select;
  }

  /** @returns {(Node | null)[]} */
  function drawFieldStage() {
    const right = state.rights.settings;
    if (right === "no") {
      return [readOnlyNote(right, "columns.who"), wayBack()];
    }
    const { table, field } = state.picked;
    const info = table ? slotOf(state.tableInfo, table) : null;
    const columns = info?.value?.columns ?? [];
    /** @param {ColumnInfo} column */
    const optionOf = ({ logical, reason }) => {
      const label = labelOfColumn(table, logical);
      const isOn = workingColumns().some((other) => other.table === table && other.field === logical);
      const why = reason ? say({ key: "unsuitable", values: { reason: { key: reason } } }) : isOn ? textOf("column.isOnAlready") : "";
      return { value: logical, text: why ? `${label} (${why})` : label, disabled: why !== "" };
    };
    const options = columns.map(optionOf).sort((left, right) => Number(left.disabled) - Number(right.disabled));
    const ready = field !== "" && stateOfColumn(table, field) !== null && mayWrite(right);
    const nothing = !state.picked["markdown.enabled"] && !state.picked["mentions.enabled"];
    // A field that was set up before keeps how a mention is told, so the card goes by what is stored.
    const known = field ? stateOfColumn(table, field) : null;
    const stored = known ? settingsOf(known) : null;
    const way = stored ? wayOfTelling(stored) : "inApp";
    // A field that runs already is not saved from here: the step would put only its three values back.
    const isRunning = isPickedRunning();
    const wantsImages = !isRunning && stored !== null && state.picked["markdown.enabled"] && valueAt(stored, IMAGES) === true;
    if (wantsImages && state.imageTable.status === "idle") {
      loadImageTable();
    }
    /** @param {"markdown.enabled" | "mentions.enabled"} path */
    const part = (path) =>
      choice(
        toggle(`start-${path.split(".")[0]}`, null, state.picked[path], false, (on) => {
          state.picked[path] = on;
          draw();
        }),
        { key: `setting.${path}` },
        { key: path === "markdown.enabled" ? "start.about.markdown" : way === "inApp" ? "start.about.mentions" : `start.about.mentions.${way}` },
      );
    return [
      listNote(),
      idleNote(),
      el(
        "div",
        { class: "split" },
        el(
          "div",
          {},
          el(
            "div",
            { class: "pickers" },
            el(
              "div",
              { class: "setting" },
              el("label", { for: "start-table" }, { key: "start.table" }),
              keep("start-table", [table, state.tables.status, state.tables.value?.length], () =>
                selectOf(
                  "start-table",
                  [{ value: "", text: textOf(state.tables.value ? "start.choose" : "table.loading"), disabled: true }, ...(state.tables.value ?? []).map(({ logical }) => ({ value: logical, text: labelOfTable(logical) }))],
                  table,
                  state.tables.value === null,
                  (chosen) => {
                    state.picked = { ...state.picked, table: chosen, field: "" };
                    draw();
                    loadTable(chosen);
                  },
                ),
              ),
            ),
            el(
              "div",
              { class: "setting" },
              el("label", { for: "start-field" }, { key: "start.field" }),
              keep("start-field", [table, field, options], () =>
                selectOf("start-field", [{ value: "", text: textOf(table && !info?.value && !info?.problem ? "list.loading" : "start.choose"), disabled: true }, ...options], field, options.length === 0, (chosen) => {
                  state.picked = { ...state.picked, field: chosen };
                  draw();
                  if (!stateOfColumn(table, chosen)) {
                    askForColumn(table, chosen);
                  }
                }),
              ),
            ),
          ),
          failureOf(state.tables),
          info ? failureOf(info) : null,
          table && field ? columnReadNote(table, field) : null,
          info?.value && options.every(({ disabled }) => disabled) ? el("p", { class: "mark-text" }, { key: "start.noField" }) : null,
          ...(isRunning ? [el("p", { id: "start-already", class: "mark-text", role: "status" }, { key: "start.already" })] : [part("markdown.enabled"), part("mentions.enabled")]),
          wantsImages && state.imageTable.value?.exists === false ? note("warning", el("p", {}, { key: "settings.images.noTable", values: { table: imageTableName() } })) : null,
          el(
            "div",
            { class: "bar" },
            ...(isRunning ? drawRunningChoice(table, field) : [
              // Said instead of a button that would do nothing.
              nothing ? el("p", { id: "start-nothing", class: "mark-text", role: "status" }, { key: "start.nothing" }) : button("start-on", { key: "button.switchOn" }, switchFieldOn, { primary: true, disabled: !ready, describedBy: field ? undefined : "start-pick" }),
              nothing || field ? null : el("span", { id: "start-pick", class: "muted" }, { key: "start.pickFirst" }),
              button("start-import", { key: "button.openFile" }, () => byId("settings-file").click(), { plain: true, disabled: !mayWrite(right) }),
            ]),
            backButton(),
          ),
          isRunning ? null : el("p", { class: "muted" }, { key: "start.fileFrom" }),
        ),
        drawFieldPreview(
          isRunning && stored ? valueAt(stored, "markdown.enabled") === true : state.picked["markdown.enabled"],
          isRunning && stored ? mentions(stored) : state.picked["mentions.enabled"],
        ),
      ),
    ];
  }

  /** The ways on from a field that runs already. @param {string} table @param {string} field @returns {(Node | null)[]} */
  function drawRunningChoice(table, field) {
    const goOnFrom = () => {
      leaveStepTwo(table, field);
      state.notices.overview = state.notices.overview.filter(({ stays }) => stays);
      draw();
      focusNextStep("start-next");
    };
    const change = () => {
      leaveStepTwo(table, field);
      openColumn(table, field);
    };
    // A field that does nothing yet, with no other beside it, has nothing to go on to.
    const onward = workingColumns().length > 0;
    return [
      onward ? button("start-next", { key: "button.goOn" }, goOnFrom, { primary: true }) : null,
      button("start-change", { key: "button.change" }, change, { primary: !onward, name: say({ key: "card.change", values: { column: nameOf(table, field) } }) }),
    ];
  }

  /** Fields that are switched on and neither format nor mention. */
  function idleNote() {
    const idle = enabledColumns().filter((column) => !workingColumns().includes(column));
    // A file that was only looked at would cover the field.
    const closeFile = () => {
      state.importing = null;
    };
    return idle.length > 0 ? note("warning", el("p", {}, { key: "start.idle", values: { columns: namesOf(idle) } }, " ", areaLink("start-idle", "columns", { key: "start.idle.open" }, closeFile))) : null;
  }

  /** Off another field again. There as long as there is one to go back to, whatever the person may do by now. */
  function backButton() {
    return state.adding && workingColumns().length > 0 ? button("start-back", { key: "button.cancel" }, stopAdding, { plain: true }) : null;
  }

  /** The same on a line of its own. */
  function wayBack() {
    const back = backButton();
    return back && el("div", { class: "bar" }, back);
  }

  /** What a picked column is waiting for where the list is not visible. @param {string} table @param {string} field */
  function columnReadNote(table, field) {
    const read = state.columnReads.get(keyOf(table, field));
    if (stateOfColumn(table, field) || !read) {
      return null;
    }
    if (read.status === "loading") {
      return el("p", { class: "muted", role: "status" }, { key: "busy.reading" });
    }
    const again = async () => {
      await askForColumn(table, field);
      if (isFocusFree("overview", "retry-column")) {
        ["start-on", "start-next", "start-change"].map((id) => document.getElementById(id)).find(Boolean)?.focus();
      }
    };
    return read.problem ? note("bad", el("p", {}, { key: "load.failed", values: { reason: read.problem } }), button("retry-column", { key: "button.again" }, again, { small: true })) : null;
  }

  /** What the field looks like with these two switches. A picture for the eye: the switches say the same. @param {boolean} markdown @param {boolean} mentioning */
  function drawFieldPreview(markdown, mentioning) {
    /** @param {...(Node | string | Message)} parts */
    const group = (...parts) => el("span", { class: "tool" }, ...parts);
    return el(
      "div",
      { class: "preview", "aria-hidden": "true" },
      el("p", { class: "muted" }, { key: "preview.field" }),
      el(
        "div",
        { class: "preview-field" },
        (markdown || mentioning) &&
          el(
            "div",
            { class: "preview-tools" },
            markdown && group({ key: "preview.style" }, icon(10, ["M2 3.5L5 6.5 8 3.5"])),
            markdown && group(el("strong", {}, { key: "preview.bold" }), el("i", {}, { key: "preview.italic" })),
            markdown &&
              group(
                icon(20, ["M8.5 5h8M8.5 10h8M8.5 15h8"], [[4, 5, 1.2], [4, 10, 1.2], [4, 15, 1.2]]),
                icon(20, ["M8.5 11.5a3 3 0 0 0 4.3 0l2.7-2.7a3 3 0 0 0-4.3-4.3l-1 1", "M11.5 8.5a3 3 0 0 0-4.3 0l-2.7 2.7a3 3 0 0 0 4.3 4.3l1-1"]),
              ),
            mentioning && el("span", { class: "tool is-accent" }, { key: "preview.mention" }),
          ),
        el(
          "div",
          { class: "preview-text" },
          el("p", { class: markdown ? "preview-title" : null }, { key: "preview.title" }),
          el("p", {}, ...(markdown ? rich({ key: "preview.text" }) : [textOf("preview.text").replaceAll("**", "")])),
          el("p", {}, mentioning ? el("span", { class: "preview-person" }, "@Alex Muster") : "Alex Muster", " ", { key: "preview.task" }),
        ),
      ),
    );
  }

  /** Goes on with a column of one's own choice, while the others stay as they are. */
  function startAdding() {
    state.adding = true;
    state.guided = null;
    show("overview");
    const title = document.getElementById("stage-field-title");
    title?.focus();
  }

  function stopAdding() {
    state.adding = false;
    state.picked = { ...state.picked, table: "", field: "" };
    draw();
    byId("start-title").focus();
  }

  // The third step

  /** „24 Personen“ @param {number | null} members @returns {Message | string} */
  function membersShown(members) {
    return members === null ? "…" : members < 0 ? { key: "people.unknown" } : members === 1 ? { key: "people.one" } : { key: "people.many", values: { count: membersOf(members) } };
  }

  /** @returns {(Node | null)[]} */
  function drawTeamStage() {
    const right = state.rights.access;
    const all = state.access.value?.teams ?? [];
    const teams = offeredTeams();
    const picked = teams.find(({ id }) => id === state.team) ?? teams[0];
    const empty = emptyTeamsText();
    return [
      empty ? note("warning", el("p", {}, empty)) : null,
      all.length > OFFERED_TEAMS
        ? keep("start-team-search", [], () => {
            const input = el("input", {
              type: "search",
              id: "start-team-search",
              class: "input search",
              "aria-label": textOf("start.teamSearch"),
              placeholder: textOf("start.teamSearch"),
              oninput: () => {
                state.teamSearch = input.value;
                draw();
                countMembers();
              },
            });
            input.value = state.teamSearch;
            return input;
          })
        : null,
      el(
        "fieldset",
        { class: "teams" },
        el("legend", {}, { key: "start.who" }),
        ...teams.map((team) => {
          const input = el("input", {
            type: "radio",
            name: "start-team",
            id: `start-team-${team.id}`,
            onchange: () => {
              state.team = team.id;
              draw();
            },
          });
          input.checked = team === picked;
          const isTwice = all.some((other) => other !== team && other.name === team.name);
          return el("label", { class: "team" }, input, el("span", { class: "team-name" }, team.name, isTwice && ` (${team.unitName})`), el("span", { class: "muted" }, membersShown(team.members)));
        }),
        teams.length === 0 && el("p", {}, { key: state.teamSearch ? "list.empty" : "start.noTeams" }),
      ),
      teams.length === OFFERED_TEAMS && all.length > OFFERED_TEAMS ? el("p", { class: "muted" }, { key: "start.moreTeams" }) : null,
      el("p", { class: "muted" }, { key: "start.others" }),
      picked ? el("div", { class: "bar" }, button("start-give", { key: "start.give", values: { team: picked.name } }, () => changeRole(picked, "user", true), { primary: true, disabled: !mayWrite(right) })) : null,
    ];
  }

  /** What to say where the setting is missing, and how to change it. @param {...HTMLElement} between */
  function settingHint(...between) {
    return el("div", { class: "hinted", "data-hint": "roles" }, el("p", {}, mark(false, el("strong", {}, { key: "plain.notInherited" }))), ...between, el("p", {}, { key: "roles.notInherited.todo" }));
  }

  /** The same for somebody who may not change roles: whom to ask. @param {boolean} goOnWithForm */
  function askForSetting(goOnWithForm) {
    const ask = el("p", {}, { key: "team.ask.setting" }, goOnWithForm ? " " : null, goOnWithForm ? { key: "team.ask.goOn" } : null);
    return [settingHint(ask), settingButton(false)];
  }

  /** Looks whether the setting is changed by now. @param {boolean} [primary] not where somebody else has to change it */
  function settingButton(primary = true) {
    return el("div", { class: "bar" }, button("start-setting-check", { key: "button.checkNow" }, lookForSetting, { primary, disabled: state.busy !== null }));
  }

  /** Step 3 where a team has a role and its members get nothing by it. @returns {(Node | null)[]} */
  function drawSettingStage() {
    const empty = emptyTeamsText();
    return [empty ? note("warning", el("p", {}, empty)) : null, settingHint(), settingButton()];
  }

  // The fourth step

  /** @param {ColumnState} column @param {boolean} isNext whether it is this step's turn; only then has it the main button @returns {(Node | null)[]} */
  function drawFormStage(column, isNext) {
    const { table, field } = column;
    const wrong = formsWith(column).filter(({ places }) => places?.some((place) => place.column === field && !place.right));
    const mayNot = state.rights.forms === "no";
    const byHand = mayNot || wrong.length === 0 || wrong.some((form) => obstacleToRepair(form));
    return [
      mayNot ? (state.stopped ? readOnlyNote("no", "forms.who") : note("warning", el("p", {}, { key: "forms.passOn" }))) : null,
      wrong.length > 0 ? el("ul", { class: "wrong-forms" }, ...wrong.map((form) => el("li", {}, el("strong", {}, form.name), drawFormState(form, field), mayNot ? null : drawRepair(table, form, field, isNext && form === wrong[0])))) : null,
      ...(byHand ? drawDesignerHelp(column) : []),
      el("div", { class: "bar" }, button("start-form-check", { key: "button.checkNow" }, () => lookForForm(column), { primary: byHand && isNext, disabled: state.busy !== null }), byHand && !mayNot ? drawOtherWay() : null),
    ];
  }

  /** Whether the way over a solution is shown. In production a form changed by hand would lie above everything a solution brings. */
  function comesBySolution() {
    return state.bySolution ?? state.environment.type === "production";
  }

  /** The other of the two ways a form gets the control. */
  function drawOtherWay(id = "start-way") {
    const bySolution = comesBySolution();
    return button(id, { key: bySolution ? "designer.byHand" : "designer.bySolution" }, () => {
      state.bySolution = !bySolution;
      draw();
    }, { plain: true });
  }

  /**
   * How the control gets on a form, with the values to copy. The suffix tells apart two lists on one page.
   * @param {ColumnState} column @param {string} [suffix] @returns {(Node | null)[]}
   */
  function drawDesignerHelp({ table, field }, suffix = "") {
    if (comesBySolution()) {
      return [
        el("p", {}, { key: "designer.solution" }),
        el("ol", { class: "guide", id: `guide-solution${suffix}` }, ...["designer.solution.1", "designer.solution.2", "designer.solution.3"].map((key) => el("li", {}, ...rich({ key: /** @type {TextKey} */ (key) })))),
      ];
    }
    const primaryId = state.tableInfo.get(table)?.value?.primaryId ?? "";
    const names = { table: labelOfTable(table), field: labelOfColumn(table, field) };
    /** @param {string} name @param {TextKey} label @param {TextKey} how @param {string} value */
    const line = (name, label, how, value) =>
      el(
        "div",
        { class: "value" },
        el("span", {}, el("strong", {}, { key: label }), el("span", { class: "muted" }, { key: how })),
        el("code", {}, value),
        button(`copy-${table}-${field}-${name}`, { key: "button.copy" }, () => copy(value), { name: say({ key: "copy.name", values: { value } }) }),
      );
    return [
      el(
        "ol",
        { class: "guide", id: `guide-hand${suffix}` },
        el("li", {}, el("a", { href: POWER_APPS, target: "_blank", rel: "noreferrer" }, { key: "designer.openApps" }), ...rich({ key: "designer.1", values: names })),
        el("li", {}, ...rich({ key: "designer.2", values: names })),
        el("li", {}, ...rich({ key: "designer.3" })),
        el("li", {}, { key: "designer.4" }, el("div", { class: "values" }, line("id", "head.recordId", "designer.recordId", primaryId), line("table", "head.recordTable", "designer.recordTable", table))),
        el("li", {}, { key: "designer.5" }),
      ),
    ];
  }

  // The fifth step

  /** @param {ColumnState} column @returns {Node[]} */
  function drawTrialStage(column) {
    return [...drawTrial(column), el("div", { class: "bar" }, button("start-trial-check", { key: "button.checkNow" }, () => lookForTrial(column), { primary: true, disabled: state.busy !== null }))];
  }

  /** How to try a field. What has to be switched on in the app comes first: without it no message appears. @param {ColumnState} column @returns {Node[]} */
  function drawTrial(column) {
    const { table, field } = column;
    const settings = settingsOf(column);
    const mentioning = settings !== null && mentions(settings);
    const names = { table: labelOfTable(table), field: labelOfColumn(table, field) };
    return [
      el(
        "ol",
        { class: "guide" },
        mentioning && valueAt(settings, CHANNELS[0]) === true && el("li", {}, ...rich({ key: "trial.app" })),
        el("li", {}, { key: "trial.open", values: names }),
        el("li", {}, ...rich({ key: mentioning ? "trial.mention" : "trial.format", values: names })),
      ),
      ...(mentioning && notifies(settings) ? [el("p", { class: "muted" }, { key: "trial.real" })] : []),
    ];
  }

  // All of it done

  /**
   * What the person has to look at, because their rights do not let the page see it. Nothing of this is
   * proven, so whatever it stands for gets no tick.
   * @param {ColumnState[]} columns @returns {StageName[]}
   */
  function unseenOf(columns) {
    /** @type {[StageName, StageState[]][]} */
    const found = [
      ["installation", [stateOfInstallation()]],
      ["team", [teamStep()]],
      ["form", columns.map(stateOfForm)],
      ["trial", columns.map(stateOfTrial)],
    ];
    return found.filter(([, states]) => states.includes("unknown")).map(([name]) => name);
  }

  /** A form of the table that nobody can read: it may hold the control, right or not. @param {string} table */
  function hasUnreadableForm(table) {
    return (state.forms.get(table)?.value ?? []).some(({ places }) => places === null);
  }

  /**
   * What keeps the page from calling a column finished, the weightiest first; nothing where it is. Every tick
   * on a card, „Fertig“ and „ab sofort“ ask here: what is old, missing or unclear never counts.
   * @typedef {"old" | "waiting" | "setting" | "broken" | "images" | "email" | "mailbox" | "unread" | "unseen" | "loading"} Reservation
   * @param {ColumnState} column @returns {Reservation[]}
   */
  function reservationsOf(column) {
    const settings = settingsOf(column);
    const installation = stateOfInstallation();
    const images = settings ? imagesWith(settings) : "no";
    const email = settings ? emailDoubt(settings) : null;
    const steps = [teamStep(), stateOfForm(column), stateOfTrial(column)];
    /** @type {[Reservation, boolean][]} */
    const found = [
      ["old", isOldOn(column)],
      // For a team that is missing. A setting that somebody else has to make counts as the setting.
      ["waiting", accessStep() === "waiting"],
      ["setting", isSettingMissing()],
      ["broken", installation === "open" || installation === "failed"],
      ["images", images === "missing"],
      ["email", email === "bad"],
      ["mailbox", email === "open"],
      ["unread", images === "unread" || steps.includes("failed") || hasUnreadableForm(column.table)],
      ["unseen", settings === null || unseenOf([column]).length > 0],
      ["loading", images === "loading" || email === "loading" || [installation, ...steps].includes("loading")],
    ];
    return found.flatMap(([name, holds]) => (holds ? [name] : []));
  }

  /** Whether images can be added with these settings here: Microsoft's table for them has to be there. @param {Record<string, unknown>} settings */
  function imagesWith(settings) {
    if (!takesImages(settings)) {
      return "no";
    }
    const { value, problem } = state.imageTable;
    return value ? (value.exists ? "yes" : "missing") : problem ? "unread" : "loading";
  }

  /**
   * What stands against the e-mails of a column: its sender is known to fail, or nobody knows whether it can send.
   * @param {Record<string, unknown>} settings @returns {"bad" | "open" | "loading" | null}
   */
  function emailDoubt(settings) {
    if (!mails(settings)) {
      return null;
    }
    const found = stateOfSender(String(valueAt(settings, SENDER)));
    if (!found || found.light === "bad") {
      return "bad";
    }
    return found.light === "good" ? null : found.light === "loading" ? "loading" : "open";
  }

  /** Why nothing is known about a sender, or null. @param {string} id @returns {Message | null} */
  function senderProblem(id) {
    return state.senders.problem ?? state.otherSenders.get(id)?.problem ?? null;
  }

  /** Whether the queue of this id still has to be read. @param {string} id */
  function isSenderUnread(id) {
    return state.senders.status === "idle" || (GUID.test(id) && state.senders.value !== null && !senderOf(id) && !state.otherSenders.has(id));
  }

  /** Reads what the cards of these columns speak of: Microsoft's table for images, and senders of e-mails. @param {ColumnState[]} columns */
  function askForCards(columns) {
    const all = columns.map(settingsOf).filter((settings) => settings !== null);
    if (all.some(takesImages) && state.imageTable.status === "idle") {
      loadImageTable();
    }
    const senders = all.filter(mails).map((settings) => String(valueAt(settings, SENDER))).filter((id) => GUID.test(id) && isSenderUnread(id));
    if (senders.length > 0) {
      lookUpSenders(senders);
    }
  }

  function drawFinished() {
    const columns = workingColumns();
    askForCards(columns);
    const points = unseenOf(columns);
    const untried = columns.find((column) => stateOfTrial(column) === "unknown");
    const hints = hintsOfInstallation();
    const found = new Set(columns.flatMap(reservationsOf));
    const waiting = accessStep() === "waiting";
    // Where nobody can be given access yet, that comes first: the setting only matters once a team has it.
    const unset = !waiting && isSettingMissing();
    const [title, lead] = headlineOfFinished(columns, found, points.length);
    /** @type {[StageName, TextKey][]} */
    const who = [["team", "access.who"], ["form", "forms.who"]];
    const elsewhere = who.filter(([name]) => points.includes(name));
    return [
      headOf("start-title", title, lead),
      ...notesOf("overview"),
      // A list that is merely not visible asks to pick a field, and here there is nothing to pick.
      state.columnsProblem ? listNote() : null,
      waiting ? el("div", { class: "card open-points", id: "start-missing" }, ...askForTeam(false)) : null,
      idleNote(),
      hints.length > 0 || stateOfInstallation() === "unknown" || unset
        ? el(
            "div",
            { class: "card open-points", id: "start-hints" },
            ...drawInstallation().filter((part) => part !== null),
            ...(!unset ? [] : state.rights.access === "no" ? askForSetting(false) : [settingHint(), settingButton()]),
          )
        : null,
      elsewhere.length > 0 || untried
        ? el(
            "div",
            { class: "card open-points", id: "start-unseen" },
            ...elsewhere.map(([name, asked]) => el("p", {}, unknownText(name), " ", { key: asked })),
            ...(untried ? [el("p", {}, { key: "trial.unseen" }), ...drawTrial(untried)] : []),
          )
        : null,
      ...columns.map(drawFinishedColumn),
      el(
        "div",
        { class: "bar" },
        state.rights.settings === "no" ? null : button("start-more", { key: "button.another" }, startAdding, { primary: !unset }),
        button("start-download", { key: "button.downloadNext" }, downloadSettings, { disabled: columnsForFile().length === 0 || state.busy !== null }),
      ),
      drawChecks(),
    ];
  }

  /**
   * The headline of „Start“ once no step is left, and the sentence below it. „Fertig“ and „ab sofort“ stand
   * there only where no column has anything against it.
   * @param {ColumnState[]} columns @param {Set<Reservation>} found @param {number} points @returns {[Message, Message]}
   */
  function headlineOfFinished(columns, found, points) {
    /** @param {TextKey} title @param {TextKey} lead @returns {[Message, Message]} */
    const say2 = (title, lead) => [{ key: title }, { key: lead }];
    if (found.has("old")) {
      return say2("start.notAll", "start.notAll.lead");
    }
    if (found.has("waiting") || (found.has("setting") && state.rights.access === "no")) {
      return say2("start.elsewhere", "start.elsewhere.lead");
    }
    if (found.has("setting")) {
      return say2("start.setting", "start.setting.lead");
    }
    if (found.has("unread")) {
      return say2("start.notAll", "start.notAll.lead");
    }
    if (found.has("images")) {
      return [{ key: "start.noImages" }, { key: "settings.images.noTable", values: { table: imageTableName() } }];
    }
    if (found.has("email")) {
      return say2("start.noMail", "start.noMail.lead");
    }
    if (found.has("mailbox")) {
      return say2("start.mailOpen", "start.noMail.lead");
    }
    if (found.has("loading")) {
      return say2("start.checking", "check.loading");
    }
    if (points > 0) {
      return [points === 1 ? { key: "start.almost.one" } : { key: "start.almost.many", values: { count: points } }, { key: "start.almost.lead" }];
    }
    if (found.size > 0) {
      return say2("start.notAll", "start.notAll.lead");
    }
    const [first] = columns;
    const { teams } = holders();
    /** @type {Message} */
    const lead =
      columns.length === 1 && teams.length === 1 && (teams[0].members ?? 0) > 0
        ? { key: "start.done.team", values: { team: teams[0].name, field: labelOfColumn(first.table, first.field) } }
        : { key: "start.done.all" };
    // Where not the whole list can be seen, the page does not speak of all fields.
    return [{ key: columns.length === 1 ? "start.done" : state.columnsComplete ? "start.doneMany" : "start.doneThese" }, lead];
  }

  /** Reads the two roles again, after somebody changed them in the admin center. */
  async function lookForSetting() {
    await busyWith("overview", { key: "busy.checking" }, async () => {
      await check("roles", checkRoles);
      if (inheritance() === "no") {
        tell("overview", { kind: "warning", text: { key: "start.setting.still" } });
      }
    });
    goOn("overview");
  }

  /** What a column can do, who may use it and where. @param {ColumnState} column */
  function drawFinishedColumn(column) {
    const { table, field } = column;
    const settings = settingsOf(column);
    const { wrong } = formsOf(column);
    const { teams, people } = holders();
    const name = labelOfColumn(table, field);
    askForCards([column]);
    const images = settings ? imagesWith(settings) : "no";
    const sender = settings && mails(settings) ? String(valueAt(settings, SENDER)) : null;
    const email = settings ? emailDoubt(settings) : null;
    const reservations = reservationsOf(column);
    /** @type {Record<Reservation, string>} */
    const signs = { old: "?", waiting: "…", setting: "!", broken: "!", images: "!", email: "!", mailbox: "?", unread: "?", unseen: "?", loading: "…" };
    /** @type {Message} */
    const unknown = { key: "light.unknown" };
    /** @returns {TextKey} */
    const can = () => {
      if (!settings) {
        return "light.unknown";
      }
      const formats = valueAt(settings, "markdown.enabled") === true;
      if (!mentions(settings)) {
        return images === "yes" ? "card.formats.images" : "card.formats";
      }
      return images === "yes" ? "card.both.images" : formats ? "card.both" : "card.mentions";
    };
    /** @returns {TextKey} */
    const told = () => {
      if (!settings) {
        return "light.unknown";
      }
      const [inApp, email] = CHANNELS.map((path) => mentions(settings) && valueAt(settings, path) === true);
      return inApp && email ? "card.told.both" : inApp ? "card.told.app" : email ? "card.told.email" : "card.told.none";
    };
    /** @param {TextKey} title @param {(Message | string)[]} parts */
    const fact = (title, ...parts) => el("div", {}, el("dt", {}, { key: title }), ...parts.map((part) => el("dd", {}, part)));
    const forms = formsWith(column);
    return el(
      "section",
      { class: "card finished", id: `finished-${table}-${field}`, "aria-label": say(nameOf(table, field)) },
      el(
        "div",
        { class: "finished-head" },
        reservations.length > 0
          ? el("span", { class: "stage-dot is-unseen", "aria-hidden": "true" }, signs[reservations[0]])
          : el("span", { class: "stage-dot", "aria-hidden": "true" }, icon(14, ["M2.5 7.5l3 3 6-7"])),
        el("div", {}, el("h2", {}, name), el("p", { class: "muted" }, { key: "card.table", values: { table: labelOfTable(table) } })),
        button(`finished-${table}-${field}-change`, { key: "button.change" }, () => openColumn(table, field), { name: say({ key: "card.change", values: { column: nameOf(table, field) } }) }),
      ),
      el(
        "dl",
        {},
        fact("card.can", { key: can() }),
        fact("card.told", { key: told() }),
        fact(
          "card.teams",
          ...(stateOfTeam() === "unknown"
            ? [unknown]
            : accessStep() === "waiting"
              ? [emptyTeamsText() ?? /** @type {Message} */ ({ key: "card.noTeam" })]
              : [...teams.map((team) => team.name), ...(people.length > 0 ? [people.length === 1 ? /** @type {Message} */ ({ key: "people.one" }) : /** @type {Message} */ ({ key: "people.many", values: { count: people.length } })] : [])]),
        ),
        fact(forms.length > 1 ? "head.forms" : "head.form", ...(stateOfForm(column) === "unknown" ? [unknown] : forms.map((form) => form.name))),
      ),
      wrong.length > 0
        ? note("warning", el("p", {}, { key: "card.wrong", values: { forms: wrong.map(({ name }) => name).join(", ") } }, " ", areaLink(`finished-${table}-${field}-forms`, "forms", { key: "card.wrong.open" })))
        : null,
      hasUnreadableForm(table)
        ? note("warning", el("p", {}, { key: "forms.unreadable" }, " ", areaLink(`finished-${table}-${field}-unreadable`, "forms", { key: "card.wrong.open" })))
        : null,
      state.unclear.has(keyOf(table, field))
        ? note("warning", el("p", {}, { key: "card.unclear" }), button(`finished-${table}-${field}-check`, { key: "button.checkNow" }, () => readAfterDoubt(table, field), { small: true, disabled: state.busy !== null || state.checking }))
        : null,
      settings === null ? unknownSettingsNote(`retry-settings-${table}-${field}`) : null,
      images === "missing" ? note("warning", el("p", {}, { key: "settings.images.noTable", values: { table: imageTableName() } })) : null,
      images === "unread" ? unreadNote(`retry-images-${table}-${field}`, state.imageTable.problem, loadImageTable) : null,
      sender !== null && (email === "bad" || email === "open") ? senderNote(`retry-sender-${table}-${field}`, sender) : null,
    );
  }

  /** Why a card does not know what its field can do: the rights, or a read that failed. @param {string} id */
  function unknownSettingsNote(id) {
    const problem = state.columnsProblem;
    if (state.checking) {
      return null;
    }
    if (state.rights.settings === "no" || (problem && !isFailedRead(problem))) {
      return note("info", el("p", {}, { key: "card.unseen" }));
    }
    return note("bad", el("p", {}, { key: "card.unchecked" }), button(id, { key: "button.again" }, () => readListAgain("overview"), { small: true, disabled: state.busy !== null }));
  }

  /** Reads a column of which nobody knows whether the last change was saved. @param {string} table @param {string} field */
  async function readAfterDoubt(table, field) {
    if (await readUnclear("overview", [{ table, field }])) {
      await recheck();
    }
    // What asked for this check is done with it.
    if (state.unclear.size === 0) {
      state.notices.overview = state.notices.overview.filter(({ again }) => !again);
      draw();
    }
    focusNextStep(`finished-${table}-${field}-check`);
  }

  /** What to say on a card where e-mails do not go out, or nobody knows whether they do. @param {string} id @param {string} sender */
  function senderNote(id, sender) {
    const found = stateOfSender(sender);
    if (!found) {
      return note("warning", el("p", {}, { key: "card.noSender" }));
    }
    const problem = senderProblem(sender);
    if (problem && isFailedRead(problem)) {
      return unreadNote(id, problem, () => lookUpSenders([sender], true));
    }
    const warned = senderWarningOf(sender);
    return note("warning", el("p", {}, ...(warned.length > 0 ? warned : [/** @type {Message} */ ({ key: "card.sender", values: { sender: nameOfSender(sender), problem: found.text } })])));
  }

  /** What could not be read for a card, and another try. @param {string} id @param {Message | null} problem @param {() => Promise<unknown>} again */
  function unreadNote(id, problem, again) {
    const retry = async () => {
      await again();
      // Where the button is gone with what it was about, the headline is the next thing to read.
      if (!document.getElementById(id) && isFocusFree("overview")) {
        byId("start-title").focus();
      }
    };
    return problem && note("bad", el("p", {}, { key: "load.failed", values: { reason: problem } }), button(id, { key: "button.again" }, retry, { small: true }));
  }

  /** Shows one column in „Felder“. @param {string} table @param {string} field */
  function openColumn(table, field) {
    // A file that was only looked at has changed nothing yet, and it would cover the column.
    state.importing = null;
    state.table = "";
    show("columns");
    openSettings(table, field);
  }

  // -- Fields -------------------------------------------------------------------------------------

  function drawColumns() {
    if (state.importing) {
      return drawImport(state.importing);
    }
    const right = state.rights.settings;
    const changes = [...state.changes.values()].reduce((sum, { values }) => sum + values.size, 0);
    // The frame stays where it is. A field in it that is typed into would lose the focus with it.
    const frame = keep("fields-frame", [], () => el("div", { class: "fields" }, el("div", { class: "fields-list" }), el("div", { class: "fields-detail" }), el("div", { class: "fields-tools" })));
    [drawColumnList(), drawPicked(), drawColumnTools()].forEach((parts, index) => place(/** @type {HTMLElement} */ (frame.children[index]), parts));
    const bar = keep("columns-bar", [changes, mayWrite(right), state.busy !== null], () =>
      el(
        "div",
        { class: "save-bar", id: "columns-bar" },
        el("span", { id: "changes" }, { key: "changes.unsaved" }, " · ", countOfChanges(changes)),
        el(
          "div",
          { class: "bar" },
          button("columns-discard", { key: "button.discard" }, discardChanges, { disabled: changes === 0 || state.busy !== null }),
          button("columns-save", { key: "button.save" }, () => saveColumns(), { primary: true, disabled: changes === 0 || !mayWrite(right) }),
        ),
      ),
    );
    bar.hidden = changes === 0;
    return [...notesOf("columns"), readOnlyNote(right, "columns.who"), listNote(), frame, bar];
  }

  /** @param {number} count @returns {Message} */
  function countOfChanges(count) {
    return count === 1 ? { key: "changes.one" } : { key: "changes.many", values: { count } };
  }

  /** Why not every column that is switched on is shown, or nothing. A read that failed can be tried again. */
  function listNote() {
    if (!state.columnsAsked || state.columnsComplete) {
      return null;
    }
    const { area } = state;
    return note(
      "warning",
      el("p", {}, state.columnsProblem ? { key: "columns.listFailed", values: { reason: state.columnsProblem } } : { key: "columns.listHidden" }),
      state.columnsProblem ? button("retry-list", { key: "button.again" }, () => readListAgain(area), { small: true, disabled: state.busy !== null || state.checking }) : null,
    );
  }

  /** @param {Area} area */
  async function readListAgain(area) {
    await busyWith(area, { key: "busy.reading" }, readColumns);
    await recheck();
    if (area === "overview") {
      focusNextStep("retry-list");
    } else if (isFocusFree(area, "retry-list")) {
      byId(`tab-${area}`).focus();
    }
  }

  function discardChanges() {
    state.changes.clear();
    draw();
    // The button that was pressed is gone now.
    document.getElementById("settings-title")?.focus();
  }

  /** The columns to choose from, and the ways to another one. */
  function drawColumnList() {
    const slot = state.table ? slotOf(state.tableInfo, state.table) : null;
    const columns = shownColumns();
    /** @type {TextKey} */
    let empty = "columns.none";
    if (!state.table && !state.columnSearch) {
      empty = !state.columnsAsked ? "list.loading" : state.columnsComplete ? "columns.noneEnabled" : "columns.pickFirst";
    } else if (slot && slot.status !== "ready") {
      empty = "list.loading";
    }
    const more = keep("fields-more", [], () => fold("fields-more", { key: "columns.more" }, {}));
    if (state.columnsAsked && !state.columnsComplete && columns.length === 0) {
      // Whoever cannot see the list has no other way than this one.
      /** @type {HTMLDetailsElement} */ (more).open = true;
    }
    place(/** @type {HTMLElement} */ (more.lastElementChild), [
      keep("columns-picker", [state.table, state.tables.status], () => tablePicker("columns")),
      keep("columns-search", [state.table], () => {
        const input = el("input", {
          type: "search",
          id: "columns-search",
          class: "input search",
          "aria-label": textOf("columns.search"),
          placeholder: textOf("columns.search"),
          oninput: () => {
            state.columnSearch = input.value;
            draw();
          },
        });
        input.value = state.columnSearch;
        return input;
      }),
    ]);
    return [
      el("h2", {}, state.table ? { key: "columns.ofTable", values: { table: labelOfTable(state.table) } } : { key: "columns.own" }),
      slot ? failureOf(slot) : null,
      columns.length > 0 ? el("ul", { id: "fields", role: "list" }, ...columns.map(drawColumn)) : el("p", { id: "fields-empty", class: "muted" }, { key: empty }),
      state.table ? button("fields-own", { key: "columns.backToOwn" }, () => pickTable(""), { plain: true }) : null,
      state.rights.settings === "no" ? null : el("button", { type: "button", id: "fields-add", class: "field-add", onclick: startAdding }, { key: state.columnsComplete && enabledColumns().length === 0 ? "button.first" : "button.another" }),
      more,
    ];
  }

  /** What goes for all columns together. */
  function drawColumnTools() {
    const isBusy = state.busy !== null;
    return [
      button("settings-download", { key: "button.download" }, downloadSettings, { plain: true, disabled: columnsForFile().length === 0 || isBusy }),
      button("settings-open", { key: "button.openFile" }, () => byId("settings-file").click(), { plain: true, disabled: !mayWrite(state.rights.settings) }),
      button("columns-again", { key: "button.checkNow" }, () => loadAgain("columns"), { plain: true, disabled: isBusy }),
      el("p", { class: "muted small" }, { key: "columns.fileNote" }),
    ];
  }

  /** The columns that have settings here or are about to get some. @returns {{table: string, column: ColumnInfo}[]} */
  function ownColumns() {
    const known = [...state.columns.values()].filter(({ table, field, version }) => version > 0 || state.changes.has(keyOf(table, field)));
    const waiting = [...state.changes.values()].filter(({ table, field }) => !state.columns.has(keyOf(table, field)));
    return [...known, ...waiting].map(({ table, field }) => ({ table, column: infoOf(table, field) }));
  }

  /** The columns to show: those of the table that was picked, or one's own. @returns {{table: string, column: ColumnInfo}[]} */
  function shownColumns() {
    const search = state.columnSearch.trim().toLowerCase();
    const all = state.table ? (state.tableInfo.get(state.table)?.value?.columns ?? []).map((column) => ({ table: state.table, column })) : ownColumns();
    return all.filter(({ table, column }) => `${column.label} ${column.logical} ${state.table ? "" : `${table} ${labelOfTable(table)}`}`.toLowerCase().includes(search));
  }

  /** What the metadata say about a column, or that they say nothing. @param {string} table @param {string} field @returns {ColumnInfo} */
  function infoOf(table, field) {
    const slot = state.tableInfo.get(table);
    const found = slot?.value?.columns.find(({ logical }) => logical === field);
    return found ?? { logical: field, label: field, reason: slot?.status === "ready" && !slot.problem ? "unsuitable.gone" : null };
  }

  /** The column whose settings are shown: the one that was picked, or else the first of one's own. */
  function pickedColumn() {
    if (state.open || state.table) {
      return state.open;
    }
    const [first] = ownColumns();
    return first ? { table: first.table, field: first.column.logical } : null;
  }

  /** @param {{table: string, column: ColumnInfo}} shown */
  function drawColumn({ table, column }) {
    const id = `column-${table}-${column.logical}`;
    const now = stateOfColumn(table, column.logical);
    const change = state.changes.get(keyOf(table, column.logical));
    const picked = pickedColumn();
    const parts = [
      el("span", { class: "field-name" }, labelOfColumn(table, column.logical)),
      !state.table && el("span", { class: "sub" }, labelOfTable(table)),
      ...drawColumnState(column, now, change),
    ];
    // Switching off always works. Switching on takes a column the plug-in would accept.
    const possible = column.reason === null || change !== undefined || (now !== null && now.version > 0);
    return el(
      "li",
      { id, class: change ? "is-changed" : null },
      possible
        ? el("button", { type: "button", id: `${id}-open`, class: "field-button", "aria-pressed": String(picked?.table === table && picked.field === column.logical), onclick: () => openSettings(table, column.logical) }, ...parts)
        : el("div", { class: "field-button is-unsuitable" }, ...parts),
    );
  }

  /**
   * What there is to say about a column beside its name. In one's own list, one that is on and works
   * needs no word.
   * @param {ColumnInfo} column @param {ColumnState | null} now @param {Change | undefined} change
   * @returns {Node[]}
   */
  function drawColumnState(column, now, change) {
    /** @param {string} kind @param {Message} text */
    const badge = (kind, text) => el("span", { class: `badge is-${kind}` }, text);
    /** @param {Message} text */
    const line = (text) => el("span", { class: "sub" }, text);
    if (change) {
      const others = change.values.size - (change.values.has("enabled") ? 1 : 0);
      return [
        ...(change.values.has("enabled") ? [badge("warning", { key: change.values.get("enabled") ? "column.willBeOn" : "column.willBeOff" }), document.createTextNode(" ")] : []),
        ...(others > 0 ? [badge("warning", countOfChanges(others))] : []),
      ];
    }
    if (column.reason) {
      const text = line({ key: "unsuitable", values: { reason: { key: column.reason } } });
      return now?.enabled ? [badge("warning", { key: "column.onButUnsuitable" }), text] : [text];
    }
    if (!now) {
      return [line({ key: "column.unknown" })];
    }
    if (!now.enabled) {
      return [line({ key: now.version > 0 ? "column.offKept" : "column.off" })];
    }
    const settings = settingsOf(now);
    /** @type {Message | null} */
    const more = isPlain(now) ? { key: "column.plain" } : settings && mentions(settings) && !notifies(settings) ? { key: "column.nobodyTold" } : null;
    return [...(state.table ? [badge("good", { key: "column.on" })] : []), ...(more ? [badge("warning", more)] : [])];
  }

  // -- The settings of one column -------------------------------------------------------------------

  /** @param {string} path */
  function settingId(path) {
    return `setting-${path.replaceAll(".", "-")}`;
  }

  /** Shows a column, and asks for its state where nobody has seen it yet. @param {string} table @param {string} field */
  function openSettings(table, field) {
    state.open = { table, field };
    state.textField = SECTIONS[0].fields[0];
    draw();
    byId("settings-title").focus();
    if (!stateOfColumn(table, field) && !state.stopped) {
      askForColumn(table, field).then(() => {
        if (isFocusFree("columns", "settings-title")) {
          document.getElementById("settings-title")?.focus();
        }
      });
    }
  }

  /** Leads to one setting, wherever it is. @param {string} path */
  function focusSetting(path) {
    const input = document.getElementById(settingId(path));
    if (!input) {
      return;
    }
    const folded = input.closest("details");
    if (folded) {
      folded.open = true;
    }
    input.focus();
    if (document.activeElement !== input) {
      // Locked while something is read. The next draw that finds it open hands it the focus.
      /** @type {HTMLElement | null} */ (document.activeElement)?.blur();
      focusWanted = input.id;
    }
  }

  /** Why the read of a column went wrong, or nothing. @param {string} table @param {string} field */
  function columnReadFailure(table, field) {
    const problem = state.columnReads.get(keyOf(table, field))?.problem;
    return problem ? note("bad", el("p", {}, { key: "load.failed", values: { reason: problem } })) : null;
  }

  /**
   * The settings of the column that is shown. The fields are built once and then only brought up to
   * date: one that is typed into must not be replaced.
   * @returns {(Node | null)[]}
   */
  function drawPicked() {
    const picked = pickedColumn();
    if (!picked) {
      return state.table ? [el("p", { class: "muted", id: "fields-hint" }, { key: "columns.pick" })] : [];
    }
    const { table, field } = picked;
    const known = stateOfColumn(table, field);
    if (!known) {
      return [
        el(
          "div",
          { id: "settings", class: "settings", role: "region", "aria-labelledby": "settings-title" },
          headOf("settings-title", /** @type {Message} */ ({ key: "line.column", values: { column: labelOfColumn(table, field) } }), { key: "columns.inTable", values: { table: labelOfTable(table) } }),
          el("p", {}, { key: "column.unknownYet" }),
          columnReadFailure(table, field),
          el("div", { class: "bar" }, button(`column-${table}-${field}-ask`, { key: "button.checkNow" }, () => askForColumn(table, field), { disabled: state.stopped !== null || state.busy !== null, name: say({ key: "columns.ask", values: { column: nameOf(table, field) } }) })),
        ),
      ];
    }
    const { after } = effectOf(table, field);
    const sender = String(valueAt(after, SENDER));
    if (settingsOf(known) && valueAt(after, "mentions.enabled") === true) {
      // Read when it is needed for the first time, and not before.
      if (valueAt(after, CHANNELS[1]) === true && isSenderUnread(sender)) {
        lookUpSenders([sender]);
      }
      if (valueAt(after, SHARE) === true && slotOf(state.children, table).status === "idle") {
        loadChildren(table);
      }
    }
    if (settingsOf(known) && state.imageTable.status === "idle") {
      loadImageTable();
    }
    const panel = keep("settings", [table, field, labelOfColumn(table, field), labelOfTable(table), settingsOf(known) !== null], () => buildSettings(table, field, settingsOf(known) !== null));
    refreshSettings(panel, table, field);
    return [panel];
  }

  /** @param {string} table @param {string} field @param {boolean} isReadable whether this person sees the settings, or only whether the column is on */
  function buildSettings(table, field, isReadable) {
    const id = `column-${table}-${field}`;
    /** @param {string} path */
    const nameOfSetting = (path) => /** @type {Message} */ (settingName(path));
    /** @param {string} path @param {string} [at] its id, where that is not the one of the setting */
    const switchFor = (path, at = settingId(path)) => {
      const control = toggle(at, null, false, false, (on) => wish(table, field, path, on));
      control.firstElementChild?.setAttribute("data-path", path);
      return control;
    };
    /** @param {string} path */
    const inputFor = (path) => {
      const at = settingId(path);
      const texts = /** @type {Record<string, string>} */ (CONTRACT.defaultTexts[state.language]);
      const control = el(LONG_TEXTS.includes(path) ? "textarea" : "input", {
        id: at,
        class: isNumber(path) ? "input is-number" : "input",
        "data-path": path,
        autocomplete: "off",
        inputmode: isNumber(path) ? "numeric" : null,
        rows: LONG_TEXTS.includes(path) ? 3 : null,
        placeholder: texts[path] ?? null,
        "aria-describedby": `${at}-note ${at}-hint`,
        oninput: () => wish(table, field, path, valueIn(control)),
        onfocus: () => {
          if (Object.hasOwn(texts, path) && state.textField !== path) {
            state.textField = path;
            draw();
          }
        },
      });
      return control;
    };
    /** @param {string} path */
    const below = (path) => [
      el("p", { id: `${settingId(path)}-note`, class: "setting-note" }),
      el("p", { id: `${settingId(path)}-hint`, class: "hint" }, ...hintsOf(path).flatMap((hint) => [hint, " "])),
    ];
    /** @param {string} path */
    const text = (path) => el("div", { class: "setting" }, el("label", { for: settingId(path) }, nameOfSetting(path)), inputFor(path), ...below(path));
    /** A number within the sentence it belongs to. @param {string} path */
    const sentence = (path) => {
      const [before, after] = textOf(/** @type {TextKey} */ (`sentence.${path}`)).split("{value}");
      return el("div", { class: "setting" }, el("label", { class: "sentence" }, before, inputFor(path), after), ...below(path));
    };
    const head = el(
      "div",
      { class: "settings-head" },
      headOf("settings-title", { key: "line.column", values: { column: labelOfColumn(table, field) } }, { key: "columns.inTable", values: { table: labelOfTable(table) } }),
      choice(switchFor("enabled", `${id}-switch`), { key: "column.switch" }),
    );
    const [inApp, email, , more] = SECTIONS;
    return el(
      "div",
      { id: "settings", class: "settings", role: "region", "aria-labelledby": "settings-title" },
      head,
      el("div", { id: "settings-state" }),
      isReadable &&
        el(
          "section",
          { class: "card" },
          el("h2", {}, { key: "settings.what" }),
          choice(switchFor("markdown.enabled", `${id}-markdown`), nameOfSetting("markdown.enabled"), { key: "start.about.markdown" }),
          choice(switchFor(IMAGES), nameOfSetting(IMAGES), { key: "settings.about.images", values: { table: imageTableName() } }),
          // Why the switch is locked, or why it will not help.
          el("p", { id: "settings-images-why", class: "hint is-below", role: "status" }),
          choice(switchFor("mentions.enabled", `${id}-mentions`), nameOfSetting("mentions.enabled"), { key: "settings.about.mentions" }),
        ),
      isReadable &&
        el(
          "div",
          { id: "settings-mentions" },
          el(
            "section",
            { class: "card split" },
            el(
              "div",
              {},
              el("h2", {}, { key: "settings.how" }),
              choice(switchFor(CHANNELS[0]), { key: "settings.inApp" }, { key: "settings.about.inApp" }),
              choice(switchFor(CHANNELS[1]), { key: "settings.email" }, { key: "settings.about.email" }),
              el("div", { id: "settings-sender", class: "setting is-below" }),
              el("p", { id: "settings-nobody", class: "mark-text", role: "status" }),
              el("hr"),
              choice(switchFor(SHARE), nameOfSetting(SHARE), { key: "settings.about.share" }),
              el("p", { id: "settings-children", class: "hint is-below" }),
            ),
            el("div", { id: "settings-preview", class: "preview", "aria-hidden": "true" }),
          ),
          fold(
            "settings-texts",
            { key: "settings.texts" },
            { card: true },
            el("div", { id: "settings-placeholders" }),
            el("div", { id: "settings-texts-app" }, ...inApp.fields.map((path) => (isNumber(path) ? sentence(path) : text(path)))),
            el("div", { id: "settings-texts-mail" }, ...email.fields.filter((path) => path !== SENDER).map(text)),
            el("p", { class: "hint" }, { key: "settings.defaults" }),
          ),
          fold("settings-more", { key: "settings.more" }, { card: true }, ...more.fields.map((path) => (isNumber(path) ? sentence(path) : text(path)))),
        ),
      fold("settings-technical", { key: "settings.technical" }, {}, el("dl", { class: "facts" }, ...[["table.label", table], ["head.column", field]].map(([key, value]) => el("div", {}, el("dt", {}, { key: /** @type {TextKey} */ (key) }), el("dd", {}, el("code", {}, value)))))),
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
          found && button("sender-again", { key: "button.checkNow" }, () => loadForSettings(table, field, true), { small: true, disabled: found.light === "loading" || state.busy !== null }),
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
    const now = /** @type {ColumnState} */ (stateOfColumn(table, field));
    const { reason } = infoOf(table, field);
    const isReadable = settingsOf(now) !== null;
    const isOn = isReadable ? valueAt(after, "enabled") === true : now.enabled;
    const may = mayWrite(state.rights.settings);
    const locked = !isOn || reason !== null || !may;
    const problems = isReadable ? problemsOf(table, field).map(({ path }) => path) : [];
    /** @param {string} id */
    const inside = (id) => /** @type {HTMLElement} */ (panel.querySelector(`#${id}`));

    const forms = state.forms.get(table)?.value ? countForms(table, field) : null;
    /** @type {{kind: Notice["kind"], text: Message}[]} */
    const said = [
      ...(reason ? [{ kind: /** @type {const} */ ("warning"), text: /** @type {Message} */ ({ key: now.enabled ? "column.noEffect" : "unsuitable", values: { reason: { key: reason } } }) }] : []),
      ...(!isOn && !reason ? [{ kind: /** @type {const} */ ("info"), text: /** @type {Message} */ ({ key: "settings.columnOff" }) }] : []),
    ];
    place(inside("settings-state"), [
      keep("settings-state", [said, isOn && forms], () =>
        el(
          "div",
          {},
          ...said.map(({ kind, text }) => note(kind, el("p", {}, text))),
          isOn &&
            forms &&
            el("p", { id: "settings-forms", class: "muted" }, forms.all === 0 ? { key: "columns.noForm" } : forms.wrong > 0 ? { key: "columns.formsWrong", values: forms } : { key: forms.all === 1 ? "columns.formOne" : "columns.formMany", values: forms }, " ", areaLink("settings-forms-open", "forms", { key: "forms.open" })),
        ),
      ),
    ]);
    const main = /** @type {HTMLInputElement} */ (panel.querySelector("[data-path=enabled]"));
    main.checked = isOn;
    main.disabled = !may || !(now.enabled || state.changes.has(keyOf(table, field)) || reason === null);
    if (!isReadable) {
      return;
    }

    const mentioning = valueAt(after, "mentions.enabled") === true;
    const [inApp, email] = CHANNELS.map((path) => valueAt(after, path) === true);
    /** @param {readonly string[]} fields */
    const isWrongIn = (fields) => fields.some((path) => problems.includes(path));
    // Without mentions nothing of it counts. What has to be put right is shown all the same.
    inside("settings-mentions").hidden = !mentioning && !problems.some((path) => path.startsWith("mentions."));
    inside("settings-sender").hidden = !email && !problems.includes(SENDER);
    place(inside("settings-sender"), drawSender(table, field, String(valueAt(after, SENDER))));

    for (const input of /** @type {NodeListOf<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>} */ (panel.querySelectorAll("[data-path]:not([data-path=enabled])"))) {
      const path = String(input.dataset.path);
      const value = valueAt(after, path);
      if (input.type === "checkbox") {
        /** @type {HTMLInputElement} */ (input).checked = value === true;
        input.disabled = locked;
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

    const formats = valueAt(after, "markdown.enabled") === true;
    const images = /** @type {HTMLInputElement} */ (inside(settingId(IMAGES)));
    images.disabled = locked || !formats;
    images.setAttribute("aria-describedby", `${images.id}-about settings-images-why`);
    inside(`${images.id}-about`).textContent = say({ key: "settings.about.images", values: { table: imageTableName() } });
    const table404 = state.imageTable.status === "ready" && state.imageTable.value?.exists === false;
    const why = [
      ...(!formats && !locked ? [textOf("settings.images.needsFormat")] : []),
      ...(table404 ? [say({ key: "settings.images.noTable", values: { table: imageTableName() } })] : []),
    ];
    inside("settings-images-why").textContent = why.join(" ");
    inside("settings-images-why").hidden = why.length === 0;

    inside("settings-nobody").textContent = !inApp && !email ? textOf("settings.nobodyTold") : "";
    const children = inside("settings-children");
    children.hidden = valueAt(after, SHARE) !== true;
    children.textContent = say(state.children.get(table)?.status === "loading" ? { key: "check.loading" } : childrenOf(table));

    const groups = /** @type {const} */ ([["settings-texts-app", inApp, SECTIONS[0].fields], ["settings-texts-mail", email, SECTIONS[1].fields]]);
    const visible = groups.flatMap(([id, isShown, fields]) => {
      inside(id).hidden = !isShown && !isWrongIn(fields.filter((path) => path !== SENDER));
      return inside(id).hidden ? [] : fields.filter((path) => Object.hasOwn(CONTRACT.defaultTexts.de, path));
    });
    inside("settings-texts").hidden = visible.length === 0;
    if (visible.length > 0 && !(/** @type {string[]} */ (visible).includes(state.textField))) {
      state.textField = visible[0];
    }
    const setting = /** @type {Message} */ (settingName(state.textField));
    place(inside("settings-placeholders"), [
      keep("settings-placeholders", [state.textField, locked], () =>
        el(
          "div",
          { class: "bar" },
          el("span", { class: "muted" }, { key: "settings.placeholders", values: { setting } }),
          ...CONTRACT.placeholders.map((name) => {
            const meaning = /** @type {Message} */ ({ key: `placeholder.${name}` });
            return el("button", { type: "button", id: `insert-${name}`, class: "chip", disabled: locked, "aria-label": say({ key: "settings.insert", values: { name: `{{${name}}}`, setting, meaning } }), onclick: () => insertPlaceholder(name) }, meaning);
          }),
        ),
      ),
    ]);
    place(inside("settings-preview"), [drawMessages(table, field, after)]);
  }

  /** What the person who is mentioned gets to see, with an example in it. For the eye: the fields say the same. @param {string} table @param {string} field @param {Record<string, unknown>} settings */
  function drawMessages(table, field, settings) {
    /** @type {Record<string, string>} */
    const example = { actor: "Alex Muster", record: "Contoso", table: labelOfTable(table), field: infoOf(table, field).label };
    /** @param {string} path */
    const textAt = (path) => {
      const own = String(valueAt(settings, path));
      return (own || /** @type {Record<string, string>} */ (CONTRACT.defaultTexts[state.language])[path]).replace(/\{\{(\w+)\}\}/g, (all, name) => example[name] ?? all);
    };
    const [inApp, email] = CHANNELS.map((path) => valueAt(settings, path) === true);
    const sender = senderOf(String(valueAt(settings, SENDER)));
    return el(
      "div",
      {},
      el("p", { class: "muted" }, { key: "preview.message" }),
      inApp &&
        el(
          "div",
          { class: "message is-app" },
          icon(20, ["M10 3a4.5 4.5 0 0 0-4.5 4.5V11L4 13.5h12L14.5 11V7.5A4.5 4.5 0 0 0 10 3zM8.3 16a1.8 1.8 0 0 0 3.4 0"]),
          el("div", {}, el("p", {}, el("strong", {}, textAt("mentions.inApp.title"))), el("p", { class: "message-text" }, textAt("mentions.inApp.body")), el("p", { class: "message-link" }, { key: "preview.open" })),
        ),
      email &&
        el(
          "div",
          { class: "message is-mail" },
          el("div", { class: "message-head" }, el("p", { class: "muted small" }, sender ? [sender.name, sender.address].filter(Boolean).join(", ") : { key: "preview.noSender" }), el("p", {}, el("strong", {}, textAt("mentions.email.subject")))),
          el("p", { class: "message-text" }, textAt("mentions.email.body")),
          el("p", { class: "message-link is-underlined" }, textAt("mentions.email.linkText")),
        ),
      !inApp && !email && el("div", { class: "message is-none" }, { key: "preview.none" }),
    );
  }

  /** Writes a placeholder where the cursor is, in the text that had the focus last. @param {string} name */
  function insertPlaceholder(name) {
    const input = /** @type {HTMLInputElement | HTMLTextAreaElement} */ (byId(settingId(state.textField)));
    input.setRangeText(`{{${name}}}`, input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length, "end");
    input.focus();
    input.dispatchEvent(new Event("input"));
  }

  /** @param {{solutionVersion: string, rows: ImportRow[], from: Area}} importing */
  function drawImport({ solutionVersion, rows }) {
    const chosen = rows.filter((row) => row.chosen && canBeTaken(row)).length;
    const newer = state.solutionVersion && compareVersions(solutionVersion, state.solutionVersion) > 0;
    return [
      headOf("import-title", { key: "import.title" }, { key: "import.versions", values: { file: solutionVersion, here: state.solutionVersion || "?" } }),
      ...notesOf("columns"),
      newer ? note("warning", el("p", {}, { key: "import.newer" })) : null,
      table(["head.take", "head.column", "head.whatChanges"], rows.map(drawImportRow), "list.empty", "is-card is-import"),
      el(
        "div",
        { class: "bar" },
        button("import-save", { key: "button.takeOver" }, takeSettingsOver, { primary: true, disabled: chosen === 0 || !mayWrite(state.rights.settings) }),
        button("import-cancel", { key: "button.cancel" }, leaveImport, { disabled: state.busy !== null }),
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
      el("th", { scope: "row" }, labelOfColumn(table, field), el("span", { class: "sub" }, labelOfTable(table))),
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
    const without = columnsWithoutForm(tables);
    const rows = [...tables.flatMap((table) => (state.forms.get(table)?.value ?? []).flatMap((form) => drawForm(table, form))), ...without.map(drawWithoutForm)];
    const isLoading = tables.some((table) => state.forms.get(table)?.status !== "ready") || !state.columnsAsked;
    const failed = tables.map((table) => state.forms.get(table)).find((slot) => slot?.problem);
    const open = rows.filter((row) => row.dataset.right !== "true").length;
    /** @type {TextKey} */
    const title = isLoading && rows.length === 0 ? "forms.title" : open > 1 ? "forms.title.many" : open === 1 ? "forms.title.one" : rows.length > 0 ? "forms.title.good" : "forms.title";
    const more = keep("forms-more", [], () => fold("forms-more", { key: "forms.more" }, {}));
    place(/** @type {HTMLElement} */ (more.lastElementChild), [keep("forms-picker", [state.table, state.tables.status], () => tablePicker("forms")), keep("forms-pick-note", [], () => el("p", { class: "muted" }, { key: "forms.pickNote" }))]);
    return [
      headOf("forms-title", { key: title, values: { count: open } }, state.table ? { key: "forms.lead.table", values: { table: labelOfTable(state.table) } } : { key: "forms.lead" }),
      ...notesOf("forms"),
      readOnlyNote(state.rights.forms, "forms.who"),
      failed ? failureOf(failed) : null,
      state.table ? null : listNote(),
      table(["head.form", "head.state"], rows, isLoading ? "list.loading" : tables.length === 0 ? "forms.noTable" : "forms.none", "is-card"),
      ...drawFurtherForms(tables),
      el("div", { class: "bar" }, againButton("forms")),
      more,
    ];
  }

  /**
   * The instructions for every column that sits on a form already: a second form needs the same two values.
   * @param {string[]} tables
   */
  function drawFurtherForms(tables) {
    return enabledColumns()
      .filter(({ table, field }) => tables.includes(table) && state.forms.get(table)?.status === "ready" && countForms(table, field).all > 0)
      .map((column) => {
        const { table, field } = column;
        const suffix = `-${table}-${field}`;
        return fold(`forms-guide${suffix}`, { key: "forms.guide.more", values: { column: nameOf(table, field) } }, {}, ...drawDesignerHelp(column, suffix), el("div", { class: "bar" }, drawOtherWay(`forms-way${suffix}`)));
      });
  }

  /** The tables whose forms are shown: the one that was picked, or every one with a column switched on. */
  function tablesOfForms() {
    return state.table ? [state.table] : [...new Set(enabledColumns().map(({ table }) => table))];
  }

  /** @param {string} table @param {FormInfo} form @returns {HTMLElement[]} */
  function drawForm(table, form) {
    const sub = [form.type === 2 || form.type === 12 ? "" : say(kindOfForm(form.type)), form.layer === "managed" ? textOf("forms.onlyManaged") : ""].filter(Boolean).join(", ");
    if (!form.places) {
      return [el("tr", { id: `form-${form.id}` }, el("th", { scope: "row" }, form.name, el("span", { class: "sub" }, labelOfTable(table))), el("td", {}, mark(false, { key: "forms.unreadable.one" })))];
    }
    const columns = [...new Set(form.places.map(({ column }) => column))];
    return columns.map((column) => {
      const isRight = (form.places ?? []).every((place) => place.column !== column || place.right);
      return el(
        "tr",
        { id: `form-${form.id}-${column}`, "data-right": String(isRight) },
        el("th", { scope: "row" }, form.name, el("span", { class: "sub" }, column ? nameOf(table, column) : "?"), sub && el("span", { class: "sub" }, sub)),
        el(
          "td",
          {},
          el("div", { class: "state" }, drawFormState(form, column), !isRight && drawRepair(table, form, column)),
          stateOfColumn(table, column)?.enabled === false && el("span", { class: "sub" }, { key: "forms.columnOff" }),
          !isRight && drawValues(form, column),
        ),
      );
    });
  }

  /** Whether the two values of a form are right, and how many of them are not. @param {FormInfo} form @param {string} field */
  function drawFormState(form, field) {
    const places = (form.places ?? []).filter(({ column }) => column === field);
    const wrong = places.filter(({ right }) => !right);
    if (wrong.length === 0) {
      return mark(true, { key: "forms.isRight" });
    }
    const both = wrong.some(({ recordId, recordTable }) => !recordId.right && !recordTable.right);
    return mark(false, { key: both ? "forms.isWrong.both" : "forms.isWrong.one" }, places.length > 1 && el("span", { class: "sub" }, { key: "forms.places", values: { wrong: wrong.length, all: places.length } }));
  }

  /** What the two values are now. @param {FormInfo} form @param {string} field */
  function drawValues(form, field) {
    const { recordId, recordTable } = /** @type {Place} */ (form.places?.find(({ column, right }) => column === field && !right));
    return fold(
      `form-${form.id}-${field}-values`,
      { key: "forms.values" },
      {},
      el("dl", { class: "facts" }, drawParameter(recordId, "recordId"), drawParameter(recordTable, "recordTable")),
    );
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
    return el("div", {}, el("dt", {}, { key: `head.${name}` }), el("dd", { class: right ? null : "wrong" }, text));
  }

  /** Why this page cannot put a form right, or nothing. @param {FormInfo} form @returns {TextKey | null} */
  function obstacleToRepair(form) {
    return !form.places?.every(({ repairable }) => repairable) ? "forms.byHand.short" : !form.customizable ? "forms.notCustomizable" : form.layer === "managed" ? "forms.inDevelopment" : null;
  }

  /** @param {string} table @param {FormInfo} form @param {string} column @param {boolean} [primary] */
  function drawRepair(table, form, column, primary = false) {
    const obstacle = obstacleToRepair(form);
    return obstacle
      ? el("span", { class: "muted" }, { key: obstacle })
      : button(`repair-${form.id}-${column}`, { key: "button.repair" }, () => repairForm(table, form), {
          primary,
          disabled: !mayWrite(state.rights.forms),
          name: say({ key: "forms.repair.name", values: { form: form.name } }),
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

  /** A column that is switched on and sits on no form: people there still see a plain text field. @param {ColumnState} column */
  function drawWithoutForm(column) {
    const { table, field } = column;
    return el(
      "tr",
      { id: `form-none-${table}-${field}`, "data-right": "false" },
      el("th", { scope: "row" }, nameOf(table, field), el("span", { class: "sub" }, { key: "columns.noForm" })),
      el(
        "td",
        {},
        el("div", { class: "state" }, mark(false, { key: "forms.isPlain" }), button(`guide-${table}-${field}`, { key: "button.guide" }, () => guideTo(column), { name: say({ key: "forms.guide.name", values: { column: nameOf(table, field) } }) })),
      ),
    );
  }

  /** Shows on „Start“ how a column gets on a form, whether or not that step is next. @param {ColumnState} column */
  function guideTo({ table, field }) {
    Object.assign(state, { guided: { table, field }, guideAt: { table, field }, adding: false });
    // A field that runs already and is picked in step 2 would stand in the way of the guide. Anything else
    // that was picked there stays.
    if (isPickedRunning()) {
      state.picked = { ...state.picked, table: "", field: "" };
    }
    show("overview");
    document.getElementById("stage-form-title")?.focus();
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
    const filter = accessFilter();
    const teams = shownTeams();
    const people = filter === "withRole" || search ? (value?.people ?? []).filter(({ name, unitName }) => `${name} ${unitName}`.toLowerCase().includes(search)) : [];
    const input = keep("access-search", [], () => {
      const field = el("input", {
        type: "search",
        id: "access-search",
        class: "input search",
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
    const empty = emptyTeamsText();
    return [
      headOf("access-title", { key: "access.title" }, { key: "access.lead" }),
      ...notesOf("access"),
      readOnlyNote(state.rights.access, "access.who"),
      isSettingMissing() ? note("warning", el("p", {}, { key: "plain.notInherited" }, " ", { key: "roles.notInherited.todo" })) : null,
      inheritance() === "unknown" && state.checks.roles.light !== "loading" && hasTeamWithRole()
        ? note("warning", el("p", {}, { key: "access.inheritance.unchecked" }))
        : null,
      empty ? note("warning", el("p", {}, empty)) : null,
      stateOfTeam() === "open" && !empty ? el("p", { id: "access-nobody", class: "mark-text", role: "status" }, { key: "access.nobody" }) : null,
      failureOf(state.access),
      keep("access-bar", [filter], () =>
        el(
          "div",
          { class: "bar" },
          input,
          chip("access-with-role", { key: "filter.withRole" }, filter === "withRole", () => setAccessFilter("withRole")),
          chip("access-teams", { key: "filter.teams" }, filter === "teams", () => setAccessFilter("teams")),
        ),
      ),
      table(
        ["head.who", "access.may.user", "access.may.admin"],
        [...teams.map(drawTeam), ...people.slice(0, ACCESS_ROWS).map(drawPerson)],
        status !== "ready" ? "list.loading" : "list.empty",
        "is-card is-access",
      ),
      teams.length === ACCESS_ROWS || people.length > ACCESS_ROWS ? el("p", { class: "muted" }, { key: "access.more", values: { count: ACCESS_ROWS } }) : null,
      el("p", { class: "muted" }, { key: "access.note" }),
      el("div", { class: "bar" }, againButton("access")),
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

  /** Where a team or a person belongs, if there is more than one place to belong to. @param {string} unitName */
  function unitShown(unitName) {
    const units = new Set((state.access.value?.teams ?? []).map((team) => team.unitName));
    return units.size > 1 && unitName ? unitName : "";
  }

  /** @param {TeamInfo} team */
  function drawTeam(team) {
    const members = membersShown(team.members);
    return el(
      "tr",
      { id: `team-${team.id}` },
      el(
        "th",
        { scope: "row" },
        team.name,
        el("span", { class: "sub" }, [typeof members === "string" ? members : say(members), unitShown(team.unitName)].filter(Boolean).join(" · ")),
        team.isDefault && el("span", { class: "sub" }, { key: "access.isDefault" }),
      ),
      ...roleNames().map((role) => {
        const possible = state.access.value?.copies.has(`${role}|${team.unit}`);
        const name = say({ key: "access.switch", values: { may: { key: `access.may.${role}` }, team: team.name } });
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
      el("th", { scope: "row" }, person.name, el("span", { class: "sub" }, [textOf("access.person"), unitShown(person.unitName), person.disabled ? textOf("access.disabled") : ""].filter(Boolean).join(" · "))),
      ...roleNames().map((role) => el("td", {}, person.roles.has(role) ? mark(true, { key: "access.direct" }) : "–")),
    );
  }

  // -- Help ---------------------------------------------------------------------------------------

  function drawHelp() {
    const words = state.helpSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
    /** @param {string} text */
    const matches = (text) => words.every((word) => text.toLowerCase().includes(word));
    /** @param {TextKey} key @param {Area} area @param {TextKey} label */
    const reason = (key, area, label) => el("li", {}, { key }, " ", areaLink(`${key.replaceAll(".", "-")}-open`, area, { key: label }));
    /** @param {TextKey[]} keys */
    const steps = (keys) => el("ol", { class: "guide" }, ...keys.map((key) => el("li", {}, ...rich({ key }))));
    /** @param {TextKey} key */
    const line = (key) => el("p", {}, ...rich({ key }));
    /** @type {[string, TextKey, (Node | null)[]][]} */
    const topics = [
      ["plain", "help.plain", [el("ol", { class: "guide" }, reason("help.plain.1", "columns", "help.toFields"), reason("help.plain.2", "access", "help.toAccess"), reason("help.plain.3", "forms", "help.toForms"))]],
      ["message", "help.message", [steps(["trial.app", "help.message.2", "help.message.3"])]],
      ["list", "help.list", [el("ul", {}, reason("help.list.1", "columns", "help.toFields"), el("li", {}, { key: "help.list.2" }))]],
      ["marks", "help.marks", [line("help.marks.text")]],
      [
        "images",
        "help.images",
        [el("p", {}, ...rich({ key: "help.images.text", values: { table: imageTableName() } })), line("help.images.name"), line("help.images.kept"), line("help.images.photos")],
      ],
      ["text", "help.text", [line("help.text.text")]],
      ["next", "help.next", [steps(["help.next.1", "help.next.2", "help.next.3", "help.next.4"]), line("help.next.why")]],
      ["uninstall", "help.uninstall", drawUninstall()],
    ];
    const codes = Object.keys(GERMAN)
      .filter((key) => /^code\.[A-Z]/.test(key) && !LOCAL_CODES.includes(key.slice(5)))
      .map((key) => ({ code: key.slice(5), text: textOf(/** @type {TextKey} */ (key)) }));
    const isAboutCodes = matches(textOf("help.codes"));
    const rows = codes.filter(({ code, text }) => isAboutCodes || matches(`${code} ${text}`)).map(({ code, text }) => el("tr", {}, el("th", { scope: "row" }, el("code", {}, code)), el("td", {}, text)));
    const found = topics.filter(([, title, parts]) => matches([textOf(title), ...parts.map((part) => part?.textContent ?? "")].join(" ")));
    const field = keep("help-search", [], () => {
      const input = el("input", {
        type: "search",
        id: "help-search",
        class: "input search is-large",
        placeholder: textOf("help.search.example"),
        oninput: () => {
          state.helpSearch = input.value;
          draw();
        },
      });
      input.value = state.helpSearch;
      return input;
    });
    return [
      headOf("help-title", { key: "help.title" }, { key: "help.lead" }),
      keep("help-field", [], () => el("div", { class: "setting" }, el("label", { for: "help-search" }, { key: "help.search" }), field)),
      ...notesOf("help"),
      el(
        "div",
        { class: "topics" },
        ...found.map(([name, title, parts]) => fold(`help-${name}`, { key: title }, { card: true }, ...parts)),
        // A code that was typed is what the person wants to read, not the list it is in.
        rows.length > 0 && fold("help-codes", { key: "help.codes" }, { card: true, open: words.length > 0 && !isAboutCodes && found.length === 0 }, table(["head.code", "head.meaning"], rows, "list.empty", "is-stacked")),
      ),
      found.length === 0 && rows.length === 0 ? el("p", { id: "help-nothing", role: "status" }, { key: "help.nothing" }) : null,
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
      el("p", {}, { key: "help.uninstall.intro", values: { hours: longestHours() } }),
      el("p", {}, { key: "help.uninstall.download" }),
      el("div", { class: "bar" }, button("uninstall-check", { key: "button.checkNow" }, loadStand, { disabled: busy })),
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
        item("solution", { key: "uninstall.solution" }, "neutral", line({ key: "uninstall.solution.text", values: { table: imageTableName() } })),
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
   * @param {{title: Message, lead?: Message, lines: (Message | {text: Message, lines: Message[]})[], notes?: Message[], small?: Message, check?: Message, confirm: Message}} question `small`: what only an administrator needs
   * @returns {Promise<boolean>}
   */
  function ask({ title, lead, lines, notes = [], small, check, confirm }) {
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
        el("p", { class: `where is-${type}` }, ...rich({ key: `dialog.where.${type === "loading" ? "unknown" : type}`, values: { name: name || location.host } })),
        ...(lead ? [el("p", {}, lead)] : []),
        ...(lines.length > 0 ? [el("ul", {}, ...lines.map((line) => ("text" in line ? el("li", {}, line.text, line.lines.length > 0 && el("ul", {}, ...line.lines.map((inner) => el("li", {}, inner)))) : el("li", {}, line))))] : []),
        ...notes.map((text) => note("warning", el("p", {}, text))),
        ...(small ? [el("p", { class: "muted small" }, small)] : []),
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
    if (state.area === "overview") {
      loadTables();
      loadAccess();
      if (state.picked.table) {
        loadTable(state.picked.table);
      }
    } else if (state.area === "columns" || state.area === "forms") {
      loadTables();
      if (state.table) {
        loadTable(state.table);
        loadForms(state.table);
      }
      for (const { table } of state.columns.values()) {
        loadTable(table);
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

  /** The check a message asks for. What it said is answered by what is read now. @param {Area} area */
  async function checkAfterDoubt(area) {
    state.notices[area] = [];
    if (area === "overview") {
      await loadAll();
    } else if (area !== "help") {
      await loadAgain(area);
    }
    if (isFocusFree(area)) {
      byId(`tab-${area}`).focus();
    }
  }

  /** Reads again what an area shows. @param {"columns" | "forms" | "access"} area */
  async function loadAgain(area) {
    await busyWith(area, { key: "busy.reading" }, async () => {
      if (area === "access") {
        await Promise.all([loadAccess(true), check("roles", checkRoles)]);
        return;
      }
      if (area === "forms") {
        await forEach(tablesOfForms(), (table) => loadForms(table, true));
        return;
      }
      if (state.table) {
        state.tableInfo.delete(state.table);
        loadTable(state.table);
      }
      await readColumns();
      // Read again where a column that is shown needs it.
      forgetForSettings();
    });
    if (area !== "access") {
      await recheck();
    }
  }

  /** @param {"columns" | "forms" | "access"} area */
  function againButton(area) {
    return button(`${area}-again`, { key: "button.checkNow" }, () => loadAgain(area), { disabled: state.busy !== null });
  }

  /** @param {Area} area */
  function show(area) {
    state.area = area;
    if (area !== "overview") {
      state.guideAt = null;
    }
    history.replaceState(null, "", `#${ADDRESSES[area]}`);
    draw();
    byId(`tab-${area}`).focus();
    loadArea();
  }

  function start() {
    const wanted = AREAS.find((area) => [`#${ADDRESSES[area]}`, `#${area}`].includes(location.hash));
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
    const file = /** @type {HTMLInputElement} */ (byId("settings-file"));
    file.addEventListener("change", () => {
      const [chosen] = file.files ?? [];
      if (chosen) {
        // Emptied once it is read, so that the same file can be chosen again.
        openSettingsFile(chosen).finally(() => (file.value = ""));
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
