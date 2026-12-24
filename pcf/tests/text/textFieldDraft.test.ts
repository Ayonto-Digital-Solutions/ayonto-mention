import { readMarkdown } from "../../src/domain/plainText";
import { plainTextHash } from "../../src/domain/plainTextHash";
import { applyOutsideChange } from "../../src/domain/outsideChanges";
import { COLUMN, LIMITS } from "../../src/services/text/contract";
import type { FakeFault } from "../../src/services/text/fake/fakeTextWebApi";
import type { TextRow } from "../../src/services/text/webApi";
import type { TextCore } from "../../src/textfield/textFieldController";
import type { TextFieldSaved } from "../../src/textfield/types";
import { doneAnswer, limit, withResult } from "./support/contractFiles";
import {
    FIELD_CURRENT,
    FIELD_NONE,
    FIELD_OVERSIZE,
    NOT_SENT,
    OTHER_RECORD,
    RECORD,
    STORED_MARKDOWN,
    STORED_TEXT,
    UNANSWERED,
    answerAsUsual,
    draftSaved,
    input,
    loadedField,
    rejected,
    useBench,
} from "./support/harness";
import type { Bench, FieldUnderTest } from "./support/harness";
import { EDITED, EDITED_TEXT, LONGEST_REQUEST, changeAndWait, kindsSince } from "./support/stage";

const LATE: FakeFault = { takesEffect: true, answer: "late", delayMilliseconds: 1000 };
const SAVED = { recordId: RECORD, columnText: EDITED_TEXT };
const BOUND = doneAnswer("draft.bind", (result) => result.committed === true);
const BOUND_NOT_COMMITTED = doneAnswer("draft.bind", (result) => result.committed === false);
const TOO_LONG = "x".repeat(LIMITS.markdownMaxLength + 1);

function drafts(on: Bench): readonly TextRow[] {
    return on.api.sent("draft.save");
}

function lastOf(rows: readonly TextRow[]): TextRow {
    return rows[rows.length - 1] ?? {};
}

/** Lets a request of this kind fail for good: no call of it gets through. */
function failFor(on: Bench, kind: string): void {
    on.api.fault("createRecord", NOT_SENT, 2, kind).fault("retrieveRecord", NOT_SENT, 2, kind);
}

async function savedAndSettled(on: Bench, field: FieldUnderTest, info: TextFieldSaved = SAVED): Promise<string[]> {
    const mark = on.api.calls.length;
    await field.controller.saved(info);
    await on.clock.settle();
    return kindsSince(on, mark);
}

describe("storing the draft of a field", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it("sends the draft 300 ms after the change and not a moment before", async () => {
        const on = bench();
        const field = await loadedField(on);

        field.controller.change({ markdown: EDITED });
        await on.clock.advance(299);
        expect(drafts(on)).toHaveLength(0);
        await on.clock.advance(1);

        expect(drafts(on)).toHaveLength(1);
        expect(drafts(on)[0]).toMatchObject({
            [COLUMN.recordTable]: "account",
            [COLUMN.recordId]: RECORD,
            [COLUMN.sourceField]: "description",
            [COLUMN.plainHash]: plainTextHash(EDITED_TEXT),
            [COLUMN.sequence]: 1,
            [COLUMN.rulesVersion]: 1,
            [COLUMN.version]: 5,
            [COLUMN.markdown]: EDITED,
            [COLUMN.data]: '{"directory":[]}',
        });
        expect(drafts(on)[0]?.[COLUMN.draftId]).toBeUndefined();
        // The snapshot follows the user's text, and the editor is not told to take it over.
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: EDITED, plainText: EDITED_TEXT, revision: 1 });
    });

    it("starts the wait anew with every change and sends one draft, with the newest state", async () => {
        const on = bench();
        const field = await loadedField(on);

        field.controller.change({ markdown: "*eins*" });
        await on.clock.advance(200);
        field.controller.change({ markdown: "*zwei*" });
        await on.clock.advance(200);
        field.controller.change({ markdown: "*drei*" });
        await on.clock.advance(299);
        expect(drafts(on)).toHaveLength(0);
        await on.clock.advance(1);
        await on.clock.advance(5000);

        expect(drafts(on).map((row) => row[COLUMN.markdown])).toEqual(["*drei*"]);
    });

    it("sends at once when the field is left, and only what changed", async () => {
        const on = bench();
        const field = await loadedField(on);

        field.controller.leave();
        await on.clock.settle();
        expect(drafts(on)).toHaveLength(0);

        field.controller.change({ markdown: EDITED });
        field.controller.leave();
        await on.clock.settle();

        expect(drafts(on)).toHaveLength(1);
        expect(on.clock.waiting).toBe(0);
        // Leaving again, with nothing new, sends nothing.
        field.controller.leave();
        await on.clock.advance(1000);
        expect(drafts(on)).toHaveLength(1);
    });

    it("sends one more draft with the newest state for all changes made while one is under way", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.fault("createRecord", LATE, 1, "draft.save");

        field.controller.change({ markdown: "*eins*" });
        await on.clock.advance(300);
        field.controller.change({ markdown: "*zwei*" });
        field.controller.leave();
        field.controller.change({ markdown: "*drei*" });
        field.controller.leave();
        field.controller.change({ markdown: "*vier*" });
        await on.clock.advance(300);
        expect(drafts(on)).toHaveLength(1);
        await on.clock.advance(1000);

        expect(drafts(on).map((row) => [row[COLUMN.markdown], row[COLUMN.sequence]])).toEqual([
            ["*eins*", 1],
            ["*vier*", 2],
        ]);
    });

    it("counts on from the sequence number the field was read with", async () => {
        const on = bench();
        on.api.answer("field.read", withResult(FIELD_CURRENT, { draftSequence: 4 }));
        const field = await loadedField(on);

        await changeAndWait(on, field, "*eins*");
        await changeAndWait(on, field, "*zwei*");

        expect(drafts(on).map((row) => row[COLUMN.sequence])).toEqual([5, 6]);
    });

    it("names no base version when none is known, and no Markdown when it is empty", async () => {
        const on = bench();
        on.api.answer("field.read", FIELD_NONE);
        const field = await loadedField(on);

        await changeAndWait(on, field, "");

        expect(Object.keys(lastOf(drafts(on)))).not.toContain(COLUMN.version);
        expect(Object.keys(lastOf(drafts(on)))).not.toContain(COLUMN.markdown);
        expect(lastOf(drafts(on))).toMatchObject({ [COLUMN.plainHash]: plainTextHash(""), [COLUMN.sequence]: 1 });
    });

    it("names everybody it read whose name stands in the text, without white space, and nobody else", async () => {
        const on = bench();
        const directory = [
            { name: "Some One", userId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" },
            { name: "Some Two", userId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" },
        ];
        on.api.answer("field.read", withResult(FIELD_CURRENT, { directory }));
        const field = await loadedField(on);

        await changeAndWait(on, field, `${EDITED} @Some One`);

        expect(lastOf(drafts(on))[COLUMN.data]).toBe(JSON.stringify({ directory: directory.slice(0, 1) }));
    });

    it("hands back of each entry what the plug-in takes: the name and the user id, and nothing else", async () => {
        const on = bench();
        const person = { name: "Some One", userId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" };
        on.api.answer("field.read", withResult(FIELD_CURRENT, { directory: [{ ...person, type: "systemuser" }] }));
        const field = await loadedField(on);

        await changeAndWait(on, field, `${EDITED} @Some One`);

        expect(lastOf(drafts(on))[COLUMN.data]).toBe(JSON.stringify({ directory: [person] }));
    });

    it.each([
        ["without a user id", [{ name: "Some One" }]],
        ["without a name", [{ userId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" }]],
        ["with a name that is no text", [{ name: 7, userId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" }]],
        ["that is no entry", ["Some One"]],
    ])("takes a reading with an entry %s for no reading at all", async (_what, directory) => {
        const on = bench();
        on.api.answer("field.read", withResult(FIELD_CURRENT, { directory }));

        const field = await loadedField(on);

        expect(field.controller.snapshot).toMatchObject({ state: "plainText", markdown: null, plainText: STORED_TEXT });
    });

    it("sends the Markdown with the line ends of the rules", async () => {
        const on = bench();
        const field = await loadedField(on);

        await changeAndWait(on, field, "eins\r\n\r\nzwei");

        expect(lastOf(drafts(on))).toMatchObject({
            [COLUMN.markdown]: "eins\n\nzwei",
            [COLUMN.plainHash]: plainTextHash(readMarkdown("eins\n\nzwei").projection?.text ?? ""),
        });
    });

    it("takes the hint back once a draft is stored again", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.answer("draft.save", rejected("NAME_CONFLICT"));

        await changeAndWait(on, field, "*eins*");
        expect(field.controller.snapshot.hints).toEqual([{ kind: "notStored", reaction: "keepAndHint", code: "NAME_CONFLICT" }]);
        await changeAndWait(on, field, "*zwei*");

        expect(field.controller.snapshot.hints).toEqual([]);
        expect(drafts(on).map((row) => row[COLUMN.sequence])).toEqual([1, 2]);
    });

    it("does not send a draft that failed again by itself: only once the form saves", async () => {
        const on = bench();
        const field = await loadedField(on);
        failFor(on, "draft.save");

        expect(await changeAndWait(on, field, EDITED)).toEqual(["draft.save"]);
        await on.clock.advance(3_600_000);
        // The transport created the one request twice under the same id. Nothing else went out.
        expect(drafts(on)).toHaveLength(2);
        expect(drafts(on)[0]?.[COLUMN.id]).toBe(drafts(on)[1]?.[COLUMN.id]);

        // `textFieldNotStored.test.ts` shows when else it goes out, and when it does not.
        expect(await savedAndSettled(on, field)).toEqual(["draft.save", "draft.commit"]);
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: EDITED, hints: [] });
    });

    describe("too long, in both directions", () => {
        it("stores no Markdown that is longer than the limit, and stores again once it is short enough", async () => {
            const on = bench();
            const field = await loadedField(on);

            field.controller.change({ markdown: TOO_LONG });
            // At once, not when the draft would have been due: nothing waits for a text that is too long.
            expect(field.controller.snapshot.state).toBe("tooLong");
            expect(on.clock.waiting).toBe(0);
            expect(await changeAndWait(on, field, TOO_LONG)).toEqual([]);
            field.controller.leave();
            await on.clock.advance(1000);

            expect(field.controller.snapshot).toMatchObject({ state: "tooLong", markdown: TOO_LONG, rewriteColumn: false });
            expect(drafts(on)).toHaveLength(0);

            expect(await changeAndWait(on, field, EDITED)).toEqual(["draft.save"]);
            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: EDITED, plainText: EDITED_TEXT });
        });

        it("counts the Markdown at the limit as short enough", async () => {
            const on = bench();
            const field = await loadedField(on);

            expect(await changeAndWait(on, field, "x".repeat(LIMITS.markdownMaxLength))).toEqual(["draft.save"]);
            expect(field.controller.snapshot.state).toBe("formatted");
        });

        it("is 'too long' when the Markdown turns out too long as it is read back for sending", async () => {
            const on = bench();
            const core: TextCore = {
                applyOutsideChange: (markdown, plainText) => applyOutsideChange(markdown, plainText),
                readMarkdown: () => ({ projection: null, failure: "too-long" }),
            };
            const field = await loadedField(on, {}, { core });

            expect(await changeAndWait(on, field, EDITED)).toEqual([]);

            expect(field.controller.snapshot).toMatchObject({ state: "tooLong", markdown: EDITED });
        });

        it("sends no Markdown that cannot be read back, and says that it is not stored", async () => {
            const on = bench();
            const core: TextCore = {
                applyOutsideChange: (markdown, plainText) => applyOutsideChange(markdown, plainText),
                readMarkdown: () => ({ projection: null, failure: "unreadable" }),
            };
            const field = await loadedField(on, {}, { core });

            expect(await changeAndWait(on, field, EDITED)).toEqual([]);

            expect(field.controller.snapshot).toMatchObject({
                state: "formatted",
                markdown: EDITED,
                hints: [{ kind: "notStored", reaction: null, code: null }],
            });
        });

        it("has formatting again with Markdown that is short enough but cannot be read back, and holds it back", async () => {
            const on = bench();
            const core: TextCore = {
                applyOutsideChange: (markdown, plainText) => applyOutsideChange(markdown, plainText),
                readMarkdown: (markdown) => (markdown === "kaputt" ? { projection: null, failure: "unreadable" } : readMarkdown(markdown)),
            };
            const field = await loadedField(on, {}, { core });
            field.controller.change({ markdown: TOO_LONG });

            expect(await changeAndWait(on, field, "kaputt")).toEqual([]);

            expect(field.controller.snapshot).toMatchObject({
                state: "formatted",
                markdown: "kaputt",
                plainText: STORED_TEXT,
                hints: [{ kind: "notStored", reaction: null, code: null }],
            });
        });

        it("does not let a throw of the core out when a text that was too long is changed", async () => {
            const on = bench();
            let broken = false;
            const core: TextCore = {
                applyOutsideChange: (markdown, plainText) => applyOutsideChange(markdown, plainText),
                readMarkdown: (markdown) => {
                    if (broken) {
                        throw new Error("a programming error in the core");
                    }
                    return readMarkdown(markdown);
                },
            };
            const field = await loadedField(on, {}, { core });
            field.controller.change({ markdown: TOO_LONG });
            broken = true;

            expect(() => field.controller.change({ markdown: EDITED })).not.toThrow();
            await on.clock.advance(1000);

            expect(field.controller.snapshot).toMatchObject({ state: "plainText", markdown: null, hints: [{ kind: "error" }] });
            expect(drafts(on)).toHaveLength(0);
        });

        it("sends no draft that names more people than a directory takes", async () => {
            const on = bench();
            const directory = Array.from({ length: limit("directoryMaxEntries") + 1 }, (_unused, index) => ({
                name: `P${String(index)}`,
                userId: `dddddddd-dddd-4ddd-8ddd-${String(index).padStart(12, "0")}`,
            }));
            on.api.answer("field.read", withResult(FIELD_CURRENT, { directory }));
            const field = await loadedField(on);
            const all = directory.map(({ name }) => `@${name}`);

            expect(await changeAndWait(on, field, all.join(" "))).toEqual([]);
            expect(field.controller.snapshot).toMatchObject({
                state: "formatted",
                hints: [{ kind: "notStored", reaction: null, code: null }],
            });

            // One less, and it goes out.
            expect(await changeAndWait(on, field, all.slice(1).join(" "))).toEqual(["draft.save"]);
        });

        it("has room for the data of every directory a text can have", () => {
            // The longest there is: as many people as possible, their names all of a sign that becomes two as JSON.
            const people = limit("directoryMaxEntries");
            const length = Math.floor(LIMITS.markdownMaxLength / people) - 2;
            const directory = Array.from({ length: people }, () => ({ name: '"'.repeat(length), userId: "d".repeat(36) }));

            expect(JSON.stringify({ directory }).length).toBeLessThan(LIMITS.draftDataMaxLength);
        });

        it("goes on like a field without a version once a plain text that was too long is short enough", async () => {
            const on = bench();
            on.api.answer("field.read", FIELD_OVERSIZE);
            const field = await loadedField(on, { columnText: TOO_LONG });

            field.controller.change({ plainText: `${TOO_LONG}x` });
            await on.clock.advance(1000);
            expect(field.controller.snapshot).toMatchObject({ state: "tooLong", markdown: null, revision: 0 });
            expect(drafts(on)).toHaveLength(0);

            field.controller.change({ plainText: "Kurz *genug*" });
            await on.clock.advance(300);

            // The Markdown is the plain text written down; the editor is told to take it over.
            expect(field.controller.snapshot).toMatchObject({
                state: "formatted",
                markdown: "Kurz \\*genug\\*",
                plainText: "Kurz *genug*",
                revision: 1,
            });
            // The first draft after that names no base version and counts from 1.
            expect(drafts(on)).toHaveLength(1);
            expect(Object.keys(lastOf(drafts(on)))).not.toContain(COLUMN.version);
            expect(lastOf(drafts(on))).toMatchObject({ [COLUMN.sequence]: 1, [COLUMN.markdown]: "Kurz \\*genug\\*" });
            expect(on.api.sent("field.read")).toHaveLength(1);
        });
    });

    describe("DRAFT_OUTDATED: another session of the user stored later", () => {
        it("gives up after the second rejection, and tries again with the next change", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.answer("draft.save", rejected("DRAFT_OUTDATED", { sequence: 7 })).answer("draft.save", rejected("DRAFT_OUTDATED", { sequence: 9 }));

            expect(await changeAndWait(on, field, EDITED)).toEqual(["draft.save", "draft.save"]);
            await on.clock.advance(3_600_000);

            expect(drafts(on).map((row) => row[COLUMN.sequence])).toEqual([1, 8]);
            expect(field.controller.snapshot).toMatchObject({
                state: "formatted",
                markdown: EDITED,
                hints: [{ kind: "notStored", reaction: "resendOnce", code: "DRAFT_OUTDATED" }],
            });

            expect(await changeAndWait(on, field, "*danach*")).toEqual(["draft.save"]);
            expect(lastOf(drafts(on))[COLUMN.sequence]).toBe(10);
            expect(field.controller.snapshot.hints).toEqual([]);
        });

        it("sends the draft and then the commit once more after a commit was rejected, and stops at the second rejection", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, EDITED);
            on.api.answer("draft.commit", rejected("DRAFT_OUTDATED", { sequence: 3 })).answer("draft.commit", rejected("DRAFT_OUTDATED", { sequence: 5 }));

            const sent = await savedAndSettled(on, field);
            await on.clock.advance(3_600_000);

            expect(sent).toEqual(["draft.commit", "draft.save", "draft.commit"]);
            expect(drafts(on).map((row) => row[COLUMN.sequence])).toEqual([1, 4]);
            expect(on.api.sent("draft.commit").map((row) => row[COLUMN.sequence])).toEqual([1, 4]);
            expect(on.api.sent("field.read")).toHaveLength(1);
        });
    });
});

describe("making the draft the valid version", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it("commits the stored draft once the form has saved the record, with the draft's version and sequence", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, EDITED);

        const sent = await savedAndSettled(on, field);

        expect(sent).toEqual(["draft.commit"]);
        const commit = on.api.sent("draft.commit")[0] ?? {};
        expect(commit).toMatchObject({
            [COLUMN.recordTable]: "account",
            [COLUMN.recordId]: RECORD,
            [COLUMN.sourceField]: "description",
            [COLUMN.version]: 5,
            [COLUMN.sequence]: 1,
        });
        expect(Object.keys(commit)).not.toContain(COLUMN.markdown);
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: EDITED, hints: [] });
    });

    it("bases the next draft on the new version, and goes on counting", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, EDITED);
        await savedAndSettled(on, field);

        await changeAndWait(on, field, "*danach*");

        expect(lastOf(drafts(on))).toMatchObject({ [COLUMN.version]: 6, [COLUMN.sequence]: 2 });
    });

    it("commits at once when only the formatting changed, without waiting for the form", async () => {
        const on = bench();
        on.api.answerAlways("draft.save", draftSaved(true));
        const field = await loadedField(on);

        expect(await changeAndWait(on, field, "*Hallo* Welt")).toEqual(["draft.save", "draft.commit"]);
        expect(await savedAndSettled(on, field, { recordId: RECORD, columnText: STORED_TEXT })).toEqual([]);
        await changeAndWait(on, field, "~~Hallo~~ Welt");

        expect(on.api.sent("draft.commit").map((row) => [row[COLUMN.version], row[COLUMN.sequence]])).toEqual([
            [5, 1],
            [6, 2],
        ]);
    });

    it("names no version in the commit of a field that has no field state yet", async () => {
        const on = bench();
        on.api.answer("field.read", FIELD_NONE).answerAlways("draft.save", draftSaved(true));
        const field = await loadedField(on);

        expect(await changeAndWait(on, field, "*Hallo* Welt")).toEqual(["draft.save", "draft.commit"]);

        // A version of 0 cannot be sent: leaving the column out says that no field state is known.
        expect(Object.keys(on.api.sent("draft.commit")[0] ?? {})).not.toContain(COLUMN.version);
        expect(on.api.sent("draft.commit")[0]).toMatchObject({ [COLUMN.sequence]: 1 });
    });

    it("stores a change that is still waiting first, and then commits it", async () => {
        const on = bench();
        const field = await loadedField(on);
        field.controller.change({ markdown: EDITED });

        expect(await savedAndSettled(on, field)).toEqual(["draft.save", "draft.commit"]);
        await on.clock.advance(1000);

        expect(drafts(on)).toHaveLength(1);
    });

    it("does not commit a draft that is older than the Markdown of the session", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, "*eins*");
        failFor(on, "draft.save");
        await changeAndWait(on, field, "*zwei*");
        failFor(on, "draft.save");

        // The newer one goes out once more, and fails again.
        expect(await savedAndSettled(on, field)).toEqual(["draft.save"]);
        expect(on.api.sent("draft.commit")).toHaveLength(0);
    });

    it("sends nothing when the form saves and the user changed nothing", async () => {
        const on = bench();
        const field = await loadedField(on);

        expect(await savedAndSettled(on, field, { recordId: RECORD, columnText: "Wie gespeichert" })).toEqual([]);
        expect(await savedAndSettled(on, field, { recordId: "", columnText: null })).toEqual([]);
        // A text that something else wrote comes with `opened`, not with the report of a save.
        expect(field.controller.snapshot).toMatchObject({ plainText: STORED_TEXT, markdown: STORED_MARKDOWN });
    });

    it("does not commit for a record the field does not show", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, EDITED);

        expect(await savedAndSettled(on, field, { recordId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", columnText: EDITED_TEXT })).toEqual([]);
    });

    describe("a commit that was refused, and the one reading that follows", () => {
        it("keeps the Markdown of the session and shows no plain text when that reading fails", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, EDITED);
            on.api.answer("draft.commit", rejected("VERSION_CONFLICT")).faultAlways("field.read", UNANSWERED);

            void field.controller.saved(SAVED);
            await on.clock.advance(LONGEST_REQUEST + 1000);

            expect(field.controller.snapshot).toMatchObject({
                state: "formatted",
                markdown: EDITED,
                // What is said is that the reading failed. The code of the commit decided to read, no more.
                hints: [{ kind: "notStored", reaction: "keepAndHint", code: null }],
            });
            expect(on.api.sent("draft.commit")).toHaveLength(1);
            expect(new Set(on.api.sent("field.read").map((row) => row[COLUMN.id])).size).toBe(2);
        });

        it("turns the field off when that reading says the column does not use the tool any more", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, EDITED);
            on.api.answer("draft.commit", rejected("COMMIT_DENIED")).answer("field.read", rejected("COLUMN_NOT_ENABLED"));

            await savedAndSettled(on, field);

            expect(field.controller.snapshot).toMatchObject({
                state: "unavailable",
                markdown: null,
                hints: [{ kind: "unavailable", scope: "field", code: "COLUMN_NOT_ENABLED" }],
            });
        });
    });
});

describe("a record that is new", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    async function newRecord(on: Bench): Promise<FieldUnderTest> {
        return loadedField(on, { recordId: null });
    }

    it("stores its drafts under one preliminary id, counting from 1 and without a version", async () => {
        const on = bench();
        const field = await newRecord(on);

        await changeAndWait(on, field, "*eins*");
        await changeAndWait(on, field, "*zwei*");

        const ids = drafts(on).map((row) => row[COLUMN.draftId]);
        expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
        expect(ids[1]).toBe(ids[0]);
        expect(on.api.calls.map((call) => call.id)).not.toContain(ids[0]);
        expect(drafts(on).map((row) => row[COLUMN.sequence])).toEqual([1, 2]);
        for (const row of drafts(on)) {
            expect(Object.keys(row)).not.toContain(COLUMN.recordId);
            expect(Object.keys(row)).not.toContain(COLUMN.version);
        }
    });

    it("binds the draft to the record after the first save, and goes on under the record", async () => {
        const on = bench();
        const field = await newRecord(on);
        await changeAndWait(on, field, EDITED);
        const draftId = drafts(on)[0]?.[COLUMN.draftId];
        on.api.answer("draft.bind", BOUND);

        expect(await savedAndSettled(on, field)).toEqual(["draft.bind"]);
        expect(on.api.sent("draft.bind")[0]).toMatchObject({
            [COLUMN.recordTable]: "account",
            [COLUMN.recordId]: RECORD,
            [COLUMN.sourceField]: "description",
            [COLUMN.draftId]: draftId,
        });
        expect(field.controller.snapshot.hints).toEqual([]);

        await changeAndWait(on, field, "*danach*");
        const next = lastOf(drafts(on));
        expect(next).toMatchObject({ [COLUMN.recordId]: RECORD, [COLUMN.version]: BOUND.result?.version, [COLUMN.sequence]: 2 });
        expect(Object.keys(next)).not.toContain(COLUMN.draftId);
        // A second save binds nothing: there is no preliminary id any more.
        expect(await savedAndSettled(on, field, { recordId: RECORD, columnText: "danach" })).toEqual(["draft.commit"]);
    });

    it("belongs to the first record it was saved as: a save of another one commits nothing", async () => {
        const on = bench();
        const field = await newRecord(on);
        await changeAndWait(on, field, EDITED);
        on.api.answer("draft.bind", BOUND_NOT_COMMITTED);
        const mark = on.api.calls.length;

        void field.controller.saved(SAVED);
        await field.controller.saved({ ...SAVED, recordId: OTHER_RECORD });
        await on.clock.settle();

        expect(kindsSince(on, mark)).toEqual(["draft.bind"]);
        expect(on.api.sent("draft.bind")[0]?.[COLUMN.recordId]).toBe(RECORD);
    });

    it("says that the formatting is not stored when the draft was bound but not made the valid version", async () => {
        const on = bench();
        const field = await newRecord(on);
        await changeAndWait(on, field, EDITED);
        on.api.answer("draft.bind", BOUND_NOT_COMMITTED);

        await savedAndSettled(on, field);

        expect(field.controller.snapshot).toMatchObject({
            state: "formatted",
            markdown: EDITED,
            hints: [{ kind: "notStored", reaction: null, code: null }],
        });
        await changeAndWait(on, field, "*danach*");
        expect(Object.keys(lastOf(drafts(on)))).not.toContain(COLUMN.version);
    });

    it("sends a change that is still waiting under the preliminary id, and then binds", async () => {
        const on = bench();
        const field = await newRecord(on);
        field.controller.change({ markdown: EDITED });
        on.api.answer("draft.bind", BOUND);

        expect(await savedAndSettled(on, field)).toEqual(["draft.save", "draft.bind"]);

        expect(drafts(on)[0]?.[COLUMN.draftId]).toBe(on.api.sent("draft.bind")[0]?.[COLUMN.draftId]);
        expect(Object.keys(drafts(on)[0] ?? {})).not.toContain(COLUMN.recordId);
    });

    it("does nothing when the form reports a save without the id of the record", async () => {
        const on = bench();
        const field = await newRecord(on);
        await changeAndWait(on, field, EDITED);
        on.api.answer("draft.bind", BOUND);

        expect(await savedAndSettled(on, field, { recordId: "", columnText: "x" })).toEqual([]);
        expect(field.controller.snapshot.plainText).toBe(EDITED_TEXT);

        // The save that names the record still binds the draft.
        expect(await savedAndSettled(on, field)).toEqual(["draft.bind"]);
        expect(on.api.sent("draft.bind")[0]).toMatchObject({ [COLUMN.recordId]: RECORD });
    });

    it("binds nothing when there is no draft", async () => {
        const on = bench();
        const field = await newRecord(on);

        expect(await savedAndSettled(on, field, { recordId: RECORD, columnText: STORED_TEXT })).toEqual([]);

        // From here on the field belongs to the saved record.
        await changeAndWait(on, field, EDITED);
        expect(lastOf(drafts(on))).toMatchObject({ [COLUMN.recordId]: RECORD });
    });

    it("keeps the preliminary id when the field is read again before the first save", async () => {
        const on = bench();
        const field = await newRecord(on);
        await changeAndWait(on, field, "*eins*");

        await field.controller.opened(input({ recordId: null }));
        await changeAndWait(on, field, "*zwei*");

        expect(drafts(on)[1]?.[COLUMN.draftId]).toBe(drafts(on)[0]?.[COLUMN.draftId]);
    });
});

describe("more than one control on a page", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it("lets two controls of the same field send one after the other, never at the same time", async () => {
        const on = bench();
        const first = await loadedField(on);
        const second = await loadedField(on);
        on.api.fault("createRecord", LATE, 1, "draft.save");

        first.controller.change({ markdown: "*erste*" });
        second.controller.change({ markdown: "*zweite*" });
        await on.clock.advance(300);
        await on.clock.advance(999);
        expect(drafts(on).map((row) => row[COLUMN.markdown])).toEqual(["*erste*"]);
        await on.clock.advance(1);

        expect(drafts(on).map((row) => row[COLUMN.markdown])).toEqual(["*erste*", "*zweite*"]);
        const calls = on.api.calls.filter((call) => call.kind === "draft.save").map((call) => call.call);
        expect(calls.slice(0, 3)).toEqual(["createRecord", "retrieveRecord", "deleteRecord"]);
    });

    it("lets two fields of one form send at the same time", async () => {
        const on = bench();
        const first = await loadedField(on);
        const second = await loadedField(on, { sourceField: "name" });
        on.api.fault("createRecord", LATE, 2, "draft.save");

        first.controller.change({ markdown: "*erste*" });
        second.controller.change({ markdown: "*zweite*" });
        await on.clock.advance(300);

        // Both are under way, neither has been answered.
        expect(drafts(on).map((row) => row[COLUMN.sourceField])).toEqual(["description", "name"]);
        expect(on.api.callsOf("retrieveRecord", "draft.save")).toHaveLength(0);
        await on.clock.advance(1000);

        expect(on.api.callsOf("retrieveRecord", "draft.save")).toHaveLength(2);
        expect(first.controller.snapshot.hints).toEqual([]);
        expect(second.controller.snapshot.hints).toEqual([]);
    });

    it("keeps what one field knows apart from the other: sequence, version and state", async () => {
        const on = bench();
        on.api.answer("field.read", withResult(FIELD_CURRENT, { draftSequence: 4 })).answer("field.read", FIELD_NONE);
        const first = await loadedField(on);
        const second = await loadedField(on, { sourceField: "name" });

        await changeAndWait(on, first, "*erste*");
        await changeAndWait(on, second, "*zweite*");

        expect(drafts(on).map((row) => [row[COLUMN.sourceField], row[COLUMN.sequence], row[COLUMN.version]])).toEqual([
            ["description", 5, 5],
            ["name", 1, undefined],
        ]);
        expect(first.controller.snapshot.markdown).toBe("*erste*");
        expect(second.controller.snapshot.markdown).toBe("*zweite*");
    });

    it("shows the stored version in both controls of a field", async () => {
        const on = bench();

        const first = await loadedField(on);
        const second = await loadedField(on);

        expect(first.controller.snapshot.markdown).toBe(STORED_MARKDOWN);
        expect(second.controller.snapshot.markdown).toBe(STORED_MARKDOWN);
    });
});
