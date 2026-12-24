/** Holds what the page states about the plug-in against the data contract. No browser needed. */
import { createRequire } from "node:module";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { contract } from "../mock/dataverse.mjs";

/** The script is a classic one, and Node takes a file called `.js` in this folder for a module. */
function loadPage() {
  const folder = mkdtempSync(join(tmpdir(), "setup-page-"));
  try {
    const copy = join(folder, "setup.cjs");
    copyFileSync(fileURLToPath(new URL("../../powerplatform/src/WebResources/ayonto_/mention/setup.js", import.meta.url)), copy);
    return createRequire(import.meta.url)(copy);
  } finally {
    rmSync(folder, { recursive: true });
  }
}

const page = loadPage();
const names = (entries) => entries.map(({ name }) => name);
const values = (entries) => Object.fromEntries(entries.map(({ name, value }) => [name, value]));

test("the steps are the ones the solution packages", () => {
  expect(page.CONTRACT.steps).toEqual(names(contract.steps.filter(({ packaged }) => packaged !== false)));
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
  ]);
});

test("the settings and their defaults are the ones of the contract", () => {
  expect(page.CONTRACT.settings).toEqual(Object.fromEntries(contract.settings.map((setting) => [setting.path, setting.default])));
});

test("the page waits and repeats as the contract says", () => {
  const limits = values(contract.limits);
  expect(page.CONTRACT.callTimeoutSeconds).toBe(limits.callTimeoutSeconds);
  expect(page.CONTRACT.retrieveAttempts).toBe(limits.retrieveAttempts);
  expect(limits.createAttempts, "the page creates a row at most twice").toBe(2);
});

test("every error code of the plug-in is explained, and no other one", () => {
  const codes = [...contract.errors.guard, ...contract.errors.rejection].map((entry) => entry.code ?? entry);
  const explained = Object.keys(page.GERMAN).filter((key) => /^code\.[A-Z]/.test(key)).map((key) => key.slice(5));
  expect(explained.filter((code) => !page.LOCAL_CODES.includes(code)).sort()).toEqual([...new Set(codes)].sort());
});

test("both languages say the same things with the same values", () => {
  expect(Object.keys(page.ENGLISH)).toEqual(Object.keys(page.GERMAN));
  const slots = (text) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const [key, text] of Object.entries(page.GERMAN)) {
    expect(slots(page.ENGLISH[key]), key).toEqual(slots(text));
    expect(page.ENGLISH[key].trim(), key).not.toBe("");
  }
});
