/** One word for each thing, and every sentence understood without the words of the platform. */
import { TEAM } from "../mock/example.mjs";
import { expect, notice, settled, showColumn, test } from "./fixture.mjs";

test.describe("reading again is called the same everywhere", () => {
  for (const [area, button] of [
    ["access", "#access-again"],
    ["columns", "#columns-again"],
    ["forms", "#forms-again"],
  ]) {
    test(`in the area „${area}“`, async ({ open }) => {
      const page = await open(area);
      await expect(page.locator(button)).toHaveText("Jetzt prüfen");
    });
  }

  test("in „Hilfe“ and under the technical checks of „Start“", async ({ open }) => {
    const page = await open("help");
    await page.locator("#help-uninstall-head").click();
    await expect(page.locator("#uninstall-check")).toHaveText("Jetzt prüfen");
    await page.locator("#tab-overview").click();
    await page.locator("#checks-head").click();
    await expect(page.locator("#overview-again")).toHaveText("Jetzt prüfen");
  });

  test("in English", async ({ open }) => {
    const page = await open("columns");
    await page.getByRole("button", { name: "EN", exact: true }).click();
    await expect(page.locator("#columns-again")).toHaveText("Check now");
  });
});

test("the shared mailbox is explained where it first comes up", async ({ open, dataverse }) => {
  dataverse.store("account", "description", { enabled: true, mentions: { enabled: true } });
  const page = await open("columns");
  await showColumn(page);
  await expect(page.locator("#panel-columns")).toContainText("Kommt von einer Warteschlange (gemeinsames Postfach).");
});

test("who may use the fields afterwards is said in those words", async ({ open, dataverse }) => {
  dataverse.store("account", "description", { enabled: true });
  dataverse.roles.forEach((role) => (role.teams = role.teams.filter((which) => which !== TEAM.b)));
  const page = await open("access");
  await page.locator("#access-teams").click();
  await page.getByRole("switch", { name: "Felder benutzen: Team B" }).click();
  await page.locator("#dialog-confirm").click();
  await settled(page);
  await expect(notice(page)).toContainText("Team B darf jetzt die Felder benutzen.");
});

test("the file is asked for by what it is, with where to get it", async ({ open }) => {
  const page = await open("start");
  await expect(page.locator("#start-import")).toHaveText("Einstellungsdatei einlesen …");
  await expect(page.locator("#panel-overview")).toContainText("Die Datei lädst du in der anderen Umgebung unter „Felder“ herunter.");
});

test("in English the team is given access, and the id is called as the control calls it", async ({ open, dataverse }) => {
  dataverse.store("account", "description", { enabled: true });
  const page = await open("start");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.locator("#panel-overview")).toContainText("Give a team access");
  await page.locator("#tab-forms").click();
  await page.locator("#forms-guide-account-description-head").click();
  await expect(page.locator("#forms-guide-account-description")).toContainText("Record id");
});

test("the help speaks of formatting marks, as the field does", async ({ open }) => {
  const page = await open("help");
  await page.locator("#help-marks-head").click();
  await expect(page.locator("#help-marks")).toContainText("klickt in der Leiste auf „Formatzeichen zeigen“");
  await expect(page.locator("#help-marks")).not.toContainText("Markdown");
});
