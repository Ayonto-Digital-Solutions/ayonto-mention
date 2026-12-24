/** The functions of the page that need no page: finding and replacing the two values in form XML, and comparing settings. */
import { CONTROL, formXml, right, wrong } from "../mock/example.mjs";
import { expect, loadPage, test } from "./script.mjs";

const page = loadPage();
const RIGHT = right("accountid", "account");
const control = (...parameters) => `<customControl formFactor="0" name="${CONTROL}"><parameters><field>description</field>${parameters.join("")}</parameters></customControl>`;
const places = (xml) => page.placesOf(xml, "accountid", "account");
const repaired = (xml) => page.repairXml(xml, "accountid", "account");

test("a correct form is correct, and repairing it changes nothing", () => {
  const xml = formXml();
  expect(places(xml)).toMatchObject([{ column: "description", right: true, repairable: true }]);
  expect(repaired(xml)).toBe(xml);
});

test("only the two values change, in every place", () => {
  const xml = formXml({ factors: { 0: wrong(), 1: RIGHT, 2: wrong("telephone1") } });
  const other = xml.indexOf("other_Other.Control");
  const result = repaired(xml);
  expect(places(result).map(({ right: fine }) => fine)).toEqual([true, true, true]);
  expect(result).toBe(formXml({ factors: { 0: RIGHT, 1: RIGHT, 2: RIGHT } }));
  expect(result.slice(result.indexOf("other_Other.Control"))).toBe(xml.slice(other));
});

test("quotes of either kind, a `>` in a value and entities are read as XML reads them", () => {
  const xml = `<a t='x > "y"'><customControl name='${CONTROL}' note="a > b"><parameters><recordId type='SingleLine.Text'>account&#105;d</recordId><recordTable type="SingleLine.Text" static='true'> account </recordTable></parameters></customControl></a>`;
  expect(places(xml)).toMatchObject([{ right: true }]);
});

test("a control in a comment, in CDATA or in an instruction is no control", () => {
  for (const [begin, end] of [["<!--", "-->"], ["<![CDATA[", "]]>"], ["<?note ", "?>"]]) {
    const hidden = `${begin}${control(...wrong())}${end}`;
    expect(places(`<form>${hidden}</form>`), begin).toEqual([]);
    const xml = `<form>${hidden}${control(...wrong())}${hidden}</form>`;
    expect(repaired(xml), begin).toBe(`<form>${hidden}${control(...RIGHT)}${hidden}</form>`);
  }
});

test("a value in CDATA is not taken for the right one", () => {
  expect(places(`<form>${control(`<recordId type="SingleLine.Text"><![CDATA[name]]></recordId>`, RIGHT[1])}</form>`)).toMatchObject([{ right: false }]);
});

test("a parameter that is missing or there twice is found, and nothing is replaced", () => {
  const missing = `<form>${control(RIGHT[0])}</form>`;
  const twice = `<form>${control(RIGHT[0], RIGHT[0], RIGHT[1])}</form>`;
  expect(places(missing)).toMatchObject([{ right: false, repairable: false, recordTable: { kind: "missing" } }]);
  expect(places(twice)).toMatchObject([{ right: false, repairable: false, recordId: { kind: "twice" } }]);
  expect(repaired(missing)).toBeNull();
  expect(repaired(twice)).toBeNull();
});

test("a name that could break the XML is never written into it", () => {
  const xml = formXml({ factors: { 0: wrong() } });
  expect(page.repairXml(xml, "account</recordId>", "account")).toBeNull();
  expect(page.repairXml(xml, "accountid", 'a"')).toBeNull();
});

test("text that is no XML is not read, and not changed", () => {
  for (const xml of [`<form>${CONTROL}`, `<form><a ${CONTROL}</form>`, `<form></b>${CONTROL}</form>`, `<form><!-- ${CONTROL}</form>`]) {
    expect(places(xml), xml).toBeNull();
    expect(repaired(xml), xml).toBeNull();
  }
});

test("differences: a setting that is missing has its default, and names of every object are no settings", () => {
  const { differencesOf, unknownPaths } = page;
  expect(differencesOf({ enabled: false }, {})).toEqual([]);
  expect(differencesOf({ enabled: true }, {})).toEqual([{ path: "enabled", before: true, after: false }]);
  expect(differencesOf({}, { constructor: 1 })).toEqual([{ path: "constructor", before: undefined, after: 1 }]);
  expect(unknownPaths({ enabled: true, constructor: 1, mentions: { toString: 2 } })).toEqual(["constructor", "mentions.toString"]);
});

test("differences: the order of the fields says nothing, the order of the entries does", () => {
  const { differencesOf } = page;
  const [one, two] = [{ id: "1", name: "a", markdown: "x" }, { markdown: "y", name: "b", id: "2" }];
  const turned = ({ id: number, name, markdown }) => ({ markdown, id: number, name });
  expect(differencesOf({ templates: [one, two] }, { templates: [turned(one), turned(two)] })).toEqual([]);
  expect(differencesOf({ templates: [one, two] }, { templates: [two, one] })).toHaveLength(1);
  expect(differencesOf({ templates: [one] }, { templates: [one, two] })).toHaveLength(1);
  expect(differencesOf({ templates: [one] }, { templates: [{ ...one, more: 1 }] })).toHaveLength(1);
  expect(differencesOf({ templates: [one] }, { templates: [{ ...turned(one), markdown: "z" }] })).toHaveLength(1);
});

test("versions are compared by number", () => {
  expect(page.compareVersions("2.0.10.0", "2.0.9.0")).toBeGreaterThan(0);
  expect(page.compareVersions("2.0.1.0", "2.0.1.0")).toBe(0);
  expect(page.compareVersions("1.9.9.9", "2.0.0.0")).toBeLessThan(0);
});
