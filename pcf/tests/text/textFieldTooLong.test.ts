import { columnNeedsRewrite } from "../../src/domain/plainText";
import { COLUMN, LIMITS } from "../../src/services/text/contract";
import type { FakeFault } from "../../src/services/text/fake/fakeTextWebApi";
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
 * nor a plain copy of its formatting takes its place.
 */

const LATE: FakeFault = { takesEffect: true, answer: "late", delayMilliseconds: 1000 };
const SAVED = { recordId: RECORD, columnText: EDITED_TEXT };
/** Too long as Markdown and as plain text. */
const LONG_TEXT = `Hallo ${"x".repeat(LIMITS.markdownMaxLength)}`;
const LONG = `**Hallo** ${"x".repeat(LIMITS.markdownMaxLength)}`;
/** Too long as Markdown only. */
const HEAVY_TEXT = `Hallo ${"x".repeat(LIMITS.markdownMaxLength - 8)}`;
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
            plainText: LONG_TEXT,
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

        expect(field.controller.snapshot).toMatchObject({ state: "tooLong", markdown: LONG, plainText: LONG_TEXT, hints: [] });
    });

    it("keeps its formatting when the field is only read again, and is stored once it is short enough", async () => {
        const on = bench();
        const field = await loadedWith(on, HEAVY);
        expect(field.controller.snapshot.state).toBe("tooLong");
        const { revision } = field.controller.snapshot;

        await field.controller.opened(input({ columnText: HEAVY_TEXT }));

        expect(field.controller.snapshot).toMatchObject({
            state: "tooLong",
            markdown: HEAVY,
            plainText: HEAVY_TEXT,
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

    it("does not have the column written while it is too long", async () => {
        const on = bench();
        const field = await loadedWith(on, `${HEAVY} \\<`);
        // The same text in another form: a field that is formatted would have it rewritten.
        const columnText = `${HEAVY_TEXT} <`;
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

            expect(field.controller.snapshot).toMatchObject({ state: "plainText", markdown: null, plainText: LONG_TEXT });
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

            expect(field.controller.snapshot).toMatchObject({ state: "tooLong", markdown: null, plainText: LONG_TEXT });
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

            expect(field.controller.snapshot).toMatchObject({ state: "tooLong", markdown: null, plainText: LONG_TEXT });
        });

        it("because the field is off", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.fault("createRecord", LATE, 1, "draft.save").answer("draft.save", rejected("COLUMN_NOT_ENABLED"));
            await changeAndWait(on, field, EDITED);

            field.controller.change({ markdown: LONG });
            await on.clock.advance(5000);

            expect(field.controller.snapshot).toMatchObject({ state: "unavailable", markdown: null, plainText: LONG_TEXT });
        });

        it("because another field turned the page off", async () => {
            const on = bench();
            const field = await loadedWith(on, LONG);
            const other = makeField(on);
            on.api.answer("settings.read", rejected("KEY_INDEX_INACTIVE"));

            await other.controller.load(input({ recordId: OTHER_RECORD }));

            expect(field.controller.snapshot).toMatchObject({ state: "unavailable", markdown: null, plainText: LONG_TEXT });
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
