import { act } from "react-dom/test-utils";
import { undo } from "@codemirror/commands";

import { MAX_TEXT_LENGTH } from "../src/domain/plainText";
import type { FakeAnswer } from "../src/services/text/fake/fakeTextWebApi";
import type { FakeField } from "../src/services/text/fake/fakeTextFields";
import { Form, RECORD_A, draw, editor, fieldNotices, held, host, formattingBar, pass, stage, start, type, useControlStage } from "./editor/controlStage";
import { withoutKeyborgNoise } from "./editor/support";
import { readResources, resourceValue } from "./support/resources";
import { FIELD_WITHHELD, NOT_SENT, OTHER_USER, STORED_MARKDOWN, STORED_TEXT, USER, expectRowsToFollowContract } from "./text/support/harness";

/**
 * What the field says about its formatting: only what the user cannot see and
 * should know, in words that name no code, and no longer than it is true.
 */

withoutKeyborgNoise();
useControlStage();

const FIELD: FakeField = { recordTable: "account", recordId: RECORD_A, sourceField: "description" };

const OTHER_VERSION = resourceValue("Editor_OtherVersionNotice");
const OUTSIDE_PARTLY = resourceValue("Editor_OutsidePartlyNotice");
const OUTSIDE_REPLACED = resourceValue("Editor_OutsideReplacedNotice");
const NOT_STORED = resourceValue("Editor_NotStoredNotice");
const NOT_STORED_ANY_MORE = resourceValue("Editor_NotStoredAnyMoreNotice");
const NOT_STORED_LOCKED = resourceValue("Editor_NotStoredLockedNotice");
const OFFLINE = resourceValue("Editor_OfflineNotice");
const OFFLINE_LOCKED = resourceValue("Editor_OfflineLockedNotice");
const UNAVAILABLE = resourceValue("Editor_UnavailableNotice");

/** A field whose text was changed outside where its formatting could be carried over in part. */
const PART = {
    markdown: "- **eins**\n- zwei",
    text: "• eins\n• zwei",
    now: "• eins\n* zwei",
} as const;

/** One where nothing of it was left. */
const WHOLE = {
    markdown: "# Titel\n\n- **eins**\n- *zwei*",
    text: "Titel\n\n• eins\n• zwei",
    now: "Etwas völlig Neues, das mit dem alten Inhalt nichts gemein hat.",
} as const;

/** An answer that leaves the draft unstored, with a code no user is to read. */
const REFUSED: FakeAnswer = { outcome: "rejected", code: "NOT_KNOWN_TO_THE_CONTROL" };

/** A version of the field, and the text its column holds now. */
function stored(markdown: string, text: string, columnText = text): void {
    stage.fields.save(RECORD_A, text).putVersion(FIELD, markdown, text);
    stage.fields.save(RECORD_A, columnText);
    stage.hostTable.save(RECORD_A, { description: columnText });
}

/** Has the storing of drafts fail, and gives back what ends that. */
function refuseDrafts(): () => void {
    stage.on.api.faultAlways("draft.save", NOT_SENT);
    return () => {
        stage.on.api.stopFaulting("draft.save");
    };
}

afterEach(() => {
    expectRowsToFollowContract(stage.on.api);
    expect(stage.container.textContent).not.toMatch(/[A-Z]{3,}_[A-Z]+/);
});

describe("a text that was changed outside the field", () => {
    it("says nothing where all of its formatting was carried over", async () => {
        stored("Ein **fetter** Satz", "Ein fetter Satz", "Ein fetter Satz von einer Regel");

        await start({ recordId: RECORD_A, value: "Ein fetter Satz von einer Regel" });

        expect(held()).toBe("Ein **fetter** Satz von einer Regel");
        expect(fieldNotices()).toEqual([]);
    });

    it("says that some of it was lost", async () => {
        stored(PART.markdown, PART.text, PART.now);

        await start({ recordId: RECORD_A, value: PART.now });

        expect(held()).toBe("- **eins**\n\\* zwei");
        expect(fieldNotices()).toEqual([OUTSIDE_PARTLY]);
    });

    it("says that none of it could be kept", async () => {
        stored(WHOLE.markdown, WHOLE.text, WHOLE.now);

        await start({ recordId: RECORD_A, value: WHOLE.now });

        expect(held()).toBe(WHOLE.now);
        expect(fieldNotices()).toEqual([OUTSIDE_REPLACED]);
    });

    it("says so as long as the record is open, and not again when it is opened the next time", async () => {
        stored(WHOLE.markdown, WHOLE.text, WHOLE.now);
        const form = await Form.open({ recordId: RECORD_A });
        expect(fieldNotices()).toEqual([OUTSIDE_REPLACED]);

        form.type(" **Neu.**");
        await pass(300);
        await form.save();
        await pass(1000);

        expect(stage.fields.versionOf(FIELD)?.markdown).toBe(form.held());
        expect(fieldNotices()).toEqual([OUTSIDE_REPLACED]);
        await form.close();

        await Form.open({ recordId: RECORD_A });
        expect(fieldNotices()).toEqual([]);
    });

    it("says so, too, when it happens while the field is open", async () => {
        stored(PART.markdown, PART.text);
        const control = await start({ recordId: RECORD_A, value: PART.text });
        expect(fieldNotices()).toEqual([]);

        await host(control, { recordId: RECORD_A, value: PART.now });

        expect(fieldNotices()).toEqual([OUTSIDE_PARTLY]);
    });
});

describe("formatting that is not stored", () => {
    it("is said to be so until it is, and the text is with the form all the while", async () => {
        stored(STORED_MARKDOWN, STORED_TEXT);
        const goOn = refuseDrafts();
        const form = await Form.open({ recordId: RECORD_A });
        form.type(" **neu**");
        await pass(5000);

        expect(form.values.get("description")).toBe("Hallo Welt neu");
        expect(form.held()).toBe(`${STORED_MARKDOWN} **neu**`);
        expect(formattingBar()).toBe("in use");
        expect(fieldNotices()).toEqual([NOT_STORED]);

        goOn();
        form.type("!");
        await pass(5000);
        expect(fieldNotices()).toEqual([]);
    });

    it("is said without the code the plug-in gave for it", async () => {
        stored(STORED_MARKDOWN, STORED_TEXT);
        stage.on.api.answerAlways("draft.save", REFUSED);
        const form = await Form.open({ recordId: RECORD_A });

        form.type("!");
        await pass(5000);

        expect(fieldNotices()).toEqual([NOT_STORED]);
    });

    it.each(["HOST_NOT_WRITABLE", "HOST_CREATE_DENIED"])("does not promise anything where nothing is stored until the form is loaded again: %s", async (code) => {
        stored(STORED_MARKDOWN, STORED_TEXT);
        stage.on.api.answer("draft.save", { outcome: "rejected", code });
        const form = await Form.open({ recordId: RECORD_A });
        form.type("!");
        await pass(400);
        expect(fieldNotices()).toEqual([NOT_STORED_ANY_MORE]);

        form.type("?");
        await pass(400);
        expect(fieldNotices()).toEqual([NOT_STORED_ANY_MORE]);
        expect(form.values.get("description")).toBe(`${STORED_TEXT}!?`);
        expect(stage.on.api.sent("draft.save")).toHaveLength(1);
        await form.close();

        const again = await Form.open({ recordId: RECORD_A });
        expect(fieldNotices()).toEqual([]);
        again.type("!");
        await pass(400);
        expect(stage.on.api.sent("draft.save")).toHaveLength(2);
    });

    it("stands below the notice that there is no connection, and nothing is locked", async () => {
        stored(STORED_MARKDOWN, STORED_TEXT);
        refuseDrafts();
        const control = await start({ recordId: RECORD_A, value: STORED_TEXT });
        type(" **neu**");
        await pass(5000);

        await host(control, { recordId: RECORD_A, value: "Hallo Welt neu", offline: true });

        expect(fieldNotices()).toEqual([OFFLINE, NOT_STORED]);
        type("!");
        expect(control.getOutputs().field).toBe("Hallo Welt neu!");
    });

    it("is no longer spoken of while the text is too long to have any, and is again with it", async () => {
        const words = `${"Wort ".repeat(1998)}**fett**`;
        stored(words, words.replace(/\*/g, ""));
        refuseDrafts();
        const control = await start({ recordId: RECORD_A, value: words.replace(/\*/g, "") });
        expect(held().length).toBeLessThan(MAX_TEXT_LENGTH);
        type("!");
        await pass(5000);
        expect(fieldNotices()).toEqual([NOT_STORED]);

        type("x".repeat(20));
        expect(formattingBar()).toBe("none");
        expect(fieldNotices()).toEqual([]);
        await pass(5000);
        expect(fieldNotices()).toEqual([]);

        act(() => {
            undo(editor());
        });
        expect(held()).toBe(`${words}!`);
        expect(control.getOutputs().field).toBe(`${words.replace(/\*/g, "")}!`);
        expect(fieldNotices()).toEqual([NOT_STORED]);
    });
});

describe("a field that is locked", () => {
    it.each([
        ["not yet", REFUSED],
        ["not any more", { outcome: "rejected", code: "HOST_NOT_WRITABLE" }],
    ] as const)("does not speak of what will be stored where nothing can be, but says that the formatting is not: %s", async (_when, answer) => {
        stored(STORED_MARKDOWN, STORED_TEXT);
        const control = await start({ recordId: RECORD_A, value: STORED_TEXT });
        stage.on.api.answerAlways("draft.save", answer);
        type("!");
        await pass(400);
        const open = fieldNotices();
        expect(open).toHaveLength(1);
        const value = `${STORED_TEXT}!`;

        draw(control, { recordId: RECORD_A, value, disabled: true });
        expect(fieldNotices()).toEqual([NOT_STORED_LOCKED]);
        await pass(5000);
        expect(fieldNotices()).toEqual([NOT_STORED_LOCKED]);

        draw(control, { recordId: RECORD_A, value });
        await pass(5000);
        expect(fieldNotices()).toEqual(open);
    });

    it.each([
        ["by the form", { disabled: true }],
        ["because the user may not change the column", { editable: false }],
        ["because the user may not read the column", { readable: false }],
    ] as const)("does not say that the text can be edited where there is no connection: %s", async (_why, lock) => {
        stored(STORED_MARKDOWN, STORED_TEXT);
        const control = await start({ recordId: RECORD_A, value: STORED_TEXT, offline: true });
        expect(fieldNotices()).toEqual([OFFLINE]);

        await host(control, { recordId: RECORD_A, value: STORED_TEXT, offline: true, ...lock });

        expect(fieldNotices()).toEqual([OFFLINE_LOCKED]);
    });

    it("is locked for the notices, too, where the tool says that nothing may be changed", async () => {
        stored(STORED_MARKDOWN, STORED_TEXT);
        stage.on.api.answerAlways("field.read", FIELD_WITHHELD);
        await start({ recordId: RECORD_A, value: STORED_TEXT, offline: true });

        expect(fieldNotices()).toEqual([OFFLINE_LOCKED]);
    });

    it("has words of its own for both, in either language", () => {
        for (const language of ["1031", "1033"] as const) {
            const texts = readResources(language);
            expect(texts.get("Editor_OfflineLockedNotice")).not.toMatch(/bearbeiten|edit/i);
            expect(texts.get("Editor_NotStoredLockedNotice")).not.toMatch(/noch|yet/i);
        }
    });
});

describe("a newer version that was saved elsewhere", () => {
    it("is told of with the text of the user, until theirs is the version", async () => {
        stored(STORED_MARKDOWN, STORED_TEXT);
        const form = await Form.open({ recordId: RECORD_A });
        form.type(" von *mir*");
        await pass(300);

        // The other one saved the same words a moment later, formatted in another way.
        await form.save();
        stage.fields.putVersion(FIELD, "Hallo *Welt* von mir", "Hallo Welt von mir", OTHER_USER);
        await pass(1000);

        expect(fieldNotices()).toEqual([OTHER_VERSION]);
        expect(form.values.get("description")).toBe("Hallo Welt von mir");
        expect(form.held()).toBe("Hallo *Welt* von mir");

        form.type("!");
        await pass(300);
        await form.save();
        await pass(3000);
        expect(stage.fields.versionOf(FIELD)?.markdown).toBe(form.held());
        expect(fieldNotices()).toEqual([]);
    });

    it.each([
        ["somebody else", OTHER_USER],
        ["the same user in a second window", USER],
    ])("is told of where the form takes over what was saved meanwhile, text and all: %s", async (_who, saver) => {
        stored(STORED_MARKDOWN, STORED_TEXT);
        const form = await Form.open({ recordId: RECORD_A });
        form.type(" von *mir*");
        await pass(300);
        expect(stage.fields.draftOf(FIELD)?.markdown).toBe(`${STORED_MARKDOWN} von *mir*`);

        // This form was never saved. The other one was, and this one is given the text of the column.
        stage.fields.save(RECORD_A, "Etwas ganz anderes").putVersion(FIELD, "Etwas **ganz** anderes", "Etwas ganz anderes", saver);
        stage.hostTable.save(RECORD_A, { description: "Etwas ganz anderes" });
        form.values.set("description", "Etwas ganz anderes");
        form.draw();
        await pass(5000);

        expect(form.held()).toBe("Etwas **ganz** anderes");
        expect(form.values.get("description")).toBe("Etwas ganz anderes");
        expect(fieldNotices()).toEqual([OTHER_VERSION]);
    });

    it.each([
        ["1033", /\b(text|typed|entered|someone|somebody|user)\b/i],
        ["1031", /\b(Text|eingegeben\w*|jemand|anderes|anderem|Benutzer)\b/i],
    ])("is told of in words that hold for each of these: neither whose it is, nor that the text was kept (%s)", (language, claims) => {
        expect(readResources(language).get("Editor_OtherVersionNotice")).toMatch(/\S/);
        expect(readResources(language).get("Editor_OtherVersionNotice")).not.toMatch(claims);
    });
});

describe("a field that says nothing about formatting", () => {
    it("is one that may only be read", async () => {
        stored(WHOLE.markdown, WHOLE.text, WHOLE.now);

        await start({ recordId: RECORD_A, value: WHOLE.now, disabled: true });

        expect(fieldNotices()).toEqual([]);
    });

    it("is one whose formatting is withheld", async () => {
        stage.on.api.answerAlways("field.read", FIELD_WITHHELD);

        await start({ recordId: RECORD_A, value: STORED_TEXT });

        expect(fieldNotices()).toEqual([]);
    });

    it("is one whose value the user may not see", async () => {
        stored(PART.markdown, PART.text, PART.now);
        const control = await start({ recordId: RECORD_A, value: PART.now });
        expect(fieldNotices()).toEqual([OUTSIDE_PARTLY]);

        await host(control, { recordId: RECORD_A, value: PART.now, readable: false });

        expect(fieldNotices()).toEqual([]);
    });
});

describe("a notice that comes or goes", () => {
    it("leaves the ones that stay where they are, so that they are not read out again", async () => {
        stored(PART.markdown, PART.text, PART.now);
        const control = await start({ recordId: RECORD_A, value: PART.now });
        const place = stage.container.querySelector('[role="status"]');
        const stood = place?.firstElementChild;
        expect(stood?.textContent).toBe(OUTSIDE_PARTLY);

        refuseDrafts();
        type("!");
        await pass(5000);
        await host(control, { recordId: RECORD_A, value: `${PART.now}!`, offline: true });

        expect(fieldNotices()).toEqual([OFFLINE, OUTSIDE_PARTLY, NOT_STORED]);
        expect(place?.children[1]).toBe(stood);
    });

    it("gives way to the one that formatting cannot be had when the tool drops out", async () => {
        stored(STORED_MARKDOWN, STORED_TEXT);
        const goOn = refuseDrafts();
        await start({ recordId: RECORD_A, value: STORED_TEXT });
        type("!");
        await pass(5000);
        expect(fieldNotices()).toEqual([NOT_STORED]);

        goOn();
        stage.on.api.pluginActive = false;
        type("!");
        await pass(5000);

        expect(fieldNotices()).toEqual([UNAVAILABLE]);
    });
});
