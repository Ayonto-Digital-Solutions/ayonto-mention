/** The help: what the page can say without a guide beside it. */
import { contract } from "../mock/contract.mjs";
import { form, FORM, formXml, id } from "../mock/example.mjs";
import { expect, settled, test } from "./fixture.mjs";

test("five steps, the order for the next environment, and every error code", async ({ open }) => {
  const page = await open("help");
  const lists = page.locator("#panel-help ol");
  await expect(lists.nth(0).locator("li")).toHaveCount(5);
  await expect(lists.nth(1).locator("li").nth(0)).toHaveText("Importiere zuerst die verwaltete Lösung AyontoMention.");
  await expect(lists.nth(2).locator("li strong"), "what is taken back comes before the solution goes: after that nobody can").toHaveText([
    "Erwähnungen in allen Spalten ausschalten",
    "Offene Zustellungen abwarten",
    "Vergebene Lesezugriffe zurücknehmen",
    "E-Mails abschließen",
    "Control von allen Formularen nehmen",
    "Eigenes auf der Tabelle ayonto_text entfernen",
    "Lösung löschen",
  ]);
  await expect(page.locator("#panel-help")).toContainText(`bis zu gut ${contract.limits.find(({ name }) => name === "emailConfirmationHours").value + 1} Stunden`);
  await expect(lists.nth(1).locator("li").nth(1)).toHaveText("Importiere danach die Lösung, deren Formular das Control trägt.");
  const codes = [...contract.errors.guard, ...contract.errors.rejection].map(({ code }) => code);
  await expect(page.locator("#panel-help tbody tr")).toHaveCount(new Set(codes).size);
});

test("before uninstalling: the forms of the whole environment that carry the control", async ({ open, dataverse }) => {
  dataverse.forms.push(form(id(5, 9), "Kontakt", formXml(), { objecttypecode: "contact" }), form(id(5, 10), "Ohne Control", "<form></form>"));
  const page = await open("help");
  await page.getByRole("button", { name: "Betroffene Formulare suchen" }).click();
  await expect(page.locator("#uninstall-forms li")).toHaveText(["Firma account", "Kontakt contact"]);
  dataverse.forms = [];
  await page.getByRole("button", { name: "Betroffene Formulare suchen" }).click();
  await expect(page.locator("#panel-help")).toContainText("Das Control wurde auf keinem Formular gefunden.");
});

test("where Dataverse does not search in forms, the known tables are asked, and the page says so", async ({ open, dataverse }) => {
  dataverse.store("account", "description", { enabled: false });
  dataverse.forms.push(form(FORM.sales, "Kontakt", formXml(), { objecttypecode: "contact" }));
  const page = await open("help");
  await settled(page);
  dataverse.next(/^GET systemforms$/, { status: 400, message: "contains is not supported here" });
  await page.getByRole("button", { name: "Betroffene Formulare suchen" }).click();
  await expect(page.locator("#uninstall-forms li")).toHaveText(["Firma account"]);
  await expect(page.locator("#panel-help")).toContainText("Durchsucht wurden nur Tabellen, deren Einstellungen hier zu sehen sind.");
});
