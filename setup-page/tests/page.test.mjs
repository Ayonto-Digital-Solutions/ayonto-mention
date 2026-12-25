/** The frame: header, areas, language, keyboard, and what opening the page does. */
import { AREAS } from "./areas.mjs";
import { expect, HOST, PAGE, saves, settled, test, written } from "./fixture.mjs";

test("opening the page and every area writes nothing and sends nothing but settings.read", async ({ open, dataverse }) => {
  dataverse.store("account", "description", { enabled: true });
  const page = await open();
  for (const area of AREAS) {
    await page.locator(`#tab-${area}`).click();
    await settled(page);
  }
  expect(written(dataverse)).toEqual([]);
  expect(saves(dataverse)).toEqual([]);
  const kinds = dataverse.calls.filter(({ method, path }) => method === "POST" && path === "ayonto_texts").map(({ body }) => body.ayonto_requestkind);
  expect(new Set(kinds)).toEqual(new Set([141440001]));
});

test("the header names the environment and says what kind it is", async ({ open, page, dataverse }) => {
  const kinds = [
    ["CustomerTest", "sandbox", "Sandbox"],
    [5, "sandbox", "Sandbox"],
    ["Customer", "production", "Produktion"],
    [4, "production", "Produktion"],
    ["Developer", "unknown", "Art der Umgebung unbekannt"],
  ];
  for (const [type, kind, word] of kinds) {
    dataverse.type = type;
    await open();
    await page.reload();
    await settled(page);
    await expect(page.locator("#environment")).toHaveText("Contoso DEV");
    await expect(page.locator("#environment-type")).toHaveText(word);
    await expect(page.locator("#header")).toHaveClass(`header is-${kind}`);
    await expect(page.locator("#host")).toHaveText("contoso-dev.example.com");
  }
});

test("an environment that does not say what it is does not look harmless", async ({ open, dataverse }) => {
  dataverse.next(/RetrieveCurrentOrganization/, { status: 403, message: "no" });
  const page = await open();
  await expect(page.locator("#environment-type")).toHaveText("Art der Umgebung unbekannt");
  await expect(page.locator("#header")).toHaveClass("header is-unknown");
});

test("the areas are tabs a keyboard can reach", async ({ open }) => {
  const page = await open();
  await page.locator("#tab-overview").focus();
  const steps = [
    ["ArrowRight", "columns"],
    ["End", "help"],
    ["ArrowRight", "overview"],
    ["ArrowLeft", "help"],
    ["Home", "overview"],
  ];
  for (const [key, area] of steps) {
    await page.keyboard.press(key);
    await expect(page.locator(`#tab-${area}`)).toBeFocused();
    await expect(page.locator(`#tab-${area}`)).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(`#panel-${area}`)).toBeVisible();
    await expect(page.locator("section:not([hidden])")).toHaveCount(1);
  }
});

test("the address remembers the area", async ({ open }) => {
  const page = await open("access");
  await expect(page.locator("#panel-access")).toBeVisible();
  await page.locator("#tab-help").click();
  expect(page.url()).toBe(`${HOST}${PAGE}#help`);
});

test("the addresses of before 2.2.1 still lead to the same places", async ({ open, page }) => {
  for (const [address, area, now] of [["overview", "overview", "start"], ["columns", "columns", "fields"], ["start", "overview", "start"], ["fields", "columns", "fields"], ["forms", "forms", "forms"], ["nonsense", "overview", "start"]]) {
    await page.goto("about:blank");
    await open(address);
    await expect(page.locator(`#panel-${area}`), address).toBeVisible();
    await page.locator("#tab-help").click();
    await page.locator(`#tab-${area}`).click();
    expect(page.url(), address).toBe(`${HOST}${PAGE}#${now}`);
  }
});

test("the language can be switched everywhere", async ({ open }) => {
  const page = await open();
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("#tab-columns")).toHaveText("Fields");
  await expect(page.locator("#check-steps")).toContainText("6 of 6 active");
  await page.getByRole("button", { name: "DE", exact: true }).click();
  await expect(page.locator("#check-steps")).toContainText("6 von 6 aktiv");
});

test.describe("a browser in another language", () => {
  test.use({ locale: "fr-FR" });
  test("starts in English", async ({ open }) => {
    const page = await open();
    await expect(page.locator("#tab-overview")).toHaveText("Start");
    await expect(page.locator("#start-title")).toHaveText("3 more steps, and your first field is ready.");
  });
});
