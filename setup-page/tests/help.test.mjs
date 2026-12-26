/** The help: what the page can say without a guide beside it. */
import { contract } from "../mock/contract.mjs";
import { form, FORM, formXml, id } from "../mock/example.mjs";
import { expect, test } from "./fixture.mjs";

const topic = (page, name) => page.locator(`#help-${name}`);
const shown = (page) => page.locator(".topics > details").evaluateAll((all) => all.map(({ id, open }) => `${id.slice(5)}${open ? " (offen)" : ""}`));

/** Opens a part of the help. Everything is folded away until somebody wants it. */
async function unfold(page, name) {
  await expect(topic(page, name)).not.toHaveAttribute("open");
  await page.locator(`#help-${name}-head`).click();
}

test("everything is there and folded away, uninstalling and the error codes last", async ({ open }) => {
  const page = await open("help");
  expect(await shown(page)).toEqual(["plain", "message", "list", "marks", "images", "text", "next", "uninstall", "codes"]);
  await expect(page.locator("#panel-help"), "the control has no tabs of its own any more").not.toContainText(/Reiter|„(Bearbeiten|Quelle|Lesen)“/);
});

test("the order for the next environment, and every error code", async ({ open }) => {
  const page = await open("help");
  await unfold(page, "next");
  await expect(topic(page, "next").locator("li").nth(0)).toHaveText("Importiere dort zuerst Ayonto Mention als verwaltete Lösung.");
  await expect(topic(page, "next").locator("li").nth(1)).toHaveText("Importiere danach eure Lösung mit den Formularen.");
  await unfold(page, "uninstall");
  await expect(topic(page, "uninstall").locator("ol li strong"), "what is taken back comes before the solution goes: after that nobody can").toHaveText([
    "Erwähnungen in allen Feldern ausschalten",
    "Offene Zustellungen abwarten",
    "Vergebene Lesezugriffe zurücknehmen",
    "E-Mails abschließen",
    "Ayonto Mention von allen Formularen nehmen",
    "Eigenes auf der Tabelle ayonto_text entfernen",
    "Lösung löschen",
  ]);
  await expect(page.locator("#panel-help")).toContainText(`bis zu gut ${contract.limits.find(({ name }) => name === "emailConfirmationHours").value + 1} Stunden`);
  await unfold(page, "codes");
  const codes = [...contract.errors.guard, ...contract.errors.rejection].map(({ code }) => code);
  await expect(page.locator("#panel-help tbody tr")).toHaveCount(new Set(codes).size);
});

test.describe("the search", () => {
  test("finds a word in the titles and in the texts, and keeps the focus", async ({ open }) => {
    const page = await open("help");
    await page.getByLabel("Suchen", { exact: true }).pressSequentially("nachricht");
    await expect(page.locator("#help-search")).toBeFocused();
    await expect(topic(page, "message")).toBeVisible();
    await expect(topic(page, "marks")).toHaveCount(0);
    await page.locator("#help-search").fill("pdf");
    await expect.poll(() => shown(page)).toEqual(["text"]);
    await page.locator("#help-search").fill("");
    await expect(page.locator(".topics > details")).toHaveCount(9);
  });

  test("finds an error code, and shows it at once", async ({ open }) => {
    const page = await open("help");
    for (const typed of ["LIMIT_COOLDOWN", "limit_cooldown"]) {
      await page.locator("#help-search").fill(typed);
      await expect.poll(() => shown(page)).toEqual(["codes (offen)"]);
      await expect(topic(page, "codes").locator("tbody tr")).toHaveCount(1);
      await expect(topic(page, "codes").locator("tbody tr")).toContainText("Diese Person wurde gerade erst benachrichtigt.");
    }
    await page.locator("#help-search").fill("Fehlercodes");
    await expect(topic(page, "codes").locator("tbody tr"), "the name of the list shows all of it").not.toHaveCount(1);
  });

  test("says so when there is nothing", async ({ open }) => {
    const page = await open("help");
    await page.locator("#help-search").fill("wolkenkuckucksheim");
    await expect(page.locator("#help-nothing")).toHaveText("Dazu gibt es hier nichts. Versuche ein anderes Wort.");
    await expect(page.locator(".topics > details")).toHaveCount(0);
  });
});

test("the reasons lead to the place where they are put right", async ({ open }) => {
  const page = await open("help");
  for (const [link, area] of [["#help-plain-1-open", "columns"], ["#help-plain-2-open", "access"], ["#help-plain-3-open", "forms"]]) {
    await page.locator("#tab-help").click();
    if (await topic(page, "plain").evaluate((details) => !details.open)) {
      await page.locator("#help-plain-head").click();
    }
    await page.locator(link).click();
    await expect(page.locator(`#panel-${area}`)).toBeVisible();
    await expect(page.locator(`#tab-${area}`)).toBeFocused();
  }
});

test("before uninstalling: the forms of the whole environment that carry the control", async ({ open, dataverse }) => {
  dataverse.forms.push(form(id(5, 9), "Kontakt", formXml(), { objecttypecode: "contact" }), form(id(5, 10), "Ohne Control", "<form></form>"));
  const page = await open("help");
  await unfold(page, "uninstall");
  await page.getByRole("button", { name: "Betroffene Formulare suchen" }).click();
  await expect(page.locator("#uninstall-forms li")).toHaveText(["Firma account", "Kontakt contact"]);
  dataverse.forms = [];
  await page.getByRole("button", { name: "Betroffene Formulare suchen" }).click();
  await expect(page.locator("#panel-help")).toContainText("Ayonto Mention wurde auf keinem Formular gefunden.");
});

test("where Dataverse does not search in forms, the known tables are asked, and the page says so", async ({ open, dataverse }) => {
  dataverse.store("account", "description", { enabled: false });
  dataverse.forms.push(form(FORM.sales, "Kontakt", formXml(), { objecttypecode: "contact" }));
  const page = await open("help");
  await unfold(page, "uninstall");
  dataverse.next(/^GET systemforms$/, { status: 400, message: "contains is not supported here" });
  await page.getByRole("button", { name: "Betroffene Formulare suchen" }).click();
  await expect(page.locator("#uninstall-forms li")).toHaveText(["Firma account"]);
  await expect(page.locator("#panel-help")).toContainText("Durchsucht wurden nur Tabellen, deren Einstellungen hier zu sehen sind.");
});
