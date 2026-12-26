/** The queue that sends the e-mails: choosing it, what its mailbox says, and choosing it anew for a file. */
import { readFileSync } from "node:fs";
import { id, mailbox, queue, QUEUE, TEMPLATE } from "../mock/example.mjs";
import { checkAgain, dialog, expect, notice, saves, settled, showColumn, test } from "./fixture.mjs";

const SENDER = "#setting-mentions-email-senderQueueId";
const EMAIL = "#setting-mentions-email-enabled";
const mails = (senderQueueId, more = {}) => ({ enabled: true, ...more, mentions: { enabled: true, email: { enabled: true, ...(senderQueueId === undefined ? {} : { senderQueueId }) } } });
const asked = (dataverse, set = "(queues|mailboxes)") => dataverse.calls.filter(({ name }) => new RegExp(`^GET ${set}`).test(name));

async function openSettings(open, column = "account-description") {
  const page = await open("columns");
  await page.locator(`#column-${column}-open`).click();
  await expect(page.locator(`${SENDER}-state [class*=is-loading]`)).toHaveCount(0);
  return page;
}

async function save(page) {
  await page.locator("#columns-save").click();
  await page.locator("#dialog-confirm").click();
  await settled(page);
}

const chosen = (page) => page.locator(`${SENDER} option:checked`);
const stateOf = (page) => page.locator(`${SENDER}-state .light`);

test.describe("choosing one", () => {
  test("only where the settings of a column with e-mails are shown, the queues are read", async ({ open, dataverse }) => {
    dataverse.store("contact", "description", { enabled: true, mentions: { enabled: true } });
    dataverse.store("account", "description", mails(QUEUE.support));
    const page = await open("overview");
    for (const area of ["forms", "access", "help", "columns"]) {
      await page.locator(`#tab-${area}`).click();
      await settled(page);
    }
    await showColumn(page, "contact-description");
    const before = asked(dataverse).length;
    await showColumn(page);
    await expect(stateOf(page)).toHaveClass(/is-good/);
    expect(asked(dataverse)).toHaveLength(1);
    expect(before, "a column without e-mails needs none").toBeLessThanOrEqual(1);
    await showColumn(page, "contact-description");
    await showColumn(page);
    await expect(stateOf(page)).toHaveClass(/is-good/);
    expect(asked(dataverse), "and not again every time").toHaveLength(1);
  });

  test("the active ones with an address, each with how its mailbox stands", async ({ open, dataverse }) => {
    dataverse.mailboxes[1].outgoingemailstatus = 0;
    dataverse.store("account", "description", { enabled: true, mentions: { enabled: true } });
    const page = await openSettings(open);
    await page.locator(EMAIL).click();
    await expect(page.locator(`${SENDER} option`)).toHaveText(["Kein Absender", "Support · support@example.com · kann senden", "Vertrieb · sales@example.com · nicht getestet"]);
    await expect(page.locator(`${SENDER}-hint`)).toHaveText("Eine aktive Warteschlange mit E-Mail-Adresse.");
  });

  test("without one e-mail is not saved, with one it is", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true, mentions: { enabled: true } });
    const page = await openSettings(open);
    await expect(page.locator(SENDER), "nobody is asked for a sender as long as no e-mail goes out").toBeHidden();
    await page.locator(EMAIL).click();
    await expect(page.locator(SENDER)).toBeVisible();
    await expect(page.locator(`${SENDER}-note`)).toHaveText("E-Mail ist an, und der Absender fehlt.");
    await page.locator("#columns-save").click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.locator(SENDER), "the page leads to what is missing").toBeFocused();
    expect(saves(dataverse)).toEqual([]);
    await page.locator(SENDER).selectOption(QUEUE.sales);
    await expect(page.locator(`${SENDER}-note`)).toBeEmpty();
    await page.locator("#columns-save").click();
    await expect(dialog(page).locator("li li")).toHaveText(["Nachricht per E-Mail: aus → an", "Absender der E-Mail: leer → „Vertrieb“"]);
    await expect(dialog(page), "nothing is wrong with it").not.toContainText("Absender Vertrieb:");
    await page.locator("#dialog-confirm").click();
    await settled(page);
    expect(dataverse.stored("account", "description").settings.mentions.email).toMatchObject({ enabled: true, senderQueueId: QUEUE.sales });
  });

  test("taking it away while e-mails are on is named, and not saved", async ({ open, dataverse }) => {
    dataverse.store("account", "description", mails(QUEUE.support));
    const page = await openSettings(open);
    await page.locator(SENDER).selectOption("");
    await expect(page.locator(`${SENDER}-note`)).toHaveText("E-Mail ist an, und der Absender fehlt.");
    await expect(stateOf(page)).toHaveCount(0);
    await page.locator("#columns-save").click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.locator(SENDER)).toBeFocused();
    await page.locator(EMAIL).click();
    await expect(page.locator(SENDER), "without e-mails there is nothing to choose").toBeHidden();
    await save(page);
    expect(dataverse.stored("account", "description").settings.mentions.email).toMatchObject({ enabled: false, senderQueueId: "" });
  });

  test("more queues than one answer holds", async ({ open, dataverse }) => {
    dataverse.pageSize = 7;
    dataverse.queues = Array.from({ length: 23 }, (_none, index) => queue(id(10, index + 1), `Team ${String(index + 1).padStart(2, "0")}`, `team${index + 1}@example.com`));
    dataverse.mailboxes = dataverse.queues.map((_queue, index) => mailbox(index + 1));
    dataverse.store("account", "description", mails(id(10, 23)));
    const page = await openSettings(open);
    await expect(page.locator(`${SENDER} option`)).toHaveCount(24);
    await expect(chosen(page)).toHaveText("Team 23 · team23@example.com · kann senden");
    expect(asked(dataverse), "four pages, and nothing asked for twice").toHaveLength(4);
  });

  test("there is none", async ({ open, dataverse }) => {
    dataverse.queues = [];
    dataverse.store("account", "description", { enabled: true, mentions: { enabled: true } });
    const page = await openSettings(open);
    await page.locator(EMAIL).click();
    await expect(page.locator(`${SENDER} option`)).toHaveText(["Kein Absender"]);
    await expect(page.locator(`${SENDER}-hint`)).toHaveText("Hier gibt es keine aktive Warteschlange mit E-Mail-Adresse.");
  });

  test("two of the same name are told apart", async ({ open, dataverse }) => {
    dataverse.queues[1].name = "Support";
    dataverse.store("account", "description", mails(QUEUE.support));
    const page = await openSettings(open);
    await page.locator(SENDER).selectOption(QUEUE.sales);
    await page.locator("#columns-save").click();
    await expect(dialog(page).locator("li li")).toHaveText([`Absender der E-Mail: „Support, ${QUEUE.support}“ → „Support, ${QUEUE.sales}“`]);
  });
});

test.describe("what its mailbox says", () => {
  const WARNING = "Solange das so ist, geht wohl keine E-Mail hinaus.";
  for (const [name, change, light, text] of [
    ["approved, server-side and tested", {}, "good", "Kann E-Mails senden. Getestet vor 3 Tagen."],
    ["tested, but nobody knows when", { testmailboxaccesscompletedon: null }, "good", "Kann E-Mails senden."],
    ["never tested", { outgoingemailstatus: 0, testmailboxaccesscompletedon: null }, "warning", "Das Postfach ist eingerichtet, aber noch nicht getestet. Teste und aktiviere es im Power Platform Admin Center."],
    ["a state of the test nobody knows", { outgoingemailstatus: 9 }, "warning", /^Das Postfach ist eingerichtet, aber noch nicht getestet\./],
    ["values kept from this person", { emailrouteraccessapproval: null, outgoingemaildeliverymethod: null, outgoingemailstatus: null }, "warning", "Das Postfach ist für dich nicht lesbar. Ob es senden kann, sieht ein Systemadministrator."],
    ["a value nobody knows is no proof", { outgoingemaildeliverymethod: 7 }, "warning", /^Das Postfach ist für dich nicht lesbar\./],
    ["hidden from this person", { hidden: true }, "warning", /^Das Postfach ist für dich nicht lesbar\./],
    ["without an address to approve", { emailrouteraccessapproval: 0 }, "bad", "Die Adresse des Postfachs ist nicht genehmigt."],
    ["waiting for approval", { emailrouteraccessapproval: 2 }, "bad", "Die Adresse des Postfachs ist nicht genehmigt."],
    ["rejected", { emailrouteraccessapproval: 3 }, "bad", "Die Adresse des Postfachs ist nicht genehmigt."],
    ["sending nothing", { outgoingemaildeliverymethod: 0 }, "bad", "Für ausgehende E-Mails ist am Postfach keine serverseitige Synchronisierung eingestellt."],
    ["sending through Outlook", { outgoingemaildeliverymethod: 1 }, "bad", "Für ausgehende E-Mails ist am Postfach keine serverseitige Synchronisierung eingestellt."],
    ["test failed", { outgoingemailstatus: 2 }, "bad", "Der letzte Test des Postfachs ist gescheitert. Getestet vor 3 Tagen."],
    ["deactivated", { statecode: 1 }, "bad", "Das Postfach ist deaktiviert."],
    ["switched off for sending", { enabledforoutgoingemail: false }, "bad", "Das Postfach ist für ausgehende E-Mails nicht eingeschaltet."],
    ["switched off for sending, the rest kept from this person", { enabledforoutgoingemail: false, emailrouteraccessapproval: null, outgoingemailstatus: null }, "bad", "Das Postfach ist für ausgehende E-Mails nicht eingeschaltet."],
    ["nobody says whether it is switched on for sending", { enabledforoutgoingemail: null }, "good", /^Kann E-Mails senden\./],
    ["Dataverse does not know whether it is switched on for sending", { enabledforoutgoingemail: undefined }, "good", /^Kann E-Mails senden\./],
  ]) {
    test(name, async ({ open, dataverse }) => {
      Object.assign(dataverse.mailboxes[0], change);
      dataverse.store("account", "description", mails(QUEUE.support));
      const page = await openSettings(open);
      await expect(stateOf(page)).toHaveClass(new RegExp(`is-${light}`));
      await expect(stateOf(page)).toHaveText(text);
      await page.locator("#column-account-description-markdown").click();
      await page.locator("#columns-save").click();
      await expect(dialog(page).getByText(WARNING), "only what is proven to be wrong warns").toHaveCount(light === "bad" ? 1 : 0);
      await page.locator("#dialog-confirm").click();
      await settled(page);
      expect(saves(dataverse), "and nothing hinders the save").toHaveLength(1);
    });
  }

  test("a queue without a mailbox", async ({ open, dataverse }) => {
    dataverse.queues[0]._defaultmailbox_value = null;
    dataverse.store("account", "description", mails(QUEUE.support));
    const page = await openSettings(open);
    await expect(stateOf(page)).toHaveClass(/is-bad/);
  });

  test("the queue is gone, deactivated or without an address: it is still shown, and the warning says why", async ({ open, dataverse }) => {
    for (const [table, field, sender] of [["account", "description", QUEUE.nowhere], ["account", "name", id(10, 4)], ["contact", "description", id(10, 3)]]) {
      dataverse.store(table, field, mails(sender));
    }
    const page = await open("columns");
    for (const [column, option, text] of [
      ["account-description", `${QUEUE.nowhere} · gibt es hier nicht`, "Diese Warteschlange gibt es in dieser Umgebung nicht."],
      ["account-name", "Alt · old@example.com · deaktiviert", "Die Warteschlange ist deaktiviert."],
      ["contact-description", "Ohne Adresse · ohne Adresse", "Die Warteschlange hat keine E-Mail-Adresse."],
    ]) {
      await page.locator(`#column-${column}-open`).click();
      await expect(chosen(page)).toHaveText(option);
      await expect(stateOf(page)).toHaveText(text);
      await expect(stateOf(page)).toHaveClass(/is-bad/);
      await page.locator(`#column-${column}-markdown`).click();
    }
    await page.locator("#columns-save").click();
    await expect(dialog(page).locator(".note", { hasText: "Absender" })).toHaveText([
      `Absender ${QUEUE.nowhere}: Diese Warteschlange gibt es in dieser Umgebung nicht. ${WARNING}`,
      `Absender Alt: Die Warteschlange ist deaktiviert. ${WARNING}`,
      `Absender Ohne Adresse: Die Warteschlange hat keine E-Mail-Adresse. ${WARNING}`,
    ]);
  });

  test("the question warns once for all columns with the same sender", async ({ open, dataverse }) => {
    dataverse.mailboxes[0].outgoingemailstatus = 2;
    dataverse.store("account", "description", { ...mails(QUEUE.support), enabled: false });
    dataverse.store("contact", "description", { ...mails(QUEUE.support), enabled: false });
    const page = await open("columns");
    await showColumn(page);
    await page.locator("#column-account-description-switch").click();
    await showColumn(page, "contact-description");
    await page.locator("#column-contact-description-switch").click();
    await page.locator("#columns-save").click();
    await expect(dialog(page).getByText(`Absender Support: Der letzte Test des Postfachs ist gescheitert. Getestet vor 3 Tagen. ${WARNING}`), "once for both").toHaveCount(1);
    await page.locator("#dialog-cancel").click();
    await expect(page.locator("#columns-save"), "the focus is back where it was").toBeFocused();
  });

  test("where no e-mail goes out, nothing is read and nothing warns", async ({ open, dataverse }) => {
    dataverse.mailboxes[0].outgoingemailstatus = 2;
    dataverse.store("account", "description", { enabled: true, mentions: { enabled: false, email: { enabled: true, senderQueueId: QUEUE.support } } });
    const page = await open("columns");
    await page.locator("#column-account-description-markdown").click();
    await page.locator("#columns-save").click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).not.toContainText("Absender");
    expect(asked(dataverse)).toEqual([]);
  });

  test("put right in the admin center: checking again shows it", async ({ open, dataverse }) => {
    dataverse.mailboxes[0].emailrouteraccessapproval = 2;
    dataverse.store("account", "description", mails(QUEUE.support));
    const page = await openSettings(open);
    for (const button of ["#sender-again", "#columns-again"]) {
      await expect(stateOf(page)).toHaveClass(/is-bad/);
      dataverse.mailboxes[0].emailrouteraccessapproval = 1;
      await page.locator(button).click();
      await expect(stateOf(page)).toHaveClass(/is-good/);
      await expect(page.locator(button)).toBeFocused();
      dataverse.mailboxes[0].emailrouteraccessapproval = 2;
      await page.locator("#sender-again").click();
    }
  });

  test("somebody else stored another one that is not in the list: it is looked up", async ({ open, dataverse }) => {
    dataverse.store("account", "description", mails(QUEUE.support));
    const page = await openSettings(open);
    dataverse.store("account", "description", mails(id(10, 4)));
    await page.locator("#column-account-description-markdown").click();
    await save(page);
    await expect(notice(page)).toContainText("Absender der E-Mail: „Support“ → ");
    await expect(stateOf(page)).toHaveText("Die Warteschlange ist deaktiviert.");
  });
});

test.describe("what cannot be read is no fault", () => {
  test("no right to read queues: an id can be typed, and nothing is red", async ({ open, dataverse }) => {
    dataverse.denied.push("queues");
    dataverse.store("account", "description", { enabled: true, mentions: { enabled: true } });
    const page = await openSettings(open);
    await page.locator(EMAIL).click();
    await expect(page.locator(`${SENDER}-hint`)).toContainText("Id einer Warteschlange dieser Umgebung.");
    await page.locator(SENDER).fill("keine");
    await expect(page.locator(`${SENDER}-note`)).toContainText("Das ist keine Id.");
    // As the address bar has it.
    await page.locator(SENDER).fill(` {${QUEUE.support.toUpperCase()}} `);
    await expect(page.locator(`${SENDER}-note`)).toBeEmpty();
    await expect(stateOf(page)).toHaveClass(/is-unknown/);
    await expect(stateOf(page)).toHaveText("Nicht prüfbar. Dir fehlt das Recht dafür.");
    await page.locator("#columns-save").click();
    await expect(dialog(page)).toContainText(`Absender der E-Mail: leer → „${QUEUE.support}“`);
    await expect(dialog(page)).not.toContainText("Solange das so ist");
    await page.locator("#dialog-confirm").click();
    await settled(page);
    expect(dataverse.stored("account", "description").settings.mentions.email).toMatchObject({ enabled: true, senderQueueId: QUEUE.support });
  });

  test("no right to read mailboxes: the queues are there, and their state is open", async ({ open, dataverse }) => {
    dataverse.denied.push("mailboxes");
    dataverse.store("account", "description", mails(QUEUE.support));
    dataverse.store("contact", "description", mails(id(10, 4)));
    const page = await openSettings(open);
    await expect(page.locator(`${SENDER} option`)).toHaveText(["Kein Absender", "Support · support@example.com · nicht prüfbar", "Vertrieb · sales@example.com · nicht prüfbar"]);
    await expect(stateOf(page)).toHaveClass(/is-warning/);
    await page.locator("#column-contact-description-open").click();
    await expect(stateOf(page), "a single one is found without its mailbox too").toHaveText("Die Warteschlange ist deaktiviert.");
  });

  test("Dataverse does not answer: checking again helps, and a stored sender stays", async ({ open, dataverse }) => {
    dataverse.store("account", "description", mails(QUEUE.support));
    dataverse.next(/^GET queues/, "refuse", 9);
    const page = await openSettings(open);
    await expect(stateOf(page)).toHaveText("Nicht prüfbar. Dataverse hat nicht geantwortet.");
    await expect(page.locator(SENDER)).toHaveValue(QUEUE.support);
    dataverse.recover();
    await page.locator("#sender-again").click();
    await expect(chosen(page)).toHaveText("Support · support@example.com · kann senden");
  });

  test("only the one that is stored cannot be read", async ({ open, dataverse }) => {
    dataverse.store("account", "description", mails(id(10, 4)));
    dataverse.next(/^GET queues\(/, { status: 403, code: "0x80040220" }, 9);
    const page = await openSettings(open);
    await expect(stateOf(page)).toHaveClass(/is-unknown/);
    await expect(chosen(page)).toHaveText(id(10, 4));
  });
});

test.describe("addresses stay on the page", () => {
  test("neither in the file, nor in the console, nor in what a save reports", async ({ open, dataverse, page: tab }, testInfo) => {
    const spoken = [];
    tab.on("console", (message) => spoken.push(message.text()));
    dataverse.store("account", "description", mails(QUEUE.support));
    const page = await openSettings(open);
    await page.locator(SENDER).selectOption(QUEUE.sales);
    dataverse.queues.push(queue(id(10, 5), "Empfang", "desk@example.com"));
    dataverse.store("account", "description", mails(id(10, 5)));
    await save(page);
    await expect(notice(page)).toContainText("Absender der E-Mail: „Support“ → ");
    await expect(notice(page)).not.toContainText("@");
    await save(page);
    await expect(notice(page)).not.toContainText("@");
    const arriving = page.waitForEvent("download");
    await page.locator("#settings-download").click();
    const path = testInfo.outputPath("settings.json");
    await (await arriving).saveAs(path);
    const text = readFileSync(path, "utf8");
    expect(text).toContain(QUEUE.sales);
    expect(text).not.toMatch(/@|Vertrieb|Support/);
    expect(spoken.join("\n")).not.toContain("@example.com");
  });
});

test.describe("taking over a file", () => {
  const FILE_SENDER = "#import-account-description-sender";
  const file = (columns) => JSON.stringify({ format: "ayonto-mention-settings", formatVersion: 1, solutionVersion: "2.1.0.0", columns });
  const row = (page, column = "account-description") => page.locator(`#import-${column}-row`);
  const box = (page, column = "account-description") => page.locator(`#import-${column}`);
  const PICK = "Wähle den Absender, der hier gilt.";

  async function choose(page, ...columns) {
    const content = file(columns.map(([table, field, settings]) => ({ table, field, settings })));
    await page.locator("#settings-file").setInputFiles({ name: "settings.json", mimeType: "application/json", buffer: Buffer.from(content) });
    await settled(page);
  }

  async function takeOver(page) {
    await page.locator("#import-save").click();
    await page.locator("#dialog-confirm").click();
    await settled(page);
  }

  test("each column gets the sender of this environment, and none is taken over before", async ({ open, dataverse }) => {
    const templates = [{ id: TEMPLATE.minutes, name: "Protokoll", markdown: "# Protokoll" }];
    const stranger = mails(QUEUE.nowhere, { templates });
    dataverse.store("contact", "description", mails(QUEUE.support));
    const page = await open("columns");
    await choose(page, ["account", "description", stranger], ["contact", "description", stranger], ["account", "name", { enabled: true }]);
    for (const column of ["account-description", "contact-description"]) {
      await expect(row(page, column)).toContainText(PICK);
      await expect(row(page, column), "the one of the file is no answer").not.toContainText(QUEUE.nowhere);
      await expect(box(page, column)).toBeDisabled();
      await expect(box(page, column)).not.toBeChecked();
    }
    await expect(box(page, "account-name"), "one without e-mails does not wait").toBeChecked();
    await expect(row(page, "account-name")).not.toContainText("Absender");
    await expect(page.locator(`${FILE_SENDER} option`), "without one is no choice while e-mails go out").toHaveText(["Bitte wählen", "Support · support@example.com · kann senden", "Vertrieb · sales@example.com · kann senden"]);

    await page.locator(FILE_SENDER).focus();
    await page.locator(FILE_SENDER).selectOption(QUEUE.sales);
    await expect(page.locator(FILE_SENDER), "drawn anew, and still in the hands of the person").toBeFocused();
    await expect(box(page)).toBeChecked();
    await expect(row(page)).toContainText("Absender der E-Mail: leer → „Vertrieb“");
    await expect(row(page)).not.toContainText(PICK);
    await expect(row(page, "contact-description")).toContainText("Wird geändert");
    await page.locator("#import-contact-description-sender").selectOption(QUEUE.support);
    await expect(row(page, "contact-description"), "the same as here is no change").not.toContainText("Absender der E-Mail:");
    await takeOver(page);
    expect(dataverse.stored("account", "description").settings).toEqual(dataverse.complete(mails(QUEUE.sales, { templates })));
    expect(dataverse.stored("contact", "description").settings).toEqual(dataverse.complete(mails(QUEUE.support, { templates })));
  });

  test("a sender that exists here is taken as it is", async ({ open, dataverse }) => {
    const page = await open("columns");
    await choose(page, ["account", "description", mails(QUEUE.sales)]);
    await expect(page.locator(FILE_SENDER)).toHaveValue(QUEUE.sales);
    await expect(row(page)).not.toContainText(PICK);
    await expect(box(page)).toBeChecked();
  });

  test("a file without one has to get one, and the same goes for a column that has none either", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { ...mails(QUEUE.support), markdown: { enabled: false } });
    const page = await open("columns");
    await choose(page, ["account", "description", mails()], ["contact", "description", mails()]);
    for (const column of ["account-description", "contact-description"]) {
      await expect(row(page, column)).toContainText(PICK);
      await expect(box(page, column)).toBeDisabled();
    }
    await page.locator(FILE_SENDER).selectOption(QUEUE.support);
    await takeOver(page);
    expect(dataverse.stored("account", "description").settings).toEqual(dataverse.complete(mails(QUEUE.support)));
    expect(dataverse.stored("contact", "description"), "nobody chose one there").toBeNull();
  });

  test("where no e-mail goes out, none is a choice too", async ({ open, dataverse }) => {
    dataverse.store("account", "description", mails(QUEUE.support));
    const page = await open("columns");
    await choose(page, ["account", "description", { enabled: true, mentions: { graceSeconds: 9 } }]);
    await expect(box(page)).toBeDisabled();
    await expect(page.locator(`${FILE_SENDER} option`).nth(1)).toHaveText("Kein Absender");
    await page.locator(FILE_SENDER).selectOption("");
    await expect(row(page)).toContainText("Absender der E-Mail: „Support“ → leer");
    await expect(box(page)).toBeChecked();
    await takeOver(page);
    expect(dataverse.stored("account", "description").settings.mentions.email.senderQueueId).toBe("");
  });

  test("only the sender is another one: that is said, and the one of this environment leaves nothing to do", async ({ open, dataverse }) => {
    dataverse.store("account", "description", mails(QUEUE.support));
    const page = await open("columns");
    await choose(page, ["account", "description", mails(QUEUE.nowhere)]);
    await expect(row(page)).toContainText("Bis auf den Absender schon gleich");
    await page.locator(FILE_SENDER).selectOption(QUEUE.support);
    await expect(row(page)).toContainText("Schon gleich");
    await expect(box(page)).toBeDisabled();
    await expect(page.locator("#import-save")).toBeDisabled();
  });

  test("a file that changes nothing here has nothing to ask, and nothing is read", async ({ open, dataverse }) => {
    dataverse.store("account", "description", mails());
    dataverse.store("contact", "description", mails(QUEUE.support));
    const page = await open("overview"); // In „Felder“ the settings of the first column would have read them.
    await choose(page, ["account", "description", mails()], ["contact", "description", mails(QUEUE.support)]);
    for (const column of ["account-description", "contact-description"]) {
      await expect(row(page, column)).toContainText("Schon gleich");
      await expect(row(page, column)).not.toContainText("Absender");
    }
    expect(asked(dataverse)).toEqual([]);
  });

  test("the question warns about the one that was chosen, not about the one in the file", async ({ open, dataverse }) => {
    dataverse.mailboxes[1].outgoingemaildeliverymethod = 0;
    const page = await open("columns");
    await choose(page, ["account", "description", mails(QUEUE.nowhere)]);
    await page.locator(FILE_SENDER).selectOption(QUEUE.sales);
    await expect(row(page)).toContainText("keine serverseitige Synchronisierung");
    await page.locator("#import-save").click();
    await expect(dialog(page)).toContainText("Absender Vertrieb: Für ausgehende E-Mails ist am Postfach keine serverseitige Synchronisierung eingestellt.");
    await expect(dialog(page)).not.toContainText(QUEUE.nowhere);
    await expect(page.locator("#dialog-confirm")).toBeEnabled();
  });

  test("queues that cannot be read: the id of the file stands there, can be replaced, and is not taken over by itself", async ({ open, dataverse }) => {
    dataverse.denied.push("queues");
    const page = await open("columns");
    await choose(page, ["account", "description", mails(QUEUE.nowhere)], ["contact", "description", mails()]);
    await expect(page.locator(FILE_SENDER)).toHaveValue(QUEUE.nowhere);
    await expect(row(page)).toContainText("Sieh nach, ob diese hier stimmt");
    await expect(box(page)).not.toBeChecked();
    await expect(box(page), "whoever looked it up can take it").toBeEnabled();
    await page.locator(FILE_SENDER).fill("Service");
    await expect(row(page)).toContainText("Das ist keine Id.");
    await expect(box(page)).toBeDisabled();
    await page.locator(FILE_SENDER).fill("");
    await page.locator(FILE_SENDER).pressSequentially(QUEUE.sales);
    await expect(box(page)).toBeChecked();
    await expect(row(page, "contact-description")).toContainText("E-Mail ist an, und der Absender fehlt.");
    await expect(box(page, "contact-description")).toBeDisabled();
    await takeOver(page);
    expect(dataverse.stored("account", "description").settings.mentions.email.senderQueueId).toBe(QUEUE.sales);
  });

  test("the queues cannot be read any more after the file was: the field is empty, not filled with a sign of the page", async ({ open, dataverse }) => {
    const page = await open("columns");
    await choose(page, ["account", "description", mails(QUEUE.nowhere)]);
    dataverse.denied.push("queues");
    await page.locator("#tab-overview").click();
    await checkAgain(page);
    await page.locator("#tab-columns").click();
    await expect(row(page)).toContainText("Sieh nach, ob diese hier stimmt");
    await expect(page.locator(FILE_SENDER)).toHaveValue("");
    await expect(box(page)).not.toBeChecked();
    await page.locator(FILE_SENDER).fill(QUEUE.sales);
    await expect(box(page)).toBeChecked();
  });

  for (const [name, first] of [["what was chosen for the first file", QUEUE.sales], ["the first file, where nothing was chosen", null]]) test(`a second file has nothing to do with ${name}`, async ({ open, dataverse }) => {
    const page = await open("columns");
    await choose(page, ["account", "description", mails(QUEUE.nowhere)]);
    await expect(page.locator(`${FILE_SENDER} option`)).toHaveCount(3);
    if (first) {
      await page.locator(FILE_SENDER).selectOption(first);
    }
    await page.locator("#import-cancel").click();
    await choose(page, ["account", "description", mails(QUEUE.nowhere, { markdown: { enabled: false } })]);
    await expect(box(page)).toBeDisabled();
    await page.locator(FILE_SENDER).selectOption(QUEUE.support);
    await expect(box(page)).toBeChecked();
    await takeOver(page);
    expect(dataverse.stored("account", "description").settings).toMatchObject({ markdown: { enabled: false }, mentions: { email: { senderQueueId: QUEUE.support } } });
  });

  test("the overview is checked in between: the choice is still there", async ({ open, dataverse }) => {
    const page = await open("columns");
    await choose(page, ["account", "description", mails(QUEUE.nowhere)]);
    await page.locator("#tab-overview").click();
    await checkAgain(page);
    await page.locator("#tab-columns").click();
    await expect(page.locator(`${FILE_SENDER} option`)).toHaveCount(3);
    await page.locator(FILE_SENDER).selectOption(QUEUE.support);
    await expect(row(page)).toContainText("Kann E-Mails senden.");
    await takeOver(page);
    expect(dataverse.stored("account", "description")).toMatchObject({ settings: { mentions: { email: { senderQueueId: QUEUE.support } } } });
  });
});
