import { act } from "react-dom/test-utils";

import type { AyontoMentionControl } from "../MentionControl/index";
import { readMarkdown } from "../src/domain/plainText";
import { plainTextHash } from "../src/domain/plainTextHash";
import { COLUMN, LIMITS } from "../src/services/text/contract";
import type { FakeField, FakeVersion } from "../src/services/text/fake/fakeTextFields";
import { TextFieldController } from "../src/textfield";
import type { TextFieldSaved } from "../src/textfield";
import { Form, RECORD_A, RECORD_B, draw, editor, fieldNotices, fieldProps, host, pass, settle, stage, start, type, useControlStage } from "./editor/controlStage";
import { withoutKeyborgNoise } from "./editor/support";
import { OTHER_USER, STORED_MARKDOWN, STORED_TEXT, USER, expectRowsToFollowContract } from "./text/support/harness";

/**
 * Saving. Nobody tells the control that the form was saved: these are the
 * courses in which it has to find out, and those in which it must not ask.
 */

withoutKeyborgNoise();
useControlStage();

const A: FakeField = { recordTable: "account", recordId: RECORD_A, sourceField: "description" };
const B: FakeField = { ...A, recordId: RECORD_B };

/** Puts a record with a version of its field into the tables. */
function stored(markdown = STORED_MARKDOWN, text = STORED_TEXT, field = A): void {
    stage.fieldsOf(field.sourceField).save(field.recordId, text).putVersion(field, markdown, text);
    stage.hostTable.save(field.recordId, { [field.sourceField]: text });
}

function version(field = A): FakeVersion | null {
    return stage.fieldsOf(field.sourceField).versionOf(field);
}

function commits(): number {
    return stage.on.api.sent("draft.commit").length;
}

/** An answer that leaves the draft where it is, so that a save is still worth finding out. */
const REFUSED = { outcome: "rejected", code: "NOT_KNOWN_TO_THE_CONTROL" } as const;

/** Says what `saved` was told since. */
function watchSaved(): () => readonly TextFieldSaved[] {
    const saved = jest.spyOn(TextFieldController.prototype, "saved");
    return () => saved.mock.calls.map(([info]) => info);
}

afterEach(() => {
    expectRowsToFollowContract(stage.on.api);
});

describe("a whole session", () => {
    it("has the formatting there again: loaded, typed, saved, loaded anew", async () => {
        stored();
        const form = await Form.open({ recordId: RECORD_A });
        form.type(" und **mehr**");
        await pass(300);
        expect(version()?.markdown).toBe(STORED_MARKDOWN);

        await form.save();
        await pass(1000);

        // The version is there while the form is still open, and is the text of the column.
        expect(version()).toMatchObject({ version: 2, markdown: `${STORED_MARKDOWN} und **mehr**` });
        expect(stage.fields.columnOf(RECORD_A)).toBe("Hallo Welt und mehr");
        await form.close();

        const again = await Form.open({ recordId: RECORD_A });
        expect(again.held()).toBe(`${STORED_MARKDOWN} und **mehr**`);
        expect(version()?.version).toBe(2);
    });

    it("has it there, too, where nothing tells the control of the save, or the form is closed at once", async () => {
        stored();
        const form = await Form.open({ recordId: RECORD_A, drawsAfterSaving: false });
        form.type(" und **mehr**");
        await pass(300);
        await form.save();
        await form.close();
        await pass(5000);

        const again = await Form.open({ recordId: RECORD_A });

        expect(again.held()).toBe(`${STORED_MARKDOWN} und **mehr**`);
        expect(version()?.markdown).toBe(`${STORED_MARKDOWN} und **mehr**`);
    });

    it("has it there for a field that had none before, with lines the platform gives back in its own way", async () => {
        stage.fields.save(RECORD_A, "eins\r\nzwei");
        stage.hostTable.save(RECORD_A, { description: "eins\r\nzwei" });
        const form = await Form.open({ recordId: RECORD_A, lineEnds: "\r\n" });
        form.type("\n\n- **drei**");
        await pass(300);

        await form.save();
        await pass(1000);

        expect(version()?.markdown).toBe(form.held());
        expect(form.held()).toContain("- **drei**");
        expect(readMarkdown(form.held()).projection?.text).toBe("eins\nzwei\n\n• drei");
    });

    it("has formatting there that was put on a text without changing it: no save is needed, and none is looked for", async () => {
        stored();
        const form = await Form.open({ recordId: RECORD_A });
        type("*Welt*", STORED_MARKDOWN.indexOf("Welt"), STORED_MARKDOWN.length);
        await pass(300);

        // The column has nothing new to hold, so the form has nothing to save.
        expect(form.reported).toBe(0);
        expect(form.values.get("description")).toBe(STORED_TEXT);
        expect(version()).toMatchObject({ version: 2, markdown: "**Hallo** *Welt*", plainHash: plainTextHash(STORED_TEXT) });
        form.draw();
        await pass(5000);
        expect(stage.hostTable.reads).toEqual([]);
        expect(commits()).toBe(1);
        await form.close();

        expect((await Form.open({ recordId: RECORD_A })).held()).toBe("**Hallo** *Welt*");
    });

    it("goes on through several saves, each of them made a version once", async () => {
        stored();
        const form = await Form.open({ recordId: RECORD_A });

        for (const word of ["eins", "zwei", "drei"]) {
            form.type(` **${word}**`);
            await pass(300);
            await form.save();
            await pass(5000);
        }

        expect(version()).toMatchObject({ version: 4, markdown: `${STORED_MARKDOWN} **eins** **zwei** **drei**` });
        expect(commits()).toBe(3);
    });
});

describe("a save that takes its time while the user types on", () => {
    it.each([
        ["of a record that is there, not repeated", RECORD_A, "not"],
        ["of a record that is there, repeated at once", RECORD_A, "at once"],
        ["of a record that is there, repeated for a moment", RECORD_A, "for a moment"],
        ["of a new record, not repeated", null, "not"],
        ["of a new record, repeated at once", null, "at once"],
        ["of a new record, repeated for a moment", null, "for a moment"],
    ] as const)("keeps what was typed: %s", async (_which, recordId, repeats) => {
        if (recordId !== null) {
            stored();
        }
        const form = await Form.open({ recordId });
        form.type("**eins**");
        await pass(400);
        const saveEnds = form.startSaving(RECORD_A);
        form.type(" **zwei**");
        await pass(400);
        const typed = form.held();
        const text = readMarkdown(typed).projection?.text;

        await saveEnds(repeats);
        await pass(5000);

        expect(readMarkdown(form.held()).projection?.text).toBe(text);
        expect(form.values.get("description")).toBe(text);
        // A text the form holds for a moment is the form's: what comes after it is brought in line with it.
        const kept = repeats === "for a moment" ? typed.replace("eins** **zwei", "eins zwei") : typed;
        expect(form.held()).toBe(kept);
        await form.save();
        await pass(5000);
        await form.close();
        expect([typed, kept]).toContain((await Form.open({ recordId: RECORD_A })).held());
        expect([typed, kept]).toContain(version()?.markdown);
    });
});

describe("a text that was saved while the user typed on, and never the newer one", () => {
    it.each([
        ["of a record that is there", RECORD_A, STORED_MARKDOWN],
        ["of a new record", null, ""],
    ] as const)("has the formatting it was saved with: %s", async (_which, recordId, before) => {
        if (recordId !== null) {
            stored();
        }
        const form = await Form.open({ recordId });
        form.type(" **eins**");
        await pass(400);
        const saveEnds = form.startSaving(RECORD_A);
        form.type(" *zwei*");
        await pass(400);
        await saveEnds();
        await pass(5000);
        expect(form.held()).toBe(`${before} **eins** *zwei*`);
        expect(fieldNotices()).toEqual([]);

        await form.close();

        expect(version()?.markdown).toBe(`${before} **eins**`);
        expect((await Form.open({ recordId: RECORD_A })).held()).toBe(`${before} **eins**`);
    });

    it("has it, too, where its draft became the version unheard of, and the newer text is saved after that", async () => {
        stored();
        const form = await Form.open({ recordId: RECORD_A });
        form.type(" **eins**");
        await pass(400);
        await form.save();
        // The plug-in makes the draft the version when the next one takes its place.
        form.type(" *zwei*");
        await pass(400);
        expect(version()?.markdown).toBe(`${STORED_MARKDOWN} **eins**`);

        await pass(5000);
        expect(version()?.version).toBe(2);
        expect(fieldNotices()).toEqual([]);
        await form.save();
        await pass(5000);

        expect(version()).toMatchObject({ version: 3, markdown: `${STORED_MARKDOWN} **eins** *zwei*` });
        expect(form.held()).toBe(`${STORED_MARKDOWN} **eins** *zwei*`);
    });

    it("is not looked for in a text nobody typed here, nor in the one the field was opened with", async () => {
        stored();
        const saved = watchSaved();
        const form = await Form.open({ recordId: RECORD_A });
        form.type("!");
        await pass(400);
        for (const text of ["Von jemand anderem", STORED_TEXT]) {
            stage.hostTable.save(RECORD_A, { description: text });
            form.draw();
            await pass(5000);
        }
        expect(stage.hostTable.reads).toHaveLength(2);

        expect(saved()).toEqual([]);
    });
});

describe("finding out that the form was saved", () => {
    it("reads exactly the bound column, a second after the form drew the field the last time", async () => {
        stored();
        const form = await Form.open({ recordId: RECORD_A });
        form.type("!");
        await pass(400);
        await form.save();
        const savedAt = stage.on.clock.now();
        expect(stage.hostTable.reads).toEqual([]);

        await pass(600);
        form.draw();
        await pass(999);
        expect(stage.hostTable.reads).toEqual([]);
        await pass(1);

        expect(stage.hostTable.reads).toEqual([{ table: "account", id: RECORD_A, options: "?$select=description", at: savedAt + 1600 }]);
        expect(commits()).toBe(1);
    });

    it("reports what the column holds, not what the editor does", async () => {
        const saved = watchSaved();
        stage.hostTable.save(RECORD_A, { description: "a <b>" });
        stage.fields.save(RECORD_A, "a <b>");
        const form = await Form.open({ recordId: RECORD_A, lineEnds: "\r\n" });
        form.type("\n\nzwei");
        await pass(300);

        await form.save();
        await pass(1000);

        expect(saved()).toEqual([{ recordId: RECORD_A, columnText: "a ‹b›\r\n\r\nzwei" }]);
    });

    it("never asks where a save would bring nothing about", async () => {
        stored();
        const form = await Form.open({ recordId: RECORD_A });
        form.draw();
        await form.save();
        await pass(10_000);

        expect(stage.hostTable.reads).toEqual([]);
    });

    it("does not go on asking: one reading for each time the form drew the field", async () => {
        stored();
        const form = await Form.open({ recordId: RECORD_A });
        form.type("!");
        await pass(400);
        form.draw();

        await pass(60_000);

        expect(stage.hostTable.reads).toHaveLength(1);
        expect(commits()).toBe(0);
    });

    it("asks at most once in two seconds, however often the form draws the field", async () => {
        stored();
        const form = await Form.open({ recordId: RECORD_A });
        form.type("!");
        await pass(400);
        form.draw();
        await pass(1000);
        form.draw();
        await pass(1000);
        expect(stage.hostTable.reads).toHaveLength(1);
        await pass(1000);

        const [first, second] = stage.hostTable.reads.map(({ at }) => at);
        expect((second ?? 0) - (first ?? 0)).toBe(2000);
    });

    it("asks one question at a time, and the next one when that is answered or given up", async () => {
        stored();
        stage.hostTable.answers = "never";
        const form = await Form.open({ recordId: RECORD_A });
        form.type("!");
        await pass(400);
        form.draw();
        await pass(1000);
        stage.hostTable.answers = "at once";
        await form.save();
        await pass(LIMITS.callTimeoutSeconds * 1000 - 1);
        expect(stage.hostTable.reads).toHaveLength(1);

        await pass(1);

        expect(stage.hostTable.reads).toHaveLength(2);
        expect(version()?.markdown).toBe(`${STORED_MARKDOWN}!`);
    });

    it("does not take a column for saved that holds something else", async () => {
        stored();
        const form = await Form.open({ recordId: RECORD_A });
        form.type("!");
        await pass(400);
        form.draw();
        await pass(5000);

        expect(stage.hostTable.reads).toHaveLength(1);
        expect(commits()).toBe(0);
        expect(form.held()).toBe(`${STORED_MARKDOWN}!`);
    });

    it("reports one save once, also while what it was to bring about is refused", async () => {
        stored();
        const saved = watchSaved();
        const form = await Form.open({ recordId: RECORD_A });
        stage.on.api.answerAlways("draft.commit", REFUSED);
        form.type("!");
        await pass(400);
        await form.save();
        await pass(5000);
        expect(saved()).toHaveLength(1);

        form.draw();
        await pass(5000);
        form.draw();
        await pass(5000);
        // It asked, and found the record as it was.
        expect(stage.hostTable.reads).toHaveLength(3);
        expect(saved()).toHaveLength(1);

        await form.save();
        await pass(5000);
        expect(saved()).toHaveLength(2);
    });

    describe("where the answer names no version of the record", () => {
        beforeEach(() => {
            stage.hostTable.namesVersions = false;
            stage.on.api.answerAlways("draft.commit", REFUSED);
        });

        it("reports a text once, and the next time after the user changed it", async () => {
            stored();
            const saved = watchSaved();
            const form = await Form.open({ recordId: RECORD_A });
            form.type("!");
            await pass(400);
            await form.save();
            await pass(5000);
            await form.save();
            await pass(5000);
            expect(stage.hostTable.reads).toHaveLength(2);
            expect(saved().map(({ columnText }) => columnText)).toEqual([`${STORED_TEXT}!`]);

            form.type("?");
            await pass(400);
            await form.save();
            await pass(5000);

            expect(saved().map(({ columnText }) => columnText)).toEqual([`${STORED_TEXT}!`, `${STORED_TEXT}!?`]);
        });

        it.each([
            ["of a record that is there", RECORD_A],
            ["that gives a new record its id", null],
        ] as const)("reports what was typed while the column was read for a save %s", async (_which, recordId) => {
            if (recordId !== null) {
                stored();
            }
            stage.on.api.answerAlways("draft.bind", REFUSED);
            const saved = watchSaved();
            const form = await Form.open({ recordId });
            form.type("eins");
            await pass(400);
            stage.hostTable.answers = "late";
            const first = form.values.get("description");
            await form.save(RECORD_A);
            await pass(recordId === null ? 100 : 1100);
            expect(stage.hostTable.reads).toHaveLength(1);
            form.type("zwei");
            await pass(3000);
            expect(saved().map(({ columnText }) => columnText)).toEqual([first]);

            await form.save();
            await pass(5000);

            expect(saved().map(({ columnText }) => columnText)).toEqual([first, `${first ?? ""}zwei`]);
        });
    });

    it.each(["never", "with an error", "with an exception"] as const)("costs nothing where the column is answered %s: the next opening catches up", async (answers) => {
        stored();
        stage.hostTable.answers = answers;
        const form = await Form.open({ recordId: RECORD_A });
        form.type(" **neu**");
        await pass(400);
        await form.save();
        await pass(LIMITS.callTimeoutSeconds * 2000);
        expect(form.held()).toBe(`${STORED_MARKDOWN} **neu**`);
        await form.close();

        const again = await Form.open({ recordId: RECORD_A });

        expect(again.held()).toBe(`${STORED_MARKDOWN} **neu**`);
    });

    it("is not asked for a column that may not be read, nor while the text is on its way to the form", async () => {
        stored();
        const control = await start({ recordId: RECORD_A, value: STORED_TEXT });
        type("!");
        await pass(400);
        // The form still names the text of before.
        draw(control, { recordId: RECORD_A, value: STORED_TEXT });
        await pass(5000);
        expect(stage.hostTable.reads).toEqual([]);

        draw(control, { recordId: RECORD_A, value: `${STORED_TEXT}!` });
        draw(control, { recordId: RECORD_A, value: `${STORED_TEXT}!`, readable: false });
        await pass(5000);
        expect(stage.hostTable.reads).toEqual([]);

        draw(control, { recordId: RECORD_A, value: `${STORED_TEXT}!` });
        await pass(5000);
        expect(stage.hostTable.reads).toHaveLength(1);
    });

    it.each([
        ["another record is shown", async (control: AyontoMentionControl) => host(control, { recordId: RECORD_B, value: "zwei" })],
        [
            "the control is gone",
            async (control: AyontoMentionControl) => {
                control.destroy();
                await settle();
            },
        ],
    ])("counts for nothing once %s", async (_what, leave) => {
        stored();
        const saved = watchSaved();
        stage.hostTable.answers = "late";
        const control = await start({ recordId: RECORD_A, value: STORED_TEXT });
        type("!");
        await pass(400);
        await host(control, { recordId: RECORD_A, value: `${STORED_TEXT}!` });
        await pass(1000);
        expect(stage.hostTable.reads).toHaveLength(1);

        await leave(control);
        await pass(10_000);

        expect(saved()).toEqual([]);
        expect(stage.hostTable.reads).toHaveLength(1);
    });

    it("goes on from the last text that was saved where the user never stops typing, and is caught up with the last save", async () => {
        stored();
        const form = await Form.open({ recordId: RECORD_A });
        for (const word of ["eins", "zwei", "drei"]) {
            form.type(` **${word}**`);
            await pass(400);
            await form.save();
            await pass(300);
        }
        // Every reading was put off by the next word.
        expect(stage.hostTable.reads).toEqual([]);
        await form.close();

        const again = await Form.open({ recordId: RECORD_A });

        expect(again.held()).toBe(`${STORED_MARKDOWN} **eins** **zwei** **drei**`);
        expect(version()?.markdown).toBe(again.held());
    });

    describe("where the user types on before that was found out, and never saves it", () => {
        it.each([
            ["the form stays open for a while", 5000],
            ["the form is closed right behind the last key", 0],
        ])("has the saved text there with its formatting: %s", async (_when, wait) => {
            stored();
            const told = watchSaved();
            const form = await Form.open({ recordId: RECORD_A });
            form.type(" und **fett**");
            await pass(400);
            await form.save();
            await pass(500);

            form.type(" *verworfen*");
            // The reading was put off, so the control knows nothing of the save yet.
            expect(told()).toEqual([]);
            await pass(wait);
            await form.close();
            await pass(5000);

            expect(stage.fields.columnOf(RECORD_A)).toBe("Hallo Welt und fett");
            const again = await Form.open({ recordId: RECORD_A });
            expect(again.held()).toBe(`${STORED_MARKDOWN} und **fett**`);
            expect(version()).toMatchObject({ version: 2, markdown: `${STORED_MARKDOWN} und **fett**`, plainHash: plainTextHash("Hallo Welt und fett") });
            expect(again.values.get("description")).toBe("Hallo Welt und fett");
        });

        it("goes on from there: what is typed and saved next is the version after it", async () => {
            stored();
            const form = await Form.open({ recordId: RECORD_A });
            form.type(" und **fett**");
            await pass(400);
            await form.save();
            await pass(500);
            form.type(" *verworfen*");
            await pass(400);
            await form.close();

            const again = await Form.open({ recordId: RECORD_A });
            again.type(" ~~neu~~");
            await pass(400);
            await again.save();
            await pass(1000);

            expect(again.held()).toBe(`${STORED_MARKDOWN} und **fett** ~~neu~~`);
            expect(version()).toMatchObject({ version: 3, markdown: `${STORED_MARKDOWN} und **fett** ~~neu~~` });
        });

        it.each([
            ["the form stays open for a while", 5000],
            ["the form is closed right behind the last key", 0],
        ])("the same for the first save of a new record: %s", async (_when, wait) => {
            const form = await Form.open({ recordId: null });
            form.type("Neu und **fett**");
            await pass(400);
            await form.save(RECORD_A);
            await pass(500);

            form.type(" *verworfen*");
            await pass(wait);
            await form.close();
            await pass(5000);

            expect(stage.fields.columnOf(RECORD_A)).toBe("Neu und fett");
            expect((await Form.open({ recordId: RECORD_A })).held()).toBe("Neu und **fett**");
            expect(version()?.markdown).toBe("Neu und **fett**");
        });
    });

    it("takes what the user types while the column is read for newer than what was saved", async () => {
        stored();
        stage.hostTable.answers = "late";
        const form = await Form.open({ recordId: RECORD_A });
        form.type(" eins");
        await pass(400);
        await form.save();
        await pass(1000);
        form.type(" *zwei*");
        await pass(200);

        expect(version()?.markdown).toBe(`${STORED_MARKDOWN} eins`);
        await pass(1000);
        expect(form.held()).toBe(`${STORED_MARKDOWN} eins *zwei*`);
        expect(stage.fields.draftOf(A)?.markdown).toBe(`${STORED_MARKDOWN} eins *zwei*`);
    });
});

describe("a record that is new", () => {
    /** Says what the controller was told of the record since, in order. */
    function order(): () => readonly string[] {
        const saved = jest.spyOn(TextFieldController.prototype, "saved");
        const opened = jest.spyOn(TextFieldController.prototype, "opened");
        const told = (what: string, spy: { mock: jest.MockContext<unknown, [TextFieldSaved]> }): (readonly [number, string])[] =>
            spy.mock.calls.map(([{ recordId, columnText }], index) => [
                spy.mock.invocationCallOrder[index] ?? 0,
                `${what} ${recordId} ${JSON.stringify(columnText)}`,
            ]);
        return () =>
            [...told("saved", saved), ...told("opened", opened as unknown as typeof saved)]
                .sort(([left], [right]) => left - right)
                .map(([, call]) => call);
    }

    it("has its formatting bound to it with the first save", async () => {
        const calls = order();
        const form = await Form.open({ recordId: null });
        form.type("Neu und **fett**");
        await pass(300);
        expect(stage.fields.unboundDrafts()).toHaveLength(1);

        await form.save(RECORD_A);

        // At once: nothing waited for a moment to pass.
        expect(calls()).toEqual([`saved ${RECORD_A} "Neu und fett"`, `opened ${RECORD_A} "Neu und fett"`]);
        expect(version()?.markdown).toBe("Neu und **fett**");
        expect(stage.fields.unboundDrafts()).toEqual([]);
        expect(form.held()).toBe("Neu und **fett**");
        await form.close();
        expect((await Form.open({ recordId: RECORD_A })).held()).toBe("Neu und **fett**");
    });

    it("goes on as any other after that: the next save is a version of its own", async () => {
        const form = await Form.open({ recordId: null });
        form.type("**eins**");
        await pass(300);
        await form.save(RECORD_A);
        await pass(5000);

        form.type(" *zwei*");
        await pass(400);
        await form.save();
        await pass(1000);

        expect(version()).toMatchObject({ version: 2, markdown: "**eins** *zwei*" });
    });

    it.each([
        ["before the column was read", 0],
        ["while the column is read", 100],
        ["right after that", 600],
    ])("loses nothing that is typed on %s", async (_when, wait) => {
        stage.hostTable.answers = "late";
        const form = await Form.open({ recordId: null });
        form.type("Neu und **fett**");
        await pass(300);

        await form.save(RECORD_A);
        await pass(wait);
        form.type(" *weiter*");
        await pass(2000);

        expect(form.held()).toBe("Neu und **fett** *weiter*");
        expect(form.values.get("description")).toBe("Neu und fett weiter");

        await form.save();
        await pass(3000);
        expect(version()?.markdown).toBe("Neu und **fett** *weiter*");
        await form.close();
        expect((await Form.open({ recordId: RECORD_A })).held()).toBe("Neu und **fett** *weiter*");
    });

    it.each([
        ["after its draft was stored", 300],
        ["while its draft still waits", 0],
    ])("leaves nothing behind that is taken for a record when it is closed without ever being saved, %s", async (_when, wait) => {
        const calls = order();
        const form = await Form.open({ recordId: null });
        form.type("**verworfen**");
        await pass(wait);

        await form.close();
        await pass(10_000);

        expect(calls()).toEqual([]);
        expect(stage.hostTable.reads).toEqual([]);
        expect(stage.on.api.sentKinds).not.toContain("draft.bind");
        expect(commits()).toBe(0);
        // The next new record is another one, and begins empty.
        const next = await Form.open({ recordId: null });
        expect(next.held()).toBe("");
        next.type("*neu*");
        await pass(300);
        await next.save(RECORD_A);
        expect(version()).toMatchObject({ version: 1, markdown: "*neu*" });
    });

    it("keeps its formatting when the first save fails, and has it with the one that does not", async () => {
        const calls = order();
        const form = await Form.open({ recordId: null });
        form.type("**eins**");
        await pass(300);

        // A form whose save failed draws its fields again, and still has no id.
        form.draw();
        await pass(5000);
        expect(calls()).toEqual([]);
        expect(stage.hostTable.reads).toEqual([]);
        expect(form.held()).toBe("**eins**");

        form.type(" *zwei*");
        await pass(300);
        await form.save(RECORD_A);

        expect(calls()).toEqual([`saved ${RECORD_A} "eins zwei"`, `opened ${RECORD_A} "eins zwei"`]);
        expect(version()).toMatchObject({ version: 1, markdown: "**eins** *zwei*" });
        expect(stage.fields.unboundDrafts()).toEqual([]);
        await form.close();
        expect((await Form.open({ recordId: RECORD_A })).held()).toBe("**eins** *zwei*");
    });

    it("is told as saved without the text where the column cannot be read", async () => {
        const calls = order();
        stage.hostTable.answers = "with an error";
        const form = await Form.open({ recordId: null });
        form.type("**fett**");
        await pass(300);

        await form.save(RECORD_A);

        expect(calls()).toEqual([`saved ${RECORD_A} null`, `opened ${RECORD_A} "fett"`]);
        expect(version()?.markdown).toBe("**fett**");
    });

    it("keeps its formatting when the form goes on to another record before the column was read", async () => {
        stored("*zwei*", "zwei", B);
        stage.hostTable.answers = "never";
        const control = await start({ recordId: null, value: "" });
        type("**fett**");
        await pass(300);
        stage.fields.save(RECORD_A, "fett");
        draw(control, { recordId: RECORD_A, value: "fett" });
        await settle();

        draw(control, { recordId: RECORD_B, value: "zwei" });
        await settle();

        expect(version()?.markdown).toBe("**fett**");
        expect(editor().state.doc.toString()).toBe("*zwei*");
    });

    it("keeps it, too, when the control is taken away before the column was read", async () => {
        stage.hostTable.answers = "never";
        const form = await Form.open({ recordId: null });
        form.type("**fett**");
        await pass(300);
        await form.save(RECORD_A);

        await form.close();

        expect(version()?.markdown).toBe("**fett**");
    });

    it("takes over what something else wrote into the column while it was saved", async () => {
        const form = await Form.open({ recordId: null });
        form.type("Ein **fetter** Satz");
        await pass(300);
        form.values.set("description", "Ein fetter Satz von einer Regel");

        await form.save(RECORD_A);
        await pass(3000);

        expect(form.held()).toBe("Ein **fetter** Satz von einer Regel");
        expect(form.values.get("description")).toBe("Ein fetter Satz von einer Regel");
    });

    it("asks nothing of a tool that is not in use", async () => {
        stage.on.api.pluginActive = false;
        const form = await Form.open({ recordId: null });
        form.type("Text");
        await pass(300);

        await form.save(RECORD_A);
        await pass(5000);

        expect(stage.hostTable.reads).toEqual([]);
        expect(form.held()).toBe("Text");
        expect(form.values.get("description")).toBe("Text");
    });
});

describe("two users on one record", () => {
    it("keep the text of the one who saved last, and lose none of it", async () => {
        stored();
        const form = await Form.open({ recordId: RECORD_A });
        form.type(" von *mir*");
        await pass(300);

        // Somebody else saves another text with formatting meanwhile.
        stage.fields.save(RECORD_A, "Hallo Welt, anders", OTHER_USER).putVersion(A, "**Hallo** *Welt*, anders", "Hallo Welt, anders", OTHER_USER);
        stage.hostTable.save(RECORD_A, { description: "Hallo Welt, anders" });
        await form.save();
        await pass(5000);

        const text = "Hallo Welt von mir";
        expect(form.values.get("description")).toBe(text);
        expect(stage.fields.columnOf(RECORD_A)).toBe(text);
        expect(readMarkdown(form.held()).projection?.text).toBe(text);
        await form.close();
        const again = await Form.open({ recordId: RECORD_A });
        expect(readMarkdown(again.held()).projection?.text).toBe(text);
        expect(again.held()).toContain("**Hallo**");
    });

    it("see each other's formatting when they open the record", async () => {
        stored();
        const form = await Form.open({ recordId: RECORD_A });
        form.type(" von *mir*");
        await pass(300);
        await form.save();
        await pass(1000);
        await form.close();

        stage.on.api.caller = OTHER_USER;
        const other = await Form.open({ recordId: RECORD_A });
        expect(other.held()).toBe(`${STORED_MARKDOWN} von *mir*`);
        expect(version()?.actorUserId).toBe(USER);
    });
});

describe("two fields on one form", () => {
    const SECOND: FakeField = { ...A, sourceField: "comments" };

    it("are saved together, each with a version of its own", async () => {
        stored();
        stored("*zwei*", "zwei", SECOND);
        const form = await Form.open({ recordId: RECORD_A, fields: ["description", "comments"] });
        form.type(" **eins**");
        form.type(" **mehr**", 1);
        await pass(300);

        await form.save();
        await pass(1000);

        expect(version()?.markdown).toBe(`${STORED_MARKDOWN} **eins**`);
        expect(version(SECOND)?.markdown).toBe("*zwei* **mehr**");
        expect(stage.hostTable.reads.map(({ options }) => options).sort()).toEqual(["?$select=comments", "?$select=description"]);
    });

    it("ask for nothing where only the other one was changed", async () => {
        stored();
        stored("*zwei*", "zwei", SECOND);
        const form = await Form.open({ recordId: RECORD_A, fields: ["description", "comments"] });
        form.type(" **mehr**", 1);
        await pass(300);

        await form.save();
        await pass(1000);

        expect(stage.hostTable.reads.map(({ options }) => options)).toEqual(["?$select=comments"]);
        expect(version()?.version).toBe(1);
    });

    it("can be the same field twice: both show the text, and it becomes the version", async () => {
        stored();
        const form = await Form.open({ recordId: RECORD_A, fields: ["description", "description"] });
        form.type(" **neu**");
        await pass(300);
        await settle();
        expect(readMarkdown(form.held(1)).projection?.text).toBe("Hallo Welt neu");

        await form.save();
        await pass(5000);

        expect(version()?.plainHash).toBe(plainTextHash("Hallo Welt neu"));
        expect(readMarkdown(version()?.markdown ?? "").projection?.text).toBe("Hallo Welt neu");
        expect(form.held()).toBe(`${STORED_MARKDOWN} **neu**`);
        await form.close();
        const again = await Form.open({ recordId: RECORD_A });
        expect(readMarkdown(again.held()).projection?.text).toBe("Hallo Welt neu");
    });
});

describe("a framework that draws the control within its own drawing", () => {
    it("is not asked to draw again in the middle of that", async () => {
        const complaints = jest.spyOn(console, "error").mockImplementation(() => undefined);
        stored();
        const control = await start({ recordId: RECORD_A, value: STORED_TEXT });
        const listened = jest.fn();
        const { source } = fieldProps(control, { recordId: RECORD_A, value: STORED_TEXT });
        source?.subscribe(listened);

        act(() => {
            draw(control, { recordId: RECORD_A, value: "Von außen" });
            draw(control, { recordId: RECORD_B, value: "Anderer Datensatz" });
            draw(control, { recordId: RECORD_B, value: "Anderer Datensatz", logicalName: null });
        });

        expect(listened).not.toHaveBeenCalled();
        expect(complaints).not.toHaveBeenCalled();
    });
});
