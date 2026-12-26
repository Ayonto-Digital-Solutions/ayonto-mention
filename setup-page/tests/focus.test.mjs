/**
 * One rule for the focus after something was read or saved: it goes on only where the area is still
 * open and nobody is working elsewhere by now. What somebody picked or typed stays.
 */
import { form, FORM, formXml, MANAGER, TEAM } from "../mock/example.mjs";
import { checkAgain, expect, settled, test } from "./fixture.mjs";

const stage = (page, name) => page.locator(`#stage-${name}`);
const focused = (page) => page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);

function freshlyImported(dataverse) {
  dataverse.forms = [];
  dataverse.cleanup.lastRunOn = null;
  for (const role of dataverse.roles) {
    Object.assign(role, { teams: [], users: [] });
  }
}

const switchOn = (dataverse) => dataverse.store("account", "description", { enabled: true, mentions: { enabled: true } });

/** More teams than step 3 offers, so that it has a field to search them in. */
function manyTeams(dataverse) {
  for (let index = 10; index < 20; index += 1) {
    dataverse.teams.push({ teamid: `00000003-0000-4000-8000-0000000000${index}`, name: `Team ${index}`, teamtype: 0, isdefault: false, _businessunitid_value: dataverse.units[0].businessunitid, members: 2 });
  }
}

/** Makes every answer of Dataverse slow, so that somebody can go on working meanwhile. */
const slow = (context, milliseconds) =>
  context.route(/\/api\/data\//, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, milliseconds));
    await route.fallback();
  });

test("after a file was taken over from „Start“, somebody searching a team is not thrown out", async ({ open, dataverse, context }) => {
  freshlyImported(dataverse);
  manyTeams(dataverse);
  const page = await open("start");
  const columns = [{ table: "account", field: "description", settings: { enabled: true, mentions: { enabled: true } } }];
  await page.locator("#settings-file").setInputFiles({ name: "settings.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ format: "ayonto-mention-settings", formatVersion: 1, solutionVersion: "2.1.0.0", columns })) });
  await settled(page);
  await page.locator("#import-save").click();
  await slow(context, 500);
  await page.locator("#dialog-confirm").click();
  await page.locator("#start-team-search").click({ timeout: 15000 });
  await page.keyboard.type("Te");
  await settled(page);
  await page.keyboard.type("am 1");
  await expect(page.locator("#start-team-search")).toBeFocused();
  await expect(page.locator("#start-team-search")).toHaveValue("Team 1");
});

test("another field: step 2 is left at once after the save, not when the rest has been read", async ({ open, dataverse, context }) => {
  freshlyImported(dataverse);
  switchOn(dataverse);
  dataverse.roles[0].teams.push(TEAM.a);
  dataverse.forms = [form(FORM.main, "Firma", formXml(), { draft: formXml() })];
  dataverse.formatted();
  const page = await open("start");
  await page.locator("#start-more").click();
  await page.locator("#start-table").selectOption("account");
  await page.locator("#start-field").selectOption("name");
  await settled(page);
  await page.locator("#start-on").click();
  await slow(context, 500);
  await page.locator("#dialog-confirm").click();
  await expect(page.locator("#notice-overview")).toContainText("Gespeichert", { timeout: 15000 });
  // Whatever is picked next must not be taken back by what is still being read.
  await expect(page.locator("#start-table")).toHaveCount(0, { timeout: 200 });
  await settled(page);
});

test("another try at the installation, and somebody went to „Felder“ meanwhile", async ({ open, dataverse, context }) => {
  freshlyImported(dataverse);
  dataverse.next(/^GET sdkmessageprocessingsteps/, { status: 500, message: "x" }, 3);
  const page = await open("start");
  dataverse.recover();
  await slow(context, 300);
  await page.locator("#retry-installation").click();
  await page.locator("#tab-columns").click();
  await settled(page);
  await page.waitForTimeout(800);
  await expect(page.locator("#tab-columns")).toBeFocused();
});

test("another try at step 3, and somebody searches in „Hilfe“ meanwhile", async ({ open, dataverse, context }) => {
  freshlyImported(dataverse);
  switchOn(dataverse);
  dataverse.next(/^GET teams/, { status: 500, message: "x" }, 3);
  const page = await open("start");
  dataverse.recover();
  await slow(context, 300);
  await page.locator("#retry-team").click();
  await page.locator("#tab-help").click();
  await page.locator("#help-search").click();
  await settled(page);
  await page.waitForTimeout(800);
  await expect(page.locator("#help-search")).toBeFocused();
});

test("another try, and nothing else was done meanwhile: the page goes on to the step", async ({ open, dataverse }) => {
  freshlyImported(dataverse);
  switchOn(dataverse);
  dataverse.next(/^GET teams/, { status: 500, message: "x" }, 3);
  const page = await open("start");
  dataverse.recover();
  await page.locator("#retry-team").click();
  await settled(page);
  await expect(page.locator("#stage-team-title")).toBeFocused();
});

test("the installation was put right: „Jetzt prüfen“ leads to the next step", async ({ open, dataverse }) => {
  freshlyImported(dataverse);
  dataverse.steps[0].statecode = 1;
  const page = await open("start");
  dataverse.steps[0].statecode = 0;
  await page.locator("#start-again").focus();
  await page.keyboard.press("Enter");
  await settled(page);
  await expect(page.locator("#stage-field-title")).toBeFocused();
});

test("a field is read on its own again, and somebody is at the switches by then", async ({ open, dataverse, context }) => {
  freshlyImported(dataverse);
  dataverse.me.privileges = { ...MANAGER };
  const page = await open("start");
  await page.locator("#start-table").selectOption("account");
  dataverse.next(/^POST ayonto_texts/, { status: 400, message: "AYONTO_TEXT|LIMIT_REQUESTS|" });
  await page.locator("#start-field").selectOption("description");
  await settled(page);
  await slow(context, 400);
  await page.locator("#retry-column").click();
  await page.locator("#start-markdown").focus();
  await settled(page);
  await page.waitForTimeout(300);
  await expect(page.locator("#start-markdown")).toBeFocused();
});

test("without the list, a field opens and somebody types in the search meanwhile", async ({ open, dataverse, context }) => {
  freshlyImported(dataverse);
  dataverse.me.privileges = { ...MANAGER };
  const page = await open("fields");
  await page.locator("#columns-table").fill("Firma");
  await settled(page);
  await slow(context, 400);
  await page.locator("#column-account-description-open").click();
  await page.locator("#columns-search").click();
  await page.keyboard.type("Besch");
  await settled(page);
  await page.waitForTimeout(300);
  await page.keyboard.type("rei");
  await expect(page.locator("#columns-search")).toBeFocused();
  await expect(page.locator("#columns-search")).toHaveValue("Beschrei");
});

test("„Ändern“ on a card closes a file that was only looked at", async ({ open, dataverse }) => {
  freshlyImported(dataverse);
  switchOn(dataverse);
  dataverse.roles[0].teams.push(TEAM.a);
  dataverse.forms = [form(FORM.main, "Firma", formXml(), { draft: formXml() })];
  dataverse.formatted();
  const page = await open("fields");
  const columns = [{ table: "account", field: "description", settings: { enabled: true, mentions: { enabled: false } } }];
  await page.locator("#settings-file").setInputFiles({ name: "settings.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ format: "ayonto-mention-settings", formatVersion: 1, solutionVersion: "2.1.0.0", columns })) });
  await settled(page);
  await page.locator("#tab-overview").click();
  await page.locator("#finished-account-description-change").click();
  await settled(page);
  await expect(page.locator("#import-title")).toHaveCount(0);
  await expect(page.locator("#settings-title")).toBeFocused();
});

test("„Einschalten …“ on „Start“ closes a file that was only looked at, and shows what stands in the way", async ({ open, dataverse }) => {
  freshlyImported(dataverse);
  dataverse.store("account", "description", { enabled: false, mentions: { enabled: true, email: { enabled: true, senderQueueId: "" } } });
  const page = await open("fields");
  const columns = [{ table: "contact", field: "description", settings: { enabled: true } }];
  await page.locator("#settings-file").setInputFiles({ name: "settings.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ format: "ayonto-mention-settings", formatVersion: 1, solutionVersion: "2.1.0.0", columns })) });
  await settled(page);
  await page.locator("#tab-overview").click();
  await page.locator("#start-table").selectOption("account");
  await page.locator("#start-field").selectOption("description");
  await settled(page);
  await page.locator("#start-on").click();
  await expect(page.locator("#import-title")).toHaveCount(0);
  await expect(page.locator("#setting-mentions-email-senderQueueId")).toBeVisible();
  await expect(stage(page, "field")).toHaveCount(0);
});

test("„Ansehen“ for a field without effect leads to it, not to a file", async ({ open, dataverse }) => {
  freshlyImported(dataverse);
  dataverse.store("account", "description", { enabled: true, markdown: { enabled: false } });
  const page = await open("fields");
  const columns = [{ table: "contact", field: "description", settings: { enabled: true } }];
  await page.locator("#settings-file").setInputFiles({ name: "settings.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ format: "ayonto-mention-settings", formatVersion: 1, solutionVersion: "2.1.0.0", columns })) });
  await settled(page);
  await page.locator("#tab-overview").click();
  await page.locator("#start-idle").click();
  await expect(page.locator("#import-title")).toHaveCount(0);
});

test("„Anleitung“ for another column leaves what was picked in step 2", async ({ open, dataverse }) => {
  freshlyImported(dataverse);
  dataverse.roles[0].teams.push(TEAM.a);
  switchOn(dataverse);
  const onForm = () => (dataverse.forms = [form(FORM.main, "Firma", formXml(), { draft: formXml() })]);
  onForm();
  dataverse.formatted();
  const page = await open("start");
  await page.locator("#start-more").click();
  await page.locator("#start-table").selectOption("account");
  await page.locator("#start-field").selectOption("name");
  await settled(page);
  // The field of before comes off its form meanwhile, and somebody looks up how to put it back.
  dataverse.forms = [];
  await page.locator("#tab-forms").click();
  await page.locator("#forms-again").click();
  await settled(page);
  await page.locator("#guide-account-description").click();
  await expect(page.locator("#stage-form-title")).toBeFocused();
  onForm();
  await checkAgain(page);
  await page.locator("#start-more").click();
  await expect(page.locator("#start-table")).toHaveValue("account");
  await expect(page.locator("#start-field")).toHaveValue("name");
});

const SAVE = 141440010;

test("„Einschalten …“ is gone because somebody else was faster: the focus goes on to „Weiter“", async ({ open, dataverse, page }) => {
  freshlyImported(dataverse);
  let lost = false;
  let offline = false;
  await page.route(
    (url) => url.pathname.endsWith("/ayonto_texts"),
    (route) => {
      // The save never arrives, and nothing that would tell so gets through either.
      if (!lost && route.request().method() === "POST" && route.request().postDataJSON()?.ayonto_requestkind === SAVE) {
        [lost, offline] = [true, true];
      }
      return offline ? route.abort() : route.fallback();
    },
  );
  await open("start");
  await page.locator("#start-table").selectOption("account");
  await page.locator("#start-field").selectOption("description");
  await settled(page);
  await page.locator("#start-on").click();
  await page.locator("#dialog-confirm").click();
  await settled(page);
  offline = false;
  dataverse.store("account", "description", { enabled: true, markdown: { enabled: false }, mentions: { enabled: true } });
  await page.locator("#start-on").focus();
  await page.keyboard.press("Enter");
  await settled(page);
  await expect(stage(page, "field")).toContainText("Dieses Feld ist schon eingeschaltet.");
  await expect(page.locator("#start-next")).toBeFocused();
});
