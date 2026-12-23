import { applyOutsideChange } from "../../src/domain/outsideChanges";
import { columnNeedsRewrite, readMarkdown } from "../../src/domain/plainText";
import { COLUMN, LIMITS } from "../../src/services/text/contract";
import type { FakeFault } from "../../src/services/text/fake/fakeTextWebApi";
import { withResult } from "./support/contractFiles";
import {
    FIELD_CURRENT,
    FIELD_OVERSIZE,
    OTHER_RECORD,
    RECORD,
    STORED_TEXT,
    answerAsUsual,
    input,
    loadedField,
    makeField,
    rejected,
    useBench,
} from "./support/harness";
import type { Bench, FieldUnderTest } from "./support/harness";
import { EDITED, EDITED_TEXT, changeAndWait, draftRequests } from "./support/stage";

/**
 * A text can be longer than a field with formatting may be. Nothing is stored
 * for it then, and it is the user's all the same: neither the text before it
 * nor a copy without its characters takes its place. It is not read, so its
 * text is what is written there. An editor that does not report such Markdown
 * reports that text instead.
 */

const LATE: FakeFault = { takesEffect: true, answer: "late", delayMilliseconds: 1000 };
const SAVED = { recordId: RECORD, columnText: EDITED_TEXT };
/** Too long as Markdown and as plain text. */
const LONG = `**Hallo** ${"x".repeat(LIMITS.markdownMaxLength)}`;
/** Too long as Markdown only. */
const HEAVY = `**Hallo** ${"x".repeat(LIMITS.markdownMaxLength - 8)}`;

describe("Markdown that is too long", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    async function loadedWith(on: Bench, markdown: string): Promise<FieldUnderTest> {
        const field = await loadedField(on);
        await changeAndWait(on, field, markdown);
        return field;
    }

    it("stays the user's when they made it while a reading waits for a save", async () => {
        const on = bench();
        const field = await loadedWith(on, EDITED);
        on.api.fault("createRecord", LATE, 1, "draft.commit").answer("field.read", FIELD_CURRENT);

        void field.controller.saved(SAVED);
        void field.controller.opened(input({ columnText: EDITED_TEXT }));
        await on.clock.advance(500);
        field.controller.change({ markdown: LONG });
        const mark = on.api.calls.length;
        await on.clock.advance(5000);

        expect(field.controller.snapshot).toMatchObject({
            state: "tooLong",
            markdown: LONG,
            plainText: LONG,
            hints: [],
        });
        field.controller.leave();
        await on.clock.settle();
        expect(draftRequests(on, mark)).toEqual([]);
    });

    it("stays the user's when they make it while the field is read", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.fault("createRecord", LATE, 1, "field.read");
        void field.controller.opened(input());
        await on.clock.settle();

        field.controller.change({ markdown: LONG });
        await on.clock.advance(5000);

        expect(field.controller.snapshot).toMatchObject({ state: "tooLong", markdown: LONG, plainText: LONG, hints: [] });
    });

    it("keeps its formatting when the field is only read again, and is stored once it is short enough", async () => {
        const on = bench();
        const field = await loadedWith(on, HEAVY);
        expect(field.controller.snapshot.state).toBe("tooLong");
        const { revision } = field.controller.snapshot;

        await field.controller.opened(input({ columnText: HEAVY }));

        expect(field.controller.snapshot).toMatchObject({
            state: "tooLong",
            markdown: HEAVY,
            plainText: HEAVY,
            rewriteColumn: false,
            hints: [],
            commitPending: false,
        });
        // The field is shown anew after a reading, as after any other.
        expect(field.controller.snapshot.revision).toBeGreaterThan(revision);
        expect(on.api.sent("draft.save")).toEqual([]);

        await changeAndWait(on, field, HEAVY.slice(0, -8));
        expect(on.api.sent("draft.save").map((row) => row[COLUMN.markdown])).toEqual([HEAVY.slice(0, -8)]);
    });

    it("is only shown while the field may only be read, and is the user's again after that", async () => {
        const on = bench();
        const field = await loadedWith(on, HEAVY);

        await field.controller.opened(input({ columnText: HEAVY, readOnly: true }));
        expect(field.controller.snapshot).toMatchObject({ state: "readOnly", markdown: HEAVY, rewriteColumn: false });

        await field.controller.opened(input({ columnText: HEAVY }));
        expect(field.controller.snapshot).toMatchObject({ state: "tooLong", markdown: HEAVY, rewriteColumn: false });
    });

    it("does not have the column written where Markdown that cannot be read back may only be read", async () => {
        const on = bench();
        const broken = "kaputt <";
        const field = makeField(on, {
            core: {
                applyOutsideChange,
                readMarkdown: (markdown) =>
                    markdown === broken ? { projection: null, failure: "unreadable" } : readMarkdown(markdown),
            },
        });
        await field.controller.load(input());
        await changeAndWait(on, field, broken);
        expect(columnNeedsRewrite(broken)).toBe(true);

        await field.controller.opened(input({ columnText: broken }));
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: broken, rewriteColumn: true });
        await field.controller.opened(input({ columnText: broken, readOnly: true }));
        expect(field.controller.snapshot).toMatchObject({ state: "readOnly", markdown: broken, rewriteColumn: false });
    });

    describe("keeps its formatting once it is short enough, although the server still has the long text", () => {
        const SHORT = "**Hallo** *neue* Welt";
        const SHORT_TEXT = "Hallo neue Welt";

        /** The form saved the long text, and the field is read again. */
        async function readingLongText(on: Bench): Promise<FieldUnderTest> {
            const field = await loadedWith(on, LONG);
            on.api.answer("field.read", FIELD_OVERSIZE).fault("createRecord", LATE, 1, "field.read");
            void field.controller.opened(input({ columnText: LONG }));
            await on.clock.settle();
            expect(field.controller.snapshot.state).toBe("loading");
            return field;
        }

        it.each([
            ["while the field is read", 0],
            ["after the answer", 1000],
        ])("made shorter %s", async (_when, wait) => {
            const on = bench();
            const field = await readingLongText(on);
            await on.clock.advance(wait);

            field.controller.change({ markdown: SHORT });
            await on.clock.advance(5000);

            expect(field.controller.snapshot).toMatchObject({
                state: "formatted",
                markdown: SHORT,
                plainText: SHORT_TEXT,
                hints: [],
            });
            expect(draftRequests(on, 0)).toEqual([["draft.save", 1, undefined, SHORT]]);
        });

        it("made shorter while the field is read, and saved by the form meanwhile", async () => {
            const on = bench();
            const field = await readingLongText(on);

            field.controller.change({ markdown: SHORT });
            void field.controller.saved({ recordId: RECORD, columnText: SHORT_TEXT });
            await on.clock.advance(5000);

            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: SHORT, hints: [] });
            expect(draftRequests(on, 0)).toEqual([
                ["draft.save", 1, undefined, SHORT],
                ["draft.commit", 1, undefined, undefined],
            ]);
        });

        it("made shorter before the field was read again", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, SHORT);
            on.api.answer("field.read", FIELD_OVERSIZE);

            await field.controller.opened(input({ columnText: SHORT_TEXT }));
            await on.clock.advance(300);

            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: SHORT, hints: [] });
            // The answer names no version and no draft: the draft goes out once more, and the number counts on.
            expect(draftRequests(on, 0)).toEqual([
                ["draft.save", 1, 5, SHORT],
                ["draft.save", 2, undefined, SHORT],
            ]);
        });
    });

    it("does not have the column written while it is too long", async () => {
        const on = bench();
        const field = await loadedWith(on, `${HEAVY} ‹`);
        // The same text in another form: a field that is formatted would have it rewritten.
        const columnText = `${HEAVY} <`;
        expect(columnNeedsRewrite(columnText)).toBe(true);

        await field.controller.opened(input({ columnText }));

        expect(field.controller.snapshot).toMatchObject({ state: "tooLong", plainText: columnText, rewriteColumn: false });
    });

    it("gives way to the text something else wrote into the column", async () => {
        const on = bench();
        const field = await loadedWith(on, HEAVY);

        await field.controller.opened(input({ columnText: "von anderer Hand" }));

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", plainText: "von anderer Hand" });
        expect(field.controller.snapshot.hints.map((hint) => hint.kind)).toEqual(["outsideChange"]);
    });

    describe("leaves its whole text when the formatting is given up", () => {
        it("because a request says that the text is too long", async () => {
            const on = bench();
            const field = await loadedWith(on, EDITED);
            on.api.fault("createRecord", LATE, 1, "draft.commit").answer("draft.commit", rejected("MARKDOWN_TOO_LONG"));
            void field.controller.saved(SAVED);
            await on.clock.settle();

            field.controller.change({ markdown: LONG });
            await on.clock.advance(5000);

            expect(field.controller.snapshot).toMatchObject({ state: "plainText", markdown: null, plainText: LONG });
        });

        it("and the field is read again after that", async () => {
            const on = bench();
            const field = await loadedWith(on, EDITED);
            on.api
                .fault("createRecord", LATE, 1, "draft.commit")
                .answer("draft.commit", rejected("MARKDOWN_TOO_LONG"))
                .answer("field.read", FIELD_OVERSIZE);
            void field.controller.saved(SAVED);
            void field.controller.opened(input({ columnText: EDITED_TEXT }));
            await on.clock.settle();

            field.controller.change({ markdown: LONG });
            await on.clock.advance(5000);

            expect(field.controller.snapshot).toMatchObject({ state: "tooLong", markdown: null, plainText: LONG });
        });

        it("because a reading says so", async () => {
            const on = bench();
            const field = await loadedWith(on, EDITED);
            on.api
                .fault("createRecord", LATE, 1, "draft.commit")
                .answer("draft.commit", rejected("HASH_MISMATCH"))
                .answer("field.read", FIELD_OVERSIZE);
            void field.controller.saved(SAVED);
            await on.clock.settle();

            field.controller.change({ markdown: LONG });
            await on.clock.advance(5000);

            expect(field.controller.snapshot).toMatchObject({ state: "tooLong", markdown: null, plainText: LONG });
        });

        it("because the field is off", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.fault("createRecord", LATE, 1, "draft.save").answer("draft.save", rejected("COLUMN_NOT_ENABLED"));
            await changeAndWait(on, field, EDITED);

            field.controller.change({ markdown: LONG });
            await on.clock.advance(5000);

            expect(field.controller.snapshot).toMatchObject({ state: "unavailable", markdown: null, plainText: LONG });
        });

        it("because another field turned the page off", async () => {
            const on = bench();
            const field = await loadedWith(on, LONG);
            const other = makeField(on);
            on.api.answer("settings.read", rejected("KEY_INDEX_INACTIVE"));

            await other.controller.load(input({ recordId: OTHER_RECORD }));

            expect(field.controller.snapshot).toMatchObject({ state: "unavailable", markdown: null, plainText: LONG });
        });
    });

    it("is not taken for the text of the draft before it when the form does not say what it saved", async () => {
        const on = bench();
        const field = await loadedWith(on, EDITED);
        field.controller.change({ markdown: LONG });
        const mark = on.api.calls.length;

        await field.controller.saved({ recordId: RECORD, columnText: null });

        // The column holds the long text by now, so the draft of the text before it cannot become the version.
        expect(draftRequests(on, mark)).toEqual([]);
    });

    it("is not kept in a record it does not belong to", async () => {
        const on = bench();
        const field = await loadedWith(on, HEAVY);

        await field.controller.opened(input({ recordId: OTHER_RECORD, columnText: STORED_TEXT }));

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", plainText: STORED_TEXT });
    });
});

describe("a text the editor reports as plain text because it cannot read its Markdown", () => {
    const bench = useBench();
    const LONGER = `${LONG} und mehr`;

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it.each([
        ["after shorter Markdown", (field: FieldUnderTest) => field.controller.change({ markdown: EDITED })],
        ["after Markdown that is too long", (field: FieldUnderTest) => field.controller.change({ markdown: LONG })],
    ])("stays the user's when a reading waited for a save: %s", async (_what, before) => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, EDITED);
        on.api.fault("createRecord", LATE, 1, "draft.commit");
        void field.controller.saved(SAVED);
        before(field);
        void field.controller.opened(input({ columnText: field.controller.snapshot.markdown }));
        await on.clock.advance(500);

        field.controller.change({ plainText: LONGER });
        await on.clock.advance(5000);

        expect(field.controller.snapshot).toMatchObject({ state: "tooLong", markdown: null, plainText: LONGER });
        expect(field.controller.snapshot.hints).toEqual([]);
    });

    it("stays the user's when the page is turned off", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, LONG);
        field.controller.change({ plainText: LONGER });
        const other = makeField(on);
        on.api.answer("settings.read", rejected("KEY_INDEX_INACTIVE"));

        await other.controller.load(input({ recordId: OTHER_RECORD }));

        expect(field.controller.snapshot).toMatchObject({ state: "unavailable", markdown: null, plainText: LONGER });
    });

    it("stays the user's while the last Markdown that could be read is stored", async () => {
        const on = bench();
        const field = await loadedField(on);
        field.controller.change({ markdown: EDITED });
        field.controller.change({ plainText: LONG });

        await on.clock.advance(300);

        expect(on.api.sent("draft.save").map((row) => row[COLUMN.markdown])).toEqual([EDITED]);
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", plainText: LONG });
        const mark = on.api.calls.length;
        // The form saved the long text: what is stored has another one, so nothing becomes the version.
        await field.controller.saved({ recordId: RECORD, columnText: null });
        expect(draftRequests(on, mark)).toEqual([]);
    });

    it("stays the user's when somebody else's version is found after a commit", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, EDITED);
        on.api
            .fault("createRecord", LATE, 1, "draft.commit")
            .answer("draft.commit", rejected("VERSION_CONFLICT"))
            .answer("field.read", {
                ...withResult(FIELD_CURRENT, { version: 9 }),
                outputColumns: { [COLUMN.markdown]: "*Hallo* Welt" },
            });
        void field.controller.saved(SAVED);
        await on.clock.settle();

        field.controller.change({ plainText: "Hallo liebe Welt" });
        await on.clock.advance(5000);

        expect(field.controller.snapshot).toMatchObject({ markdown: "*Hallo* liebe Welt", plainText: "Hallo liebe Welt" });
    });

    it("is no change from outside when the field is read again, and has its formatting once it is read", async () => {
        const on = bench();
        const field = await loadedField(on);
        field.controller.change({ plainText: "Hallo liebe Welt" });

        await field.controller.opened(input({ columnText: "Hallo liebe Welt" }));
        expect(field.controller.snapshot).toMatchObject({
            state: "formatted",
            markdown: "**Hallo** liebe Welt",
            plainText: "Hallo liebe Welt",
            hints: [],
        });
        await on.clock.advance(300);
        expect(on.api.sent("draft.save").map((row) => row[COLUMN.markdown])).toEqual(["**Hallo** liebe Welt"]);
    });

    it("is the user's no more once it has its formatting: another text after that is a change from outside", async () => {
        const on = bench();
        on.api.fault("createRecord", LATE, 1, "field.read");
        const field = makeField(on);
        void field.controller.load(input());
        await on.clock.settle();
        field.controller.change({ plainText: "Hallo liebe Welt" });
        await on.clock.advance(5000);
        expect(field.controller.snapshot).toMatchObject({ markdown: "**Hallo** liebe Welt", hints: [] });
        await field.controller.saved({ recordId: RECORD, columnText: "Hallo liebe Welt" });

        // Somebody else's version, whose text the form does not hold yet.
        on.api.answer("field.read", {
            ...withResult(FIELD_CURRENT, { version: 9 }),
            outputColumns: { [COLUMN.markdown]: "*Hallo* Erde" },
        });
        await field.controller.opened(input({ columnText: "Hallo liebe Welt" }));

        expect(field.controller.snapshot.hints).toMatchObject([{ kind: "outsideChange" }]);
    });

    it("gives way to the Markdown the editor reports next", async () => {
        const on = bench();
        const field = await loadedField(on);
        field.controller.change({ plainText: LONG });

        await changeAndWait(on, field, EDITED);

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: EDITED, plainText: EDITED_TEXT });
        const mark = on.api.calls.length;
        await field.controller.saved(SAVED);
        expect(draftRequests(on, mark)).toEqual([["draft.commit", 1, 5, undefined]]);
    });
});
