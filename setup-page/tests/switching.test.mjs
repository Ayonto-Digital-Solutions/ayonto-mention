/**
 * What step 2 and the questions before a save do to what is there already: a running field is not saved
 * from „Start“, what goes off is named, and the own try is never somebody else's.
 */
import { form, FORM, formXml, MANAGER, TEAM } from "../mock/example.mjs";
import { checkAgain, dialog, expect, expectChanges, expectSaved, notice, pickTable, saves, settled, showColumn, test } from "./fixture.mjs";

const stage = (page, name) => page.locator(`#stage-${name}`);

function freshlyImported(dataverse) {
  dataverse.forms = [];
  dataverse.cleanup.lastRunOn = null;
  for (const role of dataverse.roles) {
    Object.assign(role, { teams: [], users: [] });
  }
}

const switchOn = (dataverse, more = {}) => dataverse.store("account", "description", { enabled: true, mentions: { enabled: true }, ...more });

function finishedField(dataverse) {
  freshlyImported(dataverse);
  dataverse.roles[0].teams.push(TEAM.a);
  switchOn(dataverse);
  dataverse.forms = [form(FORM.main, "Firma", formXml(), { draft: formXml() })];
  dataverse.formatted();
}

async function pickField(page, table = "account", field = "description") {
  await page.locator("#start-table").selectOption(table);
  await page.locator("#start-field").selectOption(field);
  await settled(page);
}

async function confirm(page) {
  await page.locator("#dialog-confirm").click();
  await settled(page);
}

const SAVE = 141440010;

/** The save arrives, and nothing that would tell so gets through: the page cannot know. */
function loseTheSave(dataverse) {
  dataverse.next(
    /^POST ayonto_texts$/,
    (call) => {
      if (call.body.ayonto_requestkind === SAVE) {
        dataverse.next(/ayonto_texts/, "refuse", 30);
      }
    },
    100,
  );
}

const file = (settings) => ({
  name: "settings.json",
  mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify({ format: "ayonto-mention-settings", formatVersion: 1, solutionVersion: "2.1.0.0", columns: [{ table: "account", field: "description", settings }] })),
});

const LANGUAGES = {
  de: { locale: "de-DE", already: "Dieses Feld ist schon eingeschaltet.", next: "Weiter", change: "Ändern", stops: "Ausgeschaltet werden: Personen mit @ erwähnen.", images: "Bilder einfügen", other: "Jemand anderes", unclear: "Unklar: Beschreibung (Firma)." },
  en: { locale: "en-US", already: "This field is switched on already.", next: "Go on", change: "Change", stops: "Switching off: Mention people with @.", images: "Add images", other: "Somebody else", unclear: "Unclear: Beschreibung (Firma)." },
};

for (const [language, t] of Object.entries(LANGUAGES)) {
  test.describe(language, () => {
    test.use({ locale: t.locale });

    test("without the list, a field that runs already is picked: step 2 saves nothing and offers two ways", async ({ open, dataverse }) => {
      finishedField(dataverse);
      dataverse.store("account", "name", { enabled: true, mentions: { enabled: true } });
      dataverse.me.privileges = { ...MANAGER };
      // Without the list the page knows no field yet: „Start“ stands at step 2.
      const page = await open("start");
      await pickField(page, "account", "name");
      await expect(stage(page, "field")).toContainText(t.already);
      await expect(page.locator("#start-on")).toHaveCount(0);
      await expect(page.locator("#start-mentions")).toHaveCount(0);
      await expect(page.locator("#start-next")).toHaveText(t.next);
      await expect(page.locator("#start-change")).toHaveText(t.change);
      expect(saves(dataverse)).toEqual([]);
    });

    test("the picked field turns out to run: nothing is saved, and „Ändern“ opens it", async ({ open, dataverse }) => {
      finishedField(dataverse);
      const page = await open("start");
      await page.locator("#start-more").click();
      await pickField(page, "account", "name");
      dataverse.store("account", "name", { enabled: true, mentions: { enabled: true } });
      await checkAgain(page);
      await expect(stage(page, "field")).toContainText(t.already);
      await page.locator("#start-change").click();
      await settled(page);
      await expect(page.locator("#settings-title")).toBeFocused();
      await expect(page.locator("#column-account-name-switch")).toBeChecked();
      expect(saves(dataverse)).toEqual([]);
    });

    test("„Weiter“ on a running field goes to the step that is open", async ({ open, dataverse }) => {
      freshlyImported(dataverse);
      dataverse.roles[0].teams.push(TEAM.a);
      dataverse.me.privileges = { ...MANAGER };
      dataverse.store("account", "description", { enabled: true, mentions: { enabled: true } });
      const page = await open("start");
      await pickField(page);
      await expect(stage(page, "field")).toContainText(t.already);
      await page.locator("#start-next").click();
      await settled(page);
      await expect(page.locator("#stage-form-title")).toBeFocused();
      expect(saves(dataverse)).toEqual([]);
    });

    test("a field that is on and does nothing yet is picked: the one way is „Ändern“", async ({ open, dataverse }) => {
      freshlyImported(dataverse);
      dataverse.store("account", "description", { enabled: true, markdown: { enabled: false } });
      const page = await open("start");
      await pickField(page);
      await expect(stage(page, "field")).toContainText(t.already);
      await expect(page.locator("#start-next")).toHaveCount(0);
      await expect(page.locator("#start-change")).toHaveClass(/is-primary/);
    });

    test("a field that was set up before is switched on without mentions: the question names what goes off", async ({ open, dataverse }) => {
      freshlyImported(dataverse);
      dataverse.store("account", "description", { enabled: false, mentions: { enabled: true } });
      const page = await open("start");
      await pickField(page);
      await page.locator("#start-mentions").click();
      await page.locator("#start-on").click();
      await expect(dialog(page)).toContainText(t.stops);
    });

    test("a file switches mentions off on a running field: the question names what goes off", async ({ open, dataverse }) => {
      freshlyImported(dataverse);
      switchOn(dataverse);
      const page = await open("start");
      await page.locator("#settings-file").setInputFiles(file({ enabled: true, mentions: { enabled: false } }));
      await settled(page);
      await page.locator("#import-save").click();
      await expect(dialog(page)).toContainText(t.stops);
    });

    test("in „Felder“, formatting goes off and takes images with it: both are named", async ({ open, dataverse }) => {
      freshlyImported(dataverse);
      switchOn(dataverse, { images: { enabled: true } });
      const page = await open("fields");
      await page.locator("#column-account-description-open").click();
      await settled(page);
      await page.locator("#column-account-description-markdown").click();
      await page.locator("#columns-save").click();
      await expect(dialog(page)).toContainText(t.images);
    });

    test("after an unclear save that arrived, another try is not taken for somebody else's", async ({ open, dataverse, offences }) => {
      freshlyImported(dataverse);
      const page = await open("start");
      await pickField(page);
      await page.locator("#start-on").click();
      loseTheSave(dataverse);
      // The request rows whose answers were kept from the page stay behind.
      offences.leftovers = 2;
      await confirm(page);
      await expect(notice(page), "nobody knows what became of the try").toContainText(t.unclear);
      dataverse.recover();
      await page.locator("#start-on").click();
      await settled(page);
      // The read before the question finds the try there, so „Start“ goes on.
      await expect(dialog(page)).toBeHidden();
      await expect(stage(page, "team")).toHaveAttribute("aria-current", "step");
      await expect(page.locator("#stage-team-title")).toBeFocused();
      await expect(page.locator("#panel-overview")).not.toContainText(t.other);
    });

    test("an unclear save that arrived with less than is picked now: step 2 says that the field is on", async ({ open, dataverse, offences }) => {
      freshlyImported(dataverse);
      const page = await open("start");
      await pickField(page);
      await page.locator("#start-mentions").uncheck();
      await page.locator("#start-on").click();
      loseTheSave(dataverse);
      await confirm(page);
      dataverse.recover();
      await page.locator("#start-mentions").check();
      await page.locator("#start-on").click();
      await settled(page);
      await expect(stage(page, "field")).toContainText(t.already);
      await expect(page.locator("#start-change")).toBeVisible();
      offences.leftovers = dataverse.requestRows().length;
    });

    test("somebody who went to „Zugriff“ while step 2 reads again is asked nothing", async ({ open, dataverse, page }) => {
      freshlyImported(dataverse);
      let offline = false;
      let release = () => {};
      let held = Promise.resolve();
      let lost = false;
      await page.route(
        (url) => url.pathname.endsWith("/ayonto_texts"),
        async (route) => {
          // The first save never arrives, and nothing that would tell so gets through either.
          if (!lost && route.request().method() === "POST" && route.request().postDataJSON()?.ayonto_requestkind === SAVE) {
            [lost, offline] = [true, true];
          }
          if (offline) {
            return route.abort();
          }
          await held;
          return route.fallback();
        },
      );
      await open("start");
      await pickField(page);
      await page.locator("#start-on").click();
      await confirm(page);
      await expect(notice(page)).toContainText(t.unclear);
      offline = false;
      held = new Promise((resolve) => (release = () => resolve(undefined)));
      await page.locator("#start-on").click();
      await page.locator("#tab-access").click();
      release();
      await settled(page);
      await expect(dialog(page)).toBeHidden();
      await expect(page.locator("#panel-access")).toBeVisible();
    });

    test("in „Felder“, a setting is turned back after an unclear save: that is nobody else's change either", async ({ open, dataverse, offences }) => {
      freshlyImported(dataverse);
      switchOn(dataverse, { mentions: { enabled: false } });
      const page = await open("fields");
      await page.locator("#column-account-description-open").click();
      await settled(page);
      await page.locator("#column-account-description-mentions").click();
      await page.locator("#columns-save").click();
      loseTheSave(dataverse);
      offences.leftovers = 3;
      await confirm(page);
      dataverse.recover();
      await page.locator("#column-account-description-mentions").click();
      await page.locator("#columns-save").click();
      await confirm(page);
      await expect(page.locator("#panel-columns")).not.toContainText(t.other);
      expect(dataverse.stored("account", "description").settings.mentions.enabled).toBe(false);
    });
  });
}

test("step 2 without formatting drops the images that wait under „Felder“, and says so", async ({ open, dataverse }) => {
  freshlyImported(dataverse);
  dataverse.store("account", "description", { enabled: false });
  const page = await open("fields");
  await page.locator("#column-account-description-open").click();
  await settled(page);
  await page.locator("#column-account-description-switch").click();
  await page.locator("#setting-images-enabled").click();
  await expectChanges(page, 2);
  await page.locator("#tab-overview").click();
  await pickField(page);
  await page.locator("#start-markdown").click();
  await page.locator("#start-on").click();
  await expect(dialog(page)).toContainText("„Bilder einfügen“ wartet unter „Felder“ und wird verworfen");
  await confirm(page);
  await expect(page.locator("#panel-overview")).not.toContainText("andere Änderung");
  await page.locator("#tab-columns").click();
  await expectSaved(page);
  expect(dataverse.stored("account", "description").settings.images.enabled).toBe(false);
});

test("a file that somebody else was faster with keeps what waits for the field", async ({ open, dataverse }) => {
  freshlyImported(dataverse);
  switchOn(dataverse);
  const page = await open("fields");
  await page.locator("#column-account-description-open").click();
  await settled(page);
  await page.locator("#column-account-description-mentions").click();
  await expectChanges(page, 1);
  await page.locator("#settings-file").setInputFiles(file({ enabled: false }));
  await settled(page);
  await page.locator("#import-save").click();
  switchOn(dataverse, { markdown: { enabled: false } });
  await confirm(page);
  await expect(notice(page)).toContainText("Jemand anderes hat die Einstellungen inzwischen geändert:");
  await expectChanges(page, 1);
});

/** What the page itself has done must not stand in its own way afterwards. */
const AFTERWARDS = {
  de: { locale: "de-DE", already: "Dieses Feld ist schon eingeschaltet.", other: "Jemand anderes", imagesGone: "„Bilder einfügen“ war vorgemerkt und ist verworfen", sender: "Absender" },
  en: { locale: "en-US", already: "This field is switched on already.", other: "Somebody else", imagesGone: "“Add images” was waiting and has been dropped", sender: "sender" },
};

for (const [language, t] of Object.entries(AFTERWARDS)) {
  test.describe(`${language}, afterwards`, () => {
    test.use({ locale: t.locale });

    test("a field picked in step 2 and then switched on under „Felder“ does not stay picked", async ({ open, dataverse }) => {
      freshlyImported(dataverse);
      dataverse.store("account", "description", { enabled: false, mentions: { enabled: true } });
      const page = await open("start");
      await pickField(page);
      await page.locator("#tab-columns").click();
      await settled(page);
      await pickTable(page);
      await showColumn(page);
      await page.locator("#column-account-description-switch").click();
      await page.locator("#columns-save").click();
      await confirm(page);
      await expectSaved(page);
      await page.locator("#tab-overview").click();
      await expect(stage(page, "team")).toHaveAttribute("aria-current", "step");
      await expect(stage(page, "field")).not.toContainText(t.already);
    });

    test("an unclear switching on without formatting that needs „Felder“ first names the images it drops", async ({ open, dataverse }) => {
      freshlyImported(dataverse);
      // E-mails without a sender stand in the way, so „Einschalten“ leads to „Felder“.
      dataverse.store("account", "description", { enabled: false, mentions: { enabled: true, email: { enabled: true, senderQueueId: "" } } });
      const page = await open("columns");
      await pickTable(page);
      await showColumn(page);
      await page.locator("#column-account-description-switch").click();
      await page.getByRole("switch", { name: language === "de" ? "Bilder einfügen" : "Add images" }).click();
      await page.locator("#tab-overview").click();
      await pickField(page);
      await page.locator("#start-markdown").uncheck();
      await page.locator("#start-on").click();
      await settled(page);
      await expect(page.locator("#panel-columns")).toContainText(t.imagesGone);
    });

    test("what was picked in step 2 does not stand in the way of „Anleitung“", async ({ open, dataverse }) => {
      freshlyImported(dataverse);
      dataverse.roles[0].teams.push(TEAM.a);
      const page = await open("start");
      await pickField(page, "account", "name");
      dataverse.store("account", "name", { enabled: true, mentions: { enabled: true } });
      await checkAgain(page);
      await expect(stage(page, "field")).toContainText(t.already);
      await page.locator("#tab-forms").click();
      await settled(page);
      await page.locator("#guide-account-name").click();
      await settled(page);
      await expect(stage(page, "form")).toHaveAttribute("aria-current", "step");
      await expect(page.locator("#stage-form-title")).toBeFocused();
    });

    test("an unclear take-over from a file, then „Einschalten“ in step 2: nobody else is blamed", async ({ open, dataverse, offences }) => {
      freshlyImported(dataverse);
      const page = await open("start");
      await pickField(page);
      await page.locator("#settings-file").setInputFiles(file({ enabled: true, mentions: { enabled: true } }));
      await settled(page);
      await page.locator("#import-save").click();
      loseTheSave(dataverse);
      await confirm(page);
      dataverse.recover();
      await page.locator("#start-on").click();
      await settled(page);
      await expect(page.locator("#panel-overview")).not.toContainText(t.other);
      await expect(dialog(page)).toBeHidden();
      offences.leftovers = dataverse.requestRows().length;
    });

    test("an unclear save, the wishes discarded and new ones saved: nobody else is blamed", async ({ open, dataverse, offences }) => {
      freshlyImported(dataverse);
      switchOn(dataverse);
      const page = await open("columns");
      await pickTable(page);
      await page.locator("#column-account-description-open").click();
      await settled(page);
      await page.locator("#column-account-description-switch").click();
      await page.locator("#columns-save").click();
      loseTheSave(dataverse);
      await confirm(page);
      dataverse.recover();
      await page.locator("#columns-discard").click();
      await page.locator("#column-account-description-switch").click();
      await page.locator("#columns-save").click();
      await settled(page);
      if (await dialog(page).isVisible()) {
        await confirm(page);
      }
      await expect(page.locator("#panel-columns")).not.toContainText(t.other);
      offences.leftovers = dataverse.requestRows().length;
    });

    test("an unclear switching on without formatting: the wish for images does not stay behind", async ({ open, dataverse, offences }) => {
      freshlyImported(dataverse);
      const page = await open("columns");
      await pickTable(page);
      await showColumn(page);
      await page.locator("#column-account-description-switch").click();
      await page.getByRole("switch", { name: language === "de" ? "Bilder einfügen" : "Add images" }).click();
      await page.locator("#tab-overview").click();
      await pickField(page);
      await page.locator("#start-markdown").uncheck();
      await page.locator("#start-on").click();
      loseTheSave(dataverse);
      await confirm(page);
      dataverse.recover();
      await page.locator("#tab-columns").click();
      await settled(page);
      await page.locator("#columns-save").click();
      await settled(page);
      // The try had brought the rest, so nothing is left to ask about and nothing waits.
      await expect(dialog(page)).toBeHidden();
      await expectSaved(page);
      offences.leftovers = dataverse.requestRows().length;
    });
  });
}
