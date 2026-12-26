/** Holds what the page states about the plug-in against the data contract. No browser needed. */
import { asOf, contract, MODE } from "../mock/contract.mjs";
import { Dataverse } from "../mock/dataverse.mjs";
import { environment } from "../mock/example.mjs";
import { expect, loadPage, test } from "./script.mjs";

const page = loadPage();
const names = (entries) => entries.map(({ name }) => name);
const values = (entries) => Object.fromEntries(entries.map(({ name, value }) => [name, value]));

test("the contract is read with everything a later milestone adds, and an addition without a place is an error", () => {
  expect(names(asOf("M1").steps)).not.toContain("delivery");
  expect(names(contract.steps)).toContain("delivery");
  expect(contract.settings.findIndex(({ path }) => path === "markdown.enabled"), "in the place it was given").toBe(1);
  expect(contract.requestKinds.find(({ name }) => name === "settings.read").resultParts.markdown).toEqual(["enabled"]);
  const additions = [
    { from: "M2", path: "nowhere", at: 0, entry: "x" },
    { from: "M2", path: "steps/nobody", name: "x", entry: "x" },
    { from: "M2", path: "steps", at: 99, entry: "x" },
    { from: "M2", path: "steps", name: "x", entry: "x" },
    { from: "M2", path: "table", name: "logicalName", entry: "x" },
    { from: "M9", path: "steps", at: 0, entry: "x" },
  ];
  for (const addition of additions) {
    expect(() => asOf("M3", { ...asOf("M1"), additions: [addition] }), JSON.stringify(addition)).toThrow();
  }
});

test("the steps are the ones the solution packages, each with its stage and mode", () => {
  const packaged = contract.steps.filter(({ packaged }) => packaged !== false);
  expect(page.CONTRACT.steps).toEqual(Object.fromEntries(packaged.map(({ name, stage, mode }) => [name, { stage, mode: MODE[mode] }])));
});

test("table, key, version and roles are the ones of the contract", () => {
  expect(page.CONTRACT.table).toBe(contract.table.logicalName);
  expect(page.CONTRACT.entitySet).toBe(contract.table.entitySetName);
  expect(page.CONTRACT.key).toBe(contract.keys[0].logicalName);
  expect(page.CONTRACT.schemaVersion).toBe(contract.schemaVersion);
  expect(Object.values(page.CONTRACT.roles)).toEqual(contract.roles.map(({ id, name }) => ({ id, name })));
});

test("the row kinds, request kinds and states the page uses have the values of the contract", () => {
  expect(values(contract.choices.ayonto_kind)).toMatchObject(page.CONTRACT.rowKinds);
  expect(values(contract.choices.ayonto_requestkind)).toMatchObject(page.CONTRACT.requestKinds);
  expect(values(contract.choices.ayonto_requeststatus)).toEqual(page.CONTRACT.requestStatus);
});

test("what a mention is waiting for has the columns and values of the contract", () => {
  const { columns, pending, sending, granted } = page.CONTRACT.mentionStatus;
  const [channel, share] = [values(contract.choices.ayonto_channelstatus), values(contract.choices.ayonto_sharestatus)];
  expect([pending, sending, granted]).toEqual([channel.pending, channel.sending, share.granted]);
  expect(share.pending, "one filter asks for both").toBe(channel.pending);
  expect([...columns].sort()).toEqual(contract.columns.filter(({ choice }) => ["ayonto_channelstatus", "ayonto_sharestatus"].includes(choice)).map(({ logicalName }) => logicalName).sort());
});

test("nothing was added to the contract that the page does not know of", () => {
  // Whoever changes one of these lists decides here whether the page has to follow.
  expect(names(contract.choices.ayonto_kind)).toEqual(["settings", "fieldstate", "draft", "mention", "image", "request", "maintenance", "usage"]);
  expect(names(contract.choices.ayonto_requestkind)).toEqual([
    "settings.read",
    "field.read",
    "draft.save",
    "draft.commit",
    "draft.bind",
    "mention.register",
    "mention.list",
    "image.upload",
    "image.read",
    "settings.save",
    "cleanup.run",
    "shares.revoke",
  ]);
  expect(names(contract.requestKinds).sort(), "every one of them is described").toEqual(names(contract.choices.ayonto_requestkind).sort());
});

test("the model answers settings.read with the fields of the contract", () => {
  const { resultCases, resultParts } = contract.requestKinds.find(({ name }) => name === "settings.read");
  const dataverse = new Dataverse(environment());
  for (const { when, fields } of resultCases) {
    dataverse.me.privileges.prvWriteayonto_Text = when.admin ? "Global" : undefined;
    const answer = dataverse.readSettings("account", "description");
    expect(Object.keys(answer).sort(), JSON.stringify(when)).toEqual([...fields].sort());
    for (const [name, parts] of Object.entries(resultParts).filter(([, parts]) => Array.isArray(parts))) {
      expect(Object.keys(answer[name]).sort(), name).toEqual([...parts].sort());
    }
  }
});

test("the settings and their defaults are the ones of the contract", () => {
  expect(page.CONTRACT.settings).toEqual(Object.fromEntries(contract.settings.map((setting) => [setting.path, setting.default])));
});

/** What the page offers no field for: it does nothing yet, or it has more than one value. */
const notOffered = (path) => path.startsWith("mentions.teams.") || path === "mentions.retentionDays" || (path.startsWith("images.") && path !== "images.enabled") || path === "templates";

test("every setting can be changed that does something, and no other one", () => {
  expect([...page.EDITABLE].sort()).toEqual(contract.settings.map(({ path }) => path).filter((path) => !notOffered(path)).sort());
});

test("the limits of the fields are the ones of the contract", () => {
  const limited = contract.settings.filter(({ path, max }) => max !== null && !notOffered(path));
  expect(page.CONTRACT.limits).toEqual(Object.fromEntries(limited.map(({ path, min, max }) => [path, [min ?? 0, max]])));
  expect(page.CONTRACT.staleVersionDays).toBe(values(contract.limits).staleVersionDays);
});

test("the size and the types the page names for images are the ones of the contract", () => {
  const image = contract.imageReference?.richTextFile;
  test.skip(!image, "this contract does not describe images in Microsoft's table yet");
  for (const texts of [page.GERMAN, page.ENGLISH]) {
    expect(texts["settings.about.images"]).toContain(`${image.maxBytes / 1024 / 1024} MB`);
  }
  expect(image.types).toEqual(["image/png", "image/jpeg", "image/gif"]);
});

test("placeholders, default texts and cuts are the ones of the delivery", () => {
  const { placeholders, defaultTexts, cut } = contract.mentionDelivery;
  expect(page.CONTRACT.placeholders).toEqual(placeholders);
  for (const language of ["de", "en"]) {
    expect(page.CONTRACT.defaultTexts[language]).toEqual(Object.fromEntries(defaultTexts.filter(({ path }) => !notOffered(path)).map((text) => [text.path, text[language]])));
  }
  const cuts = Object.entries(cut).map(([path, name]) => [`mentions.${path}`, values(contract.limits)[name]]);
  expect(page.CONTRACT.cut).toEqual(Object.fromEntries(cuts.filter(([path]) => !notOffered(path))));
});

test("every setting has a name in both languages, and no two share one", () => {
  for (const texts of [page.GERMAN, page.ENGLISH]) {
    const called = contract.settings.map(({ path }) => texts[`setting.${path}`]);
    expect(called).not.toContain(undefined);
    expect(new Set(called).size).toBe(called.length);
  }
});

test("the page waits and repeats as the contract says", () => {
  const limits = values(contract.limits);
  expect(page.CONTRACT.callTimeoutSeconds).toBe(limits.callTimeoutSeconds);
  expect(page.CONTRACT.retrieveAttempts).toBe(limits.retrieveAttempts);
  expect(limits.createAttempts, "the page creates a row at most twice").toBe(2);
  expect(page.CONTRACT.neverRetried).toEqual(contract.client.neverRetried);
  for (const name of ["cleanupIntervalMinutes", "cleanupCallGapSeconds", "pendingDeliveryHours", "emailConfirmationHours"]) {
    expect(page.CONTRACT[name], name).toBe(limits[name]);
  }
});

test("every error code of the plug-in is explained, and no other one", () => {
  const codes = [...contract.errors.guard, ...contract.errors.rejection].map((entry) => entry.code ?? entry);
  const explained = Object.keys(page.GERMAN).filter((key) => /^code\.[A-Z]/.test(key)).map((key) => key.slice(5));
  expect(explained.filter((code) => !page.LOCAL_CODES.includes(code)).sort()).toEqual([...new Set(codes)].sort());
});

test("both languages say the same things with the same values", () => {
  expect(Object.keys(page.ENGLISH)).toEqual(Object.keys(page.GERMAN));
  const slots = (text) => (text.match(/\{\w+\}/g) ?? []).sort();
  const settings = (text) => Object.keys(page.CONTRACT.settings).filter((path) => path.includes(".") && text.includes(path));
  for (const [key, text] of Object.entries(page.GERMAN)) {
    expect(slots(page.ENGLISH[key]), key).toEqual(slots(text));
    expect(settings(page.ENGLISH[key]), key).toEqual(settings(text));
    expect(page.ENGLISH[key].trim(), key).not.toBe("");
  }
});
