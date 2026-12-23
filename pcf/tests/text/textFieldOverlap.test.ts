import { PLAIN_TEXT_RULES_VERSION } from "../../src/domain/plainText";
import { plainTextHash } from "../../src/domain/plainTextHash";
import { COLUMN, LIMITS } from "../../src/services/text/contract";
import type { FakeAnswer, FakeFault } from "../../src/services/text/fake/fakeTextWebApi";
import { doneAnswer, withResult } from "./support/contractFiles";
import {
    FIELD_CURRENT,
    NOT_SENT,
    OTHER_RECORD,
    OTHER_USER,
    RECORD,
    STORED_TEXT,
    answerAsUsual,
    draftSaved,
    input,
    loadedField,
    rejected,
    useBench,
} from "./support/harness";
import type { Bench, FieldUnderTest } from "./support/harness";
import { plainTextOf } from "./support/reread";
import { EDITED, EDITED_TEXT, changeAndWait, draftRequests, kindsSince } from "./support/stage";

/**
 * What the editor reports overlaps with what is under way: the field is read
 * again before the last reading is through, the form saves while an older
 * draft is under way, the user types on before it is the turn of what was
 * saved. Nothing of it is lost, and nothing is committed for a text the form
 * did not save.
 */

const LATE: FakeFault = { takesEffect: true, answer: "late", delayMilliseconds: 1000 };
const SAVED = { recordId: RECORD, columnText: EDITED_TEXT };
/** The formatting of these cannot be told from the version and the text alone. */
const STRONG = "**Hallo** neue **Welt**";
const FORMATTED = "**Hallo** *Welt*";
const FOREIGN = "*Hallo* Welt";
const NEWER = "**Hallo** neueste *Welt*";
const NEWER_TEXT = "Hallo neueste Welt";
const NEWEST = "**Hallo** allerneueste Welt";
const NOT_STORED = { kind: "notStored", reaction: "keepAndSendWithNextChange", code: null };
const BOUND = doneAnswer("draft.bind", (result) => result.committed === true);

/** A valid version that belongs to its text, as a reading shows it. */
function versionRead(markdown: string, change: Readonly<Record<string, unknown>> = {}): FakeAnswer {
    return {
        ...withResult(FIELD_CURRENT, { storedHash: plainTextHash(plainTextOf(markdown)), ...change }),
        outputColumns: { [COLUMN.markdown]: markdown },
    };
}

/** The next request of this kind goes out, and nobody ever hears of it. */
function lose(on: Bench, kind: string): void {
    on.api.fault("createRecord", NOT_SENT, 2, kind).fault("retrieveRecord", NOT_SENT, 2, kind);
}

function hintKinds(field: FieldUnderTest): readonly string[] {
    return field.controller.snapshot.hints.map((hint) => hint.kind);
}

describe("a reading that is overtaken by the next one", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it("passes a stored draft on: it stays the Markdown of the field and is committed once the form saves", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, STRONG);
        const again = versionRead("**Hallo** Welt", { draftSequence: 1 });
        on.api.answer("field.read", again).answer("field.read", again);
        const mark = on.api.calls.length;

        void field.controller.opened(input({ columnText: EDITED_TEXT }));
        void field.controller.opened(input({ columnText: EDITED_TEXT }));
        expect(field.controller.snapshot).toMatchObject({ state: "loading", commitPending: true });
        await on.clock.settle();

        expect(field.controller.snapshot).toMatchObject({
            state: "formatted",
            markdown: STRONG,
            hints: [],
            commitPending: true,
        });
        await field.controller.saved(SAVED);
        await on.clock.advance(1000);
        expect(draftRequests(on, mark)).toEqual([["draft.commit", 1, 5, undefined]]);
    });

    it("passes a change on that no draft has stored, with what was said about it", async () => {
        const on = bench();
        const field = await loadedField(on);
        lose(on, "draft.save");
        await changeAndWait(on, field, STRONG);

        void field.controller.opened(input({ columnText: EDITED_TEXT }));
        void field.controller.opened(input({ columnText: EDITED_TEXT }));
        void field.controller.opened(input({ columnText: EDITED_TEXT }));
        await on.clock.settle();

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: STRONG, hints: [NOT_STORED] });
    });

    it("keeps the Markdown also when the field cannot be read the second time", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, STRONG);

        void field.controller.opened(input({ columnText: EDITED_TEXT }));
        // The first one is under way when the second one is called.
        await Promise.resolve();
        lose(on, "field.read");
        void field.controller.opened(input({ columnText: EDITED_TEXT }));
        await on.clock.settle();

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: STRONG, commitPending: true });
        expect(hintKinds(field)).toEqual(["notStored"]);
    });

    it("knows the drafts of the session nobody heard of, too", async () => {
        const on = bench();
        const field = await loadedField(on);
        lose(on, "draft.save");
        await changeAndWait(on, field, STRONG);
        on.api.answer("draft.save", rejected("LIMIT_DRAFTS"));
        await changeAndWait(on, field, NEWER);
        const own = versionRead(STRONG, { version: 6, draftSequence: 1 });
        on.api.answer("field.read", own).answer("field.read", own);

        void field.controller.opened(input({ columnText: NEWER_TEXT }));
        void field.controller.opened(input({ columnText: NEWER_TEXT }));
        await on.clock.settle();

        expect(field.controller.snapshot).toMatchObject({ markdown: NEWER });
        expect(hintKinds(field)).toEqual(["notStored"]);
    });

    it("passes the formatting of a record that is not saved on, and the draft that is to be bound", async () => {
        const on = bench();
        const field = await loadedField(on, { recordId: null });
        await changeAndWait(on, field, STRONG);
        on.api.answer("draft.bind", BOUND);
        const mark = on.api.calls.length;

        void field.controller.opened(input({ recordId: null, columnText: EDITED_TEXT }));
        void field.controller.opened(input({ recordId: null, columnText: EDITED_TEXT }));
        await on.clock.settle();
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: STRONG, hints: [] });
        await field.controller.saved(SAVED);

        expect(kindsSince(on, mark)).toEqual(["draft.bind"]);
    });

    it("passes on what the user typed meanwhile, as their change and not as one from outside", async () => {
        const on = bench();
        const field = await loadedField(on);

        void field.controller.opened(input());
        field.controller.change({ plainText: EDITED_TEXT });
        void field.controller.opened(input({ columnText: EDITED_TEXT }));
        await on.clock.settle();

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", plainText: EDITED_TEXT, hints: [] });
        await on.clock.advance(300);
        expect(on.api.sent("draft.save")).toHaveLength(1);
    });

    it("does not take a text for the user's that is not what they typed", async () => {
        const on = bench();
        const field = await loadedField(on);

        void field.controller.opened(input());
        field.controller.change({ plainText: EDITED_TEXT });
        void field.controller.opened(input({ columnText: NEWER_TEXT }));
        await on.clock.settle();

        expect(field.controller.snapshot).toMatchObject({ plainText: NEWER_TEXT });
        expect(hintKinds(field)).toEqual(["outsideChange"]);
        await on.clock.advance(300);
        expect(on.api.sent("draft.save")).toEqual([]);
    });

    it("passes nothing on to another record", async () => {
        const on = bench();
        const field = await loadedField(on);
        lose(on, "draft.save");
        await changeAndWait(on, field, STRONG);

        void field.controller.opened(input({ columnText: EDITED_TEXT }));
        void field.controller.opened(input({ recordId: OTHER_RECORD }));
        await on.clock.settle();

        expect(field.controller.snapshot).toMatchObject({ markdown: "**Hallo** Welt", hints: [], commitPending: false });
    });

    it("passes nothing on once it is through: what the next one takes over is what it found", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, STRONG);
        const foreign = versionRead(FOREIGN, { version: 9, actorUserId: OTHER_USER });
        on.api.answer("field.read", foreign).answer("field.read", foreign);

        await field.controller.opened(input());
        await field.controller.opened(input());

        expect(field.controller.snapshot).toMatchObject({ markdown: FOREIGN, hints: [], commitPending: false });
    });
});

describe("a field that is left while it is read again", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    /** The field holds a draft, and the reading that was asked for has no answer yet. */
    async function whileReading(on: Bench, markdown: string, matchesStored: boolean): Promise<FieldUnderTest> {
        const field = await loadedField(on);
        on.api
            .answer("draft.save", draftSaved(matchesStored))
            .answer("draft.commit", rejected("COMMIT_DENIED"))
            .answer("field.read", versionRead("**Hallo** Welt", { draftSequence: 1 }));
        await changeAndWait(on, field, markdown);
        on.api.answer("draft.commit", doneAnswer("draft.commit"));
        on.api.fault("createRecord", LATE, 1, "field.read");
        void field.controller.opened(input({ columnText: plainTextOf(markdown) }));
        await on.clock.settle();
        expect(field.controller.snapshot.state).toBe("loading");
        return field;
    }

    it.each([
        ["another text", STRONG, false],
        ["only another formatting, and its commit was refused before", FORMATTED, true],
    ])("still has the draft committed that the form saved: %s", async (_what, markdown, matchesStored) => {
        const on = bench();
        const field = await whileReading(on, markdown, matchesStored);
        expect(field.controller.snapshot.commitPending).toBe(true);
        const mark = on.api.calls.length;

        void field.controller.saved({ recordId: RECORD, columnText: plainTextOf(markdown) });
        field.controller.dispose();
        await on.clock.advance(3_600_000);

        expect(draftRequests(on, mark)).toEqual([["draft.commit", 1, 5, undefined]]);
    });

    it("brings the plain text in that the user typed since, and has it committed when the form saved it", async () => {
        const on = bench();
        const field = await whileReading(on, STRONG, false);
        const mark = on.api.calls.length;

        field.controller.change({ plainText: NEWER_TEXT });
        void field.controller.saved({ recordId: RECORD, columnText: NEWER_TEXT });
        field.controller.dispose();
        await on.clock.advance(3_600_000);

        const requests = draftRequests(on, mark);
        expect(requests.map(([kind, sequence, version]) => [kind, sequence, version])).toEqual([
            ["draft.save", 2, 5],
            ["draft.commit", 2, 5],
        ]);
        expect(plainTextOf(String(requests[0]?.[3]))).toBe(NEWER_TEXT);
        expect(requests[0]?.[3]).toContain("**Hallo**");
    });
});

describe("a newer version of somebody else that is found when the field is read again", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    async function withDraft(on: Bench): Promise<{ field: FieldUnderTest; mark: number }> {
        const field = await loadedField(on);
        await changeAndWait(on, field, STRONG);
        return { field, mark: on.api.calls.length };
    }

    it.each([
        ["with the same rules", PLAIN_TEXT_RULES_VERSION],
        ["with other rules", PLAIN_TEXT_RULES_VERSION + 1],
    ])("takes over the text the user has not saved yet, and that is stored as their change: %s", async (_which, rulesVersion) => {
        const on = bench();
        const { field, mark } = await withDraft(on);
        on.api.answer("field.read", versionRead(FOREIGN, { version: 6, draftSequence: 1, rulesVersion, actorUserId: OTHER_USER }));

        await field.controller.opened(input({ columnText: EDITED_TEXT }));

        const { markdown } = field.controller.snapshot;
        expect(plainTextOf(markdown ?? "")).toBe(EDITED_TEXT);
        expect(markdown).toContain("*Hallo*");
        expect(markdown).not.toContain("**");
        // It is not said to be a change from outside.
        expect(field.controller.snapshot).toMatchObject({ plainText: EDITED_TEXT, hints: [{ kind: "otherVersion" }] });
        await on.clock.advance(300);
        expect(draftRequests(on, mark)).toEqual([["draft.save", 2, 6, markdown]]);
        // The draft of before would fit the text the form saves, and is not the one that becomes the version.
        await field.controller.saved(SAVED);
        expect(draftRequests(on, mark).slice(1)).toEqual([["draft.commit", 2, 6, undefined]]);
    });

    it("is shown with the change something else wrote into the column, and that is said and not stored", async () => {
        const on = bench();
        const { field, mark } = await withDraft(on);
        on.api.answer("field.read", versionRead(FOREIGN, { version: 6, draftSequence: 1, actorUserId: OTHER_USER }));

        await field.controller.opened(input({ columnText: `${STORED_TEXT} heute` }));

        expect(field.controller.snapshot).toMatchObject({ plainText: `${STORED_TEXT} heute`, commitPending: false });
        expect(hintKinds(field)).toEqual(["otherVersion", "outsideChange"]);
        await on.clock.advance(3_600_000);
        expect(draftRequests(on, mark)).toEqual([]);
    });

    it("has what the user typed meanwhile brought in as their change", async () => {
        const on = bench();
        const { field, mark } = await withDraft(on);
        on.api
            .answer("field.read", versionRead(FOREIGN, { version: 6, draftSequence: 1, actorUserId: OTHER_USER }))
            .fault("createRecord", LATE, 1, "field.read");
        void field.controller.opened(input({ columnText: EDITED_TEXT }));
        await on.clock.settle();
        field.controller.change({ plainText: NEWER_TEXT });

        await on.clock.advance(1300);

        expect(field.controller.snapshot).toMatchObject({ plainText: NEWER_TEXT, hints: [{ kind: "otherVersion" }] });
        expect(draftRequests(on, mark)).toEqual([["draft.save", 2, 6, field.controller.snapshot.markdown]]);
    });
});

describe("a save whose change has to wait for its turn", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    /** The first draft is under way, the form saves the change after it, and the user types on. */
    async function savedMeanwhile(on: Bench, columnText: string | null, recordId: string | null = RECORD): Promise<{
        field: FieldUnderTest;
        mark: number;
    }> {
        const field = await loadedField(on, { recordId });
        const mark = on.api.calls.length;
        on.api.fault("createRecord", LATE, 1, "draft.save");
        await changeAndWait(on, field, STRONG);
        field.controller.change({ markdown: NEWER });
        void field.controller.saved({ recordId: RECORD, columnText });
        field.controller.change({ markdown: NEWEST });
        return { field, mark };
    }

    it.each([
        ["the form names the text", NEWER_TEXT],
        ["the text is not known", null],
    ])("stores and commits that change, and the newer one after it: %s", async (_which, columnText) => {
        const on = bench();
        const { field, mark } = await savedMeanwhile(on, columnText);

        await on.clock.advance(3_600_000);

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 1, 5, STRONG],
            ["draft.save", 2, 5, NEWER],
            ["draft.commit", 2, 5, undefined],
            ["draft.save", 3, 6, NEWEST],
        ]);
        expect(field.controller.snapshot).toMatchObject({ markdown: NEWEST, hints: [], commitPending: true });
    });

    it("does the same for a record that was new, with one bind", async () => {
        const on = bench();
        on.api.answer("draft.bind", BOUND);
        const { field, mark } = await savedMeanwhile(on, NEWER_TEXT, null);

        await on.clock.advance(3_600_000);

        const version = BOUND.result?.version;
        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 1, undefined, STRONG],
            ["draft.save", 2, undefined, NEWER],
            ["draft.bind", undefined, undefined, undefined],
            ["draft.save", 3, version, NEWEST],
        ]);
        expect(on.api.sent("draft.save").map((row) => row[COLUMN.recordId])).toEqual([undefined, undefined, RECORD]);
        expect(field.controller.snapshot).toMatchObject({ markdown: NEWEST, hints: [] });
    });

    it("binds the draft of the text the form saved, and stores the newer change under the record", async () => {
        const on = bench();
        on.api.answer("draft.bind", BOUND);
        const field = await loadedField(on, { recordId: null });
        const mark = on.api.calls.length;
        await changeAndWait(on, field, STRONG);
        field.controller.change({ markdown: NEWER });

        await field.controller.saved(SAVED);

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 1, undefined, STRONG],
            ["draft.bind", undefined, undefined, undefined],
            ["draft.save", 2, BOUND.result?.version, NEWER],
        ]);
    });

    it.each([
        ["that may no longer be written", rejected("HOST_NOT_WRITABLE")],
        ["whose drafts have to wait", rejected("LIMIT_DRAFTS")],
        ["that is off", rejected("COLUMN_NOT_ENABLED")],
        ["that is plain text now", rejected("MARKDOWN_TOO_LONG")],
    ])("sends neither for a field %s", async (_which, answer) => {
        const on = bench();
        on.api.answer("draft.save", answer);
        const { mark } = await savedMeanwhile(on, NEWER_TEXT);

        await on.clock.advance(3_600_000);

        expect(draftRequests(on, mark)).toEqual([["draft.save", 1, 5, STRONG]]);
    });

    it("stores it, and commits nothing, when the form saved another text", async () => {
        const on = bench();
        const field = await loadedField(on);
        const mark = on.api.calls.length;
        field.controller.change({ markdown: STRONG });

        await field.controller.saved({ recordId: RECORD, columnText: "von anderer Hand" });
        await on.clock.settle();

        expect(draftRequests(on, mark)).toEqual([["draft.save", 1, 5, STRONG]]);
        expect(field.controller.snapshot).toMatchObject({ markdown: STRONG, hints: [], commitPending: true });
    });

    it("sends one draft and not two when only the formatting changed since the last one", async () => {
        const on = bench();
        const field = await loadedField(on);
        const mark = on.api.calls.length;
        await changeAndWait(on, field, EDITED);
        field.controller.change({ markdown: STRONG });

        await field.controller.saved(SAVED);

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 1, 5, EDITED],
            ["draft.save", 2, 5, STRONG],
            ["draft.commit", 2, 5, undefined],
        ]);
    });
});

describe("a draft that is not there any more", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it("is not committed again and again: the next change stores", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, STRONG);
        on.api.answer("draft.commit", rejected("DRAFT_NOT_FOUND"));
        await field.controller.saved(SAVED);
        expect(field.controller.snapshot).toMatchObject({ markdown: STRONG });
        expect(hintKinds(field)).toEqual(["notStored"]);
        const mark = on.api.calls.length;

        await changeAndWait(on, field, NEWER);
        expect(draftRequests(on, mark)).toEqual([["draft.save", 2, 5, NEWER]]);
    });

    it("is stored anew when the form saves again, and that one is committed", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, STRONG);
        on.api.answer("draft.commit", rejected("DRAFT_NOT_FOUND"));
        await field.controller.saved(SAVED);
        // Worth finding out whether the form saves: the formatting is nowhere but here.
        expect(field.controller.snapshot.commitPending).toBe(true);
        const mark = on.api.calls.length;

        await field.controller.saved(SAVED);

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 2, 5, STRONG],
            ["draft.commit", 2, 5, undefined],
        ]);
        expect(field.controller.snapshot).toMatchObject({ markdown: STRONG, hints: [], commitPending: false });
    });

    it("leaves the formatting in the field when that is read again: it is nowhere else", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, STRONG);
        on.api.answer("draft.commit", rejected("DRAFT_NOT_FOUND"));
        await field.controller.saved(SAVED);

        await field.controller.opened(input({ columnText: EDITED_TEXT }));

        expect(field.controller.snapshot).toMatchObject({ markdown: STRONG, commitPending: true });
        expect(hintKinds(field)).toContain("notStored");
    });

    it("can still be committed when it is there and the commit was refused", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, STRONG);
        on.api
            .answer("draft.commit", rejected("COMMIT_DENIED"))
            .answer("field.read", versionRead("**Hallo** Welt", { draftSequence: 1 }));
        await field.controller.saved(SAVED);
        expect(field.controller.snapshot.commitPending).toBe(true);
        const mark = on.api.calls.length;

        await field.controller.saved(SAVED);

        expect(draftRequests(on, mark)).toEqual([["draft.commit", 1, 5, undefined]]);
    });

    it("is stored once more when the field is read again and names none", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, STRONG);
        const mark = on.api.calls.length;

        await field.controller.opened(input({ columnText: EDITED_TEXT }));
        await on.clock.advance(300);

        expect(draftRequests(on, mark)).toEqual([["draft.save", 2, 5, STRONG]]);
        expect(field.controller.snapshot).toMatchObject({ markdown: STRONG, hints: [], commitPending: true });
    });

    it("does not replace one of another window: that is settled when the form saves", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, STRONG);
        on.api.answer("field.read", versionRead("**Hallo** Welt", { draftSequence: 4 }));
        const mark = on.api.calls.length;

        await field.controller.opened(input({ columnText: EDITED_TEXT }));
        await on.clock.advance(3_600_000);

        expect(draftRequests(on, mark)).toEqual([]);
        expect(field.controller.snapshot).toMatchObject({ markdown: STRONG, commitPending: true });
    });

    it("leaves nothing outstanding when what takes its place has to wait for a later time", async () => {
        const on = bench();
        const field = await loadedField(on);
        // The first commit has no answer, and neither has the reading after it.
        await changeAndWait(on, field, EDITED);
        lose(on, "draft.commit");
        lose(on, "field.read");
        await field.controller.saved(SAVED);
        await changeAndWait(on, field, NEWER);
        on.api.answer("draft.save", rejected("LIMIT_DRAFTS"));
        await changeAndWait(on, field, NEWEST);
        // The form saves the text of the second draft, and the first one turns out to be the version.
        on.api
            .answer("draft.commit", rejected("VERSION_CONFLICT"))
            .answer("field.read", versionRead(EDITED, { version: 6, draftSequence: 2 }));
        const mark = on.api.calls.length;

        await field.controller.saved({ recordId: RECORD, columnText: NEWER_TEXT });

        expect(kindsSince(on, mark)).toEqual(["draft.commit", "field.read"]);
        expect(field.controller.snapshot).toMatchObject({ markdown: NEWEST, commitPending: false });
        expect(field.snapshots[field.snapshots.length - 1]?.commitPending).toBe(false);
        await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
    });
});
