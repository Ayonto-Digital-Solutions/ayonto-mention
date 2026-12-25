import type { FakeField } from "../src/services/text/fake/fakeTextFields";
import {
    RECORD_A,
    RECORD_B,
    caret,
    draw,
    editor,
    fieldNotices,
    focusEditor,
    held,
    host,
    mention,
    pass,
    settle,
    stage,
    start,
    type,
    useControlStage,
    write,
} from "./editor/controlStage";
import type { HostOptions } from "./editor/controlStage";
import { withoutKeyborgNoise } from "./editor/support";
import { readResources, resourceValue } from "./support/resources";
import { DANA, GRACE_SECONDS, KIM, STORED_TEXT, expectRowsToFollowContract, registeredBy, rejected, settingsWith } from "./text/support/harness";

/**
 * What a field says about mentions: who was picked and will not hear of it,
 * and that nobody can be mentioned in a field that is there for that alone.
 */

withoutKeyborgNoise();
useControlStage();

const FIELD: FakeField = { recordTable: "account", recordId: RECORD_A, sourceField: "description" };
const FORM: HostOptions = { recordId: RECORD_A, value: STORED_TEXT };
const GRACE = GRACE_SECONDS * 1000;
const MENTIONS_UNAVAILABLE = resourceValue("Editor_MentionsUnavailableNotice");
const UNAVAILABLE = resourceValue("Editor_UnavailableNotice");
const OFFLINE = resourceValue("Editor_OfflineNotice");

function setUp(formatting: boolean, mentions = true): void {
    stage.on.api.answerAlways("settings.read", settingsWith(formatting, mentions));
    stage.fields.save(RECORD_A, STORED_TEXT).putVersion(FIELD, formatting ? "**Hallo** Welt" : "", STORED_TEXT);
}

/** What the field says of these people. */
function notTold(key: string, ...names: string[]): string {
    return resourceValue(key).replace("{0}", names.join(", "));
}

afterEach(() => {
    expectRowsToFollowContract(stage.on.api);
    expect(stage.container.textContent).not.toMatch(/[A-Z]{3,}_[A-Z]+/);
});

describe.each([
    ["with formatting", true],
    ["without formatting", false],
])("whoever will not hear of it, in a field %s", (_kind, formatting) => {
    it.each([
        ["RECIPIENT_INVALID", "Editor_NotToldAccount"],
        ["LIMIT_COOLDOWN", "Editor_NotToldRecently"],
        ["LIMIT_RECIPIENTS_FIELD", "Editor_NotToldFieldFull"],
        ["LIMIT_INITIATOR_HOUR", "Editor_NotToldHourFull"],
        ["NOT_AVAILABLE", "Editor_NotToldNotAvailable"],
        ["MENTIONS_DISABLED", "Editor_NotToldTurnedOff"],
        ["SOMETHING_NEW", "Editor_NotToldOther"],
    ])("is named with the reason in words: %s", async (code, key) => {
        setUp(formatting);
        stage.on.api.answerAlways("mention.register", rejected(code));
        const control = await start(FORM);
        await focusEditor();
        caret();
        write(" ");
        await mention("Da");
        expect(fieldNotices()).toEqual([]);
        await pass(GRACE);

        expect(fieldNotices()).toEqual([notTold(key, DANA.name)]);
        expect(control.getOutputs().field).toBe(`${STORED_TEXT} @${DANA.name} `);
        await pass(120_000);
        expect(fieldNotices()).toHaveLength(1);
    });

    it("stands in one sentence with everybody the same is true of, and leaves it when they are picked anew or taken out", async () => {
        setUp(formatting);
        stage.on.api.answer("mention.register", rejected("LIMIT_COOLDOWN")).answer("mention.register", rejected("LIMIT_COOLDOWN"));
        await start(FORM);
        await focusEditor();
        caret();
        write(" ");
        await mention("Da");
        await mention("Ki");
        await pass(GRACE);
        expect(fieldNotices()).toEqual([notTold("Editor_NotToldRecently", DANA.name, KIM.name)]);

        // Taken out, one after the other.
        const without = (name: string): void => {
            const text = editor().state.doc.toString();
            const from = text.indexOf(`@${name}`);
            editor().dispatch({ changes: { from, to: from + name.length + 1 }, userEvent: "delete" });
        };
        without(KIM.name);
        await pass(300);
        expect(fieldNotices()).toEqual([notTold("Editor_NotToldRecently", DANA.name)]);
        without(DANA.name);
        await pass(300);
        expect(fieldNotices()).toEqual([]);

        // Picked anew, and this time it works.
        await mention("Da");
        await pass(GRACE);
        expect(registeredBy(stage.on)).toEqual([DANA.userId, KIM.userId, DANA.userId]);
        expect(fieldNotices()).toEqual([]);
    });

    it.each([
        ["another record", { recordId: RECORD_B, value: "Ein anderer Text" }],
        ["one the form does not name", { recordId: RECORD_A, recordTable: "", value: "Ein anderer Text" }],
    ] as const)("is spoken of in this record alone, and not where the value may not be read: %s", async (_next, next) => {
        setUp(formatting);
        stage.on.api.answerAlways("mention.register", rejected("LIMIT_COOLDOWN"));
        const control = await start(FORM);
        await focusEditor();
        caret();
        write(" ");
        await mention("Da");
        await pass(GRACE);
        const value = control.getOutputs().field ?? "";
        expect(fieldNotices()).toHaveLength(1);

        await host(control, { ...FORM, value, readable: false });
        expect(document.documentElement.outerHTML).not.toContain(DANA.name);
        await host(control, { ...FORM, value });
        expect(fieldNotices()).toHaveLength(1);

        // At once, and not only when that was read.
        draw(control, next);
        expect(document.documentElement.outerHTML).not.toContain(DANA.name);
        await settle();
        expect(document.documentElement.outerHTML).not.toContain(DANA.name);
    });
});

describe("a field for mentions alone whose tool drops out", () => {
    /** Has the tool drop out while somebody writes a mention. */
    async function dropOut(options: HostOptions = FORM): Promise<Awaited<ReturnType<typeof start>>> {
        const control = await start(options);
        stage.on.api.pluginActive = false;
        caret();
        write(" ");
        await mention("Da");
        await pass(GRACE);
        return control;
    }

    it("says that nobody can be mentioned, and that the text is safe", async () => {
        setUp(false);
        const control = await dropOut();
        const value = `${STORED_TEXT} @${DANA.name} `;

        expect(fieldNotices()).toContain(MENTIONS_UNAVAILABLE);
        expect(fieldNotices()).not.toContain(UNAVAILABLE);
        expect(control.getOutputs().field).toBe(value);
        type("!");
        expect(control.getOutputs().field).toBe(`${value}!`);
    });

    it("says so once more in the next record, and nothing where that cannot be edited or read, or there is no connection", async () => {
        setUp(false);
        const control = await dropOut();
        const next = { recordId: RECORD_B, value: "Ein anderer Text" };

        await host(control, next);
        expect(held()).toBe("Ein anderer Text");
        expect(fieldNotices()).toEqual([MENTIONS_UNAVAILABLE]);

        await host(control, { ...next, disabled: true });
        expect(fieldNotices()).toEqual([]);
        await host(control, { ...next, readable: false });
        expect(fieldNotices()).toEqual([]);
        await host(control, { ...next, offline: true });
        expect(fieldNotices()).toEqual([OFFLINE]);
        await host(control, next);
        expect(fieldNotices()).toEqual([MENTIONS_UNAVAILABLE]);
    });

    it("says what every field says as long as nothing is known of it", async () => {
        setUp(false);
        stage.on.api.pluginActive = false;
        await start(FORM);

        expect(fieldNotices()).toEqual([UNAVAILABLE]);
    });

    it("says nothing where mentions were turned off before", async () => {
        setUp(false);
        stage.on.api.answerAlways("mention.register", rejected("MENTIONS_DISABLED"));
        const control = await start(FORM);
        caret();
        write(" ");
        await mention("Da");
        await pass(GRACE);
        stage.on.api.pluginActive = false;

        await host(control, { recordId: RECORD_B, value: "Ein anderer Text" });

        expect(fieldNotices()).toEqual([]);
    });

    it.each([
        ["both", true, UNAVAILABLE],
        ["formatting alone", false, UNAVAILABLE],
    ])("says one thing and not two where the column is set up for %s", async (_what, mentions, notice) => {
        setUp(true, mentions);
        await start(FORM);
        stage.on.api.pluginActive = false;
        type("!");
        await pass(5000);

        expect(fieldNotices()).toEqual([notice]);
    });
});

describe("the words for it", () => {
    const keys = ["Account", "Recently", "FieldFull", "HourFull", "NotAvailable", "TurnedOff", "Other"].map((reason) => `Editor_NotTold${reason}`);

    it.each(["1031", "1033"])("have a place for the names, and are each their own (%s)", (language) => {
        const words = keys.map((key) => readResources(language).get(key) ?? "");

        expect(new Set(words).size).toBe(keys.length);
        for (const text of words) {
            expect(text.split("{0}")).toHaveLength(2);
        }
    });
});
