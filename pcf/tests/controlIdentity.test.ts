import * as fs from "fs";
import * as path from "path";

import { AyontoMentionControl } from "../MentionControl/index";

/**
 * Who this component says it is.
 *
 * It shares its environments — and its publisher — with the productive legacy
 * mention control, and the two are not versions of one another: this one needs a
 * record id and a table name that the legacy contract has no place for. A code
 * component may gain optional properties in a later version but not required
 * ones, so the two have to be two components, and the only thing keeping them
 * apart is the name in the manifest.
 *
 * That name is easy to change back by accident — a rename, a merge, a copied
 * block — and the mistake would not show up until an import in a real
 * environment replaced a control that forms are already using. So it is written
 * down here, as a fact about the shipped manifest rather than about a constant
 * somebody could edit alongside the code.
 */

const NAMESPACE = "Ayonto";
const CONSTRUCTOR = "AyontoMentionControl";
/** The productive legacy control. This component must never be it. */
const LEGACY_CONSTRUCTOR = "MentionControl";

const manifest = fs.readFileSync(
    path.join(__dirname, "..", "MentionControl", "ControlManifest.Input.xml"),
    "utf8"
);

const attribute = (name: string): string | undefined =>
    new RegExp(`<control\\b[^>]*?\\b${name}="([^"]*)"`).exec(manifest)?.[1];

describe("the identity this component ships under", () => {
    it("is Ayonto.AyontoMentionControl", () => {
        expect(attribute("namespace")).toBe(NAMESPACE);
        expect(attribute("constructor")).toBe(CONSTRUCTOR);
    });

    it("is not the legacy control", () => {
        // The whole point: `Ayonto.MentionControl` belongs to something else that
        // is in use, and importing over it would take that away from the people
        // using it.
        expect(attribute("constructor")).not.toBe(LEGACY_CONSTRUCTOR);
        expect(`${NAMESPACE}.${CONSTRUCTOR}`).not.toBe(`${NAMESPACE}.${LEGACY_CONSTRUCTOR}`);
    });

    it("names a class the platform can actually construct", () => {
        // The manifest's constructor is the name of the exported class; a rename
        // on one side and not the other builds cleanly and fails at runtime.
        expect(AyontoMentionControl.name).toBe(CONSTRUCTOR);
        expect(typeof new AyontoMentionControl().updateView).toBe("function");
    });

    it("carries the version this release is cut for", () => {
        expect(attribute("version")).toBe("2.0.0");
    });

    it("still asks for what the legacy contract has no place for", () => {
        // These are why the two cannot be one component, so a version that
        // quietly dropped them would also quietly remove the reason for the
        // separate name.
        for (const property of ["recordId", "recordTable"]) {
            const declared = new RegExp(
                `<property\\b[^>]*?\\bname="${property}"[^>]*?\\brequired="true"`
            ).test(manifest);
            expect({ property, required: declared }).toEqual({ property, required: true });
        }
    });
});

/**
 * Every property of the last release of 1.x (solution 1.1.0.3), as it was
 * declared there: name, type or type group, usage, and whether it was required.
 *
 * Forms are configured with these. The platform does not allow a property to be
 * removed from a component that has been imported, nor a required one to be
 * added, and a build says nothing about either; the import does, or the form.
 * https://learn.microsoft.com/en-us/power-apps/developer/component-framework/faq
 */
const PROPERTIES_OF_1_1_0_3: readonly (readonly [name: string, type: string, usage: string, required: boolean])[] = [
    ["field", "text", "bound", true],
    ["recordId", "SingleLine.Text", "input", true],
    ["recordTable", "SingleLine.Text", "input", true],
    ["mentionMetadata", "Multiple", "bound", true],
    ["minRows", "Whole.None", "input", false],
    ["emailEnabled", "TwoOptions", "input", false],
    ["emailSubject", "SingleLine.Text", "input", false],
    ["emailBody", "SingleLine.TextArea", "input", false],
    ["emailLinkText", "SingleLine.Text", "input", false],
    ["teamsEnabled", "TwoOptions", "input", false],
    ["teamsTitle", "SingleLine.Text", "input", false],
    ["teamsBody", "SingleLine.TextArea", "input", false],
    ["teamsLinkText", "SingleLine.Text", "input", false],
    ["inAppEnabled", "TwoOptions", "input", false],
    ["inAppTitle", "SingleLine.Text", "input", false],
    ["inAppBody", "SingleLine.TextArea", "input", false],
    ["inAppLinkText", "SingleLine.Text", "input", false],
];

describe("what a form configured with 1.x finds again", () => {
    const declared = [...manifest.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<property\b([^>]*?)\/?>/g)].map(
        (match) => new Map([...(match[1] ?? "").matchAll(/([\w-]+)="([^"]*)"/g)].map((pair) => [pair[1] ?? "", pair[2] ?? ""])),
    );
    const named = (name: string) => declared.filter((property) => property.get("name") === name);

    it.each(PROPERTIES_OF_1_1_0_3)("%s, once, with its type and its usage", (name, type, usage) => {
        expect(named(name).map((property) => [property.get("of-type") ?? property.get("of-type-group"), property.get("usage")])).toEqual([[type, usage]]);
    });

    it("the same columns allowed for the text", () => {
        const group = /<type-group name="text">([\s\S]*?)<\/type-group>/.exec(manifest)?.[1] ?? "";

        expect([...group.matchAll(/<type>([^<]*)<\/type>/g)].map((match) => match[1])).toEqual(["Multiple", "SingleLine.Text", "SingleLine.TextArea"]);
    });

    it("nothing required that was not required before", () => {
        const before = PROPERTIES_OF_1_1_0_3.filter(([, , , required]) => required).map(([name]) => name);
        const required = declared.filter((property) => property.get("required") === "true").map((property) => property.get("name"));

        expect(required.filter((name) => name === undefined || !before.includes(name))).toEqual([]);
    });

    it("the companion column of 1.x, which nobody is asked for any more", () => {
        const [property] = named("mentionMetadata");

        expect([property?.get("required"), property?.get("hidden")]).toEqual(["false", "true"]);
    });
});
