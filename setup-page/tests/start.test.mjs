/** „Start“: one next step at every stage, from the import to the first field that works. */
import { form, FORM, formXml, id, mailbox, MANAGER, QUEUE, TEAM, USER, wrong } from "../mock/example.mjs";
import { AREAS } from "./areas.mjs";
import { dialog, expect, expectChanges, expectSaved, notice, saves, settled, test, written } from "./fixture.mjs";

const STAGES = ["installation", "field", "team", "form", "trial"];
const stage = (page, name) => page.locator(`#stage-${name}`);
const title = (page) => page.locator("#start-title");
const finished = (page, column = "account-description") => page.locator(`#finished-${column}`);

/** Right after the import: nobody has a role, no column is on, and no form carries the control. */
function freshlyImported(dataverse) {
  dataverse.forms = [];
  dataverse.cleanup.lastRunOn = null;
  for (const role of dataverse.roles) {
    Object.assign(role, { teams: [], users: [] });
  }
}

const give = (dataverse, team = TEAM.a) => dataverse.roles[0].teams.push(team);
const switchOn = (dataverse, table = "account", more = {}) => dataverse.store(table, "description", { enabled: true, mentions: { enabled: true }, ...more });
const place = (dataverse, xml = formXml(), draft = xml) => (dataverse.forms = [form(FORM.main, "Firma", xml, { draft })]);

/** The states of the five steps, and that at most one of them is the next. „later“: open, and not its turn yet. */
async function expectStages(page, states, next) {
  for (const [index, name] of STAGES.entries()) {
    const isLater = states[index] === "later";
    await expect(stage(page, name), name).toHaveAttribute("data-state", isLater ? "open" : states[index]);
    if (isLater) {
      await expect(stage(page, name).locator(".stage-body"), `${name} is folded up`).toHaveCount(0);
    }
  }
  await expect(page.locator("[aria-current=step]")).toHaveCount(next ? 1 : 0);
  if (next) {
    await expect(stage(page, next)).toHaveAttribute("aria-current", "step");
  }
}

/** Picks a table and a column in step 2. */
async function pickField(page, table = "account", field = "description") {
  await page.locator("#start-table").selectOption(table);
  await page.locator("#start-field").selectOption(field);
  await settled(page);
}

async function confirm(page) {
  await page.locator("#dialog-confirm").click();
  await settled(page);
}

test.describe("the way to the first field", () => {
  test("freshly imported: the installation is done, the field is next, and nothing is written", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    const page = await open("start");
    await expect(title(page)).toHaveText("Noch 4 Schritte, dann ist dein erstes Feld fertig.");
    await expectStages(page, ["done", "open", "later", "later", "later"], "field");
    await expect(stage(page, "installation")).toContainText("Alles in Ordnung");
    await expect(page.locator("#panel-overview button.is-primary:visible"), "one thing to do, not two").toHaveCount(1);
    await expect(page.locator("#start-on"), "nothing is picked yet").toBeDisabled();
    expect(dataverse.calls.filter(({ method }) => method !== "GET")).toEqual([]);
  });

  test("every step in turn, each with the focus on the next one, up to the finished field", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    const page = await open("start");
    await pickField(page);
    await page.locator("#start-on").click();
    await expect(dialog(page)).toContainText("„Beschreibung (Firma)“ einschalten?");
    await expect(dialog(page)).toContainText("Umgebung: Contoso DEV, Sandbox");
    await expect(dialog(page)).toContainText("Vorhandene Texte bleiben, wie sie sind.");
    await expect(dialog(page)).toContainText("Ab dann bekommen echte Personen eine Nachricht, sobald jemand sie erwähnt.");
    expect(saves(dataverse), "the question alone saves nothing").toEqual([]);
    await confirm(page);
    expect(dataverse.stored("account", "description")).toEqual({ version: 1, settings: dataverse.complete({ enabled: true, mentions: { enabled: true } }) });

    await expectStages(page, ["done", "done", "open", "later", "later"], "team");
    await expect(page.locator("#stage-team-title")).toBeFocused();
    await expect(title(page)).toHaveText("Noch 3 Schritte.");
    await expect(stage(page, "field")).toContainText("Beschreibung (Firma)");
    await page.locator(`#start-team-${TEAM.b}`).check();
    await expect(page.locator("#start-give")).toHaveText("Team B berechtigen …");
    await page.locator("#start-give").click();
    await expect(dialog(page)).toContainText("Umgebung: Contoso DEV, Sandbox");
    expect(written(dataverse)).toEqual([]);
    await confirm(page);
    expect(written(dataverse)).toEqual([`POST teams(${TEAM.b})/teamroles_association/$ref`]);

    await expectStages(page, ["done", "done", "done", "open", "later"], "form");
    await expect(page.locator("#stage-form-title")).toBeFocused();
    await expect(page.locator("#guide-hand li").first()).toHaveText("Power Apps öffnen, dann Tabellen → Firma → Formulare.");
    await expect(page.locator("#guide-hand a")).toHaveAttribute("href", "https://make.powerapps.com/");
    await expect(page.locator("#guide-hand code")).toHaveText(["accountid", "account"]);
    place(dataverse);
    await page.locator("#start-form-check").click();
    await settled(page);

    await expectStages(page, ["done", "done", "done", "done", "open"], "trial");
    await expect(page.locator("#stage-trial-title")).toBeFocused();
    await expect(title(page)).toHaveText("Nur noch ein Schritt.");
    dataverse.mention(1, { inApp: "delivered" });
    await page.locator("#start-trial-check").click();
    await settled(page);

    await expect(title(page)).toHaveText("Fertig. Das Feld ist eingerichtet.");
    await expect(title(page)).toBeFocused();
    await expect(page.locator("#panel-overview")).toContainText("Team B kann „Beschreibung“ ab sofort nutzen.");
    await expect(finished(page).locator("dd")).toHaveText(["Formatieren und erwähnen", "In der App", "Team B", "Firma"]);
    expect(written(dataverse), "the page has given one role and nothing else").toHaveLength(1);
    expect(saves(dataverse)).toHaveLength(1);
  });

  test("with the keyboard alone: pick, switch on, confirm", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    const page = await open("start");
    const tabTo = async (id) => {
      for (let count = 0; count < 20 && !(await page.locator(id).evaluate((element) => element === document.activeElement)); count += 1) {
        await page.keyboard.press("Tab");
      }
      await expect(page.locator(id)).toBeFocused();
    };
    await page.locator("#tab-overview").focus();
    await tabTo("#start-table");
    await page.keyboard.type("Firma");
    await expect(page.locator("#start-table")).toHaveValue("account");
    await expect(page.locator("#start-table"), "drawn anew, and still in the hands of the person").toBeFocused();
    await expect(page.locator("#start-field")).toBeEnabled();
    await tabTo("#start-field");
    await page.keyboard.type("Beschreibung");
    await expect(page.locator("#start-field")).toHaveValue("description");
    await settled(page);
    await tabTo("#start-mentions");
    await page.keyboard.press("Space");
    await expect(page.locator("#start-mentions")).not.toBeChecked();
    await tabTo("#start-on");
    await page.keyboard.press("Enter");
    await expect(page.locator("#dialog-cancel"), "Enter by mistake does not save").toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await settled(page);
    expect(dataverse.stored("account", "description").settings).toMatchObject({ enabled: true, markdown: { enabled: true }, mentions: { enabled: false } });
    await expect(page.locator("#stage-team-title")).toBeFocused();
  });

  test("the state comes from Dataverse alone: another browser goes on at the same step", async ({ open, dataverse, page }) => {
    freshlyImported(dataverse);
    switchOn(dataverse);
    await open("start");
    await expectStages(page, ["done", "done", "open", "later", "later"], "team");
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, ""]);
    give(dataverse);
    await page.reload();
    await settled(page);
    await expectStages(page, ["done", "done", "done", "open", "later"], "form");
  });
});

test.describe("step 1, the installation", () => {
  test("broken: only this step is open, and it says what to do without the words of a developer", async ({ open, dataverse }) => {
    switchOn(dataverse);
    dataverse.steps.find(({ name }) => name === "processing").statecode = 1;
    const page = await open("start");
    await expect(title(page)).toHaveText("Mit der Installation stimmt etwas nicht.");
    await expect(stage(page, "installation")).toHaveAttribute("aria-current", "step");
    await expect(stage(page, "installation")).toContainText("Ein Teil von Ayonto Mention fehlt oder ist ausgeschaltet.");
    await expect(stage(page, "installation")).not.toContainText(/Plug-in|processing|Schritt/);
    dataverse.steps.find(({ name }) => name === "processing").statecode = 0;
    await page.locator("#start-again").click();
    await settled(page);
    await expect(stage(page, "installation")).toHaveAttribute("data-state", "done");
  });

  test("a hint is shown, and does not hold anybody up", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    dataverse.solutions[0].ismanaged = false;
    const page = await open("start");
    await expect(stage(page, "installation")).toContainText("Ayonto Mention ist hier als nicht verwaltete Lösung installiert.");
    await expectStages(page, ["done", "open", "later", "later", "later"], "field");
  });
});

test.describe("step 2, the field", () => {
  test("saves its own field and nothing else that waits in „Felder“", async ({ open, dataverse }) => {
    dataverse.store("contact", "description", { enabled: false });
    const page = await open("fields");
    await page.locator("#column-contact-description-switch").click();
    await page.locator("#tab-overview").click();
    await pickField(page);
    await page.locator("#start-on").click();
    await expect(dialog(page)).not.toContainText("Kontakt");
    await confirm(page);
    expect(saves(dataverse).map(({ ayonto_recordtable }) => ayonto_recordtable)).toEqual(["account"]);
    await page.locator("#tab-columns").click();
    await expect(page.locator("#column-contact-description"), "the other wish still waits").toContainText("wird eingeschaltet");
    await page.locator("#columns-discard").click();
    await expectSaved(page);
  });

  test("saves only the three values it shows: the rest of the same field stays in „Felder“, and the page says how much", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    dataverse.store("account", "description", { enabled: false, mentions: { enabled: true } });
    const page = await open("fields");
    await page.locator("#column-account-description-switch").click();
    await page.locator("#setting-mentions-email-enabled").click();
    await page.locator("#setting-mentions-email-senderQueueId").selectOption(QUEUE.support);
    await page.locator("#settings-more-head").click();
    await page.locator("#setting-mentions-maxPerInitiatorPerHour").fill("500");
    await expectChanges(page, 4);

    await page.locator("#tab-overview").click();
    await pickField(page);
    await page.locator("#start-on").click();
    await confirm(page);
    const [saved, ...more] = saves(dataverse).map(({ ayonto_data }) => JSON.parse(ayonto_data));
    expect(more).toEqual([]);
    expect(saved).toMatchObject({ enabled: true, mentions: { enabled: true, email: { enabled: false }, maxPerInitiatorPerHour: 30 } });
    await expect(notice(page)).toContainText("Noch nicht gespeichert: 3 andere Änderungen an diesem Feld. Sie warten unter „Felder“.");
    await expect(page.locator("#stage-team-title"), "the next step all the same").toBeFocused();

    // What waited can be saved as it is: the page's own save in between is nobody else's change.
    await page.locator("#tab-columns").click();
    await expectChanges(page, 3);
    await page.locator("#columns-save").click();
    await confirm(page);
    await expectSaved(page);
    expect(dataverse.stored("account", "description").settings).toMatchObject({
      enabled: true,
      mentions: { maxPerInitiatorPerHour: 500, email: { enabled: true, senderQueueId: QUEUE.support } },
    });
  });

  test("what is stored cannot be saved, and what puts it right already waits: the page leads there and says so", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    dataverse.store("account", "description", { enabled: false, mentions: { enabled: true, email: { enabled: true } } });
    const page = await open("fields");
    await page.locator("#column-account-description-switch").click();
    await page.locator("#setting-mentions-email-senderQueueId").selectOption(QUEUE.support);
    await page.locator("#tab-overview").click();
    await pickField(page);
    await page.locator("#start-on").click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.locator("#panel-columns")).toBeVisible();
    await expect(notice(page)).toContainText("Noch nichts gespeichert. Zum Einschalten gehört auch, was hier schon wartet.");
    expect(saves(dataverse)).toEqual([]);
    await page.locator("#columns-save").click();
    await confirm(page);
    expect(dataverse.stored("account", "description").settings).toMatchObject({ enabled: true, mentions: { email: { senderQueueId: QUEUE.support } } });
  });

  test("neither formatting nor mentions: the page says so instead of offering a button without effect", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    const page = await open("start");
    await pickField(page);
    await page.locator("#start-markdown").click();
    await page.locator("#start-mentions").click();
    await expect(page.locator("#start-nothing")).toHaveText("Schalte mindestens eines davon ein.");
    await expect(page.locator("#start-on")).toHaveCount(0);
    await page.locator("#start-markdown").click();
    await expect(page.locator("#start-on")).toBeEnabled();
  });

  test("saying no saves nothing and keeps what was picked", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    const page = await open("start");
    await pickField(page);
    await page.locator("#start-on").click();
    await page.locator("#dialog-cancel").click();
    await expect(page.locator("#start-on")).toBeFocused();
    await expect(page.locator("#start-field")).toHaveValue("description");
    expect(saves(dataverse)).toEqual([]);
    await page.locator("#tab-columns").click();
    await expectSaved(page);
  });

  test("fields that do not suit cannot be picked, and say why", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    const page = await open("start");
    await page.locator("#start-table").selectOption("account");
    const options = page.locator("#start-field option");
    await expect(options).toHaveText(["Bitte wählen", "Beschreibung", "Firmenname", /nicht geeignet: (Rich-Text|Feldsicherheit)/, /nicht geeignet: (Rich-Text|Feldsicherheit)/]);
    await expect(page.locator("#start-field option:enabled")).toHaveText(["Beschreibung", "Firmenname"]);
  });

  test("two fields of the same name are told apart by their logical names, and only those", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    dataverse.tables[0].columns[1].label = "Beschreibung";
    const page = await open("start");
    await page.locator("#start-table").selectOption("account");
    await expect(page.locator("#start-field option:enabled")).toHaveText(["Beschreibung · description", "Beschreibung · name"]);
    await page.locator("#start-table").selectOption("contact");
    await expect(page.locator("#start-field option:enabled")).toHaveText(["Beschreibung"]);
  });

  test("something stored before stands in the way: the page leads to where it is put right", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    dataverse.store("account", "description", { enabled: false, mentions: { enabled: true, email: { enabled: true } } });
    const page = await open("start");
    await pickField(page);
    await page.locator("#start-on").click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.locator("#panel-columns")).toBeVisible();
    await expect(notice(page)).toContainText("E-Mail ist an, und der Absender fehlt.");
    await expect(page.locator("#setting-mentions-email-senderQueueId")).toBeFocused();
    await page.locator("#setting-mentions-email-senderQueueId").selectOption(QUEUE.support);
    await page.locator("#columns-save").click();
    await confirm(page);
    expect(dataverse.stored("account", "description").settings).toMatchObject({ enabled: true, mentions: { email: { senderQueueId: QUEUE.support } } });
  });

  test("a sender that cannot send is named in the question, although nobody has opened the settings", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    dataverse.mailboxes[0] = mailbox(1, { outgoingemailstatus: 2 });
    dataverse.store("account", "description", { enabled: false, mentions: { enabled: true, email: { enabled: true, senderQueueId: QUEUE.support } } });
    const page = await open("start");
    await pickField(page);
    await page.locator("#start-on").click();
    await expect(dialog(page)).toContainText("Absender Support: Der letzte Test des Postfachs ist gescheitert.");
  });

  test("a field that is on and does nothing is named, and does not count as set up", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true, markdown: { enabled: false }, mentions: { enabled: false } });
    const page = await open("start");
    await expect(page.locator("#panel-overview")).toContainText("Eingeschaltet, aber ohne Wirkung: Beschreibung (Firma).");
    await expect(stage(page, "field")).toHaveAttribute("aria-current", "step");
    await page.locator("#start-idle").click();
    await expect(page.locator("#panel-columns")).toBeVisible();
  });

  test("Dataverse refuses: the page says why, and the step stays", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    const page = await open("start");
    await pickField(page);
    dataverse.tables[0].columns[0].Format = "RichText";
    await page.locator("#start-on").click();
    await confirm(page);
    await expect(notice(page)).toContainText("(COLUMN_NOT_SUPPORTED)");
    await expect(stage(page, "field")).toHaveAttribute("aria-current", "step");
  });
});

test.describe("step 3, the team", () => {
  test("a field that is on although nobody was given a role: this step is next, and it does not say „nobody“", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    switchOn(dataverse);
    place(dataverse);
    dataverse.formatted();
    const page = await open("start");
    await expect(stage(page, "team")).toHaveAttribute("aria-current", "step");
    await expect(page.locator("#check-roles")).toHaveAttribute("data-light", "warning");
    await expect(page.locator("#check-roles")).toContainText("Systemadministratoren arbeiten auch ohne Rolle.");
    await page.locator("#checks-head").click();
    await page.locator("#check-roles-link").click();
    await expect(page.locator("#access-nobody")).toContainText("Systemadministratoren arbeiten auch ohne diese Einstellung.");
    await expect(page.locator(`#team-${TEAM.a}`), "all teams are there at once, and nobody has to look for a filter").toBeVisible();
    await expect(page.locator("#access-teams")).toHaveAttribute("aria-pressed", "true");
  });

  test("the administration role counts, a team without members and a deactivated person do not", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    switchOn(dataverse);
    dataverse.teams.find(({ teamid }) => teamid === TEAM.a).members = 0;
    dataverse.users[0].isdisabled = true;
    dataverse.roles[0].teams = [TEAM.a];
    dataverse.roles[0].users = [id(1, 7)];
    const page = await open("start");
    await expect(stage(page, "team")).toHaveAttribute("aria-current", "step");
    await expect(stage(page, "team")).toContainText("Berechtigt, aber ohne Mitglieder: Team A");
    dataverse.roles[3].teams = [TEAM.b];
    await page.reload();
    await settled(page);
    await expect(stage(page, "team")).toHaveAttribute("data-state", "done");
  });

  test("many teams: a few are offered, and the search finds the others", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    switchOn(dataverse);
    for (let number = 100; number < 130; number += 1) {
      dataverse.teams.push({ ...dataverse.teams[0], teamid: id(3, number), name: `Weiteres ${number}`, members: 1 });
    }
    const page = await open("start");
    const offered = page.locator("[name=start-team]");
    await expect(offered).toHaveCount(6);
    await expect(page.locator(`#start-team-${TEAM.everybody}`), "the team that holds everybody is not among the first").toHaveCount(0);
    await page.locator("#start-team-search").pressSequentially("weiteres 129");
    await expect(offered).toHaveCount(1);
    await expect(page.locator("#start-team-search")).toBeFocused();
    await page.locator("#start-give").click();
    await expect(dialog(page)).toContainText("Weiteres 129 berechtigen?");
  });
});

test.describe("step 4, the form", () => {
  test.beforeEach(({ dataverse }) => {
    freshlyImported(dataverse);
    switchOn(dataverse);
    give(dataverse);
  });

  test("nothing found: the page says what to look at", async ({ open }) => {
    const page = await open("start");
    await page.locator("#start-form-check").click();
    await settled(page);
    await expect(notice(page)).toContainText("„Beschreibung“ trägt noch auf keinem Formular der Tabelle Firma die Komponente Ayonto Mention.");
    await expect(stage(page, "form")).toHaveAttribute("aria-current", "step");
  });

  test("only publishing is missing: that is what the page says", async ({ open, dataverse }) => {
    place(dataverse, "<form></form>", formXml());
    const page = await open("start");
    await page.locator("#start-form-check").click();
    await settled(page);
    await expect(notice(page)).toContainText("Auf dem Formular „Firma“ ist alles gespeichert, aber noch nicht veröffentlicht.");
    expect(written(dataverse)).toEqual([]);
  });

  test("wrong values are put right here, after the question, and the next step follows", async ({ open, dataverse }) => {
    place(dataverse, formXml({ factors: { 0: wrong() } }));
    const page = await open("start");
    await expect(stage(page, "form")).toContainText("Zwei Werte stimmen nicht");
    await expect(page.locator("#guide-hand"), "nobody has to do by hand what the page does").toHaveCount(0);
    await page.locator(`#repair-${FORM.main}-description`).click();
    await expect(dialog(page)).toContainText("Umgebung: Contoso DEV, Sandbox");
    expect(written(dataverse)).toEqual([]);
    await confirm(page);
    expect(written(dataverse)).toEqual([`PATCH systemforms(${FORM.main})`, "POST PublishXml"]);
    await expect(page.locator("#stage-trial-title")).toBeFocused();
  });

  test("production: the way with the solution comes first, the other one is a click away", async ({ open, dataverse }) => {
    dataverse.type = "Customer";
    const page = await open("start");
    await expect(page.locator("#guide-solution")).toBeVisible();
    await expect(page.locator("#guide-hand")).toHaveCount(0);
    await page.locator("#start-way").click();
    await expect(page.locator("#guide-hand")).toBeVisible();
    await expect(page.locator("#start-way")).toBeFocused();
    await page.locator("#start-way").click();
    await expect(page.locator("#guide-solution")).toBeVisible();
  });
});

test.describe("step 5, the trial", () => {
  test.beforeEach(({ dataverse }) => {
    freshlyImported(dataverse);
    give(dataverse);
    place(dataverse);
  });

  test("what counts: a formatted text or a message that was accepted, and never a planted row", async ({ open, dataverse }) => {
    switchOn(dataverse);
    dataverse.formatted("account", "description", { owner: id(1, 9) });
    dataverse.mention(1, { inApp: "delivered", owner: id(1, 9) });
    dataverse.mention(2, { inApp: "pending" });
    const page = await open("start");
    await expect(stage(page, "trial")).toHaveAttribute("aria-current", "step");
    await expect(stage(page, "trial").locator("li").first(), "without this switch no message shows up").toContainText("In-App-Benachrichtigungen");
    await page.locator("#start-trial-check").click();
    await settled(page);
    await expect(notice(page)).toContainText("Noch ist nichts zu sehen.");
    dataverse.formatted();
    await page.locator("#start-trial-check").click();
    await settled(page);
    await expect(title(page)).toHaveText("Fertig. Das Feld ist eingerichtet.");
  });

  test("formatting alone asks for a bold word, and not for a message", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true });
    const page = await open("start");
    await expect(stage(page, "trial")).toContainText("In „Beschreibung“ ein Wort fett setzen und speichern.");
    await expect(stage(page, "trial")).not.toContainText("In-App-Benachrichtigungen");
    await expect(stage(page, "trial")).not.toContainText("echte Nachricht");
  });
});

test.describe("finished", () => {
  test.beforeEach(({ dataverse }) => {
    freshlyImported(dataverse);
    give(dataverse);
    place(dataverse);
    switchOn(dataverse);
    dataverse.formatted();
  });

  test("another field begins at step 2, and can be called off", async ({ open, dataverse }) => {
    const page = await open("start");
    await page.locator("#start-more").click();
    await expect(page.locator("#stage-field-title")).toBeFocused();
    await expect(title(page)).toHaveText("Noch 3 Schritte, dann ist dein nächstes Feld fertig.");
    await expectStages(page, ["done", "open", "done", "later", "later"], "field");
    await page.locator("#start-table").selectOption("account");
    await expect(page.locator("#start-field option", { hasText: "Beschreibung" })).toHaveText("Beschreibung (schon eingeschaltet)");
    await page.locator("#start-back").click();
    await expect(title(page)).toHaveText("Fertig. Das Feld ist eingerichtet.");
    expect(saves(dataverse)).toEqual([]);
  });

  test("„Ändern“ leads to the settings of the field", async ({ open }) => {
    const page = await open("start");
    await page.locator("#finished-account-description-change").click();
    await expect(page.locator("#settings-title")).toHaveText("Beschreibung");
    await expect(page.locator("#settings-title")).toBeFocused();
  });

  test("the hints of the installation are still there", async ({ open, dataverse }) => {
    dataverse.solutions[0].ismanaged = false;
    const page = await open("start");
    await expect(page.locator("#start-hints")).toContainText("nicht verwaltete Lösung");
  });

  test("several fields that are not ready: the one switched on first is next, the others are named", async ({ open, dataverse }) => {
    dataverse.now = "2026-12-23T09:00:00Z";
    dataverse.store("account", "name", { enabled: true });
    dataverse.now = "2026-12-20T09:00:00Z";
    dataverse.store("contact", "description", { enabled: true });
    dataverse.now = "2026-12-24T09:00:00Z";
    const page = await open("start");
    await expect(stage(page, "field")).toContainText("Beschreibung (Kontakt)");
    await expect(page.locator("#start-waiting")).toContainText("Firmenname (Firma)");
    await expect(finished(page), "what is ready stays in sight").toBeVisible();
  });
});

test.describe("whoever may not read something", () => {
  test("hears it at the step, and who can help, and goes on", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    switchOn(dataverse);
    dataverse.denied = ["sdkmessageprocessingsteps", "teams", "roles"];
    const page = await open("start");
    await expectStages(page, ["unknown", "done", "unknown", "open", "later"], "form");
    await expect(stage(page, "installation")).toContainText("nicht prüfbar");
    await expect(stage(page, "installation")).toContainText("Lass eine Systemadministratorin oder einen Systemadministrator nachsehen.");
    await expect(stage(page, "team")).toContainText("Teams berechtigt, wer in der Umgebung Sicherheitsrollen vergeben darf.");
    await expect(stage(page, "team")).toContainText("Du kannst trotzdem weitermachen.");
  });

  test("no forms: the step says so, and the trial is next", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    switchOn(dataverse);
    give(dataverse);
    dataverse.denied = ["systemforms"];
    const page = await open("start");
    await expectStages(page, ["done", "done", "done", "unknown", "open"], "trial");
    await expect(stage(page, "form")).toContainText("Formulare ändert, wer Anpassungen vornehmen darf");
  });

  test("the administration role alone: the trial cannot be seen, so the card is there with the request to look", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    give(dataverse);
    place(dataverse);
    switchOn(dataverse);
    dataverse.me.privileges = { ...MANAGER };
    const page = await open("fields");
    await page.locator("#columns-table").fill("Firma");
    await page.locator("#column-account-description-open").click();
    await settled(page);
    await page.locator("#tab-overview").click();
    await settled(page);
    await expect(page.locator("#start-unseen")).toContainText("Bitte prüfe es selbst:");
    await expect(finished(page)).toBeVisible();
  });

  test("the user role alone: no step to do, and the page says who may", async ({ open, dataverse }) => {
    switchOn(dataverse);
    dataverse.me.privileges = { ...USER };
    const page = await open("start");
    await expect(title(page)).toHaveText("Zum Einrichten fehlen dir die Rechte.");
    await expect(page.locator("[aria-current=step]")).toHaveCount(0);
    await expect(stage(page, "field")).toHaveAttribute("data-state", "unknown");
    await expect(stage(page, "field")).toContainText("Rolle „Ayonto Text – Verwaltung“");
    await expect(page.locator("#panel-overview button.is-primary:visible")).toHaveCount(0);
  });

  test("no right to assign roles or to change forms: read only at that step, with who may", async ({ open, dataverse }) => {
    freshlyImported(dataverse);
    switchOn(dataverse);
    delete dataverse.me.privileges.prvAssignRole;
    delete dataverse.me.privileges.prvWriteSystemForm;
    const page = await open("start");
    await expect(stage(page, "team")).toContainText("Nur lesen. Teams berechtigt, wer in der Umgebung Sicherheitsrollen vergeben darf.");
    await expect(page.locator("#start-give")).toHaveCount(0);
    give(dataverse);
    await page.reload();
    await settled(page);
    await expect(stage(page, "form")).toContainText("Nur lesen. Formulare ändert, wer Anpassungen vornehmen darf");
  });
});

test("taking the settings over from a file: from „Start“ to the preview, and back to the next step", async ({ open, dataverse }) => {
  freshlyImported(dataverse);
  dataverse.type = "Customer";
  const page = await open("start");
  const settings = { enabled: true, mentions: { enabled: true } };
  const file = { format: "ayonto-mention-settings", formatVersion: 1, solutionVersion: "2.1.0.0", columns: [{ table: "account", field: "description", settings }] };
  const choosing = page.waitForEvent("filechooser");
  await page.locator("#start-import").click();
  await (await choosing).setFiles({ name: "settings.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
  await settled(page);
  await expect(page.locator("#panel-columns")).toBeVisible();
  await expect(page.locator("#import-title")).toBeVisible();
  await page.locator("#import-save").click();
  await expect(dialog(page)).toContainText("Du änderst die Produktion: Contoso DEV");
  await confirm(page);
  expect(dataverse.stored("account", "description").settings).toEqual(dataverse.complete(settings));
  await expect(page.locator("#panel-overview")).toBeVisible();
  await expect(stage(page, "team")).toHaveAttribute("aria-current", "step");
  await expect(page.locator("#stage-team-title")).toBeFocused();
});

test("„Felder“ without a field leads to step 2, and offers nothing to somebody who may not", async ({ open, dataverse, page }) => {
  freshlyImported(dataverse);
  await open("fields");
  await expect(page.locator("#fields-add")).toHaveText("Erstes Feld einrichten");
  await page.locator("#fields-add").click();
  await expect(page.locator("#stage-field-title")).toBeFocused();
  dataverse.me.privileges = { ...USER };
  await page.locator("#tab-columns").click();
  await page.reload();
  await settled(page);
  await expect(page.locator("#panel-columns")).toBeVisible();
  await expect(page.locator("#fields-add")).toHaveCount(0);
});

test("called off, the file leads back to „Start“ as well", async ({ open, dataverse }) => {
  freshlyImported(dataverse);
  const page = await open("start");
  const file = { format: "ayonto-mention-settings", formatVersion: 1, solutionVersion: "2.1.0.0", columns: [{ table: "account", field: "description", settings: { enabled: true } }] };
  await page.locator("#settings-file").setInputFiles({ name: "settings.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
  await settled(page);
  await page.locator("#import-cancel").click();
  await expect(page.locator("#panel-overview")).toBeVisible();
  expect(saves(dataverse)).toEqual([]);
});

for (const [language, button] of [["German", "DE"], ["English", "EN"]]) {
  test(`320 pixels wide, in ${language}: no area rolls sideways`, async ({ open, dataverse, page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    dataverse.store("account", "description", { enabled: true, mentions: { enabled: true, share: { enabled: true }, email: { enabled: true, senderQueueId: QUEUE.support } } });
    dataverse.forms.push(form(FORM.compact, "Firma kompakt", formXml({ factors: { 0: wrong() } })));
    await open("start");
    await page.getByRole("button", { name: button, exact: true }).click();
    for (const area of AREAS) {
      await page.locator(`#tab-${area}`).click();
      await settled(page);
      for (const head of await page.locator(`#panel-${area} details:not([open]) > summary`).all()) {
        if (await head.isVisible()) {
          await head.click();
        }
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth), area).toBeLessThanOrEqual(320);
    }
  });
}
