/** The settings of a column: what they do, what they take, and that nothing else is touched. */
import { contract } from "../mock/contract.mjs";
import { id, TEMPLATE, USER } from "../mock/example.mjs";
import { dialog, expect, expectChanges, expectSaved, notice, pickTable, saves, settled, showColumn, test } from "./fixture.mjs";

const DESCRIPTION = "Beschreibung (Firma)";
const SENDER = "mentions.email.senderQueueId";
const NOTIFIES = "Ab dann bekommen echte Personen eine Nachricht, sobald jemand sie erwähnt.";
const NOBODY = "So erfährt niemand von einer Erwähnung.";
const FORMATTING = "Formatierung auszuschalten löscht zunächst nichts";

/** The settings the page offers and that have a limit, as the contract names them. */
const LIMITED = contract.settings.filter(({ path, max }) => max !== null && path.startsWith("mentions.") && !path.startsWith("mentions.teams.") && path !== "mentions.retentionDays");

const part = (page, name, column = "account-description") => page.locator(`#column-${column}-${name}`);
const field = (page, path) => page.locator(`#setting-${path.replaceAll(".", "-")}`);
const noteOf = (page, path) => page.locator(`#setting-${path.replaceAll(".", "-")}-note`);

async function openSettings(open, column = "account-description") {
  const page = await open("columns");
  await part(page, "open", column).click();
  await expect(page.locator("#settings-title")).toBeFocused();
  return page;
}

/** Shows everything, the settings that are folded away too. */
async function unfold(page) {
  for (const name of ["settings-texts", "settings-more"]) {
    await page.locator(`#${name}:not([open]) > summary`).click();
  }
}

/** Puts them away again. */
async function foldUp(page) {
  for (const name of ["settings-texts", "settings-more"]) {
    await page.locator(`#${name}[open] > summary`).click();
  }
}

async function save(page, { tick = false } = {}) {
  await page.locator("#columns-save").click();
  if (tick) {
    await page.locator("#dialog-check").check();
  }
  await page.locator("#dialog-confirm").click();
  await settled(page);
}

/** The settings with one other value in them. */
function set(settings, path, value) {
  const changed = structuredClone(settings);
  const names = path.split(".");
  const last = names.pop();
  names.reduce((object, name) => (object[name] ??= {}), changed)[last] = value;
  return changed;
}

/** What nobody has by accident, in every corner the page must leave alone. */
const OWN = {
  enabled: true,
  markdown: { enabled: true },
  mentions: {
    enabled: true,
    graceSeconds: 12,
    inApp: { title: "{{actor}} wartet auf dich" },
    email: { enabled: true, senderQueueId: id(10, 1) },
    teams: { enabled: true, title: "Teams-Titel", body: "Teams-Text", linkText: "Teams-Link" },
    retentionDays: 400,
  },
  images: { allowedHosts: ["example.com"], maxPerField: 7 },
  templates: [{ id: TEMPLATE.minutes, name: "Protokoll", markdown: "# Protokoll" }],
};

test.describe("what a column does", () => {
  for (const [markdown, mentions, state] of [
    [true, false, []],
    [true, true, []],
    [false, true, []],
    [false, false, ["einfaches Textfeld"]],
  ]) {
    test(`formatting ${markdown ? "on" : "off"}, mentions ${mentions ? "on" : "off"}`, async ({ open, dataverse }) => {
      dataverse.store("account", "description", { enabled: true, markdown: { enabled: !markdown }, mentions: { enabled: !mentions } });
      const before = dataverse.stored("account", "description").settings;
      const page = await open("columns");
      await part(page, "markdown").click();
      await part(page, "mentions").click();
      await expect(page.locator("#column-account-description")).toContainText("2 Änderungen");
      await expectChanges(page, 2);
      await page.locator("#columns-save").click();
      const switched = (name, on) => `${name}: ${on ? "aus → an" : "an → aus"}`;
      await expect(dialog(page).locator("li li")).toHaveText([switched("Text formatieren", markdown), switched("Personen mit @ erwähnen", mentions)]);
      await expect(dialog(page)).toContainText(`Ändern: ${DESCRIPTION}`);
      await page.locator("#dialog-confirm").click();
      await expect(notice(page)).toContainText(`Geändert: ${DESCRIPTION}`);
      expect(dataverse.stored("account", "description").settings).toEqual(set(set(before, "markdown.enabled", markdown), "mentions.enabled", mentions));
      await expect(page.locator("#column-account-description .badge"), "only what is unusual is said").toHaveText(state);
      await expect(part(page, "markdown")).toBeChecked({ checked: markdown });
      await expect(part(page, "mentions")).toBeChecked({ checked: mentions });
    });
  }

  test("the main switch locks both and still shows what is stored, and nothing is lost on the way", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { ...OWN, markdown: { enabled: false } });
    const before = dataverse.stored("account", "description").settings;
    const page = await openSettings(open);
    await part(page, "switch").click();
    for (const [name, on] of [["markdown", false], ["mentions", true]]) {
      await expect(part(page, name)).toBeDisabled();
      await expect(part(page, name)).toBeChecked({ checked: on });
    }
    await expect(page.locator("#settings-state")).toHaveText("Das Feld ist aus. Schalte es ein, um die Einstellungen zu ändern. Gespeichert bleiben sie auch so.");
    await expect(field(page, "mentions.inApp.title")).toHaveJSProperty("readOnly", true);
    await expect(field(page, "mentions.inApp.title")).toHaveValue(before.mentions.inApp.title);
    await expect(field(page, "mentions.share.enabled")).toBeDisabled();
    await expect(page.locator("#insert-actor")).toBeDisabled();
    await save(page);
    expect(dataverse.stored("account", "description").settings).toEqual({ ...before, enabled: false });
    await part(page, "switch").click();
    await expect(part(page, "mentions")).toBeEnabled();
    await save(page);
    expect(dataverse.stored("account", "description")).toEqual({ version: 3, settings: before });
  });

  test("a new column starts with formatting and without mentions, and gets everything in one save", async ({ open, dataverse }) => {
    const page = await open("columns");
    await pickTable(page);
    await showColumn(page);
    await expect(part(page, "markdown")).toBeChecked();
    await expect(part(page, "markdown")).toBeDisabled();
    await expect(part(page, "mentions")).not.toBeChecked();
    await part(page, "switch").click();
    await part(page, "mentions").click();
    await part(page, "markdown").click();
    await unfold(page);
    await field(page, "mentions.inApp.expiryDays").fill("30");
    await expect(page.locator("#column-account-description .badge")).toHaveText(["wird eingeschaltet", "3 Änderungen"]);
    await page.locator("#columns-save").click();
    await expect(dialog(page)).toContainText(`Einschalten: ${DESCRIPTION}`);
    await expect(dialog(page), "there is no text yet that could lose anything").not.toContainText(FORMATTING);
    await page.locator("#dialog-confirm").click();
    await expect(notice(page)).toContainText(`Eingeschaltet: ${DESCRIPTION}`);
    expect(saves(dataverse)).toHaveLength(1);
    expect(dataverse.stored("account", "description")).toEqual({
      version: 1,
      settings: dataverse.complete({ enabled: true, markdown: { enabled: false }, mentions: { enabled: true, inApp: { expiryDays: 30 } } }),
    });
  });

  test("a column that is not suitable shows no switches it does not have, and one that is on can only be switched off", async ({ open, dataverse }) => {
    dataverse.store("account", "example_rich", OWN);
    const page = await open("columns");
    await pickTable(page);
    await expect(page.locator("#column-account-example_secured")).toBeVisible();
    await expect(part(page, "open", "account-example_secured")).toHaveCount(0);
    await showColumn(page, "account-example_rich");
    await expect(part(page, "switch", "account-example_rich")).toBeEnabled();
    await expect(part(page, "mentions", "account-example_rich")).toBeDisabled();
    await expect(field(page, "mentions.inApp.title")).toHaveJSProperty("readOnly", true);
  });
});

test.describe("what the question before a save says", () => {
  /** Presses a switch of a column, reads the question and says no. */
  async function questionAfter(page, name, column = "account-description") {
    await showColumn(page, column);
    await part(page, name, column).click();
    await page.locator("#columns-save").click();
    const text = await dialog(page).innerText();
    await page.locator("#dialog-cancel").click();
    await page.locator("#columns-discard").click();
    return text;
  }

  test("that real people are notified: whenever a save is what starts it, and only then", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true });
    dataverse.store("account", "name", { enabled: false, mentions: { enabled: true } });
    dataverse.store("contact", "description", { enabled: true, mentions: { enabled: true } });
    const page = await open("columns");
    expect(await questionAfter(page, "mentions")).toContain(NOTIFIES);
    expect(await questionAfter(page, "switch", "account-name"), "mentions were on already, and the column was not").toContain(NOTIFIES);
    expect(await questionAfter(page, "markdown", "contact-description")).not.toContain(NOTIFIES);
    expect(await questionAfter(page, "mentions", "contact-description")).not.toContain(NOTIFIES);
    expect(saves(dataverse)).toEqual([]);
  });

  test("what happens to formatted texts, and only when formatting goes", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true });
    dataverse.store("contact", "description", { enabled: true, markdown: { enabled: false } });
    const page = await open("columns");
    const text = await questionAfter(page, "markdown");
    expect(text).toContain(FORMATTING);
    const days = contract.limits.find(({ name }) => name === "staleVersionDays").value;
    expect(text).toContain(`sonst frühestens nach ${days} Tagen`);
    expect(await questionAfter(page, "markdown", "contact-description")).not.toContain(FORMATTING);
    expect(await questionAfter(page, "switch"), "a column that is off keeps its texts too").not.toContain(FORMATTING);
  });

  test("mentions on and both channels off: nobody is notified, and the page says so everywhere", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true });
    const page = await openSettings(open);
    await part(page, "mentions").click();
    await expect(page.locator("#settings-nobody")).toBeEmpty();
    await field(page, "mentions.inApp.enabled").click();
    await expect(page.locator("#settings-nobody")).toHaveText(`Beides ist aus. ${NOBODY}`);
    await page.locator("#columns-save").click();
    await expect(dialog(page)).toContainText(NOBODY);
    await expect(dialog(page)).not.toContainText(NOTIFIES);
    await page.locator("#dialog-confirm").click();
    await settled(page);
    await expect(page.locator("#column-account-description")).toContainText("niemand wird benachrichtigt");
    await field(page, "mentions.inApp.enabled").click();
    await page.locator("#columns-save").click();
    await expect(dialog(page), "the channel is what starts it now").toContainText(NOTIFIES);
  });

  test("taking over a file says the same", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true });
    const page = await open("columns");
    const settings = { enabled: true, markdown: { enabled: false }, mentions: { enabled: true, share: { enabled: true }, inApp: { title: "{{Actor}}" } } };
    const file = { format: "ayonto-mention-settings", formatVersion: 1, solutionVersion: "2.1.0.0", columns: [{ table: "account", field: "description", settings }] };
    await page.locator("#settings-file").setInputFiles({ name: "settings.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
    await settled(page);
    await page.locator("#import-save").click();
    for (const text of [NOTIFIES, FORMATTING, "bekommt Lesezugriff auf den Datensatz", "Kein Platzhalter und bleibt so in der Nachricht stehen: {{Actor}}"]) {
      await expect(dialog(page)).toContainText(text);
    }
    await expect(page.locator("#dialog-confirm"), "read access takes the tick here too").toBeDisabled();
    await page.locator("#dialog-check").check();
    await page.locator("#dialog-confirm").click();
    await expect(notice(page)).toContainText(`Eingeschaltet: ${DESCRIPTION}`);
    expect(dataverse.stored("account", "description").settings).toEqual(dataverse.complete(settings));
  });
});

test.describe("what a field takes", () => {
  test("every limit just below, on it and just above, judged as the plug-in does", async ({ open, dataverse }) => {
    dataverse.denied.push("queues"); // An id is typed only where there is nothing to choose from.
    dataverse.store("account", "description", OWN);
    const stored = dataverse.stored("account", "description").settings;
    const page = await openSettings(open);
    await unfold(page);
    for (const { path, type, min, max } of LIMITED) {
      // Ids have a shape of their own; their length alone proves nothing.
      const edges = path === SENDER ? [id(10, 9), `${id(10, 9)}0`, id(10, 9).slice(1)] : type === "integer" ? [min - 1, min, min + 1, max - 1, max, max + 1] : [max - 1, max, max + 1].map((length) => "x".repeat(length));
      const seen = [];
      for (const value of edges) {
        await field(page, path).fill(String(value));
        const fine = dataverse.valid(set(stored, path, value));
        await expect(field(page, path), `${path}, ${String(value).length > 40 ? `${value.length} characters` : value}`).toHaveAttribute("aria-invalid", String(!fine));
        await expect(noteOf(page, path)).toHaveText(fine ? (path === "mentions.appId" ? /^Das sieht nicht wie die Id einer App aus\./ : "") : /./);
        seen.push(fine);
      }
      expect(seen, `${path} has values on both sides of its limits`).toEqual(expect.arrayContaining([true, false]));
    }
  });

  test("the outermost values are saved as they are", async ({ open, dataverse }) => {
    dataverse.denied.push("queues");
    dataverse.store("account", "description", OWN);
    let expected = dataverse.stored("account", "description").settings;
    const page = await openSettings(open);
    await unfold(page);
    for (const { path, type, max } of LIMITED) {
      const value = path === SENDER || path === "mentions.appId" ? id(10, 9) : type === "integer" ? max : "x".repeat(max);
      await field(page, path).fill(String(value));
      expected = set(expected, path, value);
    }
    await save(page);
    await expect(notice(page)).toContainText(`Geändert: ${DESCRIPTION}`);
    expect(dataverse.stored("account", "description")).toEqual({ version: 2, settings: expected });
  });

  test("what is no whole number is none", async ({ open, dataverse }) => {
    dataverse.store("account", "description", OWN);
    const page = await openSettings(open);
    await unfold(page);
    for (const text of ["", "7,5", "1e1", "-3", "zwei", "99999999999999999999"]) {
      await field(page, "mentions.inApp.expiryDays").fill(text);
      await expect(noteOf(page, "mentions.inApp.expiryDays"), text).toHaveText("Trage eine ganze Zahl von 1 bis 90 ein.");
      await expect(field(page, "mentions.inApp.expiryDays"), "and stays as it was typed").toHaveValue(text);
    }
    await field(page, "mentions.inApp.expiryDays").fill("14");
    await expectSaved(page);
  });

  test("a wrong value is not saved: the page leads to it, even if it is folded away", async ({ open, dataverse }) => {
    dataverse.store("account", "description", OWN);
    dataverse.store("contact", "description", OWN);
    const page = await openSettings(open);
    await unfold(page);
    await field(page, "mentions.cooldownMinutes").fill("10081");
    await field(page, "mentions.email.body").fill("x".repeat(4001));
    await part(page, "open", "contact-description").click();
    await part(page, "markdown", "contact-description").click();
    await foldUp(page);
    await page.locator("#columns-save").click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(notice(page).locator("li")).toHaveText([
      `${DESCRIPTION}, Text der E-Mail: Zu lang: 4001 Zeichen, erlaubt sind höchstens 4000.`,
      `${DESCRIPTION}, Pause bis zur nächsten Nachricht (Minuten): Trage eine ganze Zahl von 0 bis 10080 ein.`,
    ]);
    await expect(field(page, "mentions.email.body")).toBeFocused();
    await field(page, "mentions.email.body").fill("kurz");
    await page.locator("#columns-save").click();
    await expect(field(page, "mentions.cooldownMinutes")).toBeFocused();
    expect(saves(dataverse)).toEqual([]);
  });

  test("a wrong value and then the column switched off: the value can still be put right", async ({ open, dataverse }) => {
    dataverse.store("account", "description", OWN);
    const page = await openSettings(open);
    await unfold(page);
    await field(page, "mentions.cooldownMinutes").fill("abc");
    await part(page, "switch").click();
    await expect(field(page, "mentions.graceSeconds"), "what is right is locked").not.toBeEditable();
    await page.locator("#columns-save").click();
    await expect(notice(page)).toContainText("Pause bis zur nächsten Nachricht (Minuten)");
    await expect(field(page, "mentions.cooldownMinutes")).toBeFocused();
    await expect(field(page, "mentions.cooldownMinutes")).toBeEditable();
    await field(page, "mentions.cooldownMinutes").fill("90");
    await save(page);
    expect(dataverse.stored("account", "description").settings).toMatchObject({ enabled: false, mentions: { cooldownMinutes: 90 } });
  });

  test("the row is hidden by the search: its settings stay, with what was typed", async ({ open, dataverse }) => {
    dataverse.store("account", "description", OWN);
    const page = await openSettings(open);
    await unfold(page);
    await field(page, "mentions.inApp.title").fill("Mein Titel");
    await page.locator("#fields-more-head").click();
    await page.locator("#columns-search").fill("gibt es nicht");
    await expect(page.locator("#fields-empty")).toBeVisible();
    await expect(page.locator("#columns-search")).toBeFocused();
    await expect(field(page, "mentions.inApp.title")).toHaveValue("Mein Titel");
    await expectChanges(page, 1);
  });

  test("an empty text means the default text: it stands there in grey, and that is what is saved", async ({ open, dataverse }) => {
    dataverse.store("account", "description", OWN);
    const page = await openSettings(open);
    await unfold(page);
    for (const [button, language] of [["DE", "de"], ["EN", "en"]]) {
      await page.getByRole("button", { name: button, exact: true }).click();
      for (const text of contract.mentionDelivery.defaultTexts.filter(({ path }) => !path.startsWith("mentions.teams."))) {
        await expect(field(page, text.path)).toHaveAttribute("placeholder", text[language]);
      }
    }
    await page.getByRole("button", { name: "DE", exact: true }).click();
    await expect(field(page, "mentions.inApp.title")).toHaveValue("{{actor}} wartet auf dich");
    await field(page, "mentions.inApp.title").fill("");
    await page.locator("#columns-save").click();
    await expect(dialog(page).locator("li li")).toHaveText(["Überschrift der Nachricht: „{{actor}} wartet auf dich“ → Standardtext"]);
    await page.locator("#dialog-confirm").click();
    await settled(page);
    expect(dataverse.stored("account", "description").settings.mentions.inApp.title).toBe("");
  });

  test("the hint names how long a message can be, as the delivery cuts it", async ({ open, dataverse }) => {
    dataverse.store("account", "description", OWN);
    const page = await openSettings(open);
    for (const [path, name] of Object.entries(contract.mentionDelivery.cut).filter(([path]) => !path.startsWith("teams."))) {
      const { value } = contract.limits.find((limit) => limit.name === name);
      await expect(page.locator(`#setting-mentions-${path.replaceAll(".", "-")}-hint`)).toContainText(`kürzt die Zustellung auf ${value}.`);
    }
    await expect(page.locator("#setting-mentions-email-body-hint")).not.toContainText("kürzt");
  });
});

test.describe("placeholders", () => {
  test("a click puts one where the cursor is, in the text that was used last", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true, mentions: { enabled: true, email: { enabled: true, senderQueueId: id(10, 1) } } });
    const page = await openSettings(open);
    await unfold(page);
    await expect(page.locator("#settings-placeholders")).toContainText("Einfügen in „Überschrift der Nachricht“:");
    await field(page, "mentions.email.subject").fill("Neu: !");
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator("#settings-placeholders")).toContainText("Einfügen in „Betreff der E-Mail“:");
    await page.locator("#insert-record").click();
    await expect(field(page, "mentions.email.subject")).toBeFocused();
    await expect(field(page, "mentions.email.subject")).toHaveValue("Neu: {{record}}!");
    await page.locator("#insert-table").focus();
    await page.keyboard.press("Enter");
    await expect(field(page, "mentions.email.subject")).toHaveValue("Neu: {{record}}{{table}}!");
    await save(page);
    expect(dataverse.stored("account", "description").settings.mentions.email.subject).toBe("Neu: {{record}}{{table}}!");
  });

  test("what only looks like one is named before the save, with what becomes of it, and hinders nothing", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true, mentions: { enabled: true, email: { body: "{{alt}}" } } });
    const page = await openSettings(open);
    await unfold(page);
    await field(page, "mentions.inApp.body").fill("{{actor}} {{Actor}} {{ record }} {{field}} {x} {{Actor}}");
    const text = "Kein Platzhalter und bleibt so in der Nachricht stehen: {{Actor}}, {{ record }}";
    await expect(noteOf(page, "mentions.inApp.body")).toHaveText(text);
    await expect(field(page, "mentions.inApp.body")).toHaveAttribute("aria-invalid", "false");
    await page.locator("#columns-save").click();
    await expect(dialog(page), "one that was there before is not part of this change").toContainText(text);
    await expect(dialog(page)).not.toContainText("{{alt}}");
    await page.locator("#dialog-confirm").click();
    await settled(page);
    expect(dataverse.stored("account", "description").settings.mentions.inApp.body).toBe("{{actor}} {{Actor}} {{ record }} {{field}} {x} {{Actor}}");
  });
});

test.describe("read access", () => {
  test("switching it on takes a tick, every time anew", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true, mentions: { enabled: true } });
    const page = await openSettings(open);
    await field(page, "mentions.share.enabled").click();
    await page.locator("#columns-save").click();
    await expect(dialog(page)).toContainText("Dataverse gibt den Zugriff auf einen Datensatz der Tabelle Firma an seine untergeordneten Datensätze");
    await expect(dialog(page).locator("label.check")).toHaveText("Ich habe das geprüft.");
    await expect(page.locator("#dialog-confirm")).toBeDisabled();
    await page.locator("#dialog-check").check();
    await expect(page.locator("#dialog-confirm")).toBeEnabled();
    await page.locator("#dialog-cancel").click();
    await page.locator("#columns-save").click();
    await expect(page.locator("#dialog-check"), "empty again after a no").not.toBeChecked();
    await expect(page.locator("#dialog-confirm")).toBeDisabled();
    expect(saves(dataverse)).toEqual([]);
    await page.locator("#dialog-cancel").click();
    await save(page, { tick: true });
    expect(dataverse.stored("account", "description").settings.mentions.share.enabled).toBe(true);

    await field(page, "mentions.share.enabled").click();
    await page.locator("#columns-save").click();
    await expect(page.locator("#dialog-check"), "taking it away needs none").toHaveCount(0);
    await page.locator("#dialog-confirm").click();
    await settled(page);
    await field(page, "mentions.share.enabled").click();
    await page.locator("#columns-save").click();
    await expect(page.locator("#dialog-check")).not.toBeChecked();
  });

  test("stored already, and the column or its mentions are what starts it", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: false, mentions: { enabled: true, share: { enabled: true } } });
    dataverse.store("contact", "description", { enabled: true, mentions: { share: { enabled: true } } });
    const page = await open("columns");
    for (const [column, name] of [["account-description", "switch"], ["contact-description", "mentions"]]) {
      await showColumn(page, column);
      await part(page, name, column).click();
      await page.locator("#columns-save").click();
      await expect(page.locator("#dialog-confirm"), column).toBeDisabled();
      await page.locator("#dialog-cancel").click();
      await page.locator("#columns-discard").click();
    }
  });
});

test.describe("nothing else is touched", () => {
  test("unknown settings, Teams, the retention, images and templates survive every save", async ({ open, dataverse }) => {
    dataverse.newerSettings = [{ path: "mentions.digest.hour", type: "integer", default: 7, min: 0, max: 23 }];
    dataverse.store("account", "description", set(OWN, "mentions.digest.hour", 19));
    let expected = dataverse.stored("account", "description").settings;
    const page = await openSettings(open);
    await unfold(page);
    const changes = [
      ["markdown.enabled", false, () => part(page, "markdown").click()],
      ["mentions.inApp.body", "Zeile 1\nZeile 2", () => field(page, "mentions.inApp.body").fill("Zeile 1\nZeile 2")],
      ["mentions.inApp.enabled", false, () => field(page, "mentions.inApp.enabled").click()],
      ["mentions.graceSeconds", 0, () => field(page, "mentions.graceSeconds").fill("0")],
      ["mentions.email.enabled", false, () => field(page, "mentions.email.enabled").click()],
      ["mentions.appId", id(11, 1), () => field(page, "mentions.appId").fill(id(11, 1))],
      ["mentions.enabled", false, () => part(page, "mentions").click()],
      ["enabled", false, () => part(page, "switch").click()],
    ];
    for (const [index, [path, value, change]] of changes.entries()) {
      await change();
      await save(page);
      expected = set(expected, path, value);
      expect(dataverse.stored("account", "description"), path).toEqual({ version: index + 2, settings: expected });
    }
  });

  test("neither Teams nor the retention is offered", async ({ open, dataverse }) => {
    dataverse.store("account", "description", OWN);
    const page = await openSettings(open);
    await unfold(page);
    await expect(page.locator("#settings")).not.toContainText(/Teams|Aufbewahrung/);
    await expect(page.locator("#settings [data-path*=teams], #settings [data-path*=retention]")).toHaveCount(0);
  });

  test("somebody else saved in between: nothing is overwritten, what was typed stays, and the next save has both", async ({ open, dataverse }) => {
    dataverse.store("account", "description", OWN);
    const page = await openSettings(open);
    await unfold(page);
    await field(page, "mentions.inApp.title").fill("Mein Titel");
    await field(page, "mentions.email.subject").fill("Mein Betreff");
    dataverse.store("account", "description", { ...OWN, mentions: { ...OWN.mentions, graceSeconds: 33, email: { ...OWN.mentions.email, subject: "Mein Betreff" } } });
    await save(page);
    await expect(notice(page).locator("li")).toHaveText([
      `Nicht gespeichert: ${DESCRIPTION}. Jemand anderes hat die Einstellungen inzwischen geändert:`,
      "Wartezeit vor der Nachricht (Sekunden): 12 → 33",
      "Betreff der E-Mail: Standardtext → „Mein Betreff“",
    ]);
    expect(saves(dataverse)).toEqual([]);
    await expect(field(page, "mentions.inApp.title")).toHaveValue("Mein Titel");
    await expect(field(page, "mentions.graceSeconds")).toHaveValue("33");
    await expectChanges(page, 1); // What the other one did too is no wish any more.
    await save(page);
    expect(dataverse.stored("account", "description")).toMatchObject({ version: 3, settings: { mentions: { graceSeconds: 33, inApp: { title: "Mein Titel" }, email: { subject: "Mein Betreff" } } } });
  });

  test("nobody knows what became of a save: the wishes stay, and saving again finds them fulfilled", async ({ open, dataverse, offences }) => {
    dataverse.store("account", "description", OWN);
    const page = await openSettings(open);
    await unfold(page);
    await field(page, "mentions.inApp.title").fill("Mein Titel");
    dataverse.next(/^DELETE ayonto_texts/, () => {
      dataverse.next(/^POST ayonto_texts$/, "lose");
      dataverse.next(/^(GET|POST|DELETE) ayonto_texts/, "refuse", 20);
    });
    offences.leftovers = 1;
    await save(page);
    await expect(notice(page)).toContainText(`Unklar: ${DESCRIPTION}.`);
    await expect(field(page, "mentions.inApp.title")).toHaveValue("Mein Titel");
    dataverse.recover();
    await field(page, "mentions.graceSeconds").fill("20");
    await save(page);
    await expect(notice(page), "the own save is not taken for somebody else's").toContainText(`Geändert: ${DESCRIPTION}`);
    expect(dataverse.stored("account", "description")).toMatchObject({ version: 3, settings: { mentions: { graceSeconds: 20, inApp: { title: "Mein Titel" } } } });
  });

  test("nobody knows what became of a save, and somebody else switched read access on since: the page asks anew, with the tick", async ({ open, dataverse }) => {
    const settings = { enabled: true, mentions: { enabled: false, share: { enabled: false } } };
    dataverse.store("account", "description", settings);
    const page = await openSettings(open);
    await part(page, "mentions").click();
    dataverse.next(/^DELETE ayonto_texts/, () => dataverse.next(/ayonto_texts/, "refuse", 100));
    await save(page);
    await expect(notice(page)).toContainText(`Unklar: ${DESCRIPTION}.`);
    dataverse.recover();
    dataverse.store("account", "description", { ...settings, mentions: { ...settings.mentions, share: { enabled: true } } });
    const before = saves(dataverse).length;
    await page.locator("#columns-save").click();
    // What is there is read before anybody is asked: the question knows of it at once.
    await expect(page.getByRole("dialog")).toContainText(`${DESCRIPTION}: Seit dem letzten Lesen ist auch das anders:`);
    await expect(page.getByRole("dialog")).toContainText("Datensatz lesen lassen: aus → an");
    await expect(page.locator("#dialog-confirm"), "nothing goes without the tick").toBeDisabled();
    await page.locator("#dialog-cancel").click();
    expect(saves(dataverse), "nothing was sent that nobody was asked about").toHaveLength(before);
    await expectChanges(page, 1);
    await save(page, { tick: true });
    expect(dataverse.stored("account", "description").settings.mentions).toMatchObject({ enabled: true, share: { enabled: true } });
  });
});

test.describe("using it", () => {
  test("with the keyboard alone: open, unfold, type, save, and the focus is always somewhere useful", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true, mentions: { enabled: true } });
    const page = await open("columns");
    const tabTo = async (target) => {
      for (let step = 0; step < 25 && !(await target.evaluate((element) => element === document.activeElement)); step += 1) {
        await page.keyboard.press("Tab");
      }
      await expect(target).toBeFocused();
    };
    await part(page, "open").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#settings-title")).toBeFocused();
    await expect(part(page, "open")).toHaveAttribute("aria-pressed", "true");
    await tabTo(page.locator("#settings-texts-head"));
    await page.keyboard.press("Enter");
    await tabTo(field(page, "mentions.inApp.title"));
    await page.keyboard.type("Neu für dich");
    await tabTo(page.locator("#columns-save"));
    await page.keyboard.press("Enter");
    await expect(page.locator("#dialog-cancel")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("#columns-save")).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await settled(page);
    expect(dataverse.stored("account", "description").settings.mentions.inApp.title).toBe("Neu für dich");
    await expect(page.locator("#notice-columns"), "the button is gone now, so the result is next").toBeFocused();
    await expectSaved(page);
  });

  test("a question that was just closed does not take the next one along", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true, mentions: { enabled: true } });
    const page = await openSettings(open);
    await unfold(page);
    await field(page, "mentions.inApp.title").fill("Neu");
    // The browser says „closed“ later than it closes. Here everything happens before that: what is
    // only waited for in between comes first.
    const early = await page.evaluate(async () => {
      let closed = 0;
      document.getElementById("dialog").addEventListener("close", () => (closed += 1));
      const press = async (id) => {
        document.getElementById(id).click();
        for (let turn = 0; turn < 50; turn += 1) {
          await null;
        }
      };
      await press("columns-save");
      await press("dialog-cancel");
      await press("columns-save");
      return closed;
    });
    expect(early).toBe(0);
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
    await expect(dialog(page)).toBeVisible();
    await page.locator("#dialog-confirm").click();
    await settled(page);
    expect(dataverse.stored("account", "description").settings.mentions.inApp.title).toBe("Neu");
  });

  test("a field that is typed into is never replaced, whatever else is drawn", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true, mentions: { enabled: true } });
    const page = await openSettings(open);
    await unfold(page);
    const title = field(page, "mentions.inApp.title");
    await title.evaluate((input) => {
      input.dataset.same = "yes";
      input.dataset.lost = "0";
      input.addEventListener("blur", () => (input.dataset.lost = String(Number(input.dataset.lost) + 1)));
    });
    await title.pressSequentially("Ein Titel {{x}}");
    // Not the key „Home“: on a Mac it scrolls a page that is scrolled.
    await title.evaluate((input) => input.setSelectionRange(0, 0));
    await page.keyboard.type("A");
    await expect(title).toHaveValue("AEin Titel {{x}}");
    await expect(title).toHaveAttribute("data-same", "yes");
    await expect(title, "moving it in the page would end the typing of a letter from two keys").toHaveAttribute("data-lost", "0");
  });

  test("an id is taken in small letters, and the cursor stays where the person types", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true, mentions: { enabled: true } });
    const page = await openSettings(open);
    await unfold(page);
    const app = field(page, "mentions.appId");
    await app.fill(id(11, 1).slice(2));
    await app.evaluate((input) => input.setSelectionRange(0, 0));
    await page.keyboard.type("AB");
    await expect(app).toHaveValue(`AB${id(11, 1).slice(2)}`);
    await save(page);
    expect(dataverse.stored("account", "description").settings.mentions.appId).toBe(`ab${id(11, 1).slice(2)}`);
  });

  test("an id that was stored in capitals is one, too, and the page leaves it as it is", async ({ open, dataverse }) => {
    const stored = `AB${id(11, 1).slice(2)}`;
    dataverse.store("account", "description", { enabled: true, mentions: { enabled: true, appId: stored } });
    const page = await openSettings(open);
    await unfold(page);
    const app = field(page, "mentions.appId");
    await expect(app).toHaveValue(stored);
    await expect(noteOf(page, "mentions.appId")).toHaveText("");
    await app.press("End");
    await app.press("1");
    await expectChanges(page, 1);
    await app.press("Backspace");
    await expectSaved(page); // The stored id again is no change.
    await app.evaluate((input) => {
      const value = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
      Object.defineProperty(input, "value", { get: () => value.get.call(input), set: (text) => (input.dataset.written = text) });
    });
    await part(page, "markdown").click();
    await expectChanges(page, 1);
    await expect(app, "and it is not written into the field again").not.toHaveAttribute("data-written");
    await save(page);
    expect(dataverse.stored("account", "description").settings).toMatchObject({ mentions: { appId: stored } });
  });

  test("discarding gives the stored values back, and another table closes the settings", async ({ open, dataverse }) => {
    dataverse.store("account", "description", OWN);
    const page = await openSettings(open);
    await unfold(page);
    await field(page, "mentions.inApp.title").fill("Anders");
    await field(page, "mentions.email.enabled").click();
    await page.locator("#columns-discard").click();
    await expect(field(page, "mentions.inApp.title")).toHaveValue(OWN.mentions.inApp.title);
    await expect(field(page, "mentions.email.enabled")).toBeChecked();
    await pickTable(page, "Kontakt");
    await expect(page.locator("#settings")).toHaveCount(0);
  });

  test("the language changes in the middle of it, and what was typed stays", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true, mentions: { enabled: true } });
    const page = await openSettings(open);
    await unfold(page);
    await field(page, "mentions.inApp.title").fill("{{Actor}}");
    await page.getByRole("button", { name: "EN", exact: true }).click();
    await expect(page.locator("#settings-title")).toHaveText("Beschreibung");
    await expect(field(page, "mentions.inApp.title")).toHaveValue("{{Actor}}");
    await expect(noteOf(page, "mentions.inApp.title")).toHaveText("No placeholder, stays in the message as it is: {{Actor}}");
  });

  test("who may not change anything can look at nothing the plug-in keeps from them", async ({ open, dataverse }) => {
    dataverse.me.privileges = { ...USER };
    dataverse.store("account", "description", OWN);
    const page = await open("columns");
    await pickTable(page);
    await showColumn(page);
    await expect(page.locator("#column-account-description")).toContainText("eingeschaltet");
    await expect(part(page, "switch")).toBeDisabled();
    await expect(field(page, "mentions.inApp.title")).toHaveCount(0);
    await expect(part(page, "mentions")).toHaveCount(0);
  });
});
