/** The switch for images: under „Felder“, off at first, only with formatting, and everybody who may see one is named. */
import { TEAM } from "../mock/example.mjs";
import { checkAgain, dialog, expect, expectChanges, expectSaved, notice, pickTable, settled, showColumn, test } from "./fixture.mjs";

const images = (page) => page.locator("#setting-images-enabled");
const card = (page) => page.locator("#settings");
const pick = async (page) => {
  await pickTable(page, "Firma");
  await showColumn(page, "account-description");
};
const confirm = async (page) => {
  await page.locator("#dialog-confirm").click();
  await settled(page);
};
const switchedOn = (dataverse, more = {}) => dataverse.store("account", "description", { enabled: true, mentions: { enabled: true }, ...more });

test("images stand under formatting, are off, and say who can open them", async ({ open, dataverse }) => {
  switchedOn(dataverse);
  const page = await open("fields");
  await pick(page);
  await expect(page.getByRole("switch", { name: "Bilder einfügen" })).not.toBeChecked();
  await expect(card(page)).toContainText("PNG, JPG und GIF bis 10 MB. Wer in dieser Umgebung die Tabelle „Rich-Text-Anhang“ lesen darf, kann jedes Bild öffnen.");
  const order = await card(page).locator("[id^=column-account-description-][role=switch], #setting-images-enabled").evaluateAll((nodes) => nodes.map(({ id }) => id));
  expect(order.slice(-3)).toEqual(["column-account-description-markdown", "setting-images-enabled", "column-account-description-mentions"]);
  await expect(card(page), "no field for what the plug-in does not use").not.toContainText("Bildquellen");
});

test("switching them on: the question says who can open an image, and only that switch is saved", async ({ open, dataverse }) => {
  switchedOn(dataverse);
  const page = await open("fields");
  await pick(page);
  await images(page).click();
  await expectChanges(page, 1);
  await page.locator("#columns-save").click();
  await expect(dialog(page)).toContainText("Bilder einfügen: aus → an");
  await expect(dialog(page)).toContainText("Wer die Tabelle „Rich-Text-Anhang“ lesen darf, kann jedes eingefügte Bild öffnen, auch ohne Zugriff auf den Datensatz.");
  await confirm(page);
  await expectSaved(page);
  expect(dataverse.stored("account", "description").settings.images).toMatchObject({ enabled: true });
});

test("without formatting the switch is locked and says why; a wish for images goes with the formatting", async ({ open, dataverse }) => {
  switchedOn(dataverse);
  const page = await open("fields");
  await pick(page);
  await images(page).click();
  await page.getByRole("switch", { name: "Text formatieren" }).click();
  await expect(images(page)).toBeDisabled();
  await expect(images(page)).not.toBeChecked();
  await expect(card(page)).toContainText("Geht nur zusammen mit „Text formatieren“.");
  await expectChanges(page, 1);
  await page.getByRole("switch", { name: "Text formatieren" }).click();
  await expect(images(page)).toBeEnabled();
  await expect(card(page)).not.toContainText("Geht nur zusammen mit");
});

test("the table is called as the environment calls it", async ({ open, dataverse }) => {
  switchedOn(dataverse);
  dataverse.richTextFiles = "Anhänge im Editor";
  const page = await open("fields");
  await pick(page);
  await expect(card(page)).toContainText("die Tabelle „Anhänge im Editor“ lesen darf");
});

test("an environment without the table: the page says that no image can be added", async ({ open, dataverse }) => {
  switchedOn(dataverse);
  dataverse.richTextFiles = null;
  const page = await open("fields");
  await pick(page);
  await expect(card(page)).toContainText("In dieser Umgebung fehlt die Tabelle „Rich-Text-Anhang“. Bilder lassen sich dann nicht einfügen.");
});

test("nobody knows whether the table is there: the page claims nothing about it", async ({ open, dataverse }) => {
  switchedOn(dataverse);
  dataverse.next(/EntityDefinitions\(LogicalName='msdyn_richtextfile'\)/, { status: 500, body: { error: { code: "0x80040216", message: "An unexpected error occurred." } } });
  const page = await open("fields");
  await pick(page);
  await expect(card(page)).toContainText("Tabelle „Rich-Text-Anhang“ lesen darf");
  await expect(card(page)).not.toContainText("fehlt die Tabelle");
});

test("images stored from before come back with the field: the question on „Start“ names them", async ({ open, dataverse }) => {
  dataverse.forms = [];
  for (const role of dataverse.roles) Object.assign(role, { teams: [], users: [] });
  dataverse.store("account", "description", { enabled: false, mentions: { enabled: true }, images: { enabled: true } });
  const page = await open("start");
  await expect(page.locator("#panel-overview"), "no switch for them on „Start“").not.toContainText("Bilder");
  await page.locator("#start-table").selectOption("account");
  await page.locator("#start-field").selectOption("description");
  await settled(page);
  await page.locator("#start-on").click();
  await expect(dialog(page)).toContainText("Eingeschaltet werden: Text formatieren, Bilder einfügen, Personen mit @ erwähnen.");
  await expect(dialog(page)).toContainText("kann jedes eingefügte Bild öffnen");
});

test("the finished card names images, and only where the field can take them", async ({ open, dataverse }) => {
  dataverse.roles[0].teams.push(TEAM.a);
  switchedOn(dataverse, { images: { enabled: true } });
  dataverse.formatted();
  const page = await open("start");
  await expect(page.locator("#finished-account-description dd").first()).toHaveText("Formatieren, Bilder einfügen und erwähnen");
  switchedOn(dataverse, { images: { enabled: true }, markdown: { enabled: false } });
  await checkAgain(page);
  await expect(page.locator("#finished-account-description dd").first()).toHaveText("Erwähnen");
});

test("help says where images are kept, what stays, and what a photo carries", async ({ open }) => {
  const page = await open("help");
  await page.locator("#help-search").fill("Bild");
  await page.locator("#help-images summary").click();
  await expect(page.locator("#help-images")).toContainText("Tabelle „Rich-Text-Anhang“ (msdyn_richtextfile)");
  await expect(page.locator("#help-images")).toContainText("bleibt gespeichert, auch wenn du es wieder aus dem Text nimmst");
  await expect(page.locator("#help-images")).toContainText("Aufnahmeort");
  await page.locator("#help-search").fill("");
  await page.locator("#help-uninstall summary").click();
  await expect(page.locator("#uninstall-solution-step")).toContainText("Eingefügte Bilder bleiben in der Tabelle „Rich-Text-Anhang“.");
  await expect(notice(page)).toHaveCount(0);
});
