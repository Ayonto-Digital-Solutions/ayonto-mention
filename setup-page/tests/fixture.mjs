/**
 * Opens the page the way a browser gets it from Dataverse: as three files from the address of the
 * environment, under a strict Content Security Policy, with the stand-in for the Web API behind it.
 *
 * Every test ends with the same questions: did the page keep to the policy, did it talk to its own
 * environment only, did it use the Web API correctly, and did it take its request rows with it.
 */
import { readFileSync } from "node:fs";
import { test as base, expect } from "@playwright/test";
import { Dataverse } from "../mock/dataverse.mjs";
import { environment, TODAY } from "../mock/example.mjs";

export { expect };
export const HOST = "https://contoso-dev.example.com";
export const PAGE = "/WebResources/ayonto_/mention/setup.html";
export const POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'";

const SOURCE = new URL("../../powerplatform/src/WebResources/ayonto_/mention/", import.meta.url);
const TYPES = { "setup.html": "text/html; charset=utf-8", "setup.css": "text/css", "setup.js": "application/javascript" };

export const test = base.extend({
  /** The environments by address. A test for two of them adds the second one. */
  environments: async ({}, use) => use(new Map([[HOST, new Dataverse(environment())]])),

  /** The environment the page is opened in. */
  dataverse: async ({ environments }, use) => use(environments.get(HOST)),

  /** What must not happen on the page. A test that provokes a leftover row says so in `leftovers`. */
  offences: async ({ context, environments }, use) => {
    const offences = { foreign: [], errors: [], violations: [], leftovers: 0 };
    await context.exposeFunction("reportViolation", (text) => offences.violations.push(text));
    await context.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", ({ violatedDirective, blockedURI }) => window.reportViolation(`${violatedDirective} ${blockedURI}`));
    });
    context.on("weberror", (error) => offences.errors.push(String(error.error().stack)));
    context.on("console", (message) => {
      // Chrome names every refused call here too, and those are part of many tests.
      if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) {
        offences.errors.push(message.text());
      }
    });
    await context.route("**/*", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const dataverse = environments.get(url.origin);
      if (!dataverse) {
        offences.foreign.push(request.url());
        return route.abort();
      }
      const file = Object.keys(TYPES).find((name) => url.pathname === `/WebResources/ayonto_/mention/${name}`);
      if (file) {
        return route.fulfill({ body: readFileSync(new URL(file, SOURCE)), headers: { "content-type": TYPES[file], "content-security-policy": POLICY, "x-content-type-options": "nosniff" } });
      }
      if (!url.pathname.startsWith("/api/data/v9.2/")) {
        return route.fulfill({ status: 404, body: "" });
      }
      const answer = dataverse.handle(request.method(), request.url(), request.headers(), request.postData());
      return answer.lost ? route.abort("connectionreset") : route.fulfill({ status: answer.status, contentType: "application/json; charset=utf-8", body: answer.body === undefined ? "" : JSON.stringify(answer.body) });
    });
    await use(offences);
    expect.soft(offences.violations, "violations of the policy").toEqual([]);
    expect.soft(offences.foreign, "calls to another host").toEqual([]);
    expect.soft(offences.errors, "errors in the page").toEqual([]);
    for (const dataverse of environments.values()) {
      expect.soft(dataverse.mistakes, "calls Dataverse does not understand").toEqual([]);
    }
  },

  /** Opens one area of the page and waits until the overview has finished. */
  open: async ({ page, offences, environments }, use) => {
    await page.clock.setFixedTime(new Date(TODAY));
    await use(async (area = "overview", host = HOST) => {
      await page.goto(`${host}${PAGE}#${area}`);
      await settled(page);
      return page;
    });
    // A test may end while the page still asks for the state after a change. A row it forgot is still there later.
    const left = () => [...environments.values()].reduce((sum, dataverse) => sum + dataverse.requestRows().length, 0);
    await expect.configure({ soft: true }).poll(left, "request rows left behind").toBe(offences.leftovers);
  },
});

/** Until the page waits for no answer any more, neither to a question nor to a change. */
export async function settled(page) {
  await expect(page.locator("#panel-overview [data-light=loading]")).toHaveCount(0);
  await expect(page.locator("#main")).toHaveAttribute("aria-busy", "false");
}

/** Asks for everything once more, at the button below the technical check on „Start“. */
export async function checkAgain(page) {
  if (await page.locator("#checks:not([open])").count()) {
    await page.locator("#checks-head").click();
  }
  await page.locator("#overview-again").click();
  await settled(page);
}

/** Shows the columns of a table in „Felder“, whatever is folded in there. */
export async function pickTable(page, table = "Firma") {
  if (await page.locator("#fields-more:not([open])").count()) {
    await page.locator("#fields-more-head").click();
  }
  await page.locator("#columns-table").fill(table);
}

/** Picks a column out of the list in „Felder“, so that its switches and settings are shown beside it. */
export async function showColumn(page, column = "account-description") {
  await page.locator(`#column-${column}-open`).click();
  await settled(page);
}

/** Nothing waits to be saved. The bar with its buttons is there only as long as something does. */
export const expectSaved = (page) => expect(page.locator("#columns-bar")).toBeHidden();

/** So many settings wait to be saved. */
export const expectChanges = (page, count) => expect(page.locator("#changes")).toHaveText(`Noch nicht gespeichert · ${count === 1 ? "1 Änderung" : `${count} Änderungen`}`);

export const light = (page, name) => page.locator(`#check-${name}`);
export const dialog = (page) => page.getByRole("dialog");
export const notice = (page) => page.locator("section:not([hidden]) > .note").first();

/** Writing calls, the request rows of the page left out. */
export const written = (dataverse) => dataverse.calls.filter(({ method, path }) => method !== "GET" && !path.startsWith("ayonto_texts")).map(({ name }) => name);

/** The `settings.save` requests that were sent. */
export const saves = (dataverse) => dataverse.calls.filter(({ method, body }) => method === "POST" && body?.ayonto_requestkind === 141440010).map(({ body }) => body);
