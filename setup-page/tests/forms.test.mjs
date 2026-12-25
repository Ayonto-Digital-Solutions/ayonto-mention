/** The control on the forms: finding wrong settings, and putting them right without touching anything else. */
import { CONTROL, form, FORM, formXml, id, MANAGER, right, wrong } from "../mock/example.mjs";
import { dialog, expect, notice, settled, test, written } from "./fixture.mjs";

const RIGHT = right("accountid", "account");
const row = (page, formid, column = "description") => page.locator(`#form-${formid}-${column}`);
const repair = (page, formid = FORM.compact, column = "description") => page.locator(`#repair-${formid}-${column}`);

async function confirmRepair(page, formid) {
  await repair(page, formid).click();
  await page.locator("#dialog-confirm").click();
  await settled(page);
}

test.beforeEach(({ dataverse }) => {
  dataverse.store("account", "description", { enabled: true });
  dataverse.forms = [
    form(FORM.main, "Firma", formXml()),
    form(FORM.compact, "Firma kompakt", formXml({ factors: { 0: wrong() } })),
    form(FORM.sales, "Firma Vertrieb", formXml({ factors: { 0: wrong() } }), { layers: ["AyontoMention", "ContosoSales"] }),
  ];
});

test("every form of a table is listed with what it has", async ({ open }) => {
  const page = await open("forms");
  await expect(page.locator("#panel-forms tbody tr")).toHaveCount(3);
  await expect(page.locator("#forms-title")).toHaveText("2 Formulare brauchen dich noch");
  await expect(row(page, FORM.main).locator("th, td")).toHaveText(["FirmaBeschreibung (Firma)", "Richtig eingestellt"]);
  await expect(row(page, FORM.compact).locator("th")).toHaveText("Firma kompaktBeschreibung (Firma)");
  await expect(row(page, FORM.compact).locator(".state")).toHaveText(/Zwei Werte stimmen nicht ?Korrigieren …$/);
  const values = page.locator(`#form-${FORM.compact}-description-values`);
  await expect(values.locator("dl"), "the values are for whoever wants to know").toBeHidden();
  await values.locator("summary").click();
  await expect(values.locator("dt")).toHaveText(["Datensatz-ID", "Tabellenname"]);
  await expect(values.locator("dd")).toHaveText(["name", "gebunden an name"]);
});

test("a field that is on a form keeps its instructions, with the values to copy", async ({ open }) => {
  const page = await open("forms");
  const more = page.locator("#forms-guide-account-description");
  await expect(more.locator("summary")).toHaveText("„Beschreibung (Firma)“ auf ein weiteres Formular setzen");
  await expect(more.locator("ol"), "folded until somebody wants it").toBeHidden();
  await more.locator("summary").click();
  await expect(more.locator("ol.guide")).toBeVisible();
  await expect(more.locator(".value code")).toHaveText(["accountid", "account"]);
  await expect(more.locator("ol.guide")).toContainText("„An Tabellenspalte binden“ wählen und diese Spalte suchen");
  await expect(more.locator("ol.guide")).toContainText("im Feld „Statischer Wert“ eintippen");
  await expect(page.locator("#forms-guide-account-description-head")).toBeVisible();
});

test("a form that comes only from a managed solution is not changed here", async ({ open }) => {
  const page = await open("forms");
  await expect(row(page, FORM.sales)).toContainText("nur aus verwalteter Lösung");
  await expect(row(page, FORM.sales)).toContainText("In der Entwicklungsumgebung korrigieren");
  await expect(repair(page, FORM.sales)).toHaveCount(0);
});

test("the correction changes the two values and nothing else, then publishes", async ({ open, dataverse }) => {
  const before = dataverse.forms[1].draft;
  const page = await open("forms");
  await repair(page).click();
  await expect(dialog(page)).toContainText("„Firma kompakt“ korrigieren");
  await expect(dialog(page)).toContainText("Datensatz-ID wird an accountid gebunden.");
  await expect(dialog(page)).toContainText("Tabellenname wird fest auf account gesetzt.");
  await expect(dialog(page)).toContainText("Veröffentlicht wird die ganze Tabelle „Firma“, auch andere offene Änderungen an ihr.");
  await expect(dialog(page)).toContainText("Schließe vorher den Formulardesigner.");
  await expect(dialog(page), "the form is customized here already").not.toContainText("nicht verwaltete Anpassung");
  expect(written(dataverse)).toEqual([]);
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText("„Firma kompakt“ ist richtig eingestellt und veröffentlicht.");
  expect(written(dataverse)).toEqual([`PATCH systemforms(${FORM.compact})`, "POST PublishXml"]);
  const [oldId, oldTable] = wrong();
  expect(dataverse.forms[1].published).toBe(before.replace(oldId, RIGHT[0]).replace(oldTable, RIGHT[1]));
  await expect(row(page, FORM.compact)).toContainText("Richtig eingestellt");
  await expect(page.locator("#forms-title")).toHaveText("Ein Formular braucht dich noch");
  await page.locator("#tab-overview").click();
  await expect(page.locator("#check-forms")).toContainText("1 von 3 falsch eingestellt");
});

test("every form factor counts, and the right ones stay as they are", async ({ open, dataverse }) => {
  const single = [`<recordId type='SingleLine.Text'>name</recordId>`, `<recordTable static="false" type="SingleLine.Text">name</recordTable>`];
  const empty = [`<recordId type="SingleLine.Text" />`, `<recordTable static="true" type="SingleLine.Text"></recordTable>`];
  dataverse.forms[1].draft = dataverse.forms[1].published = formXml({ factors: { 0: RIGHT, 1: single, 2: empty } });
  const page = await open("forms");
  await expect(row(page, FORM.compact)).toContainText("an 2 von 3 Stellen");
  await repair(page).click();
  await expect(dialog(page)).toContainText("Die Komponente steht hier 3-mal, etwa für Web und Smartphone, davon 2-mal falsch. Alles andere bleibt, wie es ist.");
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText("richtig eingestellt und veröffentlicht");
  expect(dataverse.forms[1].published).toBe(formXml({ factors: { 0: RIGHT, 1: RIGHT, 2: RIGHT } }));
});

test("a value fixed instead of bound, another column, another table: all of it is wrong", async ({ open, dataverse }) => {
  const cases = [
    [[`<recordId static="true" type="SingleLine.Text">accountid</recordId>`, RIGHT[1]], "accountid (fest)"],
    [[RIGHT[0], `<recordTable type="SingleLine.Text">account</recordTable>`], "gebunden an account"],
    [[RIGHT[0], `<recordTable static="true" type="SingleLine.Text">contact</recordTable>`], "contact (fest)"],
    [[RIGHT[0], `<recordTable static="true" type="SingleLine.Text"></recordTable>`], "fest, aber leer"],
  ];
  dataverse.forms = cases.map(([settings], number) => form(id(5, 10 + number), `Fall ${number}`, formXml({ factors: { 0: settings } })));
  const page = await open("forms");
  for (const [number, [, said]] of cases.entries()) {
    await expect(row(page, id(5, 10 + number)).locator(".wrong")).toHaveText(said);
  }
});

test("changes nobody has published yet are kept, and the question names them", async ({ open, dataverse }) => {
  dataverse.forms[1].draft = dataverse.forms[1].draft.replace("A &amp; B", "Neue Überschrift");
  const page = await open("forms");
  await repair(page).click();
  await expect(dialog(page)).toContainText("Das Formular hat gespeicherte Änderungen, die noch nicht veröffentlicht sind. Sie werden mit veröffentlicht.");
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText("richtig eingestellt");
  expect(dataverse.forms[1].published).toContain("Neue Überschrift");
});

test("a draft that is right already is only published", async ({ open, dataverse }) => {
  dataverse.forms[1].draft = formXml();
  const page = await open("forms");
  await repair(page).click();
  await expect(dialog(page)).toContainText("Der gespeicherte Entwurf ist schon richtig. Er wird nur noch veröffentlicht.");
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText("richtig eingestellt und veröffentlicht");
  expect(written(dataverse)).toEqual(["POST PublishXml"]);
});

test("a draft from which somebody took the control is neither changed nor published", async ({ open, dataverse }) => {
  dataverse.forms[1].draft = `<form><tabs /></form>`;
  const page = await open("forms");
  await repair(page).click();
  await settled(page);
  await expect(notice(page)).toContainText("Im gespeicherten Entwurf ist die Komponente von einem Feld dieses Formulars entfernt worden. Es wurde nichts geändert.");
  await expect(dialog(page)).toHaveCount(0);
  expect(written(dataverse)).toEqual([]);
  expect(dataverse.forms[1].published).toContain(CONTROL);
});

test("a draft from which one of two columns was taken is left alone as well", async ({ open, dataverse }) => {
  const [, second] = /(<controlDescription [\s\S]*?<\/controlDescription>)/.exec(formXml({ column: "name", factors: { 0: wrong() } }));
  const draft = dataverse.forms[1].draft;
  dataverse.forms[1].published = draft.replace("<controlDescriptions>", `<controlDescriptions>${second}`);
  const page = await open("forms");
  await expect(row(page, FORM.compact, "name")).toBeVisible();
  await repair(page).click();
  await settled(page);
  await expect(notice(page)).toContainText("von einem Feld dieses Formulars entfernt worden");
  expect(written(dataverse)).toEqual([]);
});

test("reading again shows a form that was put right in the designer", async ({ open, dataverse }) => {
  const page = await open("forms");
  await expect(row(page, FORM.compact)).toHaveAttribute("data-right", "false");
  dataverse.forms[1].published = dataverse.forms[1].draft = formXml();
  await page.locator("#forms-again").click();
  await expect(row(page, FORM.compact)).toHaveAttribute("data-right", "true");
  await page.locator("#tab-overview").click();
  await expect(page.locator("#check-forms")).toContainText("1 von 3 falsch eingestellt");
  expect(written(dataverse)).toEqual([]);
});

test("somebody saves the form while the question is open: nothing is written", async ({ open, dataverse }) => {
  const page = await open("forms");
  await repair(page).click();
  await expect(dialog(page)).toBeVisible();
  dataverse.forms[1].draft = dataverse.forms[1].draft.replace("A &amp; B", "Von jemand anderem");
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText("Jemand hat das Formular gerade geändert. Es wurde nichts geschrieben.");
  expect(written(dataverse)).toEqual([]);
});

test("a form deleted meanwhile is not created again", async ({ open, dataverse }) => {
  const page = await open("forms");
  await repair(page).click();
  dataverse.forms.splice(1, 1);
  await page.locator("#dialog-confirm").click();
  await expect(notice(page)).toContainText("Das Formular gibt es nicht mehr.");
  expect(written(dataverse)).toEqual([]);
});

test("saying no writes nothing", async ({ open, dataverse }) => {
  const page = await open("forms");
  await repair(page).click();
  await page.locator("#dialog-cancel").click();
  await expect(repair(page)).toBeFocused();
  expect(written(dataverse)).toEqual([]);
});

test.describe("the way there breaks", () => {
  test("Dataverse refuses the change", async ({ open, dataverse }) => {
    dataverse.next(/^PATCH/, { status: 403, message: "missing prvWriteSystemForm", code: "0x80040220" });
    const page = await open("forms");
    await confirmRepair(page);
    await expect(notice(page)).toContainText("Dir fehlt das Recht dafür.");
    expect(written(dataverse)).toHaveLength(1);
  });

  test("the answer to the change gets lost: the page looks, and goes on", async ({ open, dataverse }) => {
    dataverse.next(/^PATCH/, "lose");
    const page = await open("forms");
    await confirmRepair(page);
    await expect(notice(page)).toContainText("richtig eingestellt und veröffentlicht");
    expect(written(dataverse)).toHaveLength(2);
  });

  test("the change never arrived: nothing is published", async ({ open, dataverse }) => {
    dataverse.next(/^PATCH/, "refuse");
    const page = await open("forms");
    await confirmRepair(page);
    await expect(notice(page)).toContainText("Dataverse hat nicht geantwortet.");
    expect(written(dataverse)).toHaveLength(1);
  });

  test("publishing fails: the page says that the form is changed and not published", async ({ open, dataverse }) => {
    dataverse.next(/PublishXml/, { status: 400, message: "Another publish is running" });
    const page = await open("forms");
    await confirmRepair(page);
    await expect(notice(page)).toContainText("Das Formular ist geändert, aber nicht veröffentlicht. Veröffentliche die Tabelle in Power Apps. Dataverse meldet: Another publish is running");
  });

  test("the answer to publishing gets lost: the published form says what happened", async ({ open, dataverse }) => {
    dataverse.next(/PublishXml/, "lose");
    const page = await open("forms");
    await confirmRepair(page);
    await expect(notice(page)).toContainText("richtig eingestellt und veröffentlicht");
  });

  test("nothing answers any more: the page says that it does not know", async ({ open, dataverse }) => {
    dataverse.next(/PublishXml/, () => dataverse.next(/systemforms/, "refuse", 100));
    const page = await open("forms");
    await confirmRepair(page);
    await expect(notice(page)).toContainText("Ob die Änderung ankam, ist nicht sicher.");
  });
});

test.describe("when the page does not offer to change a form", () => {
  test("a setting is missing or there twice: only the form designer can do that", async ({ open, dataverse }) => {
    dataverse.forms = [
      form(FORM.main, "Fehlt", formXml({ factors: { 0: [RIGHT[1]] } })),
      form(FORM.compact, "Doppelt", formXml({ factors: { 0: [RIGHT[0], RIGHT[1], RIGHT[1]] } })),
    ];
    const page = await open("forms");
    await expect(row(page, FORM.main)).toContainText("fehlt");
    await expect(row(page, FORM.main)).toContainText("Im Formulardesigner einstellen");
    await expect(row(page, FORM.compact)).toContainText("steht doppelt");
    await expect(page.locator("#panel-forms [id^=repair]")).toHaveCount(0);
  });

  test("the draft lost a setting since: the page notices before it writes", async ({ open, dataverse }) => {
    dataverse.forms[1].draft = formXml({ factors: { 0: [RIGHT[1]] } });
    const page = await open("forms");
    await repair(page).click();
    await expect(notice(page)).toContainText("Stelle sie im Formulardesigner ein.");
    expect(written(dataverse)).toEqual([]);
  });

  test("the form is locked against customizing", async ({ open, dataverse }) => {
    dataverse.forms[1].customizable = false;
    await expect(row(await open("forms"), FORM.compact)).toContainText("Das Formular ist gegen Anpassungen gesperrt.");
  });

  test("the person may not customize", async ({ open, dataverse }) => {
    delete dataverse.me.privileges.prvWriteSystemForm;
    const page = await open("forms");
    await expect(page.locator("#panel-forms")).toContainText("Nur lesen. Nur wer Anpassungen vornehmen darf, etwa mit der Rolle „Systemanpasser“, kann Formulare ändern.");
    await expect(repair(page)).toBeDisabled();
  });

  test("XML nobody can read is said to be so, and is not touched", async ({ open, dataverse }) => {
    dataverse.forms.pop();
    dataverse.forms[1].published = `<form><controlDescriptions><customControl name="${CONTROL}"></form>`;
    const page = await open("forms");
    await expect(page.locator(`#form-${FORM.compact}`)).toContainText("Dieses Formular ließ sich nicht auswerten.");
    await page.locator("#tab-overview").click();
    await expect(page.locator("#check-forms")).toHaveAttribute("data-light", "unknown");
  });
});

test("where the layers cannot be read, the question warns of an unmanaged customization", async ({ open, dataverse }) => {
  dataverse.denied = ["msdyn_componentlayers"];
  const page = await open("forms");
  await repair(page, FORM.sales).click();
  await expect(dialog(page)).toContainText("Ob das Formular hier schon angepasst ist, war nicht festzustellen.");
  await expect(dialog(page)).toContainText("eine nicht verwaltete Anpassung, die über der verwalteten Lösung liegt");
});

test("two columns on one form are two lines, and one correction puts both right", async ({ open, dataverse }) => {
  dataverse.store("account", "name", { enabled: true });
  const second = formXml({ column: "name", factors: { 0: wrong() } });
  const description = /<controlDescription forControl="\{7a[\s\S]*?<\/controlDescription>/i;
  const other = description.exec(second)[0].replace(/forControl="[^"]+"/, 'forControl="{8b3c1e52-0b6d-4f7e-9c11-2d5a8e4b9f02}"');
  dataverse.forms = [form(FORM.compact, "Firma kompakt", formXml({ factors: { 0: wrong() } }).replace("<controlDescriptions>", `<controlDescriptions>${other}`))];
  dataverse.forms[0].draft = dataverse.forms[0].published;
  const page = await open("forms");
  await expect(page.locator("#panel-forms tbody tr")).toHaveCount(2);
  await expect(row(page, FORM.compact, "name")).toContainText("Zwei Werte stimmen nicht");
  await confirmRepair(page);
  await expect(page.locator("#panel-forms tbody [data-right=true]")).toHaveCount(2);
});

test("a form that names its column only at the control is matched all the same", async ({ open, dataverse }) => {
  dataverse.forms = [form(FORM.main, "Firma", formXml({ bound: false }))];
  await expect(row(await open("forms"), FORM.main)).toContainText("Richtig eingestellt");
});

test("a column on no form is led to the guide, which has the values to copy", async ({ open, dataverse, context, browserName }) => {
  if (browserName === "chromium") {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  }
  dataverse.forms = [];
  const page = await open("forms");
  await expect(page.locator("#form-none-account-description")).toContainText("Das Feld sitzt noch auf keinem Formular.");
  await page.locator("#guide-account-description").click();
  await expect(page.locator("#stage-form-title")).toBeFocused();
  await page.locator("#copy-account-description-id").click();
  await expect(page.locator("#status")).toHaveText("accountid ist kopiert.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("accountid");
  await page.locator("#copy-account-description-table").click();
  await expect(page.locator("#status")).toHaveText("account ist kopiert.");
});

test("whoever cannot see the list picks a table", async ({ open, dataverse }) => {
  dataverse.me.privileges = { ...MANAGER, prvWriteSystemForm: "Global" };
  const page = await open("forms");
  await expect(page.locator("#panel-forms")).toContainText("Die Liste aller eingeschalteten Felder sehen nur Systemadministratoren.");
  await page.locator("#forms-more-head").click();
  await page.locator("#forms-table").fill("Firma");
  await expect(page.locator("#panel-forms tbody tr")).toHaveCount(3);
  await expect(repair(page)).toBeEnabled();
});

test("a control on a column that is off is shown as such", async ({ open, dataverse }) => {
  dataverse.store("account", "description", { enabled: false });
  const page = await open("forms");
  await expect(page.locator("#panel-forms tbody")).toContainText("Noch ist kein Feld eingeschaltet.");
  await page.locator("#forms-more-head").click();
  await page.locator("#forms-table").fill("Firma");
  await expect(row(page, FORM.main)).toContainText("Das Feld ist nicht eingeschaltet.");
});
