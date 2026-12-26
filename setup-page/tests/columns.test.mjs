/** Switching columns on and off: every setting is kept, nobody's change is lost, no request row stays. */
import { contract, contractOf20 } from "../mock/contract.mjs";
import { SYSTEM } from "../mock/dataverse.mjs";
import { id, MANAGER, TEMPLATE, USER } from "../mock/example.mjs";
import { dialog, expect, expectChanges, expectSaved, notice, pickTable, saves, settled, showColumn, test } from "./fixture.mjs";

const DESCRIPTION = "Beschreibung (Firma)";
const toggle = (page, column = "account-description") => page.locator(`#column-${column}-switch`);
const pick = async (page, table = "Firma", column = "account-description") => {
  await pickTable(page, table);
  await showColumn(page, column);
};

/** Clicks the switch of the column that is shown, or of another one, saves and confirms. */
async function flip(page, column) {
  if (column) {
    await showColumn(page, column);
  }
  await toggle(page, column).click();
  await page.locator("#columns-save").click();
  await page.locator("#dialog-confirm").click();
  await settled(page);
}

/** What happened to the row of the last save, call by call. */
function callsOfSave(dataverse) {
  const row = saves(dataverse).at(-1).ayonto_textid;
  return dataverse.calls.filter(({ path, body }) => path === `ayonto_texts(${row})` || body?.ayonto_textid === row).map(({ method }) => method);
}

/** Settings nobody has by accident, templates and a value for every kind of field included. */
const OWN = {
  enabled: true,
  mentions: { enabled: true, graceSeconds: 12, inApp: { title: "Neu für dich" }, maxPerInitiatorPerHour: 77 },
  images: { allowedHosts: ["example.com"] },
  templates: [{ id: TEMPLATE.minutes, name: "Protokoll", markdown: "# Protokoll\n\n- [ ] offen" }],
};

test("the first switch-on sends complete settings and no version", async ({ open, dataverse }) => {
  const page = await open("columns");
  await expect(page.locator("#panel-columns")).toContainText("Noch ist kein Feld eingerichtet.");
  await expect(toggle(page), "nothing is picked, so there is nothing to switch").toHaveCount(0);
  await expectSaved(page);
  await pick(page);
  await expect(toggle(page)).not.toBeChecked();
  await toggle(page).click();
  await expectChanges(page, 1);
  await expect(page.locator("#column-account-description")).toContainText("wird eingeschaltet");
  expect(saves(dataverse), "a click alone saves nothing").toEqual([]);

  await page.locator("#columns-save").click();
  await expect(dialog(page)).toContainText("Umgebung: Contoso DEV, Sandbox");
  await expect(dialog(page)).toContainText(`Einschalten: ${DESCRIPTION}`);
  expect(saves(dataverse), "the question alone saves nothing").toEqual([]);
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText(`Eingeschaltet: ${DESCRIPTION}`);

  const [save, ...others] = saves(dataverse);
  expect(others).toEqual([]);
  expect(save, "Dataverse refuses 0 as a version").not.toHaveProperty("ayonto_version");
  expect(JSON.parse(save.ayonto_data)).toEqual(dataverse.complete({ enabled: true }));
  expect(dataverse.stored("account", "description")).toEqual({ version: 1, settings: dataverse.complete({ enabled: true }) });
  await expect(toggle(page)).toBeChecked();
  await expectSaved(page);
  await expect(notice(page), "the focus does not get lost with the button").toBeFocused();
});

test("switching off keeps every setting and every template", async ({ open, dataverse }) => {
  dataverse.store("account", "description", OWN, 4);
  const before = dataverse.stored("account", "description").settings;
  const page = await open("columns");
  await toggle(page).click();
  await page.locator("#columns-save").click();
  await expect(dialog(page)).toContainText(`Ausschalten: ${DESCRIPTION}`);
  await expect(dialog(page)).toContainText("Beim Ausschalten bleiben Einstellungen, Vorlagen und Texte erhalten.");
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText(`Ausgeschaltet: ${DESCRIPTION}`);
  expect(saves(dataverse)[0].ayonto_version).toBe(4);
  expect(dataverse.stored("account", "description")).toEqual({ version: 5, settings: { ...before, enabled: false } });
  await expect(page.locator("#column-account-description")).toContainText("aus, Einstellungen sind noch da");

  await flip(page);
  expect(dataverse.stored("account", "description")).toEqual({ version: 6, settings: before });
});

test.describe("settings that 2.0 has stored", () => {
  const stored20 = (dataverse, settings) => dataverse.store("account", "description", settings, 4, contractOf20.settings);

  test("nothing of them gets lost, and what 2.0 did not know is stored with its default", async ({ open, dataverse }) => {
    stored20(dataverse, OWN);
    const before = dataverse.stored("account", "description").settings;
    expect(before, "the row is the one of 2.0").not.toHaveProperty("markdown");
    const page = await open("columns");
    await expect(toggle(page)).toBeChecked();
    await flip(page);
    await expect(notice(page)).toContainText(`Ausgeschaltet: ${DESCRIPTION}`);
    const { email } = before.mentions;
    const after = { ...before, markdown: { enabled: true }, mentions: { ...before.mentions, email: { ...email, senderQueueId: "" } } };
    expect(dataverse.stored("account", "description")).toEqual({ version: 5, settings: { ...after, enabled: false } });
    await flip(page);
    expect(dataverse.stored("account", "description")).toEqual({ version: 6, settings: after });
  });

  test("somebody saves them again: only what they changed is shown, and not what 2.1 added", async ({ open, dataverse }) => {
    // The clean-up check asks the plug-in about the first column. The second one is known from its row alone.
    dataverse.store("contact", "description", { enabled: true });
    stored20(dataverse, OWN);
    const page = await open("columns");
    dataverse.store("account", "description", { ...OWN, mentions: { ...OWN.mentions, graceSeconds: 30 } });
    await flip(page, "account-description");
    await expect(notice(page).locator("li")).toHaveText([/Jemand anderes hat die Einstellungen inzwischen geändert:$/, "Wartezeit vor der Nachricht (Sekunden): 12 → 30"]);
  });

  test("e-mail without a sender: switching off works, and switching on says what is missing", async ({ open, dataverse }) => {
    stored20(dataverse, { ...OWN, mentions: { ...OWN.mentions, email: { enabled: true } } });
    const page = await open("columns");
    await flip(page);
    expect(dataverse.stored("account", "description")).toMatchObject({ version: 5, settings: { enabled: false, mentions: { email: { enabled: true } } } });
    await toggle(page).click();
    await page.locator("#columns-save").click();
    await expect(dialog(page), "what the plug-in would refuse is not asked for").toHaveCount(0);
    await expect(notice(page).locator("li")).toHaveText([`${DESCRIPTION}, Absender der E-Mail: E-Mail ist an, und der Absender fehlt.`]);
    await expect(page.locator("#setting-mentions-email-senderQueueId")).toBeFocused();
    expect(saves(dataverse)).toHaveLength(1);
    await page.locator("#setting-mentions-email-senderQueueId").selectOption(id(10, 1));
    await page.locator("#columns-save").click();
    await page.locator("#dialog-confirm").click();
    await settled(page);
    expect(dataverse.stored("account", "description")).toMatchObject({ version: 6, settings: { enabled: true, mentions: { email: { enabled: true, senderQueueId: id(10, 1) } } } });
  });
});

test("what 2.1 added is kept like everything else", async ({ open, dataverse }) => {
  dataverse.store("account", "description", { ...OWN, markdown: { enabled: false }, mentions: { ...OWN.mentions, email: { enabled: true, senderQueueId: id(10, 1) } } });
  const before = dataverse.stored("account", "description").settings;
  const page = await open("columns");
  await flip(page);
  await flip(page);
  expect(dataverse.stored("account", "description")).toEqual({ version: 3, settings: before });
});

test("a setting of a newer version is kept as it is", async ({ open, dataverse }) => {
  dataverse.newerSettings = [{ path: "mentions.digest.hour", type: "integer", default: 7, min: 0, max: 23 }];
  dataverse.store("account", "description", { enabled: true, mentions: { digest: { hour: 19 } } });
  const page = await open("columns");
  await flip(page);
  expect(dataverse.stored("account", "description").settings).toMatchObject({ enabled: false, mentions: { digest: { hour: 19 } } });
});

test("saying no, by button or by Escape, changes nothing and keeps the choice", async ({ open, dataverse }) => {
  const page = await open("columns");
  await pick(page);
  await toggle(page).click();
  await page.locator("#columns-save").click();
  await page.locator("#dialog-cancel").click();
  await page.locator("#columns-save").click();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator("#columns-save")).toBeFocused();
  await expectChanges(page, 1);
  await page.locator("#columns-discard").click();
  await expectSaved(page);
  await expect(toggle(page)).not.toBeChecked();
  expect(saves(dataverse)).toEqual([]);
});

test("several columns are saved one after the other in one go", async ({ open, dataverse }) => {
  const page = await open("columns");
  await pick(page);
  await toggle(page).click();
  await showColumn(page, "account-name");
  await toggle(page, "account-name").click();
  await page.locator("#columns-save").click();
  await page.locator("#dialog-confirm").click();
  await expect(notice(page).locator("li")).toHaveCount(2);
  await settled(page);
  // The list is read again afterwards, and that is no part of a request.
  const order = dataverse.calls.filter(({ method, path }) => path.startsWith("ayonto_texts(") || (method === "POST" && path === "ayonto_texts")).map(({ method }) => method);
  expect(order.join(" "), "a request begins after the last one was deleted").toMatch(/^POST GET DELETE( POST GET DELETE)+$/);
  expect(saves(dataverse)).toHaveLength(2);
});

test.describe("somebody else was faster", () => {
  test("before the page looks again: nothing is saved, the change is shown, the next try works", async ({ open, dataverse }) => {
    dataverse.store("account", "description", OWN);
    const page = await open("columns");
    dataverse.store("account", "description", { ...OWN, mentions: { ...OWN.mentions, graceSeconds: 30 }, templates: [...OWN.templates, { id: TEMPLATE.note, name: "Notiz", markdown: "x" }] });
    await flip(page);
    await expect(notice(page)).toContainText(`Nicht gespeichert: ${DESCRIPTION}. Jemand anderes hat die Einstellungen inzwischen geändert:`);
    await expect(notice(page)).toContainText("Wartezeit vor der Nachricht (Sekunden): 12 → 30");
    await expect(notice(page)).toContainText("Vorlagen: 1 (Protokoll) → 2 (Protokoll, Notiz)");
    expect(saves(dataverse)).toEqual([]);
    await expectChanges(page, 1);
    await page.locator("#columns-save").click();
    await page.locator("#dialog-confirm").click();
    await expect(notice(page)).toContainText(`Ausgeschaltet: ${DESCRIPTION}`);
    expect(dataverse.stored("account", "description")).toMatchObject({ version: 3, settings: { enabled: false, mentions: { graceSeconds: 30 } } });
  });

  test("a template that only has another text is named, and so is the end of a long text", async ({ open, dataverse }) => {
    const long = "a".repeat(120);
    dataverse.store("account", "description", { ...OWN, mentions: { inApp: { title: `${long} alt` } } });
    const page = await open("columns");
    dataverse.store("account", "description", { ...OWN, mentions: { inApp: { title: `${long} neu` } }, templates: [{ ...OWN.templates[0], markdown: "# Anders" }] });
    await flip(page);
    await expect(notice(page)).toContainText("Vorlagen: 1 (Protokoll) → 1 (Protokoll), Inhalt geändert: Protokoll");
    await expect(notice(page)).toContainText(/Überschrift der Nachricht: „…a+ alt“ → „…a+ neu“/);
  });

  test("between the look and the save: the plug-in refuses, and the change is shown", async ({ open, dataverse }) => {
    dataverse.store("account", "description", OWN);
    const page = await open("columns");
    dataverse.next(/^DELETE ayonto_texts/, () => dataverse.store("account", "description", { ...OWN, images: { enabled: true, allowedHosts: [] } }));
    await flip(page);
    expect(saves(dataverse)).toHaveLength(1);
    await expect(notice(page)).toContainText("Jemand anderes hat die Einstellungen inzwischen geändert:");
    await expect(notice(page)).toContainText("Bilder einfügen: aus → an");
    await expect(notice(page)).toContainText("Erlaubte Bildquellen: 1 (example.com) → leer");
    expect(dataverse.stored("account", "description")).toMatchObject({ version: 2, settings: { enabled: true } });
  });

  test("somebody else already did the same: nothing is left to do", async ({ open, dataverse }) => {
    dataverse.store("account", "description", OWN);
    const page = await open("columns");
    dataverse.store("account", "description", { ...OWN, enabled: false });
    await flip(page);
    await expect(notice(page)).toContainText("Feld: an → aus");
    await expectSaved(page);
    await expect(toggle(page)).not.toBeChecked();
  });

  test("first settings of two people at once: the page says that it replaced the other's", async ({ open, dataverse }) => {
    const page = await open("columns");
    await pick(page);
    dataverse.next(/^DELETE ayonto_texts/, () => dataverse.store("account", "description", OWN));
    await flip(page);
    await expect(notice(page)).toContainText("Diese Einstellungen hat deine Speicherung ersetzt.");
  });

  test("the same, and the answer gets lost: the settings say that the other's were replaced", async ({ open, dataverse }) => {
    const page = await open("columns");
    await pick(page);
    dataverse.next(/^DELETE ayonto_texts/, () => {
      dataverse.store("account", "description", OWN);
      dataverse.next(/^GET ayonto_texts\(/, "refuse", 2);
    });
    await flip(page);
    await expect(notice(page)).toContainText("Diese Einstellungen hat deine Speicherung ersetzt.");
    await expect(notice(page)).not.toContainText("Nicht gespeichert");
    expect(dataverse.stored("account", "description")).toMatchObject({ version: 2, settings: { templates: [] } });
  });

  test("two other saves with the same end, and the own one never arrived: that is no first save", async ({ open, dataverse }) => {
    dataverse.store("account", "description", OWN);
    const page = await open("columns");
    dataverse.next(/^DELETE ayonto_texts/, () => {
      dataverse.store("account", "description", { ...OWN, enabled: false }, 3);
      dataverse.next(/^POST ayonto_texts$/, "refuse", 2);
      dataverse.next(/^GET ayonto_texts\(/, "refuse", 2);
    });
    await flip(page);
    await expect(notice(page)).toContainText("Jemand anderes hat die Einstellungen inzwischen geändert:");
    await expect(notice(page)).toContainText("Feld: an → aus");
    await expectSaved(page);
  });

  test("the same, but the own save never arrived: it is not said to have replaced anything", async ({ open, dataverse }) => {
    const page = await open("columns");
    await pick(page);
    dataverse.next(/^DELETE ayonto_texts/, () => {
      dataverse.store("account", "description", OWN);
      dataverse.store("account", "description", { ...OWN, enabled: false });
      dataverse.next(/^POST ayonto_texts$/, "refuse", 2);
      dataverse.next(/^GET ayonto_texts\(/, "refuse", 2);
    });
    await flip(page);
    await expect(notice(page)).toContainText(`Nicht gespeichert: ${DESCRIPTION}. Jemand anderes hat die Einstellungen inzwischen geändert:`);
  });
});

test.describe("an answer that never comes", () => {
  test("the request never arrived: it is sent once more with the same id", async ({ open, dataverse }) => {
    const page = await open("columns");
    await pick(page);
    dataverse.next(/^POST ayonto_texts$/, "refuse");
    await flip(page);
    await expect(notice(page)).toContainText("Eingeschaltet:");
    const ids = dataverse.calls.filter(({ method }) => method === "POST").map(({ body }) => body.ayonto_textid);
    expect(ids[0]).toBe(ids[1]);
  });

  test("the save was carried out and its answer lost: it is not sent again", async ({ open, dataverse }) => {
    dataverse.store("account", "description", OWN);
    const page = await open("columns");
    dataverse.next(/^DELETE ayonto_texts/, () => dataverse.next(/^POST ayonto_texts$/, "lose"));
    await flip(page);
    await expect(notice(page)).toContainText("Ausgeschaltet:");
    expect(saves(dataverse)).toHaveLength(1);
    expect(dataverse.stored("account", "description").version).toBe(2);
  });

  test("saved, but no answer can be read: the settings say what happened", async ({ open, dataverse }) => {
    dataverse.store("account", "description", OWN);
    const page = await open("columns");
    dataverse.next(/^DELETE ayonto_texts/, () => dataverse.next(/^GET ayonto_texts\(/, "refuse", 2));
    await flip(page);
    await expect(notice(page)).toContainText("Ausgeschaltet:");
    expect(saves(dataverse)).toHaveLength(1);
  });

  test("saved, and the second creation is refused with a code: the row of the first one counts", async ({ open, dataverse }) => {
    dataverse.store("account", "description", OWN);
    const page = await open("columns");
    dataverse.next(/^DELETE ayonto_texts/, () => {
      dataverse.next(/^POST ayonto_texts$/, "lose");
      dataverse.next(/^GET ayonto_texts\(/, "refuse");
      dataverse.next(/^POST ayonto_texts$/, { status: 400, code: "0x80040265", message: "AYONTO_TEXT|LIMIT_REQUESTS|" });
    });
    await flip(page);
    await expect(notice(page)).toContainText("Ausgeschaltet:");
    await expect(notice(page)).not.toContainText("Nicht gespeichert");
    expect(callsOfSave(dataverse), "one look after each creation").toEqual(["POST", "GET", "POST", "GET", "DELETE"]);
    expect(dataverse.stored("account", "description").version).toBe(2);
  });

  test("saved, and nobody finds the row any more: the settings say what happened", async ({ open, dataverse }) => {
    dataverse.store("account", "description", OWN);
    const page = await open("columns");
    dataverse.next(/^DELETE ayonto_texts/, () => {
      dataverse.next(/^POST ayonto_texts$/, "lose");
      dataverse.next(/^GET ayonto_texts\(/, "refuse", 2);
      dataverse.next(/^POST ayonto_texts$/, { status: 400, code: "0x80040265", message: "AYONTO_TEXT|LIMIT_REQUESTS|" });
    });
    await flip(page);
    await expect(notice(page)).toContainText("Ausgeschaltet:");
  });

  for (const times of [1, 2]) {
    test(`saved, and the step for the result fails ${times === 1 ? "once" : "twice"}`, async ({ open, dataverse }) => {
      dataverse.store("account", "description", OWN);
      const page = await open("columns");
      dataverse.next(/^DELETE ayonto_texts/, () => dataverse.next(/^GET ayonto_texts\(/, { status: 400, code: "0x80040265", message: "AYONTO_TEXT|INTERNAL|" }, times));
      await flip(page);
      await expect(notice(page)).toContainText("Ausgeschaltet:");
      expect(callsOfSave(dataverse), "read once more, and never again").toEqual(["POST", "GET", "GET", "DELETE"]);
    });
  }

  test("the answer to a save lacks its version: the settings say what happened", async ({ open, dataverse }) => {
    dataverse.store("account", "description", OWN);
    dataverse.answer = (kind, result) => (kind === "settings.save" ? {} : result);
    const page = await open("columns");
    await flip(page);
    await expect(notice(page)).toContainText("Ausgeschaltet:");
  });

  for (const part of ["templates", "cleanup", "settings"]) {
    test(`an answer without \`${part}\` is none: nothing is saved with it`, async ({ open, dataverse }) => {
      dataverse.store("account", "description", OWN);
      const page = await open("columns");
      dataverse.answer = (_kind, { [part]: _left, ...result }) => result;
      await flip(page);
      await expect(notice(page)).toContainText(`Nicht gespeichert: ${DESCRIPTION}.`);
      await expect(notice(page)).toContainText("(INCOMPLETE)");
      expect(saves(dataverse)).toEqual([]);
      expect(dataverse.stored("account", "description").settings.templates).toEqual(OWN.templates);
    });
  }

  test("nothing gets through any more: the page says that it does not know", async ({ open, dataverse, offences }) => {
    offences.leftovers = 1;
    dataverse.store("account", "description", OWN);
    const page = await open("columns");
    dataverse.next(/^DELETE ayonto_texts/, () => {
      dataverse.next(/^POST ayonto_texts$/, "lose");
      dataverse.next(/ayonto_texts/, "refuse", 100);
    });
    await flip(page);
    await expect(notice(page)).toContainText(`Unklar: ${DESCRIPTION}. Dataverse hat nicht geantwortet.`);
    await expectChanges(page, 1);
  });

  test.describe("and later Dataverse is back", () => {
    /** Saves, and from the save on nothing gets through. `first` is what becomes of the save itself. */
    async function saveIntoSilence(page, dataverse, first) {
      dataverse.next(/^DELETE ayonto_texts/, () => {
        dataverse.next(/^POST ayonto_texts$/, first);
        dataverse.next(/ayonto_texts/, "refuse", 100);
      });
      await flip(page);
      await expect(notice(page)).toContainText(`Unklar: ${DESCRIPTION}.`);
      dataverse.recover();
    }

    test("the save had worked: reading again shows it, and nothing is left to save", async ({ open, dataverse, offences }) => {
      offences.leftovers = 1;
      dataverse.store("account", "description", OWN);
      const page = await open("columns");
      await saveIntoSilence(page, dataverse, "lose");
      await page.locator("#columns-again").click();
      await settled(page);
      await expectSaved(page);
      await expect(toggle(page)).not.toBeChecked();
      await expect(page.locator("#column-account-description")).not.toContainText("wird ausgeschaltet");
      expect(dataverse.stored("account", "description").version, "saved once").toBe(2);
    });

    test("the save had not worked, and somebody else saved since: the wish stays and starts from there", async ({ open, dataverse }) => {
      dataverse.store("account", "description", OWN);
      const page = await open("columns");
      await saveIntoSilence(page, dataverse, "refuse");
      dataverse.store("account", "description", { ...OWN, images: { enabled: true, allowedHosts: [] } });
      await page.locator("#columns-again").click();
      await settled(page);
      await expectChanges(page, 1);
      await expect(page.locator("#column-account-description")).toContainText("wird ausgeschaltet");
      await page.locator("#columns-save").click();
      await page.locator("#dialog-confirm").click();
      await expect(notice(page)).toContainText(`Ausgeschaltet: ${DESCRIPTION}`);
      expect(dataverse.stored("account", "description")).toMatchObject({ version: 3, settings: { enabled: false, images: { enabled: true } } });
    });

    test("a first switch-on, and the list cannot be read: the column is asked for itself", async ({ open, dataverse, offences }) => {
      offences.leftovers = 1;
      const page = await open("columns");
      await pick(page);
      await expect(toggle(page)).toBeEnabled();
      await saveIntoSilence(page, dataverse, "lose");
      dataverse.next(/^GET ayonto_texts$/, { status: 500 });
      await page.locator("#columns-again").click();
      await settled(page);
      await expectSaved(page);
      await expect(toggle(page)).toBeChecked();
    });

    test("saving again without reading first: the own save is not taken for somebody else's", async ({ open, dataverse, offences }) => {
      offences.leftovers = 1;
      dataverse.store("account", "description", OWN);
      const page = await open("columns");
      await saveIntoSilence(page, dataverse, "lose");
      await page.locator("#columns-save").click();
      // The page reads first, finds the wish fulfilled and has nothing left to ask.
      await expect(notice(page)).toContainText(`Ausgeschaltet: ${DESCRIPTION}`);
      await expect(page.locator("#dialog")).toBeHidden();
      await expectSaved(page);
      expect(dataverse.stored("account", "description").version, "what is there already is not saved again").toBe(2);
    });
  });
});

test.describe("the plug-in refuses", () => {
  test("a column it does not support, whatever the page thought", async ({ open, dataverse }) => {
    const page = await open("columns");
    await pick(page);
    await expect(toggle(page)).toBeEnabled();
    dataverse.tables[0].columns[0].Format = "RichText";
    await flip(page);
    await expect(notice(page)).toContainText(`Nicht gespeichert: ${DESCRIPTION}. Dieses Feld ist nicht geeignet, etwa weil es schon einen eigenen Editor hat oder besonders geschützt ist. (COLUMN_NOT_SUPPORTED)`);
    expect(dataverse.stored("account", "description")).toBeNull();
  });

  test("too many open requests", async ({ open, dataverse, offences }) => {
    offences.leftovers = 50;
    const page = await open("columns");
    await pick(page);
    for (let number = 1; number <= 50; number += 1) {
      const row = id(6, number);
      dataverse.rows.set(row, { ayonto_textid: row, ayonto_key: `r|${row}`, ayonto_kind: 141440006, _ownerid_value: dataverse.me.id, expires: true });
    }
    await flip(page);
    await expect(notice(page)).toContainText("Du hast gerade zu viele offene Anfragen. Warte zehn Minuten. (LIMIT_REQUESTS)");
  });

  test("a step switched off after the page was opened: the page notices and locks", async ({ open, dataverse }) => {
    const page = await open("columns");
    await pick(page);
    dataverse.steps.find(({ name }) => name === "processing").statecode = 1;
    await flip(page);
    await expect(notice(page)).toContainText("Das Plug-in hat auf die Anfrage nicht geantwortet.");
    await expect(page.locator("#panel-columns")).toContainText("Gerade lässt sich nichts ändern, weil mit der Installation etwas nicht stimmt.");
    await expect(toggle(page)).toBeDisabled();
  });

  test("a step moved to another stage after the page was opened: the refusal is shown, and nothing is stored", async ({ open, dataverse }) => {
    const page = await open("columns");
    await pick(page);
    dataverse.steps.find(({ name }) => name === "processing").stage = 40;
    await flip(page);
    await expect(notice(page)).toContainText("Im Plug-in ist ein Fehler aufgetreten. Die Ablaufverfolgung nennt die Stelle. (INTERNAL)");
    expect(dataverse.stored("account", "description")).toBeNull();
  });

  test("what comes after the column that showed it is named as not tried", async ({ open, dataverse }) => {
    const page = await open("columns");
    await pick(page);
    await showColumn(page, "account-name");
    await toggle(page, "account-name").click();
    await showColumn(page);
    dataverse.steps.find(({ name }) => name === "processing").statecode = 1;
    await flip(page);
    await expect(notice(page).locator("li")).toHaveCount(2);
    await expect(notice(page).locator("li").last()).toContainText("Nicht versucht: ");
    await expectChanges(page, 2);
  });

  test("a key that broke after the page was opened locks as well", async ({ open, dataverse }) => {
    const page = await open("columns");
    await pick(page);
    dataverse.keyStatus = "Failed";
    await flip(page);
    await expect(notice(page)).toContainText("(KEY_INDEX_INACTIVE)");
    await expect(page.locator("#panel-columns")).toContainText("Gerade lässt sich nichts ändern, weil mit der Installation etwas nicht stimmt.");
    await page.locator("#lock-start").click();
    await expect(page.locator("#stage-installation")).toHaveAttribute("aria-current", "step");
  });

  test("a passing error of the plug-in is tried once more", async ({ open, dataverse }) => {
    const page = await open("columns");
    await pick(page);
    dataverse.next(/^POST ayonto_texts$/, { status: 400, code: "0x80040265", message: "AYONTO_TEXT|CONCURRENT_UPDATE|" });
    await flip(page);
    await expect(notice(page)).toContainText("Eingeschaltet:");
  });
});

test.describe("which columns can be switched", () => {
  test("unsuitable ones say why, and there is nothing to press", async ({ open }) => {
    const page = await open("columns");
    await pickTable(page);
    await expect(page.locator("#column-account-example_rich")).toContainText("nicht geeignet: hat schon einen eigenen Editor");
    await expect(page.locator("#column-account-example_rich button")).toHaveCount(0);
    await expect(page.locator("#column-account-example_secured")).toContainText("nicht geeignet: ist besonders geschützt");
    await expect(page.locator("#column-account-example_secured button")).toHaveCount(0);
    await expect(page.locator("#fields > li"), "no helper column, nothing unreadable").toHaveCount(4);
    await pickTable(page, "Virtuelle Tabelle");
    await expect(page.locator("#fields")).toContainText("nicht geeignet: virtuelle Tabelle");
  });

  test("a table without its audit columns is refused too", async ({ open, dataverse }) => {
    dataverse.tables[1].others = ["contactid", "createdon"];
    const page = await open("columns");
    await pickTable(page, "Kontakt");
    await expect(page.locator("#column-contact-description")).toContainText("nicht geeignet: der Tabelle fehlen Angaben wie „Erstellt von“");
  });

  test("an unsuitable column that is on can be switched off", async ({ open, dataverse }) => {
    dataverse.store("account", "example_secured", { enabled: true });
    const page = await open("columns");
    await expect(page.locator("#column-account-example_secured")).toContainText("eingeschaltet, wirkt nicht");
    await flip(page, "account-example_secured");
    expect(dataverse.stored("account", "example_secured").settings.enabled).toBe(false);
    await expect(toggle(page, "account-example_secured")).toBeDisabled();
  });

  test("a column that no longer exists can be switched off", async ({ open, dataverse }) => {
    dataverse.store("account", "example_gone", { enabled: true });
    const page = await open("columns");
    await expect(page.locator("#column-account-example_gone")).toContainText("nicht geeignet: das Feld gibt es hier nicht mehr");
    await flip(page, "account-example_gone");
    expect(dataverse.stored("account", "example_gone").settings.enabled).toBe(false);
  });

  test("the table list leaves out what nobody can use, and finds names typed by hand", async ({ open }) => {
    const page = await open("columns");
    await page.locator("#fields-more-head").click();
    await expect(page.locator("#columns-table-list option")).toHaveCount(3);
    await page.locator("#columns-table").pressSequentially("account");
    await expect(page.locator("#fields"), "the name may go on").toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(page.locator("#column-account-description")).toBeVisible();
    await expect(page.locator("#columns-table")).toHaveValue("Firma");
  });

  test("two tables of the same name are told apart by their logical names", async ({ open, dataverse }) => {
    dataverse.tables[1].label = "Firma";
    const page = await open("columns");
    await expect(page.locator("#columns-table-list option")).toHaveCount(3);
    const names = await page.locator("#columns-table-list option").evaluateAll((options) => options.map(({ value }) => value));
    expect(names).toEqual(expect.arrayContaining(["Firma · account", "Firma · contact"]));
    await pickTable(page, "Firma · contact");
    await expect(page.locator("#column-contact-description")).toBeVisible();
  });

  test("a table typed before the list has arrived is not lost", async ({ open, page, context }) => {
    let arrive;
    const waiting = new Promise((resolve) => (arrive = resolve));
    await context.route(/EntityDefinitions\?/, async (route) => {
      await waiting;
      await route.fallback();
    });
    const opened = open("columns");
    await page.locator("#fields-more-head").click();
    await page.locator("#columns-table").fill("Firma");
    arrive();
    await opened;
    await expect(page.locator("#column-account-description")).toBeVisible();
  });

  test("search, and the way back to the own fields", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true });
    const page = await open("columns");
    await pickTable(page);
    const rows = page.locator("#fields > li");
    await expect(rows).toHaveCount(4);
    await page.locator("#columns-search").pressSequentially("firmen");
    await expect(rows).toHaveCount(1);
    await expect(page.locator("#columns-search")).toBeFocused();
    await page.locator("#columns-search").fill("");
    await expect(rows).toHaveCount(4);
    await page.locator("#fields-own").click();
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Beschreibung");
  });
});

test.describe("rights", () => {
  test("only the administration role: the list is said to be hidden, and a column is asked for", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true });
    dataverse.me.privileges = { ...MANAGER };
    const page = await open("columns");
    await expect(page.locator("#panel-columns")).toContainText("Die Liste aller eingeschalteten Felder sehen nur Systemadministratoren. Wähle Tabelle und Feld selbst.");
    await expect(page.locator("#fields-empty")).toHaveText("Wähle unten eine Tabelle.");
    await expect(page.locator("#columns-table"), "the only way there is open already").toBeVisible();
    await pickTable(page);
    await expect(page.locator("#column-account-description")).toContainText("Stand unbekannt");
    await expect(toggle(page), "what is not known cannot be switched").toHaveCount(0);
    await showColumn(page);
    await expect(toggle(page)).toBeChecked();
    await flip(page);
    expect(dataverse.stored("account", "description")).toMatchObject({ version: 2, settings: { enabled: false } });
  });

  test("only the user role: everything is read only, and the page says who may", async ({ open, dataverse }) => {
    dataverse.store("account", "description", { enabled: true });
    dataverse.me.privileges = { ...USER };
    const page = await open("columns");
    await pick(page);
    await expect(page.locator("#panel-columns")).toContainText("Nur lesen. Nur Systemadministratoren und wer die Rolle „Ayonto Text – Verwaltung“ hat, können Felder einrichten.");
    await expect(toggle(page)).toBeChecked();
    await expect(toggle(page)).toBeDisabled();
    await expect(page.locator("#settings-open")).toBeDisabled();
  });

  test("Dataverse decides: a right the page believed in and that is gone", async ({ open, dataverse }) => {
    const page = await open("columns");
    await pick(page);
    dataverse.me.privileges = { ...USER };
    await flip(page);
    await expect(notice(page)).toContainText("Dafür brauchst du die Rolle „Ayonto Text – Verwaltung“. (ADMIN_REQUIRED)");
    expect(saves(dataverse)).toEqual([]);
  });

  test("a right that cannot be asked for blocks nothing", async ({ open, dataverse }) => {
    dataverse.next(/RetrieveUserPrivilegeByPrivilegeName/, { status: 500 }, 4);
    dataverse.store("account", "description", { enabled: true });
    const page = await open("columns");
    await flip(page);
    expect(dataverse.stored("account", "description").version).toBe(2);
  });
});

test("reading again shows what somebody else has saved since", async ({ open, dataverse }) => {
  dataverse.store("account", "description", OWN);
  const page = await open("columns");
  dataverse.store("account", "description", { ...OWN, enabled: false });
  dataverse.store("contact", "description", { enabled: true });
  await page.locator("#columns-again").click();
  await settled(page);
  await expect(toggle(page)).not.toBeChecked();
  await showColumn(page, "contact-description");
  await expect(toggle(page, "contact-description")).toBeChecked();
  expect(saves(dataverse)).toEqual([]);
});

test("a list that cannot be read has its own reason, and is not called a matter of rights", async ({ open, dataverse }) => {
  dataverse.store("account", "description", OWN);
  dataverse.next(/^GET ayonto_texts$/, { status: 500, message: "SQL timeout" });
  const page = await open("columns");
  await expect(page.locator("#panel-columns")).toContainText("Die Liste der eingeschalteten Felder ließ sich nicht lesen, sie ist unvollständig oder veraltet.");
  await expect(page.locator("#panel-columns")).toContainText("SQL timeout");
  await expect(page.locator("#panel-columns")).not.toContainText("sehen nur Systemadministratoren");
  await page.locator("#columns-again").click();
  await expect(toggle(page)).toBeChecked();
  await expect(page.locator("#panel-columns")).not.toContainText("ließ sich nicht lesen");
});

test("rows that only pretend to be settings are not believed", async ({ open, dataverse }) => {
  dataverse.store("account", "description", { enabled: true });
  const [genuine] = dataverse.rows.values();
  for (const [number, more] of [
    { _ownerid_value: id(1, 9), _createdby_value: id(1, 9) },
    { _ownerid_value: SYSTEM, _createdby_value: id(1, 9) },
  ].entries()) {
    dataverse.rows.set(id(6, number), { ...genuine, ...more, ayonto_textid: id(6, number), ayonto_key: `s|planted|${number}`, ayonto_sourcefield: "name" });
  }
  const page = await open("columns");
  await expect(page.locator("#fields > li")).toHaveCount(1);
  await expect(page.locator("#column-account-name")).toHaveCount(0);
});

test("names from the environment are text, whatever they look like", async ({ open, dataverse }) => {
  const hostile = '<img src=x onerror="document.title=1"><b>fett</b>';
  dataverse.name = hostile;
  dataverse.tables[0].label = hostile;
  dataverse.tables[0].columns[0].label = hostile;
  dataverse.forms[0].name = hostile;
  dataverse.teams[0].name = hostile;
  dataverse.users[0].fullname = hostile;
  dataverse.store("account", "description", { enabled: true, mentions: { enabled: true, inApp: { title: hostile } } });
  const page = await open("columns");
  await expect(page.locator("#environment")).toHaveText(hostile);
  await expect(page.locator("#column-account-description")).toContainText(hostile);
  dataverse.store("account", "description", { enabled: true, mentions: { enabled: true } });
  await flip(page);
  await expect(notice(page)).toContainText(`„${hostile}“ → Standardtext`);
  await page.locator("#columns-discard").click();
  await page.locator("#settings-texts-head").click();
  await page.locator("#setting-mentions-inApp-body").fill(hostile);
  await expect(page.locator("#settings")).toContainText(hostile);
  await page.locator("#columns-save").click();
  await expect(dialog(page)).toContainText(`Standardtext → „${hostile}“`);
  await expect(page.locator("img, b")).toHaveCount(0);
  await page.locator("#dialog-cancel").click();
  await page.locator("#columns-discard").click();
  await page.locator("#tab-forms").click();
  await expect(page.locator("#panel-forms tbody")).toContainText(hostile);
  await page.locator("#tab-access").click();
  await expect(page.locator("#panel-access tbody")).toContainText(hostile);
  await expect(page.locator("img, b")).toHaveCount(0);
});

test("a complete round with the keyboard only", async ({ open, dataverse }) => {
  const page = await open("columns");
  const press = async (key, until) => {
    for (let count = 0; count < 25 && !(await until.evaluate((element) => element === document.activeElement)); count += 1) {
      await page.keyboard.press(key);
    }
    await expect(until).toBeFocused();
  };
  await page.locator("#tab-columns").focus();
  await press("Tab", page.locator("#fields-more-head"));
  await page.keyboard.press("Enter");
  await press("Tab", page.locator("#columns-table"));
  await page.keyboard.type("account");
  await page.keyboard.press("Enter");
  await expect(page.locator("#column-account-description")).toBeVisible();
  await press("Shift+Tab", page.locator("#column-account-description-open"));
  await page.keyboard.press("Enter");
  await expect(page.locator("#settings-title"), "what was picked is where the reading goes on").toBeFocused();
  await press("Tab", toggle(page));
  await page.keyboard.press("Space");
  await expect(toggle(page)).toBeFocused();
  await press("Tab", page.locator("#columns-save"));
  await page.keyboard.press("Enter");
  await expect(page.locator("#dialog-cancel"), "Enter by mistake does not save").toBeFocused();
  await press("Tab", page.locator("#dialog-confirm"));
  await page.keyboard.press("Enter");
  await expect(notice(page)).toContainText("Eingeschaltet:");
  expect(dataverse.stored("account", "description").version).toBe(1);
});

test("leaving in the middle of a request takes the row along", async ({ open, dataverse, page, context }) => {
  dataverse.store("account", "description", { enabled: true });
  await open("columns");
  // The answer never comes, so the page is in the middle of its request.
  await context.route(/ayonto_texts\([0-9a-f-]+\)\?/, () => undefined);
  await toggle(page).click();
  await page.locator("#columns-save").click();
  await page.locator("#dialog-confirm").click();
  await expect.poll(() => dataverse.requestRows().length).toBe(1);
  // Playwright cannot follow a call that outlives its page, so the page stays and only hears that it goes.
  await page.evaluate(() => dispatchEvent(new Event("pagehide")));
  await expect.poll(() => dataverse.requestRows().length).toBe(0);
});

test("the limits the mock checks are the ones of the contract", async ({ dataverse }) => {
  const version = contract.columns.find(({ logicalName }) => logicalName === "ayonto_version");
  expect(version.minValue).toBe(1);
  const row = (more) => {
    const key = crypto.randomUUID();
    return { ayonto_textid: key, ayonto_key: `r|${key}`, ayonto_name: `r|${key}`, ayonto_kind: 141440006, ayonto_schemaversion: 1, ayonto_requestkind: 141440010, ayonto_recordtable: "account", ayonto_sourcefield: "description", ayonto_data: "{}", ...more };
  };
  expect(() => dataverse.createText(row({ ayonto_version: 0 }))).toThrow(/outside the valid range/);
  expect(() => dataverse.createText(row({ ayonto_recordtable: "x".repeat(129) }))).toThrow(/maximum allowed length/);
  expect(() => dataverse.createText(row({ ayonto_colour: "x" }))).toThrow(/Invalid property/);
  expect(() => dataverse.createText(row({ ayonto_requestkind: 1 }))).toThrow(/outside the valid range/);
});
