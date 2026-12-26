/** Read access to the record: what else Dataverse shares along with it, and the tick before it is switched on. */
import { relationship } from "../mock/example.mjs";
import { dialog, expect, saves, settled, showColumn, test } from "./fixture.mjs";

const SHARE = "#setting-mentions-share-enabled";
const CHILDREN = "#settings-children";
const LISTED = "Dataverse gibt den Zugriff auf einen Datensatz der Tabelle Firma an seine untergeordneten Datensätze in diesen Tabellen weiter: example_visit, Kontakt. Von dort kann er weitergehen.";
const NONE = "Dataverse gibt den Zugriff auf einen Datensatz der Tabelle Kontakt an keine andere Tabelle weiter.";
const GENERAL = "Dataverse kann den Zugriff an untergeordnete Datensätze weitergeben, etwa von einer Firma an ihre Aktivitäten. Sieh dir vorher die Beziehungen der Tabelle an.";
const giving = { enabled: true, mentions: { enabled: true, share: { enabled: true } } };
const asked = (dataverse) => dataverse.calls.filter(({ name }) => name.endsWith("/OneToManyRelationships"));
const relationships = (dataverse, table = "account") => dataverse.tables.find(({ LogicalName }) => LogicalName === table);

/** Opens the settings of a column and switches read access on: only then its children are asked for and shown. */
async function openShare(open, column = "account-description") {
  const page = await open("columns");
  await showColumn(page, column);
  await expect(page.locator(CHILDREN)).toBeHidden();
  await page.locator(SHARE).click();
  await expect(page.locator(CHILDREN)).toBeVisible();
  await expect(page.locator(CHILDREN)).not.toHaveText("Wird geprüft …");
  return page;
}

test.beforeEach(({ dataverse }) => {
  dataverse.store("account", "description", { enabled: true, mentions: { enabled: true } });
});

test("the tables that are shared along are named, before and in the question", async ({ open, dataverse }) => {
  const page = await openShare(open);
  await expect(page.locator(CHILDREN)).toHaveText(LISTED);
  await page.locator("#columns-save").click();
  await expect(dialog(page)).toContainText(LISTED);
  await expect(dialog(page)).not.toContainText(GENERAL);
  await expect(page.locator("#dialog-confirm")).toBeDisabled();
  await page.locator("#dialog-check").check();
  await page.locator("#dialog-confirm").click();
  await settled(page);
  expect(dataverse.stored("account", "description").settings.mentions.share.enabled).toBe(true);
});

test("nothing is read before somebody switches it on", async ({ open, dataverse }) => {
  const page = await open("overview");
  await page.locator("#tab-columns").click();
  await settled(page);
  expect(asked(dataverse)).toEqual([]);
  await showColumn(page);
  expect(asked(dataverse)).toEqual([]);
  await page.locator(SHARE).click();
  await expect(page.locator(CHILDREN)).toHaveText(LISTED);
  expect(asked(dataverse)).toHaveLength(1);
});

test("a table that passes nothing on", async ({ open, dataverse }) => {
  dataverse.store("contact", "description", { enabled: true, mentions: { enabled: true } });
  const page = await openShare(open, "contact-description");
  await expect(page.locator(CHILDREN)).toHaveText(NONE);
  await page.locator("#columns-save").click();
  await expect(dialog(page)).toContainText(NONE);
  await expect(page.locator("#dialog-confirm"), "the tick is asked for all the same").toBeDisabled();
});

test("every way of passing on counts, by name and by number, for the records there are and for later ones", async ({ open, dataverse }) => {
  relationships(dataverse).relationships = [
    relationship("example_a", "Active", "NoCascade"),
    relationship("example_b", "UserOwned", "NoCascade"),
    relationship("example_c", "NoCascade", "Active"),
    relationship("example_d", 1, 0),
    relationship("example_e", 0, 3),
    relationship("example_f", 0, 0),
    relationship("example_g", "NoCascade", "NoCascade"),
    relationship("example_a", "Cascade"),
  ];
  const page = await openShare(open);
  await expect(page.locator(CHILDREN)).toContainText("in diesen Tabellen weiter: example_a, example_b, example_c, example_d, example_e. Von dort");
});

test.describe("what cannot be read is never shown as nothing", () => {
  for (const [name, broken] of [
    ["the whole answer lacks it", { ReferencingEntity: "contact" }],
    ["one of the two is missing", { ReferencingEntity: "contact", CascadeConfiguration: { Share: "NoCascade" } }],
    ["a value nobody knows", relationship("contact", "NoCascade", "Sometimes")],
    ["a value nobody knows, beside one that passes on", relationship("contact", "Cascade", "Sometimes")],
  ]) {
    test(name, async ({ open, dataverse }) => {
      relationships(dataverse).relationships.push(broken);
      const page = await openShare(open);
      await expect(page.locator(CHILDREN)).toHaveText(GENERAL);
    });
  }

  test("a refusal, and the question warns in general", async ({ open, dataverse }) => {
    dataverse.next(/OneToManyRelationships$/, { status: 403, code: "0x80040220" }, 9);
    const page = await openShare(open);
    await expect(page.locator(CHILDREN)).toHaveText(GENERAL);
    await page.locator("#columns-save").click();
    await expect(dialog(page)).toContainText(GENERAL);
    await expect(page.locator("#dialog-confirm")).toBeDisabled();
  });
});

test("the tick is asked anew after a no, and switching off needs none", async ({ open, dataverse }) => {
  const page = await openShare(open);
  await page.locator("#columns-save").click();
  await page.locator("#dialog-check").check();
  await page.locator("#dialog-cancel").click();
  expect(saves(dataverse)).toEqual([]);
  await page.locator("#columns-save").click();
  await expect(page.locator("#dialog-check")).not.toBeChecked();
  await expect(page.locator("#dialog-confirm")).toBeDisabled();
  await page.locator("#dialog-check").check();
  await page.locator("#dialog-confirm").click();
  await settled(page);
  await page.locator(SHARE).click();
  await page.locator("#columns-save").click();
  await expect(page.locator("#dialog-check")).toHaveCount(0);
  await expect(dialog(page)).not.toContainText("Von dort");
  await page.locator("#dialog-confirm").click();
  await settled(page);
  expect(dataverse.stored("account", "description").settings.mentions.share.enabled).toBe(false);
});

test("columns of several tables in one question: each table is named, and nobody had to open one", async ({ open, dataverse }) => {
  dataverse.store("account", "description", { ...giving, enabled: false });
  dataverse.store("account", "name", { ...giving, enabled: false });
  dataverse.store("contact", "description", { ...giving, enabled: false });
  const page = await open("columns");
  for (const column of ["account-description", "account-name", "contact-description"]) {
    await showColumn(page, column);
    await page.locator(`#column-${column}-switch`).click();
  }
  await page.locator("#columns-save").click();
  await expect(dialog(page)).toContainText(LISTED);
  expect((await dialog(page).textContent()).split(LISTED), "once for two columns of the same table").toHaveLength(2);
  await expect(dialog(page)).toContainText(NONE);
  await expect(page.locator("#dialog-check")).not.toBeChecked();
});

test("a file that starts read access asks for the same tick, with the tables of this environment", async ({ open, dataverse }) => {
  const page = await open("columns");
  const file = { format: "ayonto-mention-settings", formatVersion: 1, solutionVersion: "2.1.0.0", columns: [{ table: "account", field: "description", settings: giving }] };
  await page.locator("#settings-file").setInputFiles({ name: "settings.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
  await settled(page);
  await page.locator("#import-save").click();
  await expect(dialog(page)).toContainText(LISTED);
  await expect(page.locator("#dialog-confirm")).toBeDisabled();
  await page.locator("#dialog-check").check();
  await page.locator("#dialog-confirm").click();
  await settled(page);
  expect(dataverse.stored("account", "description").settings.mentions.share.enabled).toBe(true);
});

test("changed in the maker portal: checking again shows it", async ({ open, dataverse }) => {
  const page = await openShare(open);
  relationships(dataverse).relationships = [];
  await page.locator("#columns-again").click();
  await settled(page);
  await expect(page.locator(CHILDREN)).toContainText("der Tabelle Firma an keine andere Tabelle weiter");
});
