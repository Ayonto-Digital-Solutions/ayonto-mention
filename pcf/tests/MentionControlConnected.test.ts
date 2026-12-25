import { act } from "react-dom/test-utils";
import { undo } from "@codemirror/commands";

import { MAX_TEXT_LENGTH, readMarkdown } from "../src/domain/plainText";
import { COLUMN, LIMITS } from "../src/services/text/contract";
import type { FakeField } from "../src/services/text/fake/fakeTextFields";
import { TextFieldController } from "../src/textfield";
import {
    RECORD_A,
    RECORD_B,
    begin,
    blurEditor,
    draw,
    editor,
    fieldNotices,
    focusEditor,
    held,
    host,
    makeContext,
    formattingBar,
    newControl,
    pass,
    settle,
    stage,
    start,
    type,
    useControlStage,
} from "./editor/controlStage";
import type { HostOptions } from "./editor/controlStage";
import { withoutKeyborgNoise } from "./editor/support";
import { resourceValue } from "./support/resources";
import {
    FIELD_OVERSIZE,
    FIELD_WITHHELD,
    NOT_SENT,
    SETTINGS_NOT_ENABLED,
    STORED_MARKDOWN,
    STORED_TEXT,
    UNANSWERED,
    expectRowsToFollowContract,
} from "./text/support/harness";

/**
 * The control on a form whose fields are kept in the tool table: when it asks
 * for what, what it reports, and what the field shows for every answer.
 */

withoutKeyborgNoise();
useControlStage();

/** The form of a record whose field has formatting. */
const FORM: HostOptions = { recordId: RECORD_A, value: STORED_TEXT };

function fieldOf(recordId: string): FakeField {
    return { recordTable: "account", recordId, sourceField: "description" };
}

/** Puts a version of the field into the table that belongs to its text. */
function stored(markdown = STORED_MARKDOWN, text = STORED_TEXT, recordId = RECORD_A): void {
    stage.fields.save(recordId, text).putVersion(fieldOf(recordId), markdown, text);
}

/** The kinds of the requests that went out, in order. */
function asked(): readonly string[] {
    return stage.on.api.sentKinds;
}

/** The Markdown of the drafts that went out, in order. */
function drafts(): readonly unknown[] {
    return stage.on.api.sent("draft.save").map((row) => row[COLUMN.markdown]);
}

afterEach(() => {
    expectRowsToFollowContract(stage.on.api);
});

describe("when the field is asked for", () => {
    it("is with the first drawing, for the record, table and column the form names, and not before", async () => {
        stored();
        const control = newControl();
        const context = { ...FORM, recordId: `{${RECORD_A.toUpperCase()}}`, recordTable: " Account ", logicalName: "Description" };
        control.init(makeContext(context), () => undefined);
        await settle();
        expect(stage.on.api.calls).toEqual([]);

        draw(control, context);
        await settle();

        expect(asked()).toEqual(["settings.read", "field.read"]);
        expect(stage.on.api.sent("field.read")[0]).toMatchObject({
            [COLUMN.recordTable]: "account",
            [COLUMN.recordId]: RECORD_A,
            [COLUMN.sourceField]: "description",
        });
        expect(held()).toBe(STORED_MARKDOWN);
    });

    it("is not again for a form that says the same once more", async () => {
        stored();
        const control = await start(FORM);

        await host(control, FORM);
        await host(control, { ...FORM, label: "Other", offline: true });

        expect(asked()).toEqual(["settings.read", "field.read"]);
    });

    it("is without an id for a record that is new", async () => {
        await start({ recordId: null, value: "Neuer *Text*" });

        expect(asked()).toEqual(["settings.read"]);
        expect(formattingBar()).toBe("in use");
        expect(readMarkdown(held()).projection?.text).toBe("Neuer *Text*");
    });

    it.each([
        ["no table", { recordTable: null }],
        ["no column", { logicalName: null }],
        ["nothing about the column", { withoutAttributes: true }],
        ["an id that is none", { recordId: "4711" }],
    ] as const)("is never while the form names %s: the field is plain text, says so, and is saved as usual", async (_what, missing) => {
        const control = begin({ ...FORM, value: "**Text**", ...missing });
        await settle();

        type(" und *mehr*");
        await focusEditor();
        await blurEditor();
        await pass(1000);

        expect(stage.on.api.calls).toEqual([]);
        expect(held()).toBe("**Text** und *mehr*");
        expect(formattingBar()).toBe("none");
        expect(fieldNotices()).toEqual([resourceValue("Editor_IncompleteNotice")]);
        expect(control.getOutputs().field).toBe("**Text** und *mehr*");
        control.destroy();
    });

    it("is as soon as the form names what was missing", async () => {
        stored();
        const control = begin({ ...FORM, withoutAttributes: true });
        await settle();

        await host(control, FORM);

        expect(held()).toBe(STORED_MARKDOWN);
        expect(fieldNotices()).toEqual([]);
    });

    it("ends when the form does not name the record's column any more", async () => {
        stored();
        const control = await start(FORM);

        await host(control, { ...FORM, withoutAttributes: true });
        const before = asked().length;
        type("!");
        await pass(1000);

        expect(held()).toBe(`${STORED_TEXT}!`);
        expect(fieldNotices()).toEqual([resourceValue("Editor_IncompleteNotice")]);
        expect(asked()).toHaveLength(before);
    });

    it("is not while the column may not be read, whatever else happens to it", async () => {
        stored();
        const masked = { ...FORM, readable: false };
        const control = await start(masked);
        await host(control, { ...masked, value: "anders" });
        await host(control, { ...masked, value: "anders", disabled: true });
        await host(control, { ...masked, recordId: RECORD_B, value: "noch anders" });

        expect(stage.on.api.calls).toEqual([]);

        stored("**noch** anders", "noch anders", RECORD_B);
        await host(control, { recordId: RECORD_B, value: "noch anders" });

        expect(asked()).toEqual(["settings.read", "field.read"]);
        expect(held()).toBe("**noch** anders");
    });

    it("is again when somebody else decided the text, and what the table has is brought in line with it", async () => {
        stored();
        const control = await start(FORM);

        await host(control, { ...FORM, value: "Hallo neue Welt" });

        // The version that was brought in line is stored by the controller, which knows the column has this text.
        expect(asked()).toEqual(["settings.read", "field.read", "field.read", "draft.save", "draft.commit"]);
        expect(drafts()).toEqual(["**Hallo** neue Welt"]);
        expect(held()).toBe("**Hallo** neue Welt");
        expect(control.getOutputs().field).toBe("Hallo neue Welt");
        expect(stage.notified).toBe(0);
    });

    it("is again when only the lock of the field changed, with the lock the form has now", async () => {
        stored();
        const control = await start(FORM);
        const opened = jest.spyOn(TextFieldController.prototype, "opened");

        await host(control, { ...FORM, disabled: true });
        await host(control, { ...FORM, disabled: true });
        await host(control, { ...FORM, editable: true });

        expect(opened.mock.calls.map(([input]) => [input.readOnly, input.columnText])).toEqual([[true, STORED_TEXT], [false, STORED_TEXT]]);
        expect(held()).toBe(STORED_MARKDOWN);
        type("!");
        expect(held()).toBe(`${STORED_MARKDOWN}!`);
    });

    it("is from the start for another record, whose field is all that counts then", async () => {
        stored();
        stored("*zwei*", "zwei", RECORD_B);
        const control = await start(FORM);
        type("!");

        await host(control, { recordId: RECORD_B, value: "zwei" });
        await pass(1000);

        expect(held()).toBe("*zwei*");
        expect(control.getOutputs().field).toBe("zwei");
        // What was typed for the first record went out for the first record.
        expect(stage.on.api.sent("draft.save")).toHaveLength(1);
        expect(stage.on.api.sent("draft.save")[0]).toMatchObject({
            [COLUMN.recordId]: RECORD_A,
            [COLUMN.markdown]: `${STORED_MARKDOWN}!`,
        });
    });

    it("shows nothing of an answer for the record before", async () => {
        stored();
        stored("*zwei*", "zwei", RECORD_B);
        stage.on.api.fault("retrieveRecord", { takesEffect: true, answer: "late", delayMilliseconds: 1000 }, 1, "field.read");
        const control = await start(FORM);

        await host(control, { recordId: RECORD_B, value: "zwei" });
        await pass(5000);

        expect(held()).toBe("*zwei*");
    });

    it("ends with the control: what was typed is still sent, and no answer counts any more", async () => {
        stored();
        const control = await start(FORM);
        type("!");

        control.destroy();
        await pass(1000);

        expect(drafts()).toEqual([`${STORED_MARKDOWN}!`]);
    });
});

describe("what is reported", () => {
    it("is the Markdown as a draft, a moment after the last keystroke, and the plain text to the column at once", async () => {
        stored();
        const control = await start(FORM);

        type(" **und**");
        type(" mehr");
        expect(control.getOutputs().field).toBe("Hallo Welt und mehr");
        expect(drafts()).toEqual([]);
        await pass(300);

        expect(drafts()).toEqual([`${STORED_MARKDOWN} **und** mehr`]);
    });

    it("is stored at once when the focus leaves the field", async () => {
        stored();
        await start(FORM);
        await focusEditor();
        type("!");

        await blurEditor();
        await settle();

        expect(drafts()).toEqual([`${STORED_MARKDOWN}!`]);
    });

    it("is what the field shows when it was left: content that waited is in place first", async () => {
        stored();
        const control = await start(FORM);
        await focusEditor();
        const seen: string[] = [];
        jest.spyOn(TextFieldController.prototype, "leave").mockImplementation(() => {
            seen.push(held());
        });
        await host(control, { ...FORM, value: "Hallo neue Welt" });
        expect(held()).toBe(STORED_MARKDOWN);

        await blurEditor();

        expect(seen).toEqual(["**Hallo** neue Welt"]);
    });

    it("is nothing for a field that was only opened, also where the column has its text in another form", async () => {
        stored("**a** ‹b›", "a <b>");
        const control = await start({ recordId: RECORD_A, value: "a <b>" });
        await focusEditor();
        await blurEditor();
        await pass(1000);

        expect(held()).toBe("**a** ‹b›");
        expect(stage.notified).toBe(0);
        expect(control.getOutputs().field).toBe("a <b>");
        expect(drafts()).toEqual([]);
    });

    it("brings such a column into the one form with the first change, also when that is formatting alone", async () => {
        stored("**a** ‹b› c", "a <b> c");
        const control = await start({ recordId: RECORD_A, value: "a <b> c" });

        act(() => {
            const at = held().length - 1;
            editor().dispatch({ changes: [{ from: at, insert: "*" }, { from: at + 1, insert: "*" }], userEvent: "input" });
        });

        expect(held()).toBe("**a** ‹b› *c*");
        expect(control.getOutputs().field).toBe("a ‹b› c");
        expect(stage.notified).toBe(1);
    });

    describe("for a text that grows over the limit", () => {
        const filler = "wort ".repeat(MAX_TEXT_LENGTH / 5 - 4);

        it("is the text as it stands, and it stays when the field is read again", async () => {
            stored();
            const control = await start(FORM);
            type(` ${filler}`);
            type("z".repeat(100));
            const text = held();
            expect(text.length).toBeGreaterThan(MAX_TEXT_LENGTH);
            await pass(300);

            await host(control, { ...FORM, value: text });
            await host(control, { ...FORM, value: text, disabled: true });
            await host(control, { ...FORM, value: text });

            expect(held()).toBe(text);
            expect(control.getOutputs().field).toBe(text);
            expect(formattingBar()).toBe("none");
        });

        it.each([
            ["before it was read again", false],
            ["after it was read again", true],
        ])("has its formatting back when it is shortened %s", async (_when, isReadAgain) => {
            stored();
            const control = await start(FORM);
            type(` ${filler}`);
            type("z".repeat(100));
            await pass(300);
            if (isReadAgain) {
                const value = control.getOutputs().field ?? "";
                await host(control, { ...FORM, value, disabled: true });
                await host(control, { ...FORM, value });
            }

            type("", held().length - 5000, held().length);
            await pass(300);

            expect(held().startsWith(STORED_MARKDOWN)).toBe(true);
            expect(formattingBar()).toBe("in use");
            expect(readMarkdown(held()).projection?.text).toBe(control.getOutputs().field);
            expect(drafts().at(-1)).toBe(held());
        });

        it("has its formatting back when that one step is undone, after it was read again, too", async () => {
            stored();
            const control = await start(FORM);
            type(` ${filler}`);
            const before = held();
            type("z".repeat(100));
            const value = control.getOutputs().field ?? "";
            await host(control, { ...FORM, value, disabled: true });
            await host(control, { ...FORM, value });

            act(() => {
                undo(editor());
            });
            await pass(300);

            expect(held()).toBe(before);
            expect(drafts().at(-1)).toBe(before);
        });
    });
});

describe("what the field shows", () => {
    describe("while it is read for the first time", () => {
        it("is its text, with the buttons in their place but out of use, and no notice", async () => {
            stored("**Hallo** <Welt>", "Hallo <Welt>");
            begin({ ...FORM, value: "Hallo <Welt>" });

            expect(held()).toBe("Hallo ‹Welt›");
            expect(formattingBar()).toBe("out of use");
            expect(fieldNotices()).toEqual([]);

            await settle();

            expect(formattingBar()).toBe("in use");
            expect(stage.container.querySelector(".cm-ay-strong")).not.toBeNull();
        });

        it("takes what is typed, and has it in the formatting that arrives, with the caret where it was", async () => {
            stored();
            const control = begin(FORM);
            await focusEditor();
            type("!");
            act(() => {
                editor().dispatch({ selection: { anchor: held().length } });
            });
            expect(control.getOutputs().field).toBe("Hallo Welt!");

            await settle();

            expect(held()).toBe(`${STORED_MARKDOWN}!`);
            expect(editor().state.selection.main.head).toBe(held().length);
            expect(editor().hasFocus).toBe(true);
            await pass(300);
            expect(drafts()).toEqual([`${STORED_MARKDOWN}!`]);
        });

        it("is the text somebody else decides meanwhile, at once", async () => {
            stored();
            const control = begin(FORM);

            draw(control, { ...FORM, value: "Hallo neue Welt" });
            expect(held()).toBe("Hallo neue Welt");

            await settle();
            expect(held()).toBe("**Hallo** neue Welt");
        });
    });

    describe("while it is read again", () => {
        it("is what it was: the formatting, the caret and the history stay", async () => {
            stored();
            const control = await start(FORM);
            type("!");
            draw(control, { ...FORM, value: "Hallo Welt!", disabled: true });
            expect(held()).toBe(`${STORED_MARKDOWN}!`);
            // Nobody formats a field that is locked.
            expect(formattingBar()).toBe("none");
            await settle();
            await host(control, { ...FORM, value: "Hallo Welt!" });
            expect(formattingBar()).toBe("in use");

            act(() => {
                undo(editor());
            });

            expect(held()).toBe(STORED_MARKDOWN);
        });

        it("takes what is typed meanwhile, with its formatting", async () => {
            stored();
            const control = await start(FORM);
            draw(control, { ...FORM, editable: true });
            draw(control, { ...FORM, disabled: true });
            draw(control, FORM);

            type(" *neu*");
            await pass(300);

            expect(held()).toBe(`${STORED_MARKDOWN} *neu*`);
            expect(drafts()).toEqual([`${STORED_MARKDOWN} *neu*`]);
        });
    });

    it("is the formatting without a way to change it where the form locks the field", async () => {
        stored();
        await start({ ...FORM, disabled: true });

        type("!");

        expect(held()).toBe(STORED_MARKDOWN);
        expect(stage.container.querySelector(".cm-ay-strong")?.textContent).toBe("Hallo");
        expect(fieldNotices()).toEqual([]);
    });

    it("is the column's text, locked, where the plug-in does not hand the formatting to this user", async () => {
        stage.on.api.answerAlways("field.read", FIELD_WITHHELD);
        const control = await start(FORM);

        type("!");

        expect(held()).toBe(STORED_TEXT);
        expect(editor().state.readOnly).toBe(true);
        expect(control.getOutputs().field).toBe(STORED_TEXT);
        expect(fieldNotices()).toEqual([]);
    });

    it("is the column's text where the plug-in calls it too long, with the editor's own words for that", async () => {
        stage.on.api.answerAlways("field.read", FIELD_OVERSIZE);
        await start(FORM);

        expect(held()).toBe(STORED_TEXT);
        expect(formattingBar()).toBe("none");
        expect(stage.container.textContent).toContain(resourceValue("Editor_PlainTooLong").replace("{0}", MAX_TEXT_LENGTH.toString()));
        expect(fieldNotices()).toEqual([]);
    });

    it("is plain text without a word where the column does not use the tool", async () => {
        stored();
        stage.on.api.answerAlways("settings.read", SETTINGS_NOT_ENABLED);
        const control = await start(FORM);

        type(" *neu*");
        await pass(1000);

        expect(held()).toBe(`${STORED_TEXT} *neu*`);
        expect(formattingBar()).toBe("none");
        expect([...stage.container.querySelectorAll('[role="status"]')].map((place) => place.textContent)).toEqual(["", ""]);
        expect(control.getOutputs().field).toBe(`${STORED_TEXT} *neu*`);
        expect(asked()).toEqual(["settings.read"]);
    });

    it("is the text of the column where the Markdown in the table cannot be read, and never that Markdown", async () => {
        const unreadable = `${">".repeat(LIMITS.markdownMaxLength)} x`;
        stage.fields.save(RECORD_A, STORED_TEXT).putVersion(fieldOf(RECORD_A), unreadable, STORED_TEXT);
        const control = await start(FORM);

        expect(held()).not.toContain(">");
        expect(control.getOutputs().field).toBe(STORED_TEXT);
        type("!");
        expect(control.getOutputs().field).toBe(`${STORED_TEXT}!`);
    });

    it("goes on as plain text with what was typed when the tool drops out in the middle", async () => {
        stored();
        const control = await start(FORM);
        await focusEditor();
        type(" **neu**");
        stage.on.api.pluginActive = false;
        await pass(300);

        expect(held()).toBe("Hallo Welt neu");
        expect(formattingBar()).toBe("none");
        expect(fieldNotices()).toEqual([resourceValue("Editor_UnavailableNotice")]);
        type("!");
        expect(control.getOutputs().field).toBe("Hallo Welt neu!");
    });
});

describe("a tool table that cannot be had", () => {
    /** Works with the field as a user does, and says what became of the text. */
    async function work(options: HostOptions): Promise<{ text: string | undefined; shown: string; notices: string[] }> {
        const control = await start(options);
        await focusEditor();
        type(" und *mehr*");
        await blurEditor();
        await pass(1000);
        await host(control, { ...options, value: "Von einer Regel gesetzt" });
        await host(control, { ...options, value: "Von einer Regel gesetzt", disabled: true });
        await host(control, { ...options, value: "Von einer Regel gesetzt" });
        type("!");
        const done = { text: control.getOutputs().field, shown: held(), notices: fieldNotices() };
        control.destroy();
        return done;
    }

    const PLAIN = { text: "Von einer Regel gesetzt!", shown: "Von einer Regel gesetzt!" };

    it.each([
        ["is missing", undefined],
        ["is null", null],
        ["has none of its calls", {}],
        [
            "throws at once",
            {
                createRecord: () => {
                    throw new Error("not supported");
                },
                retrieveRecord: () => {
                    throw new Error("not supported");
                },
                deleteRecord: () => {
                    throw new Error("not supported");
                },
            },
        ],
    ])("because the Web API %s: the field is plain text, says so, and is saved as usual", async (_what, webAPI) => {
        expect(await work({ ...FORM, webAPI })).toEqual({ ...PLAIN, notices: [resourceValue("Editor_UnavailableNotice")] });
    });

    it("because the Web API never answers: the text is there and is saved, and in the end the field says so", async () => {
        const never = (): Promise<never> => new Promise(() => undefined);
        const options = { ...FORM, webAPI: { createRecord: never, retrieveRecord: never, deleteRecord: never } };
        const control = await start(options);
        await focusEditor();
        type(" und *mehr*");

        expect(control.getOutputs().field).toBe(`${STORED_TEXT} und *mehr*`);
        expect(held()).toBe(`${STORED_TEXT} und *mehr*`);
        expect(fieldNotices()).toEqual([]);

        await pass(LIMITS.callTimeoutSeconds * 1000 * 10);

        expect(held()).toBe(`${STORED_TEXT} und *mehr*`);
        expect(formattingBar()).toBe("none");
        expect(fieldNotices()).toEqual([resourceValue("Editor_UnavailableNotice")]);
        type("!");
        expect(control.getOutputs().field).toBe(`${STORED_TEXT} und *mehr*!`);
    });

    it.each([
        ["no request gets through", "settings.read", NOT_SENT],
        ["the field is not answered", "field.read", UNANSWERED],
    ] as const)("because %s", async (_what, kind, fault) => {
        stage.on.api.faultAlways(kind, fault);
        const control = await start(FORM);
        await pass(LIMITS.callTimeoutSeconds * 1000 * 10);

        type("!");

        expect(control.getOutputs().field).toBe(`${STORED_TEXT}!`);
        expect(fieldNotices()).toEqual([resourceValue("Editor_UnavailableNotice")]);
    });

    it.each(["load", "opened", "change", "leave", "dispose"] as const)(
        "because the controller fails with an error in %s: nothing of it reaches the form",
        async (method) => {
            stored();
            jest.spyOn(TextFieldController.prototype, method).mockImplementation(() => {
                throw new Error("a fault in the controller");
            });

            const { text } = await work(FORM);

            expect(text).toBe("Von einer Regel gesetzt!");
        },
    );

    it.each([
        ["when it is told of it", "opened"],
        ["before it was answered", "leave"],
    ] as const)("because the controller fails %s: the field shows the text the form holds now, and goes on from that", async (_when, method) => {
        stored();
        const control = await start(FORM);
        await focusEditor();
        jest.spyOn(TextFieldController.prototype, method).mockImplementation(() => {
            throw new Error("a fault in the controller");
        });

        draw(control, { ...FORM, value: "Von einer Regel gesetzt" });
        await blurEditor();

        expect(held()).toBe("Von einer Regel gesetzt");
        expect(formattingBar()).toBe("none");
        expect(fieldNotices()).toEqual([resourceValue("Editor_UnavailableNotice")]);
        type("!");
        expect(control.getOutputs().field).toBe("Von einer Regel gesetzt!");
    });

    it("keeps what was typed when the controller fails on it", async () => {
        stored();
        const control = await start(FORM);
        jest.spyOn(TextFieldController.prototype, "change").mockImplementation(() => {
            throw new Error("a fault in the controller");
        });

        type(" **neu**");

        expect(held()).toBe("Hallo Welt neu");
        expect(control.getOutputs().field).toBe("Hallo Welt neu");
        expect(fieldNotices()).toEqual([resourceValue("Editor_UnavailableNotice")]);
    });

    it("is tried again for the next record", async () => {
        const broken = jest.spyOn(TextFieldController.prototype, "load").mockImplementationOnce(() => {
            throw new Error("a fault in the controller");
        });
        stored("*zwei*", "zwei", RECORD_B);
        const control = await start(FORM);
        expect(fieldNotices()).toEqual([resourceValue("Editor_UnavailableNotice")]);

        await host(control, { recordId: RECORD_B, value: "zwei" });

        expect(broken).toHaveBeenCalledTimes(2);
        expect(held()).toBe("*zwei*");
        expect(fieldNotices()).toEqual([]);
    });
});
