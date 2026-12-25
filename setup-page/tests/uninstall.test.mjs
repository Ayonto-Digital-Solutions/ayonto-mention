/** Before the solution is uninstalled: four steps in order, each with a question, and every one of them ends. */
import { contract } from "../mock/contract.mjs";
import { environment, TODAY, USER } from "../mock/example.mjs";
import { Dataverse } from "../mock/dataverse.mjs";
import { dialog, expect, notice, saves, settled, test } from "./fixture.mjs";

const limit = (name) => contract.limits.find((entry) => entry.name === name).value;
const STEPS = ["mentions", "deliveries", "shares", "mails"];
const mentioning = { enabled: true, mentions: { enabled: true } };
const step = (page, name) => page.locator(`#uninstall-${name}-step`);
const act = (page, name) => page.locator(`#uninstall-${name}`);
const requests = (dataverse, kind) => dataverse.calls.filter(({ method, body }) => method === "POST" && body?.ayonto_requestkind === contract.requestKinds.find(({ name }) => name === kind).value);

/** Opens the part of the help that is folded away: nobody uninstalls by accident. */
async function openHelp(open) {
  const page = await open("help");
  await expect(page.locator("#uninstall-check")).toBeHidden();
  await page.locator("#help-uninstall-head").click();
  return page;
}

/** Reads the state, as somebody does who comes to uninstall. */
async function look(open) {
  const page = await openHelp(open);
  await page.locator("#uninstall-check").click();
  await settled(page);
  return page;
}

async function lights(page, expected) {
  for (const [index, name] of STEPS.entries()) {
    await expect(step(page, name).locator(".light"), name).toHaveClass(`light is-${expected[index]}`);
  }
}

/** Presses the button of a step and says yes. */
async function begin(page, name) {
  await act(page, name).click();
  await page.locator("#dialog-confirm").click();
}

async function carryOut(page, name) {
  await begin(page, name);
  await settled(page);
}

/** Lets time pass, on the server and in the browser. What the page waits for comes due. */
async function pass(page, dataverse, seconds) {
  dataverse.now = new Date(Date.parse(dataverse.now) + seconds * 1000).toISOString();
  await page.clock.setFixedTime(new Date(dataverse.now));
  await page.clock.fastForward(seconds * 1000);
}

/** Many mentions of the same kind. */
const many = (dataverse, count, more, from = 1) => Array.from({ length: count }, (_none, index) => dataverse.mention(from + index, more));

test.describe("the state", () => {
  test("is read when somebody asks for it, and nothing is written", async ({ open, dataverse }) => {
    dataverse.store("account", "description", mentioning);
    dataverse.mention(1, { email: "sending" });
    const page = await openHelp(open);
    await lights(page, ["neutral", "neutral", "neutral", "neutral"]);
    await expect(page.locator("#panel-help .steps button"), "nothing can be done before").toHaveText(["Betroffene Formulare suchen"]);
    // „Start“ asks for one mention that arrived in a column. Only here they are counted.
    const reads = () => dataverse.calls.filter(({ query }) => query.includes(`ayonto_kind eq ${contract.choices.ayonto_kind.find(({ name }) => name === "mention").value}`) && !query.includes("ayonto_sourcefield eq")).length;
    expect(reads()).toBe(0);
    await page.locator("#uninstall-check").click();
    await settled(page);
    await lights(page, ["warning", "good", "good", "warning"]);
    await expect(page.locator("#uninstall-check")).toBeFocused();
    expect(reads()).toBe(3);
    expect(["settings.save", "cleanup.run", "shares.revoke"].flatMap((kind) => requests(dataverse, kind))).toEqual([]);
  });

  test("counts what is open, by column of the row and not by what looks like it", async ({ open, dataverse }) => {
    many(dataverse, 1, { inApp: "pending" });
    many(dataverse, 1, { email: "pending" }, 2);
    many(dataverse, 1, { teams: "pending" }, 3);
    many(dataverse, 1, { share: "pending" }, 4);
    many(dataverse, 3, { email: "sending" }, 5);
    many(dataverse, 2, { share: "granted" }, 8);
    many(dataverse, 5, { inApp: "failed", email: "skipped", share: "existing" }, 10);
    const page = await look(open);
    await expect(step(page, "mentions")).toContainText("In keinem Feld sind Erwähnungen eingeschaltet.");
    await expect(step(page, "deliveries")).toContainText("Offene Zustellungen: 4.");
    await expect(step(page, "shares")).toContainText("Von Erwähnungen vergeben: 2.");
    await expect(step(page, "mails")).toContainText("E-Mails, die auf ihre Bestätigung warten: 3.");
  });

  test("more than Dataverse counts", async ({ open, dataverse }) => {
    many(dataverse, 5001, { share: "granted" });
    const page = await look(open);
    await expect(step(page, "shares")).toContainText("Von Erwähnungen vergeben: 5000+.");
  });

  test("a column that is switched off mentions nobody, whatever else is stored", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { ...mentioning, enabled: false });
    dataverse.store("contact", "description", { enabled: true });
    const page = await look(open);
    await lights(page, ["good", "good", "good", "good"]);
    await expect(page.locator("#panel-help .steps button"), "nothing is left but the forms").toHaveText(["Betroffene Formulare suchen"]);
  });

  test("a later step is locked while an earlier one is open, and says which", async ({ open, dataverse }) => {
    dataverse.store("account", "description", mentioning);
    dataverse.mention(1, { inApp: "pending" });
    dataverse.mention(2, { share: "granted" });
    dataverse.mention(3, { email: "sending" });
    const page = await look(open);
    await expect(act(page, "mentions")).toBeEnabled();
    for (const name of ["deliveries", "shares", "mails"]) {
      await expect(act(page, name)).toBeDisabled();
      await expect(step(page, name)).toContainText("Erst, wenn „Erwähnungen in allen Feldern ausschalten“ erledigt ist.");
    }
    await carryOut(page, "mentions");
    await expect(act(page, "deliveries")).toBeEnabled();
    await expect(step(page, "shares")).toContainText("Erst, wenn „Offene Zustellungen abwarten“ erledigt ist.");
    await expect(act(page, "shares")).toBeDisabled();
  });

  test("a delivery that finishes while the page is counting is not missing in both counts", async ({ open, dataverse, page: tab }) => {
    const row = dataverse.rows.get(dataverse.mention(1, { share: "pending" }));
    const page = await openHelp(open);
    await tab.route("**/api/data/v9.2/ayonto_texts?*", async (route) => {
      if (route.request().url().includes("ayonto_inappstatus")) {
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      await route.fallback();
    });
    const answer = dataverse.route.bind(dataverse);
    dataverse.route = (call, url) => {
      const given = answer(call, url);
      if (/ayonto_sharestatus eq 141440004/.test(url.searchParams.get("$filter") ?? "")) {
        row.ayonto_sharestatus = 141440004;
      }
      return given;
    };
    await page.locator("#uninstall-check").click();
    await settled(page);
    await lights(page, ["good", "warning", "good", "good"]);
  });

  test("a row somebody planted is not counted: the plug-in would never close it", async ({ open, dataverse }) => {
    dataverse.mention(1, { share: "granted", email: "sending", owner: USER });
    const page = await look(open);
    await lights(page, ["good", "good", "good", "good"]);
  });

  test("the forms are looked for again, once somebody has asked for them", async ({ open, dataverse }) => {
    const page = await look(open);
    const searches = () => dataverse.calls.filter(({ query }) => query.includes("contains(formxml")).length;
    expect(searches()).toBe(0);
    await page.locator("#uninstall-find").click();
    await expect(step(page, "forms").locator(".light")).toHaveClass(/is-warning/);
    dataverse.forms = [];
    await page.locator("#uninstall-check").click();
    await settled(page);
    await expect(step(page, "forms").locator(".light")).toHaveClass(/is-good/);
    expect(searches()).toBe(2);
  });

  test("read anew when somebody comes back from another area", async ({ open, dataverse }) => {
    dataverse.mention(1, { share: "granted" });
    const page = await look(open);
    await lights(page, ["good", "good", "warning", "good"]);
    await page.locator("#tab-columns").click();
    dataverse.store("account", "description", mentioning);
    dataverse.mention(1, { share: "revoked" });
    await page.locator("#tab-help").click();
    await settled(page);
    await lights(page, ["warning", "good", "good", "good"]);
  });
});

test.describe("what cannot be read", () => {
  test("whoever sees only the own rows gets no all-clear", async ({ open, dataverse }) => {
    dataverse.store("account", "description", mentioning);
    dataverse.mention(1, { share: "granted" });
    Object.assign(dataverse.me.privileges, { prvReadayonto_Text: "Basic", prvWriteayonto_Text: undefined });
    const page = await look(open);
    await lights(page, ["unknown", "unknown", "unknown", "unknown"]);
    await expect(step(page, "mentions")).toContainText("Nicht prüfbar. Du siehst nicht alle Einstellungen.");
    // The role for the administration reads its own rows only, so it is no way out.
    await expect(step(page, "shares")).toContainText("Nicht prüfbar. Erwähnungen sieht nur, wer alle Zeilen der Tabelle ayonto_text lesen darf, etwa ein Systemadministrator.");
    for (const name of STEPS) {
      await expect(act(page, name)).toBeDisabled();
    }
  });

  test("whoever may administer but not see the mentions can still take back and clean up, without an all-clear", async ({ open, dataverse }) => {
    many(dataverse, 60, { share: "granted" });
    dataverse.me.privileges.prvReadayonto_Text = "Basic";
    const page = await look(open);
    await lights(page, ["unknown", "unknown", "unknown", "unknown"]);
    await act(page, "shares").click();
    await expect(dialog(page)).toContainText("Ob „Erwähnungen in allen Feldern ausschalten“ erledigt ist, war nicht zu prüfen.");
    await expect(dialog(page)).toContainText("Ob „Offene Zustellungen abwarten“ erledigt ist, war nicht zu prüfen.");
    await page.locator("#dialog-confirm").click();
    await settled(page);
    expect(dataverse.revokeShares()).toEqual({ state: "done", revoked: 0, kept: 0 });
    await expect(notice(page)).toHaveClass(/is-info/);
    await expect(notice(page)).toContainText("Zurückgenommen: 60.");
    await expect(notice(page)).toContainText("Nicht prüfbar.");
    await expect(step(page, "shares").locator(".light")).toHaveClass(/is-unknown/);
  });

  test("a step before that cannot be checked warns and locks nothing", async ({ open, dataverse }) => {
    dataverse.mention(1, { share: "granted" });
    const page = await openHelp(open);
    const route = dataverse.route.bind(dataverse);
    dataverse.route = (call, url) => {
      if (url.search.includes("ayonto_inappstatus")) {
        return { status: 403, body: { error: { code: "0x80040220", message: "" } } };
      }
      return route(call, url);
    };
    await page.locator("#uninstall-check").click();
    await settled(page);
    await lights(page, ["good", "unknown", "warning", "good"]);
    await expect(step(page, "deliveries")).toContainText("Nicht prüfbar. Dir fehlt das Recht dafür.");
    await expect(step(page, "shares")).toContainText("Ob „Offene Zustellungen abwarten“ erledigt ist, war nicht zu prüfen.");
    await act(page, "shares").click();
    await expect(dialog(page), "and in the question again").toContainText("Ob „Offene Zustellungen abwarten“ erledigt ist, war nicht zu prüfen.");
    await page.locator("#dialog-confirm").click();
    await settled(page);
    await expect(step(page, "shares").locator(".light")).toHaveClass(/is-good/);
  });

  test("the list of the settings is not readable, but one column is known to mention", async ({ open, dataverse }) => {
    dataverse.store("account", "description", mentioning);
    const page = await look(open);
    dataverse.next(/^GET organizations$/, "refuse", 9);
    await page.locator("#uninstall-check").click();
    await settled(page);
    await expect(step(page, "mentions").locator(".light"), "known to be on, so it is open").toHaveClass(/is-warning/);
  });

  test("the step that delivers is switched off: that is said where it holds things up", async ({ open, dataverse }) => {
    dataverse.steps.find(({ name }) => name === "delivery").statecode = 1;
    dataverse.mention(1, { email: "sending" });
    const page = await look(open);
    await expect(step(page, "mails")).toContainText("Die Zustellung ist ausgeschaltet.");
    await expect(step(page, "deliveries")).not.toContainText("delivery");
  });
});

test.describe("switching mentions off", () => {
  test("in every column, after a question that names each, and nothing else changes", async ({ open, dataverse }) => {
    const sender = { enabled: true, senderQueueId: "00000010-0000-4000-8000-000000000001" };
    dataverse.store("account", "description", { ...mentioning, mentions: { enabled: true, email: sender, retentionDays: 30, teams: { enabled: true, title: "T" } } });
    dataverse.store("contact", "description", mentioning);
    dataverse.store("account", "name", { enabled: true });
    const page = await look(open);
    await expect(step(page, "mentions").locator("p")).toHaveText(["Eingeschaltet: Beschreibung (Firma)", "Eingeschaltet: Beschreibung (Kontakt)"]);
    await act(page, "mentions").click();
    await expect(dialog(page).locator("li li")).toHaveText(["Personen mit @ erwähnen: an → aus", "Personen mit @ erwähnen: an → aus"]);
    await expect(dialog(page)).toContainText("Umgebung: Contoso DEV, Sandbox");
    await page.locator("#dialog-cancel").click();
    await expect(act(page, "mentions"), "a no changes nothing, and the focus is back").toBeFocused();
    expect(saves(dataverse)).toEqual([]);

    const before = dataverse.stored("account", "description").settings;
    await carryOut(page, "mentions");
    await expect(notice(page)).toHaveClass(/is-good/);
    await expect(notice(page).locator("li")).toHaveText(["Erwähnungen ausgeschaltet: Beschreibung (Firma)", "Erwähnungen ausgeschaltet: Beschreibung (Kontakt)"]);
    await expect(notice(page), "the button is gone, so this is the next thing to read").toBeFocused();
    expect(dataverse.stored("account", "description")).toEqual({ version: 2, settings: { ...before, mentions: { ...before.mentions, enabled: false } } });
    expect(dataverse.stored("contact", "description").settings).toMatchObject({ enabled: true, mentions: { enabled: false } });
    expect(saves(dataverse)).toHaveLength(2);
    await expect(step(page, "mentions").locator(".light")).toHaveClass(/is-good/);
  });

  test("stopped after the first column: the other one is named, and it goes on from there", async ({ open, dataverse }) => {
    dataverse.store("account", "description", mentioning);
    dataverse.store("contact", "description", mentioning);
    const page = await look(open);
    let release;
    await page.route("**/api/data/v9.2/ayonto_texts", async (route) => {
      if (route.request().method() === "POST" && route.request().postDataJSON().ayonto_requestkind === 141440010) {
        await new Promise((resolve) => (release = resolve));
      }
      await route.fallback();
    });
    await begin(page, "mentions");
    await expect.poll(() => typeof release).toBe("function");
    await expect(act(page, "mentions")).toHaveText("Anhalten");
    await act(page, "mentions").click();
    await expect(act(page, "mentions")).toHaveText("Wird angehalten …");
    release();
    await settled(page);
    await expect(notice(page)).toContainText("Angehalten.");
    await expect(notice(page).locator("li")).toHaveText(["Erwähnungen ausgeschaltet: Beschreibung (Firma)", /Beschreibung \(Kontakt\)/, "Eingeschaltet: Beschreibung (Kontakt)"]);
    expect(saves(dataverse)).toHaveLength(1);
    await page.unroute("**/api/data/v9.2/ayonto_texts");
    await carryOut(page, "mentions");
    await lights(page, ["good", "good", "good", "good"]);
  });

  test("somebody changed a column meanwhile: it is not overwritten, and the step stays open", async ({ open, dataverse }) => {
    dataverse.store("account", "description", mentioning);
    const page = await look(open);
    await act(page, "mentions").click();
    await expect(dialog(page)).toBeVisible();
    dataverse.store("account", "description", { ...mentioning, markdown: { enabled: false } });
    await page.locator("#dialog-confirm").click();
    await settled(page);
    await expect(notice(page)).toHaveClass(/is-warning/);
    await expect(notice(page)).toContainText("Nicht in jedem Feld ausgeschaltet.");
    await expect(notice(page)).toContainText("Jemand anderes hat die Einstellungen inzwischen geändert");
    expect(dataverse.stored("account", "description").settings).toMatchObject({ markdown: { enabled: false }, mentions: { enabled: true } });
    await carryOut(page, "mentions");
    await expect(step(page, "mentions").locator(".light")).toHaveClass(/is-good/);
  });

  test("a column the plug-in no longer takes: the page says the way out", async ({ open, dataverse }) => {
    dataverse.store("account", "description", mentioning);
    dataverse.tables[0].columns.find(({ LogicalName }) => LogicalName === "description").IsSecured = true;
    const page = await look(open);
    await carryOut(page, "mentions");
    await expect(notice(page)).toContainText("Das Feld ist nicht mehr geeignet. Schalte es unter „Felder“ ganz aus.");
  });
});

test.describe("taking back read access", () => {
  test("from open to done over several calls, with what was kept", async ({ open, dataverse }) => {
    many(dataverse, 117, { share: "granted" });
    many(dataverse, 3, { share: "granted", extended: true }, 118);
    const page = await look(open);
    await act(page, "shares").click();
    await expect(dialog(page)).toContainText("Hat ihn seitdem jemand von Hand erweitert, bleibt er.");
    await expect(dialog(page)).toContainText("Das lässt sich nicht rückgängig machen.");
    await page.locator("#dialog-confirm").click();
    await settled(page);
    expect(requests(dataverse, "shares.revoke")).toHaveLength(3);
    await expect(notice(page)).toHaveClass(/is-good/);
    await expect(notice(page)).toContainText("Zurückgenommen: 117. Behalten, weil jemand sie erweitert hat: 3.");
    await expect(step(page, "shares")).toContainText("Keine Erwähnung hält noch einen Lesezugriff.");
  });

  test("exactly as many as fit into the calls: the last one finds none and is no standstill", async ({ open, dataverse }) => {
    many(dataverse, 100, { share: "granted" });
    const page = await look(open);
    await carryOut(page, "shares");
    expect(requests(dataverse, "shares.revoke")).toHaveLength(3);
    await expect(notice(page)).toHaveClass(/is-good/);
  });

  test("broken off in the middle, and opened again: it goes on from what is there", async ({ open, dataverse }) => {
    many(dataverse, 120, { share: "granted" });
    const page = await look(open);
    let calls = 0;
    dataverse.answer = (_kind, result) => {
      calls += 1;
      return calls === 2 ? { ...result, state: 7 } : result;
    };
    await carryOut(page, "shares");
    await expect(notice(page)).toHaveClass(/is-bad/);
    await expect(notice(page)).toContainText("Abgebrochen. Die Antwort des Plug-ins ist unvollständig.");
    await expect(notice(page).locator("li")).toHaveText(["Zurückgenommen: 50. Behalten, weil jemand sie erweitert hat: 0.", /^Ob der letzte Aufruf noch gewirkt hat, ist nicht bekannt\./, /^Von Erwähnungen vergeben: 20\./]);
    await page.reload();
    await settled(page);
    await page.locator("#help-uninstall-head").click();
    await page.locator("#uninstall-check").click();
    await settled(page);
    await expect(step(page, "shares")).toContainText("Von Erwähnungen vergeben: 20.");
    await carryOut(page, "shares");
    await expect(notice(page)).toContainText("Zurückgenommen: 20.");
  });

  test("somebody looks at another area meanwhile: what the run came to is there afterwards", async ({ open, dataverse }) => {
    many(dataverse, 70, { share: "granted" });
    many(dataverse, 2, { share: "granted", extended: true }, 71);
    const page = await look(open);
    let release;
    await page.route("**/api/data/v9.2/ayonto_texts", async (route) => {
      if (!release && route.request().method() === "POST" && route.request().postDataJSON().ayonto_requestkind === 141440013) {
        await new Promise((resolve) => (release = resolve));
      }
      await route.fallback();
    });
    await begin(page, "shares");
    await expect.poll(() => typeof release).toBe("function");
    await page.locator("#tab-columns").click();
    release();
    await settled(page);
    for (const _visit of [1, 2]) {
      await page.locator("#tab-help").click();
      await settled(page);
      await expect(notice(page)).toContainText("Zurückgenommen: 70. Behalten, weil jemand sie erweitert hat: 2.");
      await page.locator("#tab-overview").click();
    }
    await page.locator("#tab-help").click();
    await settled(page);
    await page.locator("#uninstall-check").click();
    await settled(page);
    await expect(notice(page), "whoever asks anew has read it").toHaveCount(0);
  });

  test("no answer in the middle: the sum says that it may be too low", async ({ open, dataverse }) => {
    many(dataverse, 120, { share: "granted" });
    const page = await look(open);
    let calls = 0;
    await page.route("**/api/data/v9.2/ayonto_texts**", async (route) => {
      const isWork = route.request().method() === "POST" && route.request().postDataJSON().ayonto_requestkind === 141440013;
      calls += isWork ? 1 : 0;
      await (calls > 1 && calls < 4 && (isWork || route.request().url().includes("ayonto_result")) ? route.abort() : route.fallback());
    });
    await begin(page, "shares");
    await expect(notice(page)).toContainText("Abgebrochen.", { timeout: 20000 });
    await expect(notice(page)).toContainText("Zurückgenommen: 50.");
    await expect(notice(page)).toContainText("Ob der letzte Aufruf noch gewirkt hat, ist nicht bekannt.");
  });

  test("the answer gets lost: the page looks for it and does not do the work twice", async ({ open, dataverse }) => {
    many(dataverse, 60, { share: "granted" });
    const page = await look(open);
    dataverse.next(/^POST ayonto_texts$/, "lose");
    await carryOut(page, "shares");
    expect(requests(dataverse, "shares.revoke")).toHaveLength(2);
    await expect(notice(page)).toContainText("Zurückgenommen: 60.");
  });

  test("„done“ never comes, and nothing moves: the page stops and says what is open", async ({ open, dataverse }) => {
    many(dataverse, 10, { share: "granted" });
    dataverse.revokeShares = () => ({ state: "running", revoked: 0, kept: 0 });
    const page = await look(open);
    await carryOut(page, "shares");
    expect(requests(dataverse, "shares.revoke")).toHaveLength(1);
    await expect(notice(page)).toHaveClass(/is-warning/);
    await expect(notice(page)).toContainText("nimmt aber keinen mehr zurück");
    await expect(notice(page)).toContainText("Von Erwähnungen vergeben: 10.");
  });

  test("„done“ never comes although something seems to move: there is an end to that too", async ({ open, dataverse }) => {
    test.setTimeout(60000);
    many(dataverse, 10, { share: "granted" });
    dataverse.revokeShares = () => ({ state: "running", revoked: 50, kept: 0 });
    const page = await look(open);
    await begin(page, "shares");
    await expect(notice(page)).toContainText("Nach 200 Aufrufen angehalten", { timeout: 50000 });
    await settled(page);
    expect(requests(dataverse, "shares.revoke")).toHaveLength(200);
    await expect(act(page, "shares")).toBeEnabled();
  });

  test("stopped by hand between two calls, with the keyboard alone", async ({ open, dataverse }) => {
    many(dataverse, 170, { share: "granted" });
    const page = await look(open);
    let release;
    await page.route("**/api/data/v9.2/ayonto_texts", async (route) => {
      if (route.request().method() === "POST" && route.request().postDataJSON().ayonto_requestkind === 141440013) {
        await new Promise((resolve) => (release = resolve));
        release = undefined;
      }
      await route.fallback();
    });
    await act(page, "shares").focus();
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect.poll(() => typeof release).toBe("function");
    await expect(act(page, "shares")).toHaveText("Anhalten");
    await expect(act(page, "shares"), "the way to stop it is in hand").toBeFocused();
    release();
    await expect(step(page, "shares")).toContainText("Zurückgenommen: 50.");
    await expect.poll(() => typeof release).toBe("function");
    await expect(act(page, "shares")).toBeFocused();
    await page.keyboard.press("Enter");
    release();
    await settled(page);
    expect(requests(dataverse, "shares.revoke"), "the call under way is finished, and no other begins").toHaveLength(2);
    await expect(notice(page)).toContainText("Angehalten. Du kannst jederzeit weitermachen.");
    await expect(notice(page)).toContainText("Zurückgenommen: 100.");
    await expect(act(page, "shares")).toBeFocused();
  });

  test("the state has changed since it was read: no question, and the reason", async ({ open, dataverse }) => {
    dataverse.mention(1, { share: "granted" });
    const page = await look(open);
    dataverse.store("account", "description", mentioning);
    await act(page, "shares").click();
    await settled(page);
    await expect(dialog(page)).toHaveCount(0);
    await expect(notice(page)).toContainText("Erst, wenn „Erwähnungen in allen Feldern ausschalten“ erledigt ist.");
    dataverse.store("account", "description", { enabled: true });
    await page.locator("#uninstall-check").click();
    await settled(page);
    dataverse.mention(1, { share: "revoked" });
    await act(page, "shares").click();
    await settled(page);
    await expect(dialog(page)).toHaveCount(0);
    await expect(notice(page)).toContainText("Hier ist nichts mehr zu tun: Vergebene Lesezugriffe zurücknehmen");
    await expect(notice(page)).toBeFocused();
    expect(requests(dataverse, "shares.revoke")).toEqual([]);
  });

  for (const [code, text, more] of [
    ["ADMIN_REQUIRED", "Dafür brauchst du die Rolle „Ayonto Text – Verwaltung“. (ADMIN_REQUIRED)"],
    ["NOT_AVAILABLE", "Diese Funktion gibt es in dieser Version noch nicht. (NOT_AVAILABLE)"],
    ["BRAND_NEW", "Das Plug-in lehnt ab: BRAND_NEW"],
  ]) {
    test(`refused: ${code}`, async ({ open, dataverse }) => {
      dataverse.mention(1, { share: "granted" });
      const process = dataverse.process.bind(dataverse);
      dataverse.process = (row) => (row.ayonto_requestkind === 141440013 ? Object.assign(row, { ayonto_requeststatus: 141440003, ayonto_errorcode: code }) : process(row));
      const page = await look(open);
      await carryOut(page, "shares");
      await expect(notice(page)).toHaveClass(/is-bad/);
      await expect(notice(page)).toContainText(`Abgebrochen. ${text}`);
      expect(requests(dataverse, "shares.revoke"), "a refusal is not repeated").toHaveLength(1);
      await expect(act(page, "shares")).toBeEnabled();
    });
  }

  for (const code of ["INTERNAL", "CONCURRENT_UPDATE", "LIMIT_REQUESTS", "PROTOCOL_KIND"]) {
    test(`the call fails: ${code}`, async ({ open, dataverse }) => {
      dataverse.mention(1, { share: "granted" });
      const page = await look(open);
      await act(page, "shares").click();
      await expect(dialog(page)).toBeVisible();
      dataverse.next(/^POST ayonto_texts$/, { status: 400, code: "0x80040265", message: `AYONTO_TEXT|${code}|` }, 2);
      await page.locator("#dialog-confirm").click();
      await expect(notice(page)).toContainText(`(${code})`);
      await settled(page);
      const again = ["INTERNAL", "CONCURRENT_UPDATE"].includes(code);
      expect(requests(dataverse, "shares.revoke"), "repeated once where the contract says so").toHaveLength(again ? 2 : 1);
      await expect(notice(page).getByText("RevokeAccess")).toHaveCount(code === "INTERNAL" ? 1 : 0);
      dataverse.recover();
      await carryOut(page, "shares");
      await expect(step(page, "shares").locator(".light")).toHaveClass(/is-good/);
    });
  }
});

test.describe("closing deliveries and e-mails", () => {
  test("a run over several calls, ten seconds apart", async ({ open, dataverse }) => {
    dataverse.cleaning.calls = 3;
    dataverse.sentMails.add(dataverse.mention(1, { email: "sending" }));
    dataverse.store("account", "description", { enabled: true });
    const page = await look(open);
    await expect(step(page, "mails"), "the last run was six hours ago").not.toContainText("frühestens");
    await act(page, "mails").click();
    await expect(dialog(page)).toContainText("Dazwischen liegen 10 Sekunden.");
    await expect(dialog(page), "it cannot be undone, so it is said").toContainText("leert auch formatierte Fassungen, die seit mehr als 7 Tagen nicht mehr zu ihrem Text gehören");
    await expect(dialog(page)).not.toContainText("noch keine 24 Stunden offen");
    await page.locator("#dialog-confirm").click();
    for (const calls of [1, 2]) {
      await expect(step(page, "mails")).toContainText(`Aufrufe bisher: ${calls}`);
      await pass(page, dataverse, limit("cleanupCallGapSeconds") - 1);
      await page.waitForTimeout(150);
      expect(requests(dataverse, "cleanup.run"), "not a second too early").toHaveLength(calls);
      await pass(page, dataverse, 1);
    }
    await settled(page);
    expect(requests(dataverse, "cleanup.run")).toHaveLength(3);
    await expect(notice(page)).toHaveClass(/is-good/);
    await expect(notice(page)).toContainText("Der Lauf ist durch.");
    await lights(page, ["good", "good", "good", "good"]);
  });

  test("not confirmed yet: the page says when the next run can begin, and one before that does nothing", async ({ open, dataverse }) => {
    dataverse.mention(1, { email: "sending", hours: 1 });
    dataverse.store("account", "description", { enabled: true });
    const page = await look(open);
    await carryOut(page, "mails");
    await expect(notice(page)).toHaveClass(/is-warning/);
    await expect(notice(page)).toContainText("Der Lauf ist durch.");
    const time = new Intl.DateTimeFormat("de", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" }).format(new Date(Date.parse(TODAY) + limit("cleanupIntervalMinutes") * 60000));
    await expect(step(page, "mails")).toContainText(`Ein neuer Lauf beginnt frühestens um ${time}.`);
    await pass(page, dataverse, 600);
    await carryOut(page, "mails");
    await expect(notice(page)).toContainText("Es begann kein neuer Lauf.");
    await expect(notice(page)).toContainText(`frühestens um ${time}.`);
    await pass(page, dataverse, 3600);
    await page.locator("#uninstall-check").click();
    await settled(page);
    await expect(step(page, "mails")).not.toContainText("frühestens");
    dataverse.sentMails.add([...dataverse.mentions()][0].ayonto_textid);
    await carryOut(page, "mails");
    await expect(step(page, "mails").locator(".light")).toHaveClass(/is-good/);
  });

  test("the next run is tomorrow: the page names the day", async ({ open, dataverse }) => {
    // In the time zone of the browser, wherever the test runs.
    dataverse.now = new Date("2026-12-24T23:30:00+01:00").toISOString();
    dataverse.cleanup.lastRunOn = dataverse.now;
    dataverse.mention(1, { email: "sending" });
    dataverse.store("account", "description", { enabled: true });
    const page = await openHelp(open);
    await page.clock.setFixedTime(new Date(dataverse.now));
    await page.locator("#uninstall-check").click();
    await settled(page);
    await expect(step(page, "mails")).toContainText(/frühestens am 25\. Dez\.?,? (um )?00:30\./);
    await page.locator("[data-language=en]").click();
    await expect(step(page, "mails")).toContainText(/A new run starts on 25 Dec|A new run starts on Dec 25/);
  });

  test("deliveries that got stuck are closed the same way", async ({ open, dataverse }) => {
    dataverse.mention(1, { inApp: "pending", hours: limit("pendingDeliveryHours") + 1 });
    dataverse.mention(2, { share: "granted" });
    const page = await look(open);
    await expect(act(page, "shares")).toBeDisabled();
    await act(page, "deliveries").click();
    await expect(dialog(page)).toContainText("Zustellungen, die noch keine 24 Stunden offen sind, stößt es nicht an. Danach beginnt 60 Minuten lang kein neuer Lauf");
    await page.locator("#dialog-confirm").click();
    await settled(page);
    await lights(page, ["good", "good", "warning", "good"]);
    await expect(act(page, "shares")).toBeEnabled();
  });

  test("stopped while it waits: no further call, and the run goes on later", async ({ open, dataverse }) => {
    dataverse.cleaning.calls = 3;
    dataverse.sentMails.add(dataverse.mention(1, { email: "sending" }));
    dataverse.store("account", "description", { enabled: true });
    const page = await look(open);
    await begin(page, "mails");
    await expect(step(page, "mails")).toContainText("Aufrufe bisher: 1");
    await act(page, "mails").click();
    await settled(page);
    await expect(notice(page), "at once, not after the pause").toContainText("Angehalten.");
    expect(requests(dataverse, "cleanup.run")).toHaveLength(1);
    await pass(page, dataverse, 60);
    expect(requests(dataverse, "cleanup.run")).toHaveLength(1);
    await expect(step(page, "mails"), "an open run goes on at any time").not.toContainText("frühestens");
    dataverse.cleaning.left = 1;
    await carryOut(page, "mails");
    await expect(step(page, "mails").locator(".light")).toHaveClass(/is-good/);
  });

  test("somebody else is cleaning up right now", async ({ open, dataverse }) => {
    dataverse.mention(1, { email: "sending" });
    dataverse.store("account", "description", { enabled: true });
    Object.assign(dataverse.cleaning, { open: true, left: 2, lastCallOn: dataverse.now });
    Object.assign(dataverse.cleanup, { lastRunOn: dataverse.now, due: true });
    const page = await look(open);
    await carryOut(page, "mails");
    await expect(notice(page)).toContainText("Gerade räumt schon jemand anderes auf.");
  });

  test("somebody else calls in the pause: the page asks once more and brings its run to the end", async ({ open, dataverse }) => {
    dataverse.cleaning.calls = 3;
    dataverse.sentMails.add(dataverse.mention(1, { email: "sending" }));
    const page = await look(open);
    await begin(page, "mails");
    await expect(step(page, "mails")).toContainText("Aufrufe bisher: 1");
    await pass(page, dataverse, 9);
    dataverse.now = new Date(Date.parse(dataverse.now) + 1000).toISOString();
    expect(JSON.stringify(dataverse.cleanUp()), "the call of somebody else works").toContain("running");
    await pass(page, dataverse, 1);
    await expect(step(page, "mails"), "skipped").toContainText("Aufrufe bisher: 2");
    await pass(page, dataverse, 10);
    await settled(page);
    await expect(notice(page)).toContainText("Der Lauf ist durch.");
    expect(requests(dataverse, "cleanup.run")).toHaveLength(3);
  });

  test("somebody else finishes the run: the page does not claim that none has begun", async ({ open, dataverse }) => {
    dataverse.cleaning.calls = 2;
    dataverse.mention(1, { email: "sending" });
    const page = await look(open);
    await begin(page, "mails");
    await expect(step(page, "mails")).toContainText("Aufrufe bisher: 1");
    await pass(page, dataverse, 9);
    dataverse.now = new Date(Date.parse(dataverse.now) + 1000).toISOString();
    dataverse.cleanUp();
    await pass(page, dataverse, 1);
    await expect(step(page, "mails")).toContainText("Aufrufe bisher: 2");
    await pass(page, dataverse, 10);
    await settled(page);
    await expect(notice(page)).toContainText("Zur selben Zeit hat jemand anderes aufgeräumt und den Lauf übernommen.");
    await expect(notice(page)).not.toContainText("Es begann kein neuer Lauf.");
    expect(requests(dataverse, "cleanup.run")).toHaveLength(3);
  });

  test("a run that never ends is ended by the page", async ({ open, dataverse }) => {
    test.setTimeout(90000);
    dataverse.cleaning.calls = 1000;
    dataverse.mention(1, { email: "sending" });
    const page = await look(open);
    await begin(page, "mails");
    for (let calls = 1; calls < 60; calls += 1) {
      await expect(step(page, "mails")).toContainText(`Aufrufe bisher: ${calls}`);
      await pass(page, dataverse, 10);
    }
    await settled(page);
    await expect(notice(page)).toContainText("Nach 60 Aufrufen angehalten");
    expect(requests(dataverse, "cleanup.run")).toHaveLength(60);
  });

  for (const [name, effect, found] of [
    ["an error of the plug-in", { status: 400, code: "0x80040265", message: "AYONTO_TEXT|INTERNAL|" }, "(INTERNAL)"],
    ["somebody was faster", { status: 400, code: "0x80040265", message: "AYONTO_TEXT|CONCURRENT_UPDATE|" }, "(CONCURRENT_UPDATE)"],
    ["no answer", "refuse", "Dataverse hat nicht geantwortet."],
  ]) {
    test(`never sent a second time by itself: ${name}`, async ({ open, dataverse }) => {
      dataverse.mention(1, { email: "sending" });
      const page = await look(open);
      await act(page, "mails").click();
      await expect(dialog(page)).toBeVisible();
      dataverse.next(/^POST ayonto_texts$/, effect, 1);
      await page.locator("#dialog-confirm").click();
      await settled(page);
      await expect(notice(page)).toHaveClass(/is-bad/);
      await expect(notice(page)).toContainText(found);
      expect(requests(dataverse, "cleanup.run")).toHaveLength(1);
    });
  }

  test("the answer gets lost, but the row is there: that is an answer", async ({ open, dataverse }) => {
    dataverse.sentMails.add(dataverse.mention(1, { email: "sending" }));
    const page = await look(open);
    await act(page, "mails").click();
    await expect(dialog(page)).toBeVisible();
    dataverse.next(/^POST ayonto_texts$/, "lose");
    await page.locator("#dialog-confirm").click();
    await settled(page);
    await expect(notice(page)).toContainText("Der Lauf ist durch.");
    expect(requests(dataverse, "cleanup.run")).toHaveLength(1);
  });
});

test.describe("the question", () => {
  for (const [type, text] of [[0, "Du änderst die Produktion: Contoso DEV"], ["Customer", "Du änderst die Produktion: Contoso DEV"], ["Something", "Ob das die Produktion ist, war nicht festzustellen."]]) {
    test(`names the kind of environment: ${type}`, async ({ open, dataverse }) => {
      dataverse.type = type;
      dataverse.store("account", "description", mentioning);
      dataverse.mention(1, { share: "granted" });
      const page = await look(open);
      await act(page, "mentions").click();
      await expect(dialog(page)).toContainText(text);
      await page.locator("#dialog-confirm").click();
      await settled(page);
      await act(page, "shares").click();
      await expect(dialog(page), "in every one of them").toContainText(text);
    });
  }
});

test("from the first step to the last in one go, and in English", async ({ open, dataverse }) => {
  dataverse.store("account", "description", mentioning);
  dataverse.mention(1, { inApp: "pending", hours: 25 });
  many(dataverse, 60, { share: "granted" }, 2);
  dataverse.sentMails.add(dataverse.mention(90, { email: "sending", hours: 25 }));
  const page = await look(open);
  await page.locator("[data-language=en]").click();
  await lights(page, ["warning", "warning", "warning", "warning"]);
  await carryOut(page, "mentions");
  await expect(notice(page)).toContainText("Mentions switched off.");
  await carryOut(page, "deliveries");
  await carryOut(page, "shares");
  await expect(notice(page)).toContainText("Taken back: 60. Kept, because somebody extended them: 0.");
  await lights(page, ["good", "good", "good", "good"]);
  expect(dataverse.calls.filter(({ method, path }) => method === "DELETE" && !/^ayonto_texts\(/.test(path)), "the page itself deletes nothing but its requests").toEqual([]);
  expect(dataverse.mentions()).toHaveLength(62);
});

test("the stand-in answers both requests with the fields of the contract", () => {
  const dataverse = new Dataverse(environment());
  for (const [kind, answer] of [["shares.revoke", dataverse.revokeShares()], ["cleanup.run", dataverse.cleanUp()]]) {
    expect(Object.keys(answer)).toEqual(contract.requestKinds.find(({ name }) => name === kind).result);
  }
});
