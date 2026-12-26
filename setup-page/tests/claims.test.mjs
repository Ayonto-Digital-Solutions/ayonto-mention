/**
 * What the page claims: a tick, „Fertig“ and „ab sofort“ never come from what is old, missing or unclear.
 * Every state that stands against them is played through here, in both languages.
 */
import { CONTROL, form, FORM, formXml, MANAGER, QUEUE, right, TEAM, USER } from "../mock/example.mjs";
import { checkAgain, dialog, expect, notice, settled, test } from "./fixture.mjs";

const stage = (page, name) => page.locator(`#stage-${name}`);
const title = (page) => page.locator("#start-title");
const overview = (page) => page.locator("#panel-overview");
const card = (page, column = "account-description") => page.locator(`#finished-${column}`);
const ticks = (page) => page.locator("#panel-overview .finished .stage-dot svg");
const stageTick = (page, name) => stage(page, name).locator(".stage-dot svg");

/** Right after the import: nobody has a role, no column is on, and no form carries the control. */
function freshlyImported(dataverse) {
  dataverse.forms = [];
  dataverse.cleanup.lastRunOn = null;
  for (const role of dataverse.roles) {
    Object.assign(role, { teams: [], users: [] });
  }
}

const give = (dataverse, team = TEAM.a) => dataverse.roles[0].teams.push(team);
const switchOn = (dataverse, more = {}) => dataverse.store("account", "description", { enabled: true, mentions: { enabled: true }, ...more });
const place = (dataverse) => (dataverse.forms = [form(FORM.main, "Firma", formXml(), { draft: formXml() })]);
const inherit = (dataverse, value) => dataverse.roles.forEach((role) => (role.isinherited = value));
const noMembers = (dataverse) => (dataverse.teams.find(({ teamid }) => teamid === TEAM.a).members = 0);
const emailOnly = (sender) => ({ mentions: { enabled: true, inApp: { enabled: false }, email: { enabled: true, senderQueueId: sender } } });

/** A field that is switched on, has a team, sits on a form and was used. */
function finishedField(dataverse, more = {}) {
  freshlyImported(dataverse);
  give(dataverse);
  switchOn(dataverse, more);
  place(dataverse);
  dataverse.formatted();
}

async function confirm(page) {
  await page.locator("#dialog-confirm").click();
  await settled(page);
}

async function pickField(page) {
  await page.locator("#start-table").selectOption("account");
  await page.locator("#start-field").selectOption("description");
  await settled(page);
}

const file = (settings) => ({
  name: "ayonto-mention-settings.json",
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify({ format: "ayonto-mention-settings", formatVersion: 1, solutionVersion: "2.1.0.0", columns: [{ table: "account", field: "description", settings }] })),
});

const LANGUAGES = {
  de: {
    locale: "de-DE",
    done: /^Fertig\./,
    now: /ab sofort|sofort damit/,
    signedOut: "Deine Anmeldung ist abgelaufen. Lade die Seite neu.",
    noRight: "Dir fehlt das Recht dafür.",
    listFailed: "Die Liste der eingeschalteten Felder ließ sich nicht lesen",
    again: "Noch einmal versuchen",
    notAll: "Der Stand ließ sich nicht vollständig prüfen.",
    these: "Fertig. Diese Felder sind eingerichtet.",
    noTable: "In dieser Umgebung fehlt die Tabelle „Rich-Text-Anhang“. Bilder lassen sich dann nicht einfügen.",
    images: "Bilder einfügen",
    willBeOn: "Eingeschaltet werden: Text formatieren, Personen mit @ erwähnen.",
    notInherited: "Die Mitglieder berechtigter Teams können die Felder noch nicht benutzen.",
    howToInherit: "Rechtevererbung des Mitglieds",
    mayUseAfter: "dürfen danach die Felder benutzen",
    empty: "Darf die Felder benutzen, hat aber keine Mitglieder: Team A",
    nobody: "Noch darf kein Team die Felder benutzen.",
    nobodyYet: "Noch keines",
    noSender: "Für E-Mails ist kein Absender gewählt.",
    setting: "Fast fertig. Eine Einstellung fehlt noch.",
    points: "Fast fertig. 2 Punkte sind noch zu prüfen.",
    cleanup: "Öffne unter „Felder“ ein eingeschaltetes Feld und klicke auf „Jetzt prüfen“.",
    done1: "Fertig. Das Feld ist eingerichtet.",
  },
  en: {
    locale: "en-US",
    done: /^Done\./,
    now: /from now on|right away/,
    signedOut: "Your sign-in has expired. Reload the page.",
    noRight: "You lack the right to do this.",
    listFailed: "The list of fields that are switched on could not be read",
    again: "Try again",
    notAll: "Not everything could be checked.",
    these: "Done. These fields are set up.",
    noTable: "This environment lacks the table “Rich Text Attachment”. Images cannot be added without it.",
    images: "Add images",
    willBeOn: "Switching on: Format text, Mention people with @.",
    notInherited: "Members of teams with access cannot use the fields yet.",
    howToInherit: "Member's privilege inheritance",
    mayUseAfter: "may use the fields after",
    empty: "Has access, but has no members: Team A",
    nobody: "No team has access yet.",
    nobodyYet: "None yet",
    noSender: "No sender is chosen for e-mails.",
    setting: "Almost done. One setting is still missing.",
    points: "Almost done. 2 points are still to be checked.",
    cleanup: "Open a field that is switched on under “Fields” and choose “Check now”.",
    done1: "Done. The field is set up.",
  },
};

for (const [language, t] of Object.entries(LANGUAGES)) {
  test.describe(language, () => {
    test.use({ locale: t.locale });

    test("when everything is read and right, there is a tick, „done“ and „from now on“", async ({ open, dataverse }) => {
      finishedField(dataverse);
      const page = await open("start");
      await expect(title(page)).toHaveText(t.done1);
      await expect(ticks(page)).toHaveCount(1);
      await expect(overview(page)).toContainText(t.now);
    });

    /** What stands against it: how to get there, and the steps that must have no tick either. */
    const states = {
      "the list could not be read again": [{}, async (dataverse, page) => {
        dataverse.next(/^GET ayonto_texts$/, { status: 500, message: "x" });
        await checkAgain(page);
      }],
      "the sign-in expired while the list was read again": [{}, async (dataverse, page) => {
        dataverse.next(/^GET ayonto_texts$/, { status: 401, message: "x" });
        await checkAgain(page);
      }],
      "the roles cannot be read": [{ before: (d) => d.next(/^GET roles/, { status: 403, message: "x" }, 9) }],
      "the sign-in had expired when the roles were read": [{ before: (d) => d.next(/^GET roles/, { status: 401, message: "x" }, 9) }],
      "the member's inheritance is off": [{ before: (d) => inherit(d, 0), noTick: ["team"] }],
      "the table for images is missing": [{ more: { images: { enabled: true } }, before: (d) => (d.richTextFiles = null) }],
      "the table for images could not be read": [{ more: { images: { enabled: true } }, before: (d) => d.next(/msdyn_richtextfile/, { status: 500, message: "x" }, 9) }],
      "the sender of the only message is gone": [{ more: emailOnly(QUEUE.nowhere) }],
      "no sender is chosen for the only message": [{ more: emailOnly("") }],
      "the team has no members": [{ before: noMembers, noTick: ["team"] }],
      "the members of the team could not be counted": [{ before: (d) => d.next(/teammembership_association/, { status: 500, message: "x" }, 9), noTick: ["team"] }],
      "a step of the installation is switched off": [{ before: (d) => (d.steps[0].statecode = 1) }],
      "the forms could not be read": [{ before: (d) => d.next(/^GET systemforms/, { status: 500, message: "x" }, 9), noTick: ["form"] }],
    };
    for (const [name, [{ more, before, noTick = [] }, after]] of Object.entries(states)) {
      test(`${name}: no tick, no „done“ and no „from now on“`, async ({ open, dataverse }) => {
        finishedField(dataverse, more);
        before?.(dataverse);
        const page = await open("start");
        await after?.(dataverse, page);
        await expect(title(page)).not.toHaveText(t.done);
        await expect(ticks(page)).toHaveCount(0);
        await expect(overview(page)).not.toContainText(t.now);
        for (const step of noTick) {
          await expect(stageTick(page, step), `no tick on step ${step}`).toHaveCount(0);
        }
      });
    }

    test("the list could not be read again: the finished view says so, and reads it once more", async ({ open, dataverse }) => {
      finishedField(dataverse);
      const page = await open("start");
      dataverse.next(/^GET ayonto_texts$/, { status: 500, message: "x" });
      await checkAgain(page);
      await expect(title(page)).toHaveText(t.notAll);
      await expect(overview(page)).toContainText(t.listFailed);
      await expect(card(page).locator(".stage-dot")).toHaveText("?");
      await page.getByRole("button", { name: t.again }).click();
      await settled(page);
      await expect(title(page)).toHaveText(t.done1);
      await expect(ticks(page)).toHaveCount(1);
      await expect(title(page)).toBeFocused();
    });

    test("only some fields can be seen: the page does not speak of all of them", async ({ open, dataverse }) => {
      finishedField(dataverse);
      dataverse.store("contact", "description", { enabled: true, mentions: { enabled: true } });
      dataverse.forms.push(form(FORM.sales, "Kontakt", formXml({ factors: { 0: right("contactid", "contact") } }), { objecttypecode: "contact" }));
      dataverse.formatted("contact");
      dataverse.me.privileges = { ...MANAGER };
      const page = await open("fields");
      for (const [table, column] of [["Firma", "account-description"], ["Kontakt", "contact-description"]]) {
        await page.locator("#columns-table").fill(table);
        await page.locator(`#column-${column}-open`).click();
        await settled(page);
      }
      await page.locator("#tab-overview").click();
      await settled(page);
      await expect(page.locator(".finished")).toHaveCount(2);
      await expect(title(page)).not.toContainText(t.done1);
      await expect(title(page)).not.toContainText(language === "de" ? "Alle Felder" : "All fields");
    });

    test("an expired sign-in is not told as a missing right, and the step stays open", async ({ open, dataverse }) => {
      freshlyImported(dataverse);
      switchOn(dataverse);
      dataverse.next(/^GET teams/, { status: 401, message: "x" }, 9);
      const page = await open("start");
      await expect(stage(page, "team")).toContainText(t.signedOut);
      await expect(stage(page, "team")).not.toContainText(t.noRight);
      await expect(stage(page, "team")).toHaveAttribute("aria-current", "step");
      await expect(page.locator("#retry-team")).toBeVisible();
    });

    test("an expired sign-in on the installation is told there", async ({ open, dataverse }) => {
      freshlyImported(dataverse);
      dataverse.next(/^GET sdkmessageprocessingsteps/, { status: 401, message: "x" }, 9);
      const page = await open("start");
      await expect(stage(page, "installation")).toContainText(t.signedOut);
      await expect(stage(page, "installation")).toHaveAttribute("aria-current", "step");
    });

    test("without the table for images, the question, step 2 and the card say so and promise no images", async ({ open, dataverse }) => {
      freshlyImported(dataverse);
      dataverse.richTextFiles = null;
      dataverse.store("account", "description", { enabled: false, mentions: { enabled: true }, images: { enabled: true } });
      const page = await open("start");
      await pickField(page);
      await expect(stage(page, "field")).toContainText(t.noTable);
      await page.locator("#start-on").click();
      await expect(dialog(page)).toContainText(t.willBeOn);
      await expect(dialog(page)).toContainText(t.noTable);
      await confirm(page);

      give(dataverse);
      place(dataverse);
      dataverse.formatted();
      await checkAgain(page);
      await expect(card(page)).toContainText(t.noTable);
      await expect(card(page).locator("dd").first()).not.toContainText(language === "de" ? "Bilder" : "images");
      await expect(card(page).locator(".stage-dot")).toHaveText("!");
    });

    test("without the table for images, the question before a file is taken over says so too", async ({ open, dataverse }) => {
      freshlyImported(dataverse);
      dataverse.richTextFiles = null;
      const page = await open("start");
      await page.locator("#settings-file").setInputFiles(file({ enabled: true, images: { enabled: true } }));
      await settled(page);
      await page.locator("#import-save").click();
      await expect(dialog(page)).toContainText(t.noTable);
    });

    test("without the member's inheritance, step 3 is the one next step, with no tick, and step 1 keeps quiet", async ({ open, dataverse }) => {
      freshlyImported(dataverse);
      switchOn(dataverse);
      give(dataverse);
      inherit(dataverse, 0);
      const page = await open("start");
      await expect(stage(page, "team")).toHaveAttribute("aria-current", "step");
      await expect(stageTick(page, "team")).toHaveCount(0);
      await expect(stage(page, "team")).toContainText(t.notInherited);
      await expect(stage(page, "team")).toContainText(t.howToInherit);
      await expect(stage(page, "installation")).not.toContainText(t.notInherited);
      await expect(page.locator("#panel-overview button.is-primary:visible")).toHaveAttribute("id", "start-setting-check");

      await page.locator("#tab-access").click();
      await settled(page);
      await expect(page.locator("#panel-access")).toContainText(t.notInherited);
      await page.locator("#access-teams").click();
      await page.locator(`#team-${TEAM.b}-user`).click();
      await expect(dialog(page)).toContainText(t.notInherited);
      await expect(dialog(page)).not.toContainText(t.mayUseAfter);
      await page.locator("#dialog-cancel").click();

      await page.locator("#tab-overview").click();
      inherit(dataverse, 1);
      await page.locator("#start-setting-check").click();
      await settled(page);
      await expect(stageTick(page, "team")).toHaveCount(1);
      await expect(stage(page, "form")).toHaveAttribute("aria-current", "step");
      await expect(page.locator("#stage-form-title")).toBeFocused();
    });

    test("without the member's inheritance, the dialog for a first team says so before it is given", async ({ open, dataverse }) => {
      freshlyImported(dataverse);
      switchOn(dataverse);
      inherit(dataverse, 0);
      const page = await open("start");
      await expect(stage(page, "team")).not.toContainText(t.notInherited);
      await page.locator(`#start-team-${TEAM.a}`).check();
      await page.locator("#start-give").click();
      await expect(dialog(page)).toContainText(t.notInherited);
      await expect(dialog(page)).not.toContainText(t.mayUseAfter);
      await confirm(page);
      await expect(stage(page, "team")).toHaveAttribute("aria-current", "step");
      await expect(stageTick(page, "team")).toHaveCount(0);
    });

    test("when all else is done, the setting is said once, under the title", async ({ open, dataverse }) => {
      finishedField(dataverse);
      inherit(dataverse, 0);
      const page = await open("start");
      await expect(title(page)).toHaveText(t.setting);
      await expect(page.locator("#start-hints")).toContainText(t.notInherited);
      await expect(page.locator("#start-hints")).toContainText(t.howToInherit);
    });

    test("a person with a role of their own and no team: the inheritance does not matter", async ({ open, dataverse }) => {
      finishedField(dataverse);
      dataverse.roles[0].teams = [];
      dataverse.roles[0].users.push(dataverse.users[0].systemuserid);
      inherit(dataverse, 0);
      const page = await open("start");
      await expect(title(page)).toHaveText(t.done1);
      await expect(overview(page)).not.toContainText(t.notInherited);
    });

    test("a team without members: Zugriff names it, and says nothing else of nobody", async ({ open, dataverse }) => {
      finishedField(dataverse);
      noMembers(dataverse);
      const page = await open("access");
      await expect(page.locator("#panel-access")).toContainText(t.empty);
      await expect(page.locator("#panel-access")).not.toContainText(t.nobody);
    });

    test("a team without members: somebody without the right is told why, not to have a team added", async ({ open, dataverse }) => {
      finishedField(dataverse);
      noMembers(dataverse);
      delete dataverse.me.privileges.prvAssignRole;
      const page = await open("start");
      await expect(page.locator("#start-missing")).toContainText(t.empty);
      await expect(card(page)).toContainText(t.empty);
      await expect(card(page)).not.toContainText(t.nobodyYet);
      await page.locator("#start-team-check").click();
      await settled(page);
      await expect(notice(page)).toContainText(t.empty);
      await expect(notice(page)).not.toContainText(t.nobody);
    });

    test("no sender for the only message: the card says it", async ({ open, dataverse }) => {
      finishedField(dataverse, emailOnly(""));
      const page = await open("start");
      await expect(card(page)).toContainText(t.noSender);
      await expect(card(page).locator(".stage-dot")).toHaveText("!");
    });

    test("points that are left to the person are counted without asking them to do the impossible", async ({ open, dataverse }) => {
      freshlyImported(dataverse);
      switchOn(dataverse);
      dataverse.formatted();
      dataverse.denied = ["teams", "systemforms"];
      const page = await open("start");
      await expect(title(page)).toHaveText(t.points);
    });

    test("the checks say what to do for a column that cannot be asked about", async ({ open, dataverse }) => {
      dataverse.me.privileges = { ...USER };
      const page = await open("start");
      await page.locator("#checks-head").click();
      await expect(page.locator("#check-cleanup")).toContainText(t.cleanup);
    });
  });
}

/**
 * The check of the technical state reads the roles without their holders, „Zugriff“ and step 3 with them:
 * two reads, and each can fail without the other.
 */
const failRoleCheck = (page, status) =>
  page.route(
    (url) => url.pathname.endsWith("/roles") && !decodeURIComponent(url.search).includes("$expand"),
    (route) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ error: { code: "x", message: "x" } }) }),
  );

const NEIGHBOURS = {
  de: {
    locale: "de-DE",
    unchecked: "Ob die Mitglieder berechtigter Teams die Felder benutzen können, ließ sich nicht prüfen.",
    unseen: "Ob die Mitglieder berechtigter Teams die Felder benutzen können, siehst du mit deinen Rechten nicht.",
    uncounted: "Ob die berechtigten Teams Mitglieder haben, siehst du mit deinen Rechten nicht.",
    ready: "Schon fertig",
    openPoints: "Eingerichtet, mit offenen Punkten",
    onlySetting: "Wartet nur noch auf eine Einstellung",
    addMembers: "Füge einem berechtigten Team Mitglieder hinzu.",
    giveTeam: "Team berechtigen",
    adminNotYet: "Die Mitglieder berechtigter Teams können die Felder noch nicht einrichten.",
    adminNote: "Alle Mitglieder schalten dann",
    pick: "Wähle Tabelle und Feld selbst.",
    notAll: "Der Stand ließ sich nicht vollständig prüfen.",
    done1: "Fertig. Das Feld ist eingerichtet.",
    unreadableForm: "Mindestens ein Formular ließ sich nicht auswerten.",
  },
  en: {
    locale: "en-US",
    unchecked: "Whether members of teams with access can use the fields could not be checked.",
    unseen: "With your rights you cannot see whether members of teams with access can use the fields.",
    uncounted: "With your rights you cannot see whether the teams with access have members.",
    ready: "Already finished",
    openPoints: "Set up, with open points",
    onlySetting: "Only waiting for a setting",
    addMembers: "Add members to a team with access.",
    giveTeam: "Give a team access",
    adminNotYet: "Members of teams with access cannot set up the fields yet.",
    adminNote: "Every member then switches",
    pick: "Pick the table and the field yourself.",
    notAll: "Not everything could be checked.",
    done1: "Done. The field is set up.",
    unreadableForm: "At least one form could not be evaluated.",
  },
};

for (const [language, t] of Object.entries(NEIGHBOURS)) {
  test.describe(`${language}, neighbours of these`, () => {
    test.use({ locale: t.locale });

    for (const [status, sentence] of [[500, t.unchecked], [403, t.unseen]]) {
      test(`only the check of the member's inheritance answers ${status}: step 3 has no tick, and „Zugriff“ says so`, async ({ open, dataverse, page }) => {
        freshlyImported(dataverse);
        switchOn(dataverse);
        give(dataverse);
        await failRoleCheck(page, status);
        await open("start");
        await expect(stage(page, "team").locator(".stage-state, .stage-body").first()).toBeAttached();
        await expect(stageTick(page, "team")).toHaveCount(0);
        if (status === 500) {
          await expect(page.locator("#retry-team")).toBeVisible();
        } else {
          await expect(stage(page, "team")).toContainText(sentence);
        }
        await page.locator("#tab-access").click();
        await settled(page);
        await expect(page.locator("#panel-access")).toContainText(t.unchecked);
      });

      test(`only the check of the member's inheritance answers ${status} on a finished field: no „done“ and no tick`, async ({ open, dataverse, page }) => {
        finishedField(dataverse);
        await failRoleCheck(page, status);
        await open("start");
        await expect(title(page)).not.toHaveText(/^(Fertig|Done)\./);
        await expect(ticks(page)).toHaveCount(0);
        await expect(stageTick(page, "team")).toHaveCount(0);
      });
    }

    test("the check of the inheritance fails right after a team was given the role: no tick at step 3", async ({ open, dataverse, page }) => {
      freshlyImported(dataverse);
      switchOn(dataverse);
      await open("start");
      await page.locator(`#start-team-${TEAM.a}`).check();
      await failRoleCheck(page, 500);
      await page.locator("#start-give").click();
      await confirm(page);
      await expect(page.locator("#retry-team")).toBeVisible();
      await expect(stageTick(page, "team")).toHaveCount(0);
    });

    test("members that may not be counted: step 3 does not say the teams cannot be seen", async ({ open, dataverse, page }) => {
      finishedField(dataverse);
      dataverse.next(/teammembership_association/, { status: 403, message: "x" }, 9);
      await open("start");
      await expect(overview(page)).toContainText(t.uncounted);
    });

    test("„Weiteres Feld einrichten“ over a field with an open point does not call it finished", async ({ open, dataverse, page }) => {
      finishedField(dataverse);
      dataverse.denied = ["systemforms"];
      await open("start");
      await page.locator("#start-more").click();
      await expect(overview(page).getByRole("heading", { name: t.openPoints })).toBeVisible();
      await expect(overview(page)).not.toContainText(t.ready);
    });

    test("the setting is called the only thing that is waited for only where it is", async ({ open, dataverse, page }) => {
      finishedField(dataverse);
      inherit(dataverse, 0);
      await open("start");
      await page.locator("#start-more").click();
      await expect(overview(page).getByRole("heading", { name: t.onlySetting })).toBeVisible();

      dataverse.next(/^GET ayonto_texts$/, { status: 500, message: "x" });
      await checkAgain(page);
      await expect(overview(page).getByRole("heading", { name: t.openPoints })).toBeVisible();
      await expect(overview(page)).not.toContainText(t.onlySetting);
    });

    test("for an empty team the technical check says to add members, not to give a team access", async ({ open, dataverse, page }) => {
      finishedField(dataverse);
      noMembers(dataverse);
      await open("start");
      await page.locator("#checks-head").click();
      await expect(page.locator("#check-roles")).toContainText(t.addMembers);
      await expect(page.locator("#check-roles")).not.toContainText(t.giveTeam);
    });

    test("without the member's inheritance, the dialog for the administering role promises nothing about everybody", async ({ open, dataverse, page }) => {
      freshlyImported(dataverse);
      switchOn(dataverse);
      inherit(dataverse, 0);
      await open("access");
      await page.locator("#access-teams").click();
      await page.locator(`#team-${TEAM.a}-admin`).click();
      await expect(dialog(page)).toContainText(t.adminNotYet);
      await expect(dialog(page)).not.toContainText(t.adminNote);
    });

    test("where the list is merely not visible, the finished view asks nobody to pick a field", async ({ open, dataverse, page }) => {
      finishedField(dataverse);
      dataverse.me.privileges = { ...MANAGER };
      await open("fields");
      await page.locator("#columns-table").fill("Firma");
      await page.locator("#column-account-description-open").click();
      await settled(page);
      await page.locator("#tab-overview").click();
      await settled(page);
      await expect(page.locator(".finished")).toHaveCount(1);
      await expect(overview(page)).not.toContainText(t.pick);
    });

    test("while the list is read once more, what was known stays old: no tick and no „done“", async ({ open, dataverse, page }) => {
      finishedField(dataverse);
      await open("start");
      dataverse.next(/^GET ayonto_texts$/, { status: 500, message: "x" });
      await checkAgain(page);
      await expect(title(page)).toHaveText(t.notAll);

      let release = () => {};
      const held = new Promise((resolve) => (release = () => resolve(undefined)));
      await page.route(
        (url) => url.pathname.endsWith("/ayonto_texts"),
        async (route) => {
          if (route.request().method() === "GET") {
            await held;
          }
          await route.fallback();
        },
      );
      await page.locator("#retry-list").click();
      // Changing tabs draws the page anew while the answer is still out.
      await page.locator("#tab-access").click();
      await page.locator("#tab-overview").click();
      await expect(title(page)).toHaveText(t.notAll);
      await expect(ticks(page)).toHaveCount(0);
      release();
      await expect(title(page)).toHaveText(t.done1);
    });

    test("where the list could not be read, the bar above the steps has no green for the field", async ({ open, dataverse, page }) => {
      freshlyImported(dataverse);
      switchOn(dataverse);
      await open("start");
      const field = page.locator("#panel-overview .progress span").nth(1);
      await expect(field).toHaveClass(/is-done/);
      dataverse.next(/^GET ayonto_texts$/, { status: 500, message: "x" });
      await checkAgain(page);
      await expect(field).not.toHaveClass(/is-done/);
    });

    test("a form nobody can read beside a right one: no tick and no „done“", async ({ open, dataverse, page }) => {
      finishedField(dataverse);
      const unreadable = `<form><controlDescriptions><customControl name="${CONTROL}"></form>`;
      dataverse.forms.push(form(FORM.compact, "Kompakt", unreadable, { draft: unreadable }));
      await open("start");
      await expect(title(page)).toHaveText(t.notAll);
      await expect(ticks(page)).toHaveCount(0);
      await expect(card(page)).toContainText(t.unreadableForm);
    });

    test("a form nobody can read beside a right one: the step „Form“ has no tick either", async ({ open, dataverse, page }) => {
      freshlyImported(dataverse);
      give(dataverse);
      switchOn(dataverse);
      place(dataverse);
      const unreadable = `<form><controlDescriptions><customControl name="${CONTROL}"></form>`;
      dataverse.forms.push(form(FORM.compact, "Kompakt", unreadable, { draft: unreadable }));
      await open("start");
      await expect(stage(page, "form").locator(".stage-dot")).toHaveText("?");
      await expect(stageTick(page, "form")).toHaveCount(0);
    });

    test("while the columns are read one by one, an earlier failure stays: no tick and no „done“", async ({ open, dataverse, page }) => {
      finishedField(dataverse);
      await open("start");
      await expect(title(page)).toHaveText(t.done1);
      const answer = (status) => ({ status, contentType: "application/json", body: JSON.stringify({ error: { code: "x", message: "x" } }) });
      let fails = true;
      let release = () => {};
      let held = Promise.resolve();
      // The list of the settings is refused from now on, so every column the page knows is read on its own.
      await page.route(
        (url) => url.pathname.endsWith("/ayonto_texts"),
        async (route) => {
          const request = route.request();
          if (request.method() === "GET") {
            return decodeURIComponent(request.url()).includes("_ownerid_value") ? route.fulfill(answer(403)) : route.fallback();
          }
          if (request.postDataJSON()?.ayonto_requestkind === SETTINGS_READ) {
            if (fails) {
              return route.fulfill(answer(500));
            }
            await held;
          }
          return route.fallback();
        },
      );
      await checkAgain(page);
      await expect(title(page)).toHaveText(t.notAll);
      fails = false;
      held = new Promise((resolve) => (release = () => resolve(undefined)));
      await page.locator("#retry-list").click();
      await page.locator("#tab-access").click();
      await page.locator("#tab-overview").click();
      await expect(title(page)).toHaveText(t.notAll);
      await expect(ticks(page)).toHaveCount(0);
      release();
      await settled(page);
      // Every column has been read: the problem is over, whatever else the refused list leaves open.
      await expect(title(page)).not.toHaveText(t.notAll);
      await expect(page.locator("#retry-list")).toHaveCount(0);
    });

    test("where one of the two roles is missing, step 3 does not blame the reader's rights", async ({ open, dataverse, page }) => {
      freshlyImported(dataverse);
      switchOn(dataverse);
      give(dataverse);
      // Without „Verwaltung“, in every unit.
      const lost = dataverse.roles[1].name;
      dataverse.roles = dataverse.roles.filter(({ name }) => name !== lost);
      await open("start");
      await expect(stage(page, "team")).toContainText(t.unchecked);
      await expect(stage(page, "team")).not.toContainText(t.unseen);
    });
  });
}

const SETTINGS_READ = 141440001;

test("a word of 45 letters in a team's name does not push „Start“ wider than a small phone", async ({ open, dataverse, page }) => {
  finishedField(dataverse);
  dataverse.teams.find(({ teamid }) => teamid === TEAM.a).name = "Vertriebsinnendienstgebietsverantwortlichteam";
  await page.setViewportSize({ width: 320, height: 700 });
  await open("start");
  await expect(title(page)).toHaveText("Fertig. Das Feld ist eingerichtet.");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
