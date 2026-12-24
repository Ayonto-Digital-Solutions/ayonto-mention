/** Taking the settings of one environment to the next: download, preview, take over. */
import { readFileSync } from "node:fs";
import { contractOf20 } from "../mock/contract.mjs";
import { Dataverse } from "../mock/dataverse.mjs";
import { environment, id, MANAGER, TEMPLATE } from "../mock/example.mjs";
import { dialog, expect, notice, saves, settled, test } from "./fixture.mjs";

const TEST = "https://contoso-test.example.com";
const SETTINGS = {
  enabled: true,
  mentions: { graceSeconds: 12, inApp: { title: "Neu für dich" } },
  templates: [{ id: TEMPLATE.minutes, name: "Protokoll", markdown: "# Protokoll" }],
};

/** Gives the page a file as a person would choose one. */
async function choose(page, content) {
  const text = typeof content === "string" ? content : JSON.stringify(content);
  await page.locator("#settings-file").setInputFiles({ name: "settings.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await settled(page);
}

const file = (columns, more = {}) => ({ format: "ayonto-mention-settings", formatVersion: 1, solutionVersion: "2.1.0.0", columns, ...more });
const row = (page, column = "account-description") => page.locator(`#import-${column}-row`);
const box = (page, column = "account-description") => page.locator(`#import-${column}`);

async function takeOver(page) {
  await page.locator("#import-save").click();
  await page.locator("#dialog-confirm").click();
  await settled(page);
}

test("from one environment to the next, everything arrives", async ({ open, dataverse, environments }, testInfo) => {
  dataverse.store("account", "description", SETTINGS, 9);
  dataverse.store("contact", "description", { enabled: false }, 2);
  const target = new Dataverse(environment({ name: "Contoso TEST", type: "Customer" }));
  environments.set(TEST, target);

  const page = await open("columns");
  const arriving = page.waitForEvent("download");
  await page.locator("#settings-download").click();
  const download = await arriving;
  expect(download.suggestedFilename()).toBe("ayonto-mention-settings.json");
  const path = testInfo.outputPath("settings.json");
  await download.saveAs(path);
  await expect(notice(page)).toContainText("Heruntergeladen. Spalten in der Datei: 2");
  const content = JSON.parse(readFileSync(path, "utf8"));
  expect(content).toEqual(
    file([
      { table: "account", field: "description", settings: dataverse.stored("account", "description").settings },
      { table: "contact", field: "description", settings: dataverse.stored("contact", "description").settings },
    ]),
  );
  expect(saves(dataverse)).toEqual([]);

  await open("columns", TEST);
  await page.locator("#settings-file").setInputFiles(path);
  await expect(row(page)).toContainText("Neu in dieser Umgebung");
  await expect(row(page)).toContainText("Wartezeit vor der Benachrichtigung (Sekunden): 5 → 12");
  await expect(row(page)).toContainText("Spalte: aus → an");
  await expect(row(page)).toContainText("Vorlagen: leer → 1 (Protokoll)");
  expect(saves(target), "the preview saves nothing").toEqual([]);

  await page.locator("#import-save").click();
  await expect(dialog(page)).toContainText("Du änderst die Produktion: Contoso TEST");
  await expect(dialog(page)).toContainText("Übernehmen, eingeschaltet: Beschreibung (account · description)");
  await expect(dialog(page)).toContainText("Übernehmen, ausgeschaltet: Beschreibung (contact · description)");
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText("Gespeichert.");
  expect(target.stored("account", "description")).toEqual({ version: 1, settings: dataverse.stored("account", "description").settings });
  expect(target.stored("contact", "description").settings).toEqual(dataverse.stored("contact", "description").settings);
  await expect(page.locator("#column-account-description-switch")).toBeChecked();
});

test("what is the same already is not taken over, what differs is shown line by line", async ({ open, dataverse }) => {
  dataverse.store("account", "description", SETTINGS, 3);
  dataverse.store("contact", "description", SETTINGS, 5);
  const page = await open("columns");
  await choose(page, file([
    { table: "account", field: "description", settings: dataverse.complete(SETTINGS) },
    { table: "contact", field: "description", settings: { ...dataverse.complete(SETTINGS), templates: [] } },
  ]));
  await expect(row(page)).toContainText("Schon gleich");
  await expect(box(page)).toBeDisabled();
  await expect(row(page, "contact-description")).toContainText("Vorlagen: 1 (Protokoll) → leer");
  await expect(row(page, "contact-description").locator("li")).toHaveCount(1);
  await takeOver(page);
  expect(saves(dataverse)).toHaveLength(1);
  expect(saves(dataverse)[0]).toMatchObject({ ayonto_recordtable: "contact", ayonto_version: 5 });
});

test("a column left out of the choice stays as it is", async ({ open, dataverse }) => {
  const page = await open("columns");
  await choose(page, file([{ table: "account", field: "description", settings: SETTINGS }, { table: "contact", field: "description", settings: SETTINGS }]));
  await box(page).uncheck();
  await takeOver(page);
  expect(dataverse.stored("account", "description")).toBeNull();
  expect(dataverse.stored("contact", "description").version).toBe(1);
});

test("a value the file does not name is shown with the default it will get", async ({ open, dataverse }) => {
  dataverse.store("account", "description", { enabled: true, mentions: { cooldownMinutes: 5 } });
  const page = await open("columns");
  await choose(page, file([{ table: "account", field: "description", settings: { enabled: true } }]));
  await expect(row(page)).toContainText("Sperrfrist (Minuten): 5 → 60");
  await takeOver(page);
  expect(dataverse.stored("account", "description").settings).toEqual(dataverse.complete({ enabled: true }));
});

test.describe("a file from 2.0", () => {
  test("what 2.0 did not know gets its default, and is no difference where it has it already", async ({ open, dataverse }) => {
    const old = dataverse.complete(SETTINGS, contractOf20.settings);
    dataverse.store("account", "description", SETTINGS);
    dataverse.store("contact", "description", { ...SETTINGS, markdown: { enabled: false } });
    const page = await open("columns");
    await choose(page, file([{ table: "account", field: "description", settings: old }, { table: "contact", field: "description", settings: old }], { solutionVersion: "2.0.1.0" }));
    await expect(page.locator("#panel-columns")).toContainText("Die Datei stammt aus Version 2.0.1.0 der Lösung. Hier läuft 2.1.0.0.");
    await expect(page.locator("#panel-columns")).not.toContainText("Die Datei stammt aus einer neueren Version.");
    await expect(row(page)).toContainText("Schon gleich");
    await expect(row(page, "contact-description").locator("li")).toHaveText(["Formatierung: aus → an"]);
    await takeOver(page);
    expect(saves(dataverse)).toHaveLength(1);
    expect(dataverse.stored("contact", "description").settings).toEqual(dataverse.complete(SETTINGS));
  });
});

test.describe("the queue that sends the e-mails", () => {
  const mails = (senderQueueId) => ({ enabled: true, mentions: { enabled: true, email: { enabled: true, ...(senderQueueId === undefined ? {} : { senderQueueId }) } } });
  const WARNING = "Damit ändert sich der Absender der E-Mails.";
  const MISSING = "E-Mails sind an, und die Datei nennt keinen Absender. So lehnt das Plug-in die Einstellungen ab.";

  test("another one than here is pointed out, and not taken over by itself", async ({ open, dataverse }) => {
    dataverse.store("account", "description", mails(id(10, 1)));
    dataverse.store("contact", "description", mails(id(10, 2)));
    const page = await open("columns");
    await choose(page, file(["account", "contact"].map((table) => ({ table, field: "description", settings: { ...mails(id(10, 2)), templates: SETTINGS.templates } }))));
    await expect(row(page)).toContainText(`Absender der E-Mail: „${id(10, 1)}“ → „${id(10, 2)}“`);
    await expect(row(page)).toContainText(WARNING);
    await expect(box(page)).not.toBeChecked();
    await expect(row(page, "contact-description"), "the same queue is no change").not.toContainText("Absender");
    await expect(box(page, "contact-description")).toBeChecked();
    await box(page).check();
    await takeOver(page);
    expect(dataverse.stored("account", "description").settings.mentions.email.senderQueueId).toBe(id(10, 2));
  });

  test("a column that is new here is not taken over by itself either", async ({ open, dataverse }) => {
    const page = await open("columns");
    await choose(page, file([{ table: "account", field: "description", settings: mails(id(10, 2)) }]));
    await expect(row(page)).toContainText(WARNING);
    await expect(box(page)).not.toBeChecked();
    expect(dataverse.stored("account", "description")).toBeNull();
  });

  test("where no e-mail goes out, a file without one says that the sender changes, and nothing is refused", async ({ open, dataverse }) => {
    dataverse.store("account", "description", mails(id(10, 1)));
    const page = await open("columns");
    await choose(page, file([{ table: "account", field: "description", settings: SETTINGS }]));
    await expect(row(page)).toContainText(WARNING);
    await expect(row(page)).not.toContainText(MISSING);
    await box(page).check();
    await takeOver(page);
    expect(dataverse.stored("account", "description").settings.mentions.email.senderQueueId).toBe("");
  });

  test("a file without one: the preview says it, and so does the refusal", async ({ open, dataverse }) => {
    dataverse.store("account", "description", mails(id(10, 1)));
    const page = await open("columns");
    await choose(page, file([{ table: "account", field: "description", settings: mails() }], { solutionVersion: "2.0.1.0" }));
    await expect(row(page)).toContainText(`Absender der E-Mail: „${id(10, 1)}“ → leer`);
    await expect(row(page)).toContainText(MISSING);
    await expect(row(page)).not.toContainText(WARNING);
    await expect(box(page)).not.toBeChecked();
    await box(page).check();
    await takeOver(page);
    await expect(notice(page)).toContainText("E-Mails sind an und ihr Absender fehlt (mentions.email.senderQueueId).");
    expect(dataverse.stored("account", "description")).toMatchObject({ version: 1, settings: { mentions: { email: { senderQueueId: id(10, 1) } } } });
  });

  test("a file without one for a column that has none either: said before saving, and not taken over by itself", async ({ open }) => {
    const page = await open("columns");
    await choose(page, file([{ table: "account", field: "description", settings: mails() }], { solutionVersion: "2.0.1.0" }));
    await expect(row(page)).toContainText(MISSING);
    await expect(box(page)).not.toBeChecked();
  });

  test("a file without one that changes nothing here: there is nothing to say", async ({ open, dataverse }) => {
    dataverse.store("account", "description", mails());
    const page = await open("columns");
    await choose(page, file([{ table: "account", field: "description", settings: mails() }], { solutionVersion: "2.0.1.0" }));
    await expect(row(page)).toContainText("Schon gleich");
    await expect(row(page)).not.toContainText("Absender");
  });

  test("one that is no id is refused, and nothing is stored", async ({ open, dataverse }) => {
    const page = await open("columns");
    await choose(page, file([{ table: "account", field: "description", settings: mails("Service") }]));
    await box(page).check();
    await takeOver(page);
    await expect(notice(page)).toContainText("Das Plug-in lehnt die Einstellungen ab.");
    expect(dataverse.stored("account", "description")).toBeNull();
  });
});

test.describe("settings of a newer version", () => {
  const NEWER = { enabled: true, mentions: { digest: { hour: 19 } } };

  test("the preview says beforehand that this version will refuse them, and does not choose them", async ({ open, dataverse }) => {
    const page = await open("columns");
    await choose(page, file([{ table: "account", field: "description", settings: NEWER }], { solutionVersion: "2.2.0.0" }));
    await expect(page.locator("#panel-columns")).toContainText("Die Datei stammt aus Version 2.2.0.0 der Lösung. Hier läuft 2.1.0.0.");
    await expect(page.locator("#panel-columns")).toContainText("Die Datei stammt aus einer neueren Version.");
    await expect(row(page)).toContainText("Version 2.1.0.0 kennt diese Einstellungen nicht und wird sie wohl ablehnen: mentions.digest.hour");
    await expect(box(page)).not.toBeChecked();
    await expect(page.locator("#import-save")).toBeDisabled();

    await box(page).check();
    await takeOver(page);
    await expect(notice(page)).toContainText("Das Plug-in lehnt die Einstellungen ab, weil Version 2.1.0.0 diese noch nicht kennt: mentions.digest.hour");
    expect(dataverse.stored("account", "description")).toBeNull();
  });

  test("where the plug-in knows them already, they arrive as they are", async ({ open, dataverse }) => {
    dataverse.newerSettings = [{ path: "mentions.digest.hour", type: "integer", default: 7, min: 0, max: 23 }];
    const page = await open("columns");
    await choose(page, file([{ table: "account", field: "description", settings: NEWER }]));
    await box(page).check();
    await takeOver(page);
    expect(dataverse.stored("account", "description").settings.mentions.digest).toEqual({ hour: 19 });
  });
});

test("what does not fit this environment says so and cannot be chosen", async ({ open }) => {
  const page = await open("columns");
  await choose(page, file([
    { table: "example_gone", field: "description", settings: SETTINGS },
    { table: "account", field: "example_gone", settings: SETTINGS },
    { table: "account", field: "example_rich", settings: SETTINGS },
  ]));
  await expect(row(page, "example_gone-description")).toContainText("Diese Tabelle gibt es hier nicht.");
  await expect(row(page, "account-example_gone")).toContainText("Diese Spalte gibt es hier nicht.");
  await expect(row(page, "account-example_rich")).toContainText("nicht geeignet: Rich-Text");
  await expect(page.locator("#panel-columns tbody input:enabled")).toHaveCount(0);
  await page.locator("#import-cancel").click();
  await expect(page.locator("#columns-table")).toBeVisible();
});

test("somebody saves between the preview and the confirmation: nothing is overwritten", async ({ open, dataverse }) => {
  dataverse.store("account", "description", { enabled: true }, 3);
  const page = await open("columns");
  await choose(page, file([{ table: "account", field: "description", settings: SETTINGS }]));
  dataverse.store("account", "description", { enabled: true, mentions: { graceSeconds: 44 } });
  await takeOver(page);
  await expect(notice(page)).toContainText("Jemand anderes hat die Einstellungen inzwischen geändert:");
  await expect(notice(page)).toContainText("Wartezeit vor der Benachrichtigung (Sekunden): 5 → 44");
  expect(dataverse.stored("account", "description")).toMatchObject({ version: 4, settings: { mentions: { graceSeconds: 44 } } });
});

test("names every object has are no settings, and break nothing", async ({ open, dataverse }) => {
  const page = await open("columns");
  await choose(page, `{"format":"ayonto-mention-settings","formatVersion":1,"solutionVersion":"2.1.0.0","columns":[{"table":"account","field":"description","settings":{"enabled":true,"constructor":1,"mentions":{"toString":2},"__proto__":{"x":3}}}]}`);
  await expect(row(page)).toContainText("constructor: leer → 1");
  await expect(row(page)).toContainText("mentions.toString: leer → 2");
  await expect(row(page)).toContainText("kennt diese Einstellungen nicht");
  await expect(box(page)).not.toBeChecked();
  expect(saves(dataverse)).toEqual([]);
});

test("a plug-in that stops in the middle: the columns after it are named as not tried", async ({ open, dataverse }) => {
  const page = await open("columns");
  await choose(page, file([{ table: "account", field: "description", settings: SETTINGS }, { table: "contact", field: "description", settings: SETTINGS }]));
  dataverse.steps.find(({ name }) => name === "processing").statecode = 1;
  await takeOver(page);
  await expect(notice(page).locator("li").first()).toContainText("Nicht gespeichert: Beschreibung (account · description)");
  await expect(notice(page).locator("li").last()).toHaveText("Nicht versucht: Beschreibung (contact · description)");
});

test("no file with an old state: where the list cannot be read again, nothing is downloaded", async ({ open, dataverse }) => {
  dataverse.store("account", "description", SETTINGS);
  const page = await open("columns");
  let downloads = 0;
  page.on("download", () => (downloads += 1));
  dataverse.next(/^GET ayonto_texts$/, { status: 500, message: "SQL timeout" });
  await page.locator("#settings-download").click();
  await settled(page);
  await expect(notice(page)).toContainText("Nichts heruntergeladen, weil sich der aktuelle Stand nicht lesen ließ.");
  await expect(notice(page)).toContainText("SQL timeout");
  expect(downloads).toBe(0);
});

test("the list failed once: the next try reads it again, and no column is missing from the file", async ({ open, dataverse }, testInfo) => {
  dataverse.store("account", "description", SETTINGS);
  const page = await open("columns");
  dataverse.store("contact", "description", SETTINGS);
  dataverse.next(/^GET ayonto_texts$/, { status: 500, message: "SQL timeout" }, 2);
  for (const attempt of [1, 2]) {
    await page.locator("#settings-download").click();
    await settled(page);
    await expect(notice(page), `attempt ${attempt}`).toContainText("Nichts heruntergeladen");
  }
  const arriving = page.waitForEvent("download");
  await page.locator("#settings-download").click();
  const path = testInfo.outputPath("settings.json");
  await (await arriving).saveAs(path);
  expect(JSON.parse(readFileSync(path, "utf8")).columns.map(({ table }) => table)).toEqual(["account", "contact"]);
});

test("the list failed once and is hidden now: the file holds the columns the page knows", async ({ open, dataverse }) => {
  dataverse.store("account", "description", SETTINGS);
  dataverse.me.privileges = { ...MANAGER };
  dataverse.next(/^GET ayonto_texts$/, { status: 500, message: "SQL timeout" });
  const page = await open("columns");
  await page.locator("#columns-table").fill("Firma · account");
  await page.locator("#column-account-description-ask").click();
  await settled(page);
  await page.locator("#settings-download").click();
  await expect(notice(page)).toContainText("Heruntergeladen. Spalten in der Datei: 1");
});

test("a file with the fields of a template in another order: the same, and known again when the answer is lost", async ({ open, dataverse }) => {
  const templates = SETTINGS.templates.map(({ id, name, markdown }) => ({ markdown, name, id }));
  const note = { id: TEMPLATE.note, name: "Notiz", markdown: "alt" };
  dataverse.store("account", "description", { ...SETTINGS, templates: [...SETTINGS.templates, note] });
  const page = await open("columns");
  await choose(page, file([{ table: "account", field: "description", settings: { ...SETTINGS, templates: [...templates, { ...note, markdown: "neu" }] } }]));
  await expect(row(page).locator("li"), "only the one that differs is named").toHaveText("Vorlagen: 2 (Protokoll, Notiz) → 2 (Protokoll, Notiz), Inhalt geändert: Notiz");
  await page.locator("#import-cancel").click();

  dataverse.store("account", "description", SETTINGS);
  await choose(page, file([
    { table: "account", field: "description", settings: { ...SETTINGS, templates } },
    { table: "contact", field: "description", settings: { ...SETTINGS, templates } },
  ]));
  await expect(row(page)).toContainText("Schon gleich");
  dataverse.next(/^DELETE ayonto_texts/, () => dataverse.next(/^GET ayonto_texts\(/, "refuse", 2));
  await takeOver(page);
  await expect(notice(page)).toContainText("Eingeschaltet: Beschreibung (contact · description)");
  expect(saves(dataverse)).toHaveLength(1);
});

test("files that are none are refused as a whole", async ({ open, dataverse }) => {
  const page = await open("columns");
  const cases = [
    ["not json", "Das ist keine Einstellungsdatei."],
    ["[]", "Das ist keine Einstellungsdatei von Ayonto Mention."],
    [{ format: "something-else", formatVersion: 1 }, "Das ist keine Einstellungsdatei von Ayonto Mention."],
    [file([], { formatVersion: 2 }), "Die Datei stammt aus einer neueren Version dieser Seite."],
    [file([]), "Die Datei enthält keine Spalten."],
    [file([{ table: "account')/x", field: "description", settings: SETTINGS }]), "Die Datei ist beschädigt."],
    [file([{ table: "account", field: "description", settings: [] }]), "Die Datei ist beschädigt."],
    [file([{ table: "account", field: "description", settings: {} }, { table: "account", field: "description", settings: {} }]), "Die Datei ist beschädigt."],
    [file([{ table: "account", field: "description", settings: {} }], { solutionVersion: "<b>" }), "Die Datei ist beschädigt."],
  ];
  const before = dataverse.calls.length;
  for (const [content, said] of cases) {
    await choose(page, content);
    await expect(notice(page)).toContainText(said);
  }
  expect(dataverse.calls.length, "nothing of a refused file reaches Dataverse").toBe(before);
});

test("without the list, the file holds the columns that were asked for", async ({ open, dataverse }, testInfo) => {
  dataverse.store("account", "description", SETTINGS);
  dataverse.store("contact", "description", SETTINGS);
  dataverse.me.privileges = { ...MANAGER };
  const page = await open("columns");
  await expect(page.locator("#settings-download")).toBeDisabled();
  await page.locator("#columns-table").fill("Firma · account");
  await page.locator("#column-account-description-ask").click();
  const arriving = page.waitForEvent("download");
  await page.locator("#settings-download").click();
  const path = testInfo.outputPath("settings.json");
  await (await arriving).saveAs(path);
  expect(JSON.parse(readFileSync(path, "utf8")).columns.map(({ table }) => table)).toEqual(["account"]);
  await expect(notice(page).locator("li")).toHaveText(["Beschreibung (account · description)"]);
});
