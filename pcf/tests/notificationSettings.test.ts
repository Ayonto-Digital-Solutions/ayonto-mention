import * as fs from "node:fs";
import * as path from "node:path";

import { readResources } from "./support/resources";

/**
 * The twelve notification properties of 1.x: three channels, each with a switch
 * and the texts it needs.
 *
 * Nothing reads them any more. Whether a person who is mentioned is told, how,
 * and in which words is in the settings of the column, which an administrator
 * writes and the plug-in checks (contract §9.2). A property of a form decides
 * nothing.
 *
 * They are still declared, because a property cannot be taken out of a
 * component that has been imported. So what could go wrong is that one is gone,
 * or another than it was, and the update breaks a form; that a maker is offered
 * a switch that switches nothing; or that somebody wires one into the control
 * and turns the configuration of a form into a say in who gets a message. All
 * of it is checked against the files that ship.
 */

const CONTROL = path.join(__dirname, "..", "MentionControl");
const manifest = fs.readFileSync(path.join(CONTROL, "ControlManifest.Input.xml"), "utf8");

interface SettingsOfContract {
    readonly settings: readonly { readonly path: string }[];
    readonly additions: readonly { readonly path: string; readonly entry: unknown }[];
}

/**
 * The settings a column can have, as the contract names them: those of M1, and
 * what later milestones add, which the file keeps apart.
 */
const COLUMN_SETTINGS: readonly string[] = (() => {
    const file = path.join(__dirname, "..", "..", "powerplatform", "contract", "ayonto_text.contract.json");
    const contract = JSON.parse(fs.readFileSync(file, "utf8")) as SettingsOfContract;
    const added = contract.additions.filter((addition) => addition.path === "settings").map((addition) => addition.entry as { readonly path: string });

    return [...contract.settings, ...added].map((setting) => setting.path);
})();

/** The version this component ships under, everywhere it is declared. */
const CONTROL_VERSION = "2.2.0";

/** Where that version is written down. Every one of them, or the release lies. */
const VERSION_DECLARATIONS = {
    "package.json": path.join(__dirname, "..", "..", "package.json"),
    "pcf/package.json": path.join(__dirname, "..", "package.json"),
};

/** npm's copy of the same number, written by npm and edited by nobody. */
const LOCK_FILE = path.join(__dirname, "..", "package-lock.json");

interface ExpectedProperty {
    readonly name: string;
    readonly ofType: string;
    /** The declared `default-value`, or `null` where the property declares none. */
    readonly defaultValue: string | null;
    /** The setting of the column that took its place, or `null` where there is none. */
    readonly setting: string | null;
}

/**
 * What the manifest has to go on declaring, exactly. Written out rather than derived from
 * the manifest: a test that reads the file to decide what the file should say
 * agrees with every edit, including the wrong ones.
 */
const NOTIFICATION_PROPERTIES: readonly ExpectedProperty[] = [
    { name: "emailEnabled", ofType: "TwoOptions", defaultValue: "false", setting: "mentions.email.enabled" },
    { name: "emailSubject", ofType: "SingleLine.Text", defaultValue: null, setting: "mentions.email.subject" },
    { name: "emailBody", ofType: "SingleLine.TextArea", defaultValue: null, setting: "mentions.email.body" },
    { name: "emailLinkText", ofType: "SingleLine.Text", defaultValue: null, setting: "mentions.email.linkText" },
    { name: "teamsEnabled", ofType: "TwoOptions", defaultValue: "false", setting: "mentions.teams.enabled" },
    { name: "teamsTitle", ofType: "SingleLine.Text", defaultValue: null, setting: "mentions.teams.title" },
    { name: "teamsBody", ofType: "SingleLine.TextArea", defaultValue: null, setting: "mentions.teams.body" },
    { name: "teamsLinkText", ofType: "SingleLine.Text", defaultValue: null, setting: "mentions.teams.linkText" },
    { name: "inAppEnabled", ofType: "TwoOptions", defaultValue: "false", setting: "mentions.inApp.enabled" },
    { name: "inAppTitle", ofType: "SingleLine.Text", defaultValue: null, setting: "mentions.inApp.title" },
    { name: "inAppBody", ofType: "SingleLine.TextArea", defaultValue: null, setting: "mentions.inApp.body" },
    { name: "inAppLinkText", ofType: "SingleLine.Text", defaultValue: null, setting: null },
];

/** Every `<property .../>` in the shipped manifest, as its attributes. */
function declaredProperties(): readonly Readonly<Record<string, string>>[] {
    const tags = manifest.match(/<property\b[^>]*\/>/g) ?? [];

    return tags.map((tag) => {
        const attributes: Record<string, string> = {};
        for (const match of tag.matchAll(/([\w-]+)="([^"]*)"/g)) {
            const [, key, value] = match;
            if (key !== undefined && value !== undefined) {
                attributes[key] = value;
            }
        }
        return attributes;
    });
}

const properties = declaredProperties();

/** The one declaration of a property, or a failure that names it. */
function declarationOf(name: string): Readonly<Record<string, string>> {
    const found = properties.filter((attributes) => attributes.name === name);
    const [only] = found;
    if (found.length !== 1 || only === undefined) {
        throw new Error(`the manifest declares "${name}" ${String(found.length)} times, expected once`);
    }
    return only;
}

/** Every source file the browser bundle is built from. Generated types excluded. */
function productionSources(): readonly string[] {
    const files: string[] = [];

    const walk = (directory: string): void => {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const full = path.join(directory, entry.name);
            if (entry.isDirectory()) {
                // Written from the manifest by the build, so of course it names
                // the properties. It is not code anybody wrote.
                if (entry.name !== "generated") {
                    walk(full);
                }
            } else if (/\.tsx?$/.test(entry.name)) {
                files.push(full);
            }
        }
    };

    walk(CONTROL);
    walk(path.join(__dirname, "..", "src"));
    return files;
}

describe("the notification properties of 1.x", () => {
    it("are all still declared, once each", () => {
        for (const expected of NOTIFICATION_PROPERTIES) {
            const occurrences = properties.filter((attributes) => attributes.name === expected.name).length;
            expect({ property: expected.name, occurrences }).toEqual({ property: expected.name, occurrences: 1 });
        }
    });

    it("have the type they had, which a form configured with them relies on", () => {
        for (const expected of NOTIFICATION_PROPERTIES) {
            const declared = declarationOf(expected.name);
            expect({ property: expected.name, ofType: declared["of-type"] }).toEqual({
                property: expected.name,
                ofType: expected.ofType,
            });
        }
    });

    it("are maker input as they were, not bound columns", () => {
        // `usage="input"` is also what `default-value` is allowed on at all.
        for (const expected of NOTIFICATION_PROPERTIES) {
            const declared = declarationOf(expected.name);
            expect({ property: expected.name, usage: declared.usage }).toEqual({
                property: expected.name,
                usage: "input",
            });
        }
    });

    it("are all optional", () => {
        // An imported code component may gain optional properties in a later
        // version but not required ones. A required property here would break
        // every form already using the control.
        for (const expected of NOTIFICATION_PROPERTIES) {
            const declared = declarationOf(expected.name);
            expect({ property: expected.name, required: declared.required }).toEqual({
                property: expected.name,
                required: "false",
            });
        }
    });

    it("have the default they had: a switch is off, and a text has none", () => {
        for (const expected of NOTIFICATION_PROPERTIES) {
            const declared = declarationOf(expected.name);
            expect({ property: expected.name, default: declared["default-value"] ?? null }).toEqual({
                property: expected.name,
                default: expected.defaultValue,
            });
        }
    });

    it("are not offered to anybody", () => {
        // A switch that is shown and switches nothing is worse than none: "no"
        // on the form keeps no message back.
        for (const expected of NOTIFICATION_PROPERTIES) {
            const declared = declarationOf(expected.name);
            expect({ property: expected.name, hidden: declared.hidden }).toEqual({ property: expected.name, hidden: "true" });
        }
    });

    it("leave a maker with just what the control uses", () => {
        const offered = properties.filter((attributes) => attributes.hidden !== "true").map((attributes) => attributes.name);
        expect(offered).toEqual(["field", "recordId", "recordTable", "minRows"]);

        // And nothing else is out of sight: a property that is hidden and works
        // would be one nobody could find.
        const hidden = properties.filter((attributes) => attributes.hidden === "true").map((attributes) => attributes.name);
        expect(hidden).toEqual(["mentionMetadata", ...NOTIFICATION_PROPERTIES.map((property) => property.name)]);
    });
});

describe("what the control does with those properties", () => {
    it("does not read them", () => {
        // What reached the browser is a claim, and a claim must not decide who
        // gets a message or what it says. The control never touches these, so it
        // cannot put them anywhere either.
        const offenders: string[] = [];

        for (const file of productionSources()) {
            const source = fs.readFileSync(file, "utf8");
            for (const expected of NOTIFICATION_PROPERTIES) {
                if (source.includes(expected.name)) {
                    offenders.push(`${path.basename(file)} names ${expected.name}`);
                }
            }
        }

        expect(offenders).toEqual([]);
    });

    it("writes only the bound text", () => {
        // The bound outputs are what travels with the save, and that is the text alone.
        // The companion column of 1.x is still declared, because a property
        // cannot be taken out of an imported component. That the control gives
        // no value for it is held where the control is run, in
        // `MentionControl.test.ts`.
        const bound = properties
            .filter((attributes) => attributes.usage === "bound" && attributes.hidden !== "true")
            .map((attributes) => attributes.name);

        expect(bound).toEqual(["field"]);
    });

    it("declares no output property that could carry them off the form", () => {
        expect(properties.filter((attributes) => attributes.usage === "output")).toEqual([]);
    });
});

describe("what a maker reads where they are shown all the same", () => {
    const english = readResources("1033");
    const german = readResources("1031");

    it("names each property in both languages", () => {
        for (const expected of NOTIFICATION_PROPERTIES) {
            const declared = declarationOf(expected.name);
            for (const key of [declared["display-name-key"], declared["description-key"]]) {
                expect({ property: expected.name, key, shipped: key !== undefined }).toEqual({
                    property: expected.name,
                    key,
                    shipped: true,
                });
                expect((english.get(key ?? "") ?? "").length).toBeGreaterThan(0);
                expect((german.get(key ?? "") ?? "").length).toBeGreaterThan(0);
            }
        }
    });

    /** What a description says, in both languages. */
    const described = (name: string): readonly [english: string | undefined, german: string | undefined] => {
        const key = declarationOf(name)["description-key"] ?? "";
        return [english.get(key), german.get(key)];
    };

    it.each(NOTIFICATION_PROPERTIES.filter(({ name, setting }) => setting !== null && !name.startsWith("teams")))(
        "says that $name does nothing, and where the setting that counts is",
        ({ name, setting }) => {
            expect(described(name)).toEqual([
                `No longer used, without effect. What counts is ${setting ?? ""} in the settings of the column, on the setup page under Columns.`,
                `Nicht mehr verwendet, ohne Wirkung. Es gilt ${setting ?? ""} in den Einstellungen der Spalte, auf der Einrichtungsseite unter „Spalten“.`,
            ]);
        },
    );

    it.each(NOTIFICATION_PROPERTIES.filter(({ name }) => name.startsWith("teams")))("promises no Teams message for $name", ({ name }) => {
        // The column has settings for Teams, and they do nothing yet either: the
        // delivery ends with TEAMS_NOT_INSTALLED. To send a maker there would be
        // the next switch that switches nothing.
        expect(described(name)).toEqual([
            "No longer used, without effect. This version delivers no Teams messages.",
            "Nicht mehr verwendet, ohne Wirkung. Teams-Nachrichten stellt diese Version nicht zu.",
        ]);
    });

    it("says that the link of an in-app notification cannot be named", () => {
        expect(described("inAppLinkText")).toEqual([
            "No longer used, without effect. There is no setting in its place: the link of an in-app notification has a fixed text.",
            "Nicht mehr verwendet, ohne Wirkung. Eine Einstellung dafür gibt es nicht: Der Link einer In-App-Benachrichtigung hat einen festen Text.",
        ]);
    });

    it("names only settings a column has", () => {
        const named = NOTIFICATION_PROPERTIES.flatMap(({ setting }) => (setting === null ? [] : [setting]));
        expect(named).toHaveLength(11);
        expect(named.filter((setting) => !COLUMN_SETTINGS.includes(setting))).toEqual([]);
        // Were there one for the link of an in-app notification, it would have to be named.
        expect(COLUMN_SETTINGS).not.toContain("mentions.inApp.linkText");
        // One that a later milestone added, so that this list is the whole one.
        expect(COLUMN_SETTINGS).toContain("mentions.email.senderQueueId");
    });
});

describe("the version this adds up to", () => {
    it("is a major version, because the companion column is no longer written", () => {
        const declared = /<control\b[^>]*?\bversion="([^"]*)"/.exec(manifest)?.[1];
        expect(declared).toBe(CONTROL_VERSION);
    });

    it("says the same number in every file that declares it", () => {
        for (const [where, file] of Object.entries(VERSION_DECLARATIONS)) {
            const declared: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
            const version = (declared as { version?: unknown }).version;
            expect({ where, version }).toEqual({ where, version: CONTROL_VERSION });
        }
    });

    it("says it in the lock file too, in both places npm writes it", () => {
        // Raising the version in package.json does not touch the lock file, and
        // `npm ci` installs from the lock file without rewriting it — so a stale
        // number here survives the build, the release checker and every other
        // check, because none of them reads it. It is generated project
        // metadata rather than a version authority, which is exactly why nothing
        // else notices when it drifts.
        const lock: unknown = JSON.parse(fs.readFileSync(LOCK_FILE, "utf8"));
        const { version, packages } = lock as {
            version?: unknown;
            packages?: Record<string, { version?: unknown } | undefined>;
        };

        expect({ where: "top level", version }).toEqual({ where: "top level", version: CONTROL_VERSION });
        expect({ where: 'packages[""]', version: packages?.[""]?.version }).toEqual({
            where: 'packages[""]',
            version: CONTROL_VERSION,
        });
    });
});
