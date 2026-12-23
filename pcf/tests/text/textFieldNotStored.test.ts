import { plainTextHash } from "../../src/domain/plainTextHash";
import { COLUMN, LIMITS } from "../../src/services/text/contract";
import type { FakeAnswer, FakeFault } from "../../src/services/text/fake/fakeTextWebApi";
import { doneAnswer, withResult } from "./support/contractFiles";
import {
    FIELD_CURRENT,
    NOT_SENT,
    OTHER_RECORD,
    RECORD,
    answerAsUsual,
    draftSaved,
    exception,
    input,
    loadedField,
    rejected,
    useBench,
} from "./support/harness";
import type { Bench, FieldUnderTest } from "./support/harness";
import { EDITED, EDITED_TEXT, changeAndWait, draftRequests, kindsSince } from "./support/stage";

/**
 * Formatting that is in no draft goes out once more when the form saves and
 * when the field is left: once for each of them, and not where nothing may be
 * sent or a later time was named.
 */

const LATE: FakeFault = { takesEffect: true, answer: "late", delayMilliseconds: 1000 };
const SAVED = { recordId: RECORD, columnText: EDITED_TEXT };
const NEWER = "**Hallo** neueste Welt";
const HOUR = 3_600_000;

type Occasion = (field: FieldUnderTest) => void;

const OCCASIONS: readonly (readonly [string, Occasion])[] = [
    [
        "the form saves",
        (field) => {
            void field.controller.saved(SAVED);
        },
    ],
    [
        "the user leaves the field",
        (field) => {
            field.controller.leave();
        },
    ],
    [
        "the form shows another record",
        (field) => {
            void field.controller.load(input({ recordId: OTHER_RECORD, columnText: "" }));
        },
    ],
    [
        "the control ends",
        (field) => {
            field.controller.dispose();
        },
    ],
];

/** The next request of this kind goes out, and nobody ever hears of it. */
function lose(on: Bench, kind: string): void {
    on.api.fault("createRecord", NOT_SENT, 2, kind).fault("retrieveRecord", NOT_SENT, 2, kind);
}

/** The drafts that went out since, by number: one the transport repeated counts once. */
function draftsSince(on: Bench, mark: number): readonly unknown[] {
    return draftRequests(on, mark)
        .filter(([kind]) => kind === "draft.save")
        .map(([, sequence, , markdown]) => [sequence, markdown]);
}

function hintKinds(field: FieldUnderTest): readonly string[] {
    return field.controller.snapshot.hints.map((hint) => hint.kind);
}

/** The field is still empty of versions: a stale one for a column that something else wrote. */
function staleFor(text: string): FakeAnswer {
    return withResult(FIELD_CURRENT, { stale: true, storedHash: plainTextHash(text), draftSequence: 1 });
}

describe.each(OCCASIONS)("formatting that is not stored, when %s", (_when, occasion) => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    /** A field with a change whose draft ended so. Without an answer nobody heard of it. */
    async function withFailedDraft(on: Bench, answer: FakeAnswer | null = null): Promise<FieldUnderTest> {
        const field = await loadedField(on);
        if (answer === null) {
            lose(on, "draft.save");
        } else {
            on.api.answer("draft.save", answer);
        }
        await changeAndWait(on, field, EDITED);
        expect(hintKinds(field)).toEqual(["notStored"]);
        return field;
    }

    async function draftsOnce(on: Bench, field: FieldUnderTest): Promise<readonly unknown[]> {
        const mark = on.api.calls.length;
        occasion(field);
        await on.clock.advance(HOUR);
        return draftsSince(on, mark);
    }

    it.each([
        ["nobody heard of its draft", null],
        ["its draft was refused", exception("PROTOCOL_KIND")],
    ])("goes out once more after %s", async (_how, answer) => {
        const on = bench();
        const field = await withFailedDraft(on, answer);
        // It does not go out by itself, however long that takes.
        const mark = on.api.calls.length;
        await on.clock.advance(HOUR);
        expect(kindsSince(on, mark)).toEqual([]);

        expect(await draftsOnce(on, field)).toEqual([[2, EDITED]]);
    });

    it("goes out no more than once, also when that fails again", async () => {
        const on = bench();
        const field = await withFailedDraft(on);
        lose(on, "draft.save");

        expect(await draftsOnce(on, field)).toEqual([[2, EDITED]]);
    });

    it("is not sent again when it is stored", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, EDITED);

        expect(await draftsOnce(on, field)).toEqual([]);
    });

    it("is not sent again when the draft that is under way arrives", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.fault("createRecord", LATE, 1, "draft.save");
        await changeAndWait(on, field, EDITED);
        expect(on.api.sent("draft.save")).toHaveLength(1);

        expect(await draftsOnce(on, field)).toEqual([]);
    });

    it("goes out once more when the draft that is under way is refused", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.answer("draft.save", exception("PROTOCOL_KIND")).fault("createRecord", LATE, 1, "draft.save");
        await changeAndWait(on, field, EDITED);
        expect(on.api.sent("draft.save")).toHaveLength(1);

        expect(await draftsOnce(on, field)).toEqual([[2, EDITED]]);
    });

    it.each([
        ["a later time was named", rejected("LIMIT_DRAFTS"), "formatted"],
        ["no draft is taken for the field", rejected("HOST_NOT_WRITABLE"), "formatted"],
        ["the field is off", rejected("COLUMN_NOT_ENABLED"), "unavailable"],
        ["the page is off", rejected("KEY_INDEX_INACTIVE"), "unavailable"],
    ])("stays where it is when %s", async (_how, answer, state) => {
        const on = bench();
        const field = await loadedField(on);
        on.api.answer("draft.save", answer);
        await changeAndWait(on, field, EDITED);
        expect(field.controller.snapshot).toMatchObject({ state, commitPending: false });
        // Also once the later time has come: then it takes a new change.
        await on.clock.advance(LIMITS.retryLaterSeconds * 1000 + 1);

        expect(await draftsOnce(on, field)).toEqual([]);
    });

    it("stays where it is when the field may only be read by now", async () => {
        const on = bench();
        const field = await withFailedDraft(on);
        await field.controller.opened(input({ columnText: EDITED_TEXT, readOnly: true }));
        expect(field.controller.snapshot).toMatchObject({ state: "readOnly", markdown: EDITED, commitPending: false });

        expect(await draftsOnce(on, field)).toEqual([]);
    });

    it("stays where it is while it is too long", async () => {
        const on = bench();
        const field = await withFailedDraft(on);
        field.controller.change({ markdown: "x".repeat(LIMITS.markdownMaxLength + 1) });
        expect(field.controller.snapshot).toMatchObject({ state: "tooLong", commitPending: false });

        expect(await draftsOnce(on, field)).toEqual([]);
    });

    it("goes out as the user left it, not as it was refused", async () => {
        const on = bench();
        const field = await withFailedDraft(on);
        field.controller.change({ markdown: NEWER });

        expect(await draftsOnce(on, field)).toEqual([[2, NEWER]]);
    });

    it("goes out in line with a column that something else wrote", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, EDITED);
        const text = `${EDITED_TEXT} heute`;
        on.api.answer("field.read", staleFor(text));
        await field.controller.opened(input({ columnText: text }));
        expect(field.controller.snapshot).toMatchObject({ markdown: `${EDITED} heute`, commitPending: true });
        const mark = on.api.calls.length;
        await on.clock.advance(HOUR);
        expect(kindsSince(on, mark)).toEqual([]);

        expect(await draftsOnce(on, field)).toEqual([[2, `${EDITED} heute`]]);
    });

    it("goes out in line with such a column also when the field could not be read again", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, EDITED);
        const text = `${EDITED_TEXT} heute`;
        on.api.answer("field.read", exception("LIMIT_REQUESTS"));
        await field.controller.opened(input({ columnText: text }));
        expect(field.controller.snapshot).toMatchObject({ markdown: `${EDITED} heute`, commitPending: true });

        expect(await draftsOnce(on, field)).toEqual([[2, `${EDITED} heute`]]);
    });

    it("is nobody's to send while the user has not changed the field", async () => {
        const on = bench();
        const field = await loadedField(on);
        const text = "ganz anders";
        on.api.answer("field.read", withResult(staleFor(text), { draftSequence: 3 }));
        await field.controller.opened(input({ columnText: text }));
        expect(field.controller.snapshot.commitPending).toBe(false);

        expect(await draftsOnce(on, field)).toEqual([]);
    });
});

describe("formatting that is not stored, for each occasion", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it("goes out with every one until it is stored, and the hint ends then", async () => {
        const on = bench();
        const field = await loadedField(on);
        lose(on, "draft.save");
        await changeAndWait(on, field, EDITED);
        expect(field.controller.snapshot.commitPending).toBe(true);
        const mark = on.api.calls.length;

        lose(on, "draft.save");
        field.controller.leave();
        // Asking twice for the same occasion is asking once.
        field.controller.leave();
        await on.clock.settle();
        expect(draftsSince(on, mark)).toEqual([[2, EDITED]]);
        expect(hintKinds(field)).toEqual(["notStored"]);

        field.controller.leave();
        await on.clock.settle();
        expect(draftsSince(on, mark)).toEqual([
            [2, EDITED],
            [3, EDITED],
        ]);
        expect(field.controller.snapshot).toMatchObject({ hints: [], commitPending: true });

        field.controller.leave();
        await field.controller.saved(SAVED);
        expect(draftRequests(on, mark).slice(2)).toEqual([["draft.commit", 3, 5, undefined]]);
        expect(field.controller.snapshot).toMatchObject({ markdown: EDITED, hints: [], commitPending: false });
    });

    it("becomes the version at once when the form saved its text", async () => {
        const on = bench();
        const field = await loadedField(on);
        lose(on, "draft.save");
        await changeAndWait(on, field, EDITED);
        const mark = on.api.calls.length;

        await field.controller.saved(SAVED);

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 2, 5, EDITED],
            ["draft.commit", 2, 5, undefined],
        ]);
        expect(field.controller.snapshot).toMatchObject({ markdown: EDITED, hints: [], commitPending: false });
    });

    it("is stored and not committed when the form saved another text", async () => {
        const on = bench();
        const field = await loadedField(on);
        lose(on, "draft.save");
        await changeAndWait(on, field, EDITED);
        const mark = on.api.calls.length;

        await field.controller.saved({ recordId: RECORD, columnText: "ein anderer Text" });

        expect(draftRequests(on, mark)).toEqual([["draft.save", 2, 5, EDITED]]);
        expect(field.controller.snapshot).toMatchObject({ markdown: EDITED, hints: [], commitPending: true });
    });
});

describe("formatting of a record that was new, after its bind was not done", () => {
    const bench = useBench();
    const NEW = { recordId: null, columnText: "" };
    const NOT_BOUND = withResult(FIELD_CURRENT, { version: 0, draftSequence: 0, state: "none" });

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it("is not in a draft of the record: it is stored for that and committed when the form saves again", async () => {
        const on = bench();
        const field = await loadedField(on, NEW);
        await changeAndWait(on, field, EDITED);
        on.api.answer("draft.bind", rejected("BIND_DENIED")).answer("field.read", NOT_BOUND);
        await field.controller.saved(SAVED);
        expect(field.controller.snapshot).toMatchObject({ markdown: EDITED, commitPending: true });
        expect(hintKinds(field)).toEqual(["notStored"]);
        const mark = on.api.calls.length;

        await field.controller.saved(SAVED);

        expect(kindsSince(on, mark)).toEqual(["draft.save", "draft.commit"]);
        expect(on.api.sent("draft.save").at(-1)).toMatchObject({ [COLUMN.recordId]: RECORD, [COLUMN.markdown]: EDITED });
        expect(field.controller.snapshot).toMatchObject({ hints: [], commitPending: false });
    });

    it("is not in a draft of the record either when the second bind is refused with a code", async () => {
        const on = bench();
        const field = await loadedField(on, NEW);
        await changeAndWait(on, field, EDITED);
        lose(on, "draft.bind");
        on.api.answer("field.read", NOT_BOUND).answer("draft.bind", rejected("BIND_DENIED"));
        await field.controller.saved(SAVED);
        expect(on.api.sentKinds.slice(-2)).toEqual(["field.read", "draft.bind"]);
        const mark = on.api.calls.length;

        await field.controller.saved(SAVED);

        expect(kindsSince(on, mark)).toEqual(["draft.save", "draft.commit"]);
    });

    it("is bound with its next save when it could not be stored under the preliminary id before", async () => {
        const on = bench();
        const field = await loadedField(on, NEW);
        lose(on, "draft.save");
        await changeAndWait(on, field, EDITED);
        on.api.answer("draft.bind", doneAnswer("draft.bind", (result) => result.committed === true));
        const mark = on.api.calls.length;

        await field.controller.saved(SAVED);

        expect(kindsSince(on, mark)).toEqual(["draft.save", "draft.bind"]);
        expect(on.api.sent("draft.save").at(-1)?.[COLUMN.recordId]).not.toBe(RECORD);
        expect(field.controller.snapshot).toMatchObject({ hints: [], commitPending: false });
    });

    it("goes out in line with the column when the form of the new record is shown again", async () => {
        const on = bench();
        const field = await loadedField(on, NEW);
        on.api.answerAlways("draft.save", draftSaved(false));
        await changeAndWait(on, field, EDITED);
        await field.controller.opened(input({ recordId: null, columnText: `${EDITED_TEXT} heute` }));
        expect(field.controller.snapshot).toMatchObject({ markdown: `${EDITED} heute`, commitPending: true });
        const mark = on.api.calls.length;

        field.controller.leave();
        await on.clock.settle();

        expect(draftsSince(on, mark)).toEqual([[2, `${EDITED} heute`]]);
    });
});
