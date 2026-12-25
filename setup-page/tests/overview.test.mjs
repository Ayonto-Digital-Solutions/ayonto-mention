/** The technical check at the end of „Start“: a light for every part of the installation, and what to do about it. */
import { contract } from "../mock/contract.mjs";
import { environment, form, FORM, formXml, id, MANAGER, right, USER, wrong } from "../mock/example.mjs";
import { checkAgain, expect, light, pickTable, settled, showColumn, test } from "./fixture.mjs";

const said = async (page, name, color, state, todo) => {
  await expect(light(page, name)).toHaveAttribute("data-light", color);
  await expect(light(page, name).locator("td").nth(0)).toContainText(state);
  await expect(light(page, name).locator("td").nth(1)).toHaveText(todo);
};

/** What the page says where something would be changed, as long as the installation is broken. */
const LOCKED = "Gerade lässt sich nichts ändern, weil mit der Installation etwas nicht stimmt.";

test("a complete installation is green all over", async ({ open, dataverse }) => {
  dataverse.store("account", "description", { enabled: true });
  const page = await open();
  await said(page, "solution", "good", "2.1.0.0, verwaltet", "–");
  await said(page, "steps", "good", "6 von 6 aktiv", "–");
  await said(page, "key", "good", "ayonto_text_ak_key: Active", "–");
  await said(page, "roles", "good", "Benutzer und Verwaltung vorhanden, Mitgliedsvererbung an", "–");
  await said(page, "cleanup", "good", "Letzter Lauf vor 6 Stunden", "–");
  await said(page, "forms", "good", "1 von 1 richtig eingestellt", "–");
});

test("a fresh installation has nothing red, and says what comes later", async ({ open, dataverse }) => {
  dataverse.cleanup.lastRunOn = null;
  const page = await open();
  await said(page, "cleanup", "neutral", "Noch nicht nötig, es ist kein Feld eingeschaltet.", "–");
  await said(page, "forms", "neutral", "Noch ist kein Feld eingeschaltet.", "–");
  expect(dataverse.calls.filter(({ method }) => method !== "GET")).toEqual([]);
});

test("an unmanaged solution is a hint", async ({ open, dataverse }) => {
  dataverse.solutions[0].ismanaged = false;
  await said(await open(), "solution", "warning", "2.1.0.0, nicht verwaltet", "In Test und Produktion gehört die verwaltete Lösung.");
});

test.describe("an inactive step", () => {
  for (const { name } of contract.steps.filter(({ packaged, mode }) => packaged !== false && mode === "synchronous")) {
    test(`${name}: red, and every button that writes is locked`, async ({ open, dataverse }) => {
      dataverse.store("account", "description", { enabled: true });
      dataverse.forms = [form(FORM.main, "Firma", formXml({ factors: { 0: wrong() } }))];
      dataverse.steps.find((step) => step.name === name).statecode = 1;
      const page = await open();
      await said(page, "steps", "bad", `5 von 6 aktiv. Nicht aktiv: ${name}.`, "Aktiviere die Schritte im Plug-in Registration Tool.");
      await expectLocked(page);
      expect(dataverse.calls.filter(({ method }) => method !== "GET"), "not even settings.read is sent").toEqual([]);
    });
  }
});

test("a missing step is named and locks too", async ({ open, dataverse }) => {
  dataverse.steps = dataverse.steps.filter(({ name }) => name !== "processing");
  const page = await open();
  await said(page, "steps", "bad", "5 von 6 aktiv. Es fehlt: processing.", "Importiere die Lösung AyontoMention noch einmal.");
  await expectLocked(page);
});

test("a step at another stage or in another mode is red, says where it belongs, and locks", async ({ open, dataverse }) => {
  Object.assign(dataverse.steps.find(({ name }) => name === "processing"), { stage: 40 });
  Object.assign(dataverse.steps.find(({ name }) => name === "result"), { mode: 1 });
  const page = await open();
  await said(
    page,
    "steps",
    "bad",
    "6 von 6 aktiv. Falsche Stufe oder falscher Modus: processing, result.",
    "Stelle im Plug-in Registration Tool ein: processing: PreOperation, Synchronous; result: PostOperation, Synchronous.",
  );
  await expect(light(page, "cleanup"), "the page does not ask the plug-in first").toHaveAttribute("data-light", "unknown");
  await expect(light(page, "cleanup")).toContainText("Mindestens ein Plug-in-Schritt fehlt, ist inaktiv oder falsch eingestellt.");
  await expect(page.locator("#stage-installation"), "the same without the words of a developer").toContainText("Ein Teil von Ayonto Mention fehlt oder ist ausgeschaltet.");
  await expectLocked(page);
});

test.describe("the step that delivers mentions", () => {
  const broken = {
    inactive: [(step) => (step.statecode = 1), "5 von 6 aktiv. Nicht aktiv: delivery.", "Aktiviere die Schritte im Plug-in Registration Tool."],
    missing: [(step, dataverse) => dataverse.steps.splice(dataverse.steps.indexOf(step), 1), "5 von 6 aktiv. Es fehlt: delivery.", "Importiere die Lösung AyontoMention noch einmal."],
    synchronous: [(step) => (step.mode = 0), "6 von 6 aktiv. Falsche Stufe oder falscher Modus: delivery.", "Stelle im Plug-in Registration Tool ein: delivery: PostOperation, Asynchronous."],
    "at another stage": [(step) => (step.stage = 20), "6 von 6 aktiv. Falsche Stufe oder falscher Modus: delivery.", "Stelle im Plug-in Registration Tool ein: delivery: PostOperation, Asynchronous."],
  };
  for (const [name, [spoil, state, todo]] of Object.entries(broken)) {
    test(`${name}: no delivery, but formatting works, and nothing is locked`, async ({ open, dataverse }) => {
      dataverse.store("account", "description", { enabled: true });
      spoil(dataverse.steps.find((step) => step.name === "delivery"), dataverse);
      const page = await open();
      await said(page, "steps", "bad", `${state} Erwähnungen werden nicht zugestellt. Die Formatierung arbeitet weiter.`, todo);
      await said(page, "cleanup", "good", "Letzter Lauf vor 6 Stunden", "–");
      await page.locator("#tab-columns").click();
      await expect(page.getByText(LOCKED)).toHaveCount(0);
      await page.locator("#column-account-description-switch").click();
      await page.locator("#columns-save").click();
      await page.locator("#dialog-confirm").click();
      await settled(page);
      expect(dataverse.stored("account", "description")).toMatchObject({ version: 2, settings: { enabled: false } });
    });
  }

  test("together with another one: every problem is named, and it locks", async ({ open, dataverse }) => {
    dataverse.steps = dataverse.steps.filter(({ name }) => name !== "delivery");
    dataverse.steps.find(({ name }) => name === "guard").statecode = 1;
    const page = await open();
    await said(page, "steps", "bad", "4 von 6 aktiv. Es fehlt: delivery. Nicht aktiv: guard.", "Importiere die Lösung AyontoMention noch einmal. Aktiviere die Schritte im Plug-in Registration Tool.");
    await expect(light(page, "steps"), "formatting does not go on").not.toContainText("arbeitet weiter");
    await expectLocked(page);
  });
});

test("a step that is not one of the solution any more, and is inactive, is named and locks", async ({ open, dataverse }) => {
  dataverse.steps.push({ name: "later", stage: 40, mode: 1, statecode: 1 });
  const page = await open();
  await said(page, "steps", "bad", "6 von 7 aktiv. Nicht aktiv: later.", "Aktiviere die Schritte im Plug-in Registration Tool.");
  await expectLocked(page);
});

test("a step more than this page knows is counted like any other", async ({ open, dataverse }) => {
  dataverse.steps.push({ name: "later", stage: 40, mode: 1, statecode: 0 });
  await said(await open(), "steps", "good", "7 von 7 aktiv", "–");
});

test("a key that is not ready is red and locks, until it is ready", async ({ open, dataverse }) => {
  dataverse.store("account", "description", { enabled: true });
  dataverse.keyStatus = "Pending";
  const page = await open();
  await said(page, "key", "bad", "ayonto_text_ak_key: Pending", "Dataverse baut den Schlüssel noch auf. Prüfe in einigen Minuten neu.");
  await said(page, "cleanup", "unknown", "Der Schlüssel der Tabelle ist nicht bereit.", "–");
  await expectLocked(page);

  dataverse.keyStatus = "Active";
  await page.locator("#tab-overview").click();
  await checkAgain(page);
  await said(page, "key", "good", "Active", "–");
  await page.locator("#tab-columns").click();
  await expect(page.locator("#column-account-description-switch")).toBeEnabled();
});

test("a key that failed or is missing has its own way out", async ({ open, dataverse }) => {
  dataverse.keyStatus = "Failed";
  const page = await open();
  await said(page, "key", "bad", "ayonto_text_ak_key: Failed", "Aktiviere den Schlüssel in Power Apps bei der Tabelle ayonto_text unter „Schlüssel“ neu.");
  dataverse.keyStatus = null;
  await checkAgain(page);
  await said(page, "key", "bad", "ayonto_text_ak_key fehlt.", "Importiere die Lösung AyontoMention noch einmal.");
});

test("roles: missing is red, without inheritance is a hint", async ({ open, dataverse }) => {
  const [user] = contract.roles;
  dataverse.roles.filter(({ name }) => name === user.name).forEach((role) => (role.isinherited = 0));
  const page = await open();
  await expect(light(page, "roles")).toHaveAttribute("data-light", "warning");
  await expect(light(page, "roles")).toContainText("Die Mitgliedsvererbung ist aus.");
  await expect(light(page, "roles")).toContainText("Power Platform Admin Center");
  dataverse.roles = dataverse.roles.filter(({ name }) => name !== user.name);
  await checkAgain(page);
  await said(page, "roles", "bad", `Es fehlt: ${user.name}`, "Importiere die Lösung AyontoMention noch einmal.");
});

test.describe("clean-up", () => {
  test("overdue from seven days on", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true });
    dataverse.cleanup.lastRunOn = "2026-12-15T09:00:00Z";
    await said(await open(), "cleanup", "warning", "Letzter Lauf vor 9 Tagen, überfällig", "Öffne ein Feld mit Ayonto Mention, der nächste Lauf startet dabei von selbst.");
  });

  test("without a finished run the page asks for the column that has been on longest", async ({ open, dataverse }) => {
    dataverse.cleanup.lastRunOn = null;
    dataverse.now = "2026-12-20T09:00:00Z";
    dataverse.store("contact", "description", { enabled: true });
    dataverse.now = "2026-12-10T09:00:00Z";
    dataverse.store("account", "description", { enabled: true });
    dataverse.now = environment().now;
    await said(await open(), "cleanup", "warning", "Noch kein Lauf, überfällig", "Öffne ein Feld mit Ayonto Mention, der nächste Lauf startet dabei von selbst.");
    expect(dataverse.calls.filter(({ method }) => method === "POST").map(({ body }) => body.ayonto_recordtable)).toEqual(["account"]);
  });

  test("a column switched off since the list was read is not the one that counts", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true });
    dataverse.next(/^POST ayonto_texts$/, () => dataverse.store("account", "description", { enabled: false }));
    await said(await open(), "cleanup", "neutral", "Noch nicht nötig", "–");
  });

  test("whoever does not administer sees the run and not whether it is overdue", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true });
    dataverse.me.privileges = { ...USER };
    const page = await open("columns");
    await pickTable(page);
    await showColumn(page);
    await expect(page.locator("#column-account-description")).toContainText("eingeschaltet");
    await page.locator("#tab-overview").click();
    await said(page, "cleanup", "neutral", "Letzter Lauf vor 6 Stunden. Ob das Aufräumen überfällig ist, sieht nur die Verwaltung.", "–");
  });
});

test("wrong forms are red and lead to the forms", async ({ open, dataverse }) => {
  dataverse.store("account", "description", { enabled: true });
  dataverse.forms = [
    form(FORM.main, "Firma", formXml()),
    form(FORM.compact, "Firma kompakt", formXml({ factors: { 0: wrong() } })),
    form(FORM.sales, "Firma Vertrieb", formXml({ factors: { 0: right("accountid", "contact") } })),
  ];
  const page = await open();
  await said(page, "forms", "bad", "2 von 3 falsch eingestellt", "Zu den Formularen");
  await page.locator("#checks-head").click();
  await page.locator("#checks").getByRole("link", { name: "Zu den Formularen" }).click();
  await expect(page.locator("#panel-forms")).toBeVisible();
  await expect(page.locator("#tab-forms")).toBeFocused();
});

test("a column on no form is a hint", async ({ open, dataverse }) => {
  dataverse.store("contact", "description", { enabled: true });
  await said(await open(), "forms", "warning", "Eingeschaltete Felder ohne Formular: 1", "Zu den Formularen");
});

test("what somebody may not read is not checkable, never red, and locks nothing", async ({ open, dataverse }) => {
  dataverse.me.privileges = { ...MANAGER };
  dataverse.denied = ["solutions", "sdkmessageprocessingsteps", "roles"];
  dataverse.next(/^GET EntityDefinitions\(LogicalName='ayonto_text'\)\/Keys$/, { status: 403, message: "no", code: "0x80040220" });
  dataverse.store("account", "description", { enabled: true });
  const page = await open();
  for (const name of ["solution", "steps", "key", "roles", "cleanup", "forms"]) {
    await expect(light(page, name)).toHaveAttribute("data-light", "unknown");
    await expect(light(page, name)).toContainText("nicht prüfbar");
  }
  await expect(light(page, "steps")).toContainText("Dir fehlt das Recht dafür.");
  await page.locator("#tab-columns").click();
  await pickTable(page);
  await showColumn(page);
  await expect(page.locator("#column-account-description-switch")).toBeEnabled();
  await expect(page.locator("#column-account-description-switch")).toBeChecked();
});

test("an empty answer where nothing at all is visible proves nothing, and locks nothing", async ({ open, dataverse }) => {
  dataverse.steps = [];
  dataverse.roles = [];
  const page = await open();
  for (const name of ["steps", "roles"]) {
    await expect(light(page, name)).toHaveAttribute("data-light", "unknown");
  }
  await page.locator("#tab-columns").click();
  await expect(page.getByText(LOCKED)).toHaveCount(0);
});

test("no step of the solution among those of others is a proof", async ({ open, dataverse }) => {
  dataverse.steps = [{ sdkmessageprocessingstepid: id(6, 1), name: "Fremder Schritt", stage: 20, statecode: 0, foreign: true }];
  dataverse.roles = dataverse.roles.slice(0, 2).map((role, index) => ({ ...role, roleid: id(6, index), _parentrootroleid_value: id(6, index), users: [], teams: [] }));
  const page = await open();
  await expect(light(page, "steps")).toHaveAttribute("data-light", "bad");
  await expect(light(page, "roles"), "a role of the same name is not the one of the solution").toHaveAttribute("data-light", "bad");
  await expectLocked(page, false);
});

test("a next page at a foreign address is not asked for", async ({ open, dataverse }) => {
  dataverse.pageSize = 2;
  dataverse.nextHost = "contoso.example.net";
  const page = await open();
  await expect(light(page, "steps")).toHaveAttribute("data-light", "unknown");
  await expect(light(page, "steps")).toContainText("(OTHER_HOST)");
});

test("a long answer comes in pages, and the page reads all of them", async ({ open, dataverse }) => {
  dataverse.pageSize = 2;
  dataverse.store("account", "description", { enabled: true });
  dataverse.store("contact", "description", { enabled: true });
  dataverse.store("account", "name", { enabled: true });
  const page = await open();
  await said(page, "steps", "good", "6 von 6 aktiv", "–");
  await page.locator("#tab-columns").click();
  await expect(page.locator("#fields > li")).toHaveCount(3);
});

/** Nothing on the page that would write can be pressed. */
async function expectLocked(page, roles = true) {
  await expect(page.locator("#start-title")).toHaveText("Mit der Installation stimmt etwas nicht.");
  await expect(page.locator("[aria-current=step]")).toHaveAttribute("id", "stage-installation");
  await expect(page.locator("#panel-overview button:visible"), "nothing but looking again").toHaveText(["Jetzt prüfen"]);
  const locked = page.getByText(LOCKED);
  await page.locator("#tab-columns").click();
  await pickTable(page);
  await showColumn(page);
  await expect(locked).toBeVisible();
  await expect(page.locator("#column-account-description-switch")).toBeDisabled();
  await expect(page.locator("#settings-open")).toBeDisabled();
  await page.locator("#tab-forms").click();
  await settled(page);
  await expect(locked).toBeVisible();
  for (const button of await page.locator("#panel-forms [id^=repair]").all()) {
    await expect(button).toBeDisabled();
  }
  await page.locator("#tab-access").click();
  await settled(page);
  await expect(locked).toBeVisible();
  if (roles) {
    await expect(page.locator("#panel-access [role=switch]").first()).toBeVisible();
  }
  await expect(page.locator("#panel-access [role=switch]:enabled")).toHaveCount(0);
}
