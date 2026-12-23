import { applyOutsideChange } from "../../src/domain/outsideChanges";
import type { OutsideChangeResult } from "../../src/domain/outsideChanges";
import { PLAIN_TEXT_RULES_VERSION, readMarkdown } from "../../src/domain/plainText";
import { plainTextHash } from "../../src/domain/plainTextHash";
import { COLUMN, LIMITS } from "../../src/services/text/contract";
import type { FakeAnswer, FakeFault } from "../../src/services/text/fake/fakeTextWebApi";
import { readField } from "../../src/services/text/requests";
import { doneAnswer, withResult } from "./support/contractFiles";
import {
    FIELD_CURRENT,
    FIELD_NONE,
    FIELD_OVERSIZE,
    FIELD_STALE,
    FIELD_WITHHELD,
    NOT_SENT,
    OTHER_USER,
    RECORD,
    STORED_MARKDOWN,
    STORED_TEXT,
    UNANSWERED,
    answerAsUsual,
    committed,
    draftSaved,
    exception,
    input,
    loadedField,
    makeField,
    rejected,
    useBench,
} from "./support/harness";
import type { Bench, FieldUnderTest } from "./support/harness";
import { plainTextOf } from "./support/reread";
import { EDITED, EDITED_TEXT, changeAndWait, kindsSince } from "./support/stage";

/**
 * What the user made of the Markdown and no draft has stored exists nowhere
 * but in the control. Reading the field again within the same form keeps it,
 * and so does everything else that is not a newer version of somebody else.
 */

const LATE: FakeFault = { takesEffect: true, answer: "late", delayMilliseconds: 1000 };
const SAVED = { recordId: RECORD, columnText: EDITED_TEXT };
/** The stored text with another formatting. */
const FORMATTED = "**Hallo** *Welt*";
const FOREIGN = "*Hallo* Welt";
const NEWER = "**Hallo** neueste Welt";
const NEWER_TEXT = "Hallo neueste Welt";
const NOT_STORED = { kind: "notStored", reaction: "keepAndSendWithNextChange", code: null };

function last<T>(items: readonly T[]): T | undefined {
    return items[items.length - 1];
}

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

describe("the Markdown a reading hands on", () => {
    it.each([
        ["windows", "**eins**\r\n*zwei*\r\n\r\ndrei"],
        ["old Mac", "**eins**\r*zwei*\r\rdrei"],
        ["the same", "**eins**\n*zwei*\n\ndrei"],
    ])("has the line ends drafts are sent with, whatever the column has: %s", (_name, markdown) => {
        expect(
            readField({ kind: "done", result: FIELD_CURRENT.result ?? {}, outputColumns: { [COLUMN.markdown]: markdown } })
        ).toMatchObject({ state: "version", markdown: "**eins**\n*zwei*\n\ndrei" });
    });
});

describe("a version of several lines that comes back with other line ends", () => {
    const bench = useBench();
    const LINES = "**Hallo**\n*Welt*";
    const LINES_TEXT = "Hallo\nWelt";
    const returned = (markdown: string, change: Readonly<Record<string, unknown>>): FakeAnswer => ({
        ...versionRead(markdown, change),
        outputColumns: { [COLUMN.markdown]: markdown.replace(/\n/g, "\r\n") },
    });

    it("is known as the session's own after a commit nobody heard of", async () => {
        const on = bench();
        answerAsUsual(on);
        const field = await loadedField(on);
        await changeAndWait(on, field, LINES);
        const mark = on.api.calls.length;
        lose(on, "draft.commit");
        on.api.answer("field.read", returned(LINES, { version: 6 }));

        await field.controller.saved({ recordId: RECORD, columnText: LINES_TEXT });

        expect(kindsSince(on, mark)).toEqual(["draft.commit", "field.read"]);
        expect(field.controller.snapshot).toMatchObject({ markdown: LINES, hints: [], commitPending: false });
    });

    it("is known as an earlier draft of the session, too", async () => {
        const on = bench();
        answerAsUsual(on);
        const field = await loadedField(on);
        await changeAndWait(on, field, LINES);
        lose(on, "draft.commit");
        lose(on, "field.read");
        await field.controller.saved({ recordId: RECORD, columnText: LINES_TEXT });
        on.api
            .answer("draft.save", draftSaved(true))
            .answer("draft.commit", rejected("VERSION_CONFLICT"))
            .answer("field.read", returned(LINES, { version: 6 }));

        await changeAndWait(on, field, "*Hallo*\n**Welt**");

        expect(field.controller.snapshot).toMatchObject({ markdown: "*Hallo*\n**Welt**", hints: [] });
        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.version]: 6 });
    });
});

describe("a change no draft has stored, when the field is read again", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    /** A field with a change whose draft nobody heard of. */
    async function withUnstored(on: Bench, markdown = EDITED): Promise<FieldUnderTest> {
        const field = await loadedField(on);
        lose(on, "draft.save");
        await changeAndWait(on, field, markdown);
        expect(field.controller.snapshot).toMatchObject({ markdown, hints: [NOT_STORED] });
        return field;
    }

    it("stays, and so does what is said about it; the next change stores all of it", async () => {
        const on = bench();
        const field = await withUnstored(on);
        const mark = on.api.calls.length;

        await field.controller.opened(input({ columnText: EDITED_TEXT }));

        expect(field.controller.snapshot).toMatchObject({
            state: "formatted",
            markdown: EDITED,
            plainText: EDITED_TEXT,
            hints: [NOT_STORED],
        });
        // The version that was read is the one it was made from: nothing is sent for it unasked.
        await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
        expect(kindsSince(on, mark)).toEqual(["field.read"]);
        await changeAndWait(on, field, NEWER);
        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.sequence]: 2, [COLUMN.version]: 5, [COLUMN.markdown]: NEWER });
        expect(field.controller.snapshot.hints).toEqual([]);
    });

    it("says so already while the field is loading", async () => {
        const on = bench();
        const field = await withUnstored(on);

        const opened = field.controller.opened(input({ columnText: EDITED_TEXT }));
        expect(field.controller.snapshot).toMatchObject({ state: "loading", hints: [NOT_STORED] });
        await opened;
    });

    it("stays also when the field is read twice in between", async () => {
        const on = bench();
        const field = await withUnstored(on);

        await field.controller.opened(input({ columnText: EDITED_TEXT }));
        await field.controller.opened(input({ columnText: EDITED_TEXT }));

        expect(field.controller.snapshot).toMatchObject({ markdown: EDITED, hints: [NOT_STORED] });
    });

    it("is brought in line with the column when something else wrote that meanwhile, and is not stored unasked", async () => {
        const on = bench();
        const field = await withUnstored(on);
        const mark = on.api.calls.length;
        const text = `${EDITED_TEXT} heute`;
        on.api.answer("field.read", withResult(FIELD_STALE, { version: 5, storedHash: plainTextHash(text) }));

        await field.controller.opened(input({ columnText: text }));

        expect(field.controller.snapshot).toMatchObject({ markdown: `${EDITED} heute`, plainText: text });
        expect(hintKinds(field)).toEqual(["notStored", "outsideChange"]);
        await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
        expect(kindsSince(on, mark)).toEqual(["field.read"]);
    });

    it("goes on over a version of the session's own: the draft did arrive, and was caught up", async () => {
        const on = bench();
        const field = await loadedField(on);
        // The first draft is stored, the second one is refused for now.
        await changeAndWait(on, field, EDITED);
        on.api.answer("draft.save", rejected("LIMIT_DRAFTS"));
        await changeAndWait(on, field, NEWER);
        on.api.answer("field.read", versionRead(EDITED, { version: 6, draftSequence: 1 }));

        await field.controller.opened(input({ columnText: NEWER_TEXT }));

        expect(field.controller.snapshot).toMatchObject({ markdown: NEWER, plainText: NEWER_TEXT });
        expect(hintKinds(field)).toEqual(["notStored"]);
        await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
        await changeAndWait(on, field, `${NEWER}!`);
        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.version]: 6, [COLUMN.sequence]: 3 });
    });

    it("is stored after all when the version is that very Markdown: nothing is left to say", async () => {
        const on = bench();
        const field = await withUnstored(on);
        on.api.answer("field.read", versionRead(EDITED, { version: 6, draftSequence: 1 }));

        await field.controller.opened(input({ columnText: EDITED_TEXT }));

        expect(field.controller.snapshot).toMatchObject({ markdown: EDITED, hints: [] });
        // And it is not taken for unstored any longer: the next version that is read is simply shown.
        on.api.answer("field.read", versionRead(FOREIGN, { version: 7, actorUserId: OTHER_USER }));
        await field.controller.opened(input());
        expect(field.controller.snapshot).toMatchObject({ markdown: FOREIGN, hints: [] });
    });

    it("goes on over the draft nobody heard of, once that is the version", async () => {
        const on = bench();
        const field = await withUnstored(on);
        on.api.answer("draft.save", rejected("LIMIT_DRAFTS"));
        lose(on, "draft.save");
        await changeAndWait(on, field, NEWER);
        on.api.answer("field.read", versionRead(NEWER, { version: 6, draftSequence: 2 }));
        // Typed on while nothing could be sent.
        field.controller.change({ markdown: `${NEWER}!` });
        const opened = field.controller.opened(input({ columnText: `${NEWER_TEXT}!` }));
        await on.clock.settle();
        await opened;

        expect(field.controller.snapshot).toMatchObject({ markdown: `${NEWER}!` });
        expect(hintKinds(field)).not.toContain("otherVersion");
    });

    it("goes on over any of the drafts nobody heard of, not only the last one", async () => {
        const on = bench();
        const field = await withUnstored(on);
        lose(on, "draft.save");
        await changeAndWait(on, field, NEWER);
        on.api.answer("draft.save", exception("PROTOCOL_KIND"));
        await changeAndWait(on, field, `${NEWER}!`);
        on.api.answer("field.read", versionRead(EDITED, { version: 6, draftSequence: 1 }));

        await field.controller.opened(input({ columnText: `${NEWER_TEXT}!` }));

        expect(field.controller.snapshot).toMatchObject({ markdown: `${NEWER}!` });
        expect(hintKinds(field)).toEqual(["notStored"]);
    });

    it("goes on over such a draft also when an earlier reading did not find it yet", async () => {
        const on = bench();
        const field = await withUnstored(on);
        on.api.answer("draft.save", exception("PROTOCOL_KIND"));
        await changeAndWait(on, field, NEWER);
        await field.controller.opened(input({ columnText: NEWER_TEXT }));
        expect(field.controller.snapshot).toMatchObject({ markdown: NEWER });
        on.api.answer("field.read", versionRead(EDITED, { version: 6, draftSequence: 1 }));

        await field.controller.opened(input({ columnText: NEWER_TEXT }));

        expect(field.controller.snapshot).toMatchObject({ markdown: NEWER });
        expect(hintKinds(field)).toEqual(["notStored"]);
    });

    it("gives way to a newer version of somebody else, with a word about it", async () => {
        const on = bench();
        const field = await withUnstored(on, FORMATTED);
        const mark = on.api.calls.length;
        on.api.answer("field.read", versionRead(FOREIGN, { version: 8, actorUserId: OTHER_USER }));

        await field.controller.opened(input());

        expect(field.controller.snapshot).toMatchObject({
            state: "formatted",
            markdown: FOREIGN,
            hints: [{ kind: "otherVersion" }],
        });
        await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
        expect(kindsSince(on, mark)).toEqual(["field.read"]);
        // From here on it is the version that counts.
        await field.controller.opened(input());
        expect(field.controller.snapshot.hints).toEqual([]);
        await changeAndWait(on, field, FORMATTED);
        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.version]: 5 });
    });

    it("stays over a field that has no version", async () => {
        const on = bench();
        on.api.answer("field.read", FIELD_NONE);
        const field = await loadedField(on);
        on.api.answer("draft.save", rejected("LIMIT_DRAFTS")).answer("field.read", FIELD_NONE);
        await changeAndWait(on, field, EDITED);

        await field.controller.opened(input({ columnText: EDITED_TEXT }));

        expect(field.controller.snapshot).toMatchObject({ markdown: EDITED, hints: [{ kind: "notStored", reaction: "later" }] });
    });

    it("is given up with the rest of the formatting when the column turned out too long", async () => {
        const on = bench();
        const field = await withUnstored(on);
        on.api.answer("field.read", FIELD_OVERSIZE);

        const columnText = `${EDITED_TEXT} ${"x".repeat(LIMITS.markdownMaxLength)}`;
        await field.controller.opened(input({ columnText }));

        expect(field.controller.snapshot).toMatchObject({ state: "tooLong", markdown: null, plainText: columnText, hints: [] });
    });

    it("does not outlive the form: a field that is loaded anew shows what is stored", async () => {
        const on = bench();
        const field = await withUnstored(on);

        await field.controller.load(input());

        expect(field.controller.snapshot).toMatchObject({ markdown: STORED_MARKDOWN, hints: [] });
    });

    it("stays with its own field: another record or another column shows what is stored there", async () => {
        const on = bench();
        const field = await withUnstored(on);

        await field.controller.opened(input({ recordId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }));

        expect(field.controller.snapshot).toMatchObject({ markdown: STORED_MARKDOWN, hints: [] });
    });

    it("is not kept once it was the valid version: what is read then is what holds", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.answer("draft.save", draftSaved(true));
        await changeAndWait(on, field, FORMATTED);
        expect(on.api.sent("draft.commit")).toHaveLength(1);
        on.api.answer("field.read", versionRead(FOREIGN, { version: 9, actorUserId: OTHER_USER }));

        await field.controller.opened(input());

        expect(field.controller.snapshot).toMatchObject({ markdown: FOREIGN, hints: [] });
    });

    it.each([
        ["nobody answers", [], null],
        ["it is refused for a limit", [exception("LIMIT_REQUESTS")], "LIMIT_REQUESTS"],
    ] as const)("stays also when the field cannot be read because %s", async (_why, answers, code) => {
        const on = bench();
        const field = await withUnstored(on);
        answers.forEach((answer) => on.api.answer("field.read", answer));
        if (answers.length === 0) {
            lose(on, "field.read");
        }

        await field.controller.opened(input({ columnText: EDITED_TEXT }));

        expect(field.controller.snapshot).toMatchObject({
            state: "formatted",
            markdown: EDITED,
            hints: [{ kind: "notStored", reaction: "keepAndHint", code }],
        });
        // The base and the count are what they were.
        await changeAndWait(on, field, NEWER);
        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.sequence]: 2, [COLUMN.version]: 5 });
    });
});

describe("a stored draft the form has not saved the text of, when the field is read again", () => {
    const bench = useBench();
    /** Its formatting cannot be told from the version and the text alone. */
    const STRONG = "**Hallo** neue **Welt**";

    beforeEach(() => {
        answerAsUsual(bench());
    });

    async function withDraft(on: Bench): Promise<FieldUnderTest> {
        const field = await loadedField(on);
        await changeAndWait(on, field, STRONG);
        expect(field.controller.snapshot).toMatchObject({ hints: [], commitPending: true });
        return field;
    }

    it("stays the Markdown of the field, and is committed once the form saves", async () => {
        const on = bench();
        const field = await withDraft(on);
        on.api.answer("field.read", versionRead(STORED_MARKDOWN, { draftSequence: 1 }));
        const mark = on.api.calls.length;

        await field.controller.opened(input({ columnText: EDITED_TEXT }));

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: STRONG, hints: [], commitPending: true });
        await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
        expect(kindsSince(on, mark)).toEqual(["field.read"]);
        await field.controller.saved(SAVED);
        expect(kindsSince(on, mark)).toEqual(["field.read", "draft.commit"]);
        expect(last(on.api.sent("draft.commit"))).toMatchObject({ [COLUMN.sequence]: 1, [COLUMN.version]: 5 });
        expect(field.controller.snapshot).toMatchObject({ markdown: STRONG, commitPending: false });
    });

    it.each<[string, (field: FieldUnderTest, columnText: string) => void, readonly string[]]>([
        [
            "the form saves",
            (field, columnText) => {
                void field.controller.saved({ recordId: RECORD, columnText });
            },
            ["draft.save", "draft.commit"],
        ],
        [
            "the user leaves the field",
            (field) => {
                field.controller.leave();
            },
            ["draft.save"],
        ],
        [
            "the control ends",
            (field) => {
                field.controller.dispose();
            },
            ["draft.save"],
        ],
    ])("keeps its formatting when something else wrote the column, which is stored only when %s", async (_when, act, sent) => {
        const on = bench();
        const field = await withDraft(on);
        on.api.answer("field.read", versionRead(STORED_MARKDOWN, { draftSequence: 1 }));
        const text = `${EDITED_TEXT} heute`;

        await field.controller.opened(input({ columnText: text }));

        const { markdown } = field.controller.snapshot;
        expect(field.controller.snapshot).toMatchObject({ plainText: text });
        expect(markdown).toContain("**Hallo** neue **Welt");
        expect(hintKinds(field)).toEqual(["outsideChange"]);
        let mark = on.api.calls.length;
        await on.clock.advance(3_600_000);
        expect(kindsSince(on, mark)).toEqual([]);

        // Reading the field once more changes nothing about that, and it is still said.
        on.api.answer("field.read", versionRead(STORED_MARKDOWN, { draftSequence: 1 }));
        await field.controller.opened(input({ columnText: text }));
        expect(field.controller.snapshot).toMatchObject({ markdown, plainText: text });
        expect(field.controller.snapshot.hints).toMatchObject([{ kind: "outsideChange", stored: false }]);
        mark = on.api.calls.length;

        act(field, text);
        await on.clock.settle();

        expect(kindsSince(on, mark)).toEqual(sent);
        expect(last(on.api.sent("draft.save"))).toMatchObject({
            [COLUMN.sequence]: 2,
            [COLUMN.version]: 5,
            [COLUMN.markdown]: markdown,
        });
    });

    it("goes on with the hint about a change from outside until its Markdown is the version, and not longer", async () => {
        const on = bench();
        const field = await withDraft(on);
        const text = `${EDITED_TEXT} heute`;
        const readAgain = async (draftSequence: number, markdown = STORED_MARKDOWN, version = 5): Promise<void> => {
            on.api.answer("field.read", versionRead(markdown, { version, draftSequence }));
            await field.controller.opened(input({ columnText: text }));
        };
        await readAgain(1);
        field.controller.leave();
        await on.clock.settle();
        const { markdown } = field.controller.snapshot;
        expect(on.api.sent("draft.save")).toHaveLength(2);

        // A draft holds it, and that is not the valid version yet.
        await readAgain(2);
        expect(field.controller.snapshot.hints).toMatchObject([{ kind: "outsideChange", stored: false }]);
        await field.controller.saved({ recordId: RECORD, columnText: text });
        expect(field.controller.snapshot.hints).toMatchObject([{ kind: "outsideChange", stored: true }]);

        // What the user makes of it after that is a change of theirs, and the one from outside is through.
        lose(on, "draft.save");
        const own = `${String(markdown)} **neu**`;
        await changeAndWait(on, field, own);
        await on.clock.advance(120_000);
        expect(hintKinds(field)).toEqual(["outsideChange", "notStored"]);
        on.api.answer("field.read", versionRead(String(markdown), { version: 6, draftSequence: 2 }));
        await field.controller.opened(input({ columnText: plainTextOf(own) }));
        expect(field.controller.snapshot.markdown).toBe(own);
        expect(hintKinds(field)).toEqual(["notStored"]);
    });

    it.each([
        ["is the version by now", (markdown: string) => versionRead(markdown, { version: 6, draftSequence: 2 }), "formatted"],
        ["is not handed over any more", () => FIELD_WITHHELD, "readOnly"],
    ])("does not say of a change from outside that only this session has it, when its Markdown %s", async (_what, answer, state) => {
        const on = bench();
        const field = await withDraft(on);
        const text = `${EDITED_TEXT} heute`;
        on.api.answer("field.read", versionRead(STORED_MARKDOWN, { draftSequence: 1 }));
        await field.controller.opened(input({ columnText: text }));
        field.controller.leave();
        await on.clock.settle();
        const markdown = String(field.controller.snapshot.markdown);
        expect(hintKinds(field)).toEqual(["outsideChange"]);

        on.api
            .answer("field.read", answer(markdown))
            .fault("createRecord", { takesEffect: true, answer: "late", delayMilliseconds: 1000 }, 1, "field.read");
        void field.controller.opened(input({ columnText: text }));
        await on.clock.settle();
        field.controller.change({ markdown: `${markdown} **neu**` });
        await on.clock.advance(1000);

        expect(field.controller.snapshot.state).toBe(state);
        expect(hintKinds(field)).not.toContain("outsideChange");
    });

    it("is the version when the reading caught its commit up: nothing is outstanding any more", async () => {
        const on = bench();
        const field = await withDraft(on);
        on.api.answer("field.read", versionRead(STRONG, { version: 6, draftSequence: 1 }));

        await field.controller.opened(input({ columnText: EDITED_TEXT }));

        expect(field.controller.snapshot).toMatchObject({ markdown: STRONG, hints: [], commitPending: false });
        const mark = on.api.calls.length;
        await field.controller.saved(SAVED);
        expect(kindsSince(on, mark)).toEqual([]);
    });

    it("gives way to a newer version of somebody else, with a word about it", async () => {
        const on = bench();
        const field = await withDraft(on);
        on.api.answer("field.read", versionRead(FOREIGN, { version: 9, actorUserId: OTHER_USER }));

        await field.controller.opened(input());

        expect(field.controller.snapshot).toMatchObject({ markdown: FOREIGN, hints: [{ kind: "otherVersion" }], commitPending: false });
    });

    /** The first draft became the version unheard of, and the second one names the version before it. */
    async function readOverOwnVersion(on: Bench): Promise<{ field: FieldUnderTest; mark: number }> {
        const field = await loadedField(on);
        await changeAndWait(on, field, FORMATTED);
        lose(on, "draft.commit");
        lose(on, "field.read");
        await field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
        await changeAndWait(on, field, STRONG);
        const mark = on.api.calls.length;
        on.api.answer("field.read", versionRead(FORMATTED, { version: 6, draftSequence: 2 }));
        await field.controller.opened(input({ columnText: EDITED_TEXT }));
        expect(field.controller.snapshot).toMatchObject({ markdown: STRONG, hints: [] });
        return { field, mark };
    }

    it("is stored once more on top of an earlier commit of its own that took effect", async () => {
        const on = bench();
        const { field, mark } = await readOverOwnVersion(on);
        await on.clock.advance(300);

        expect(kindsSince(on, mark)).toEqual(["field.read", "draft.save"]);
        expect(last(on.api.sent("draft.save"))).toMatchObject({
            [COLUMN.sequence]: 3,
            [COLUMN.version]: 6,
            [COLUMN.markdown]: STRONG,
        });
        expect(field.controller.snapshot.commitPending).toBe(true);
    });

    it("is committed only as it was stored on top of that one, when the form saves right after", async () => {
        const on = bench();
        const { field, mark } = await readOverOwnVersion(on);

        await field.controller.saved(SAVED);
        await on.clock.settle();

        expect(kindsSince(on, mark)).toEqual(["field.read", "draft.save", "draft.commit"]);
        expect(last(on.api.sent("draft.commit"))).toMatchObject({ [COLUMN.sequence]: 3, [COLUMN.version]: 6 });
        expect(field.controller.snapshot.commitPending).toBe(false);
    });

    it("is stored on top of one once, and not again when its commit is refused for the next one", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, FORMATTED);
        await changeAndWait(on, field, STRONG);
        // Whoever stores it, an earlier state of the session is the version each time.
        on.api.answerAlways("draft.commit", rejected("VERSION_CONFLICT"));
        for (const version of [6, 7, 8, 9]) {
            on.api.answer("field.read", versionRead(FORMATTED, { version, draftSequence: version - 4 }));
        }
        const mark = on.api.calls.length;

        await field.controller.saved(SAVED);
        await on.clock.advance(3_600_000);

        expect(kindsSince(on, mark)).toEqual(["draft.commit", "field.read", "draft.save", "draft.commit", "field.read"]);
        expect(field.controller.snapshot).toMatchObject({ markdown: STRONG, commitPending: true });
        expect(field.controller.snapshot.hints).toMatchObject([{ kind: "notStored" }]);

        // The next occasion tries again.
        on.api.answerAlways("draft.commit", doneAnswer("draft.commit"));
        await field.controller.saved(SAVED);
        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.version]: 7, [COLUMN.markdown]: STRONG });
        expect(field.controller.snapshot).toMatchObject({ commitPending: false, hints: [] });
    });
});

describe("a field that cannot be read again", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it("keeps its Markdown and its stored draft: a save of the form still commits it", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, EDITED);
        on.api.answer("field.read", exception("LIMIT_REQUESTS"));
        await field.controller.opened(input({ columnText: EDITED_TEXT }));
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: EDITED, commitPending: true });
        const mark = on.api.calls.length;

        await field.controller.saved(SAVED);

        expect(kindsSince(on, mark)).toEqual(["draft.commit"]);
        expect(field.controller.snapshot).toMatchObject({ hints: [], commitPending: false });
    });

    it("says nothing about formatting while the user has not changed it", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.answer("field.read", exception("LIMIT_REQUESTS"));

        await field.controller.opened(input());

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: STORED_MARKDOWN, hints: [] });
    });

    it("takes in what the user typed while it was tried, without calling it a change from outside", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.answer("field.read", exception("LIMIT_REQUESTS")).fault("createRecord", LATE, 1, "field.read");
        const opened = field.controller.opened(input());
        await on.clock.settle();
        field.controller.change({ plainText: EDITED_TEXT });
        await on.clock.advance(1000);
        await opened;

        expect(field.controller.snapshot).toMatchObject({ markdown: EDITED, plainText: EDITED_TEXT });
        expect(hintKinds(field)).toEqual(["notStored"]);
        await on.clock.advance(300);
        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.markdown]: EDITED, [COLUMN.version]: 5 });
    });

    it.each(["COLUMN_NOT_ENABLED", "HOST_NOT_READABLE"])("is off all the same when it is refused with %s", async (code) => {
        const on = bench();
        const field = await loadedField(on);
        on.api.answer("field.read", rejected(code));

        await field.controller.opened(input());

        expect(field.controller.snapshot).toMatchObject({ state: "unavailable", markdown: null, plainText: STORED_TEXT });
    });

    it("stays readable only where it was", async () => {
        const on = bench();
        const field = await loadedField(on, { readOnly: true });
        on.api.answer("field.read", exception("LIMIT_REQUESTS"));

        await field.controller.opened(input({ readOnly: false }));

        expect(field.controller.snapshot.state).toBe("readOnly");
    });

    it("is plain text when it was never read before", async () => {
        const on = bench();
        on.api.answer("field.read", exception("LIMIT_REQUESTS"));
        const field = await loadedField(on);

        expect(field.controller.snapshot).toMatchObject({ state: "plainText", markdown: null });
    });
});

describe("a later time that was named for the drafts of a field", () => {
    const bench = useBench();

    it("still holds after the field was read again", async () => {
        const on = bench();
        answerAsUsual(on);
        const field = await loadedField(on);
        on.api.answer("draft.save", rejected("LIMIT_DRAFTS"));
        await changeAndWait(on, field, EDITED);
        await field.controller.opened(input({ columnText: EDITED_TEXT }));

        expect(await changeAndWait(on, field, NEWER)).toEqual([]);
        await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
        expect(await changeAndWait(on, field, `${NEWER}!`)).toEqual(["draft.save"]);
    });

    it("ends with the form", async () => {
        const on = bench();
        answerAsUsual(on);
        const field = await loadedField(on);
        on.api.answer("draft.save", rejected("LIMIT_DRAFTS"));
        await changeAndWait(on, field, EDITED);
        await field.controller.load(input());

        expect(await changeAndWait(on, field, NEWER)).toEqual(["draft.save"]);
    });
});

describe("a text the core cannot bring in line", () => {
    const bench = useBench();
    const coreAnswering = (change: Partial<OutsideChangeResult>) => ({
        readMarkdown,
        applyOutsideChange: (markdown: string, plainText: string) => ({ ...applyOutsideChange(markdown, plainText), ...change }),
    });

    it.each([
        ["is too long", "too-long", "tooLong", []],
        ["cannot be read back", "unreadable", "plainText", ["outsideChange"]],
    ] as const)("stays what the user typed while the field was loading when it %s", async (_how, reason, state, hints) => {
        const on = bench();
        answerAsUsual(on);
        on.api.fault("createRecord", LATE, 1, "field.read");
        const field = makeField(on, { core: coreAnswering({ projection: null, outcome: "replaced", reason }) });
        const loading = field.controller.load(input());
        await on.clock.settle();
        field.controller.change({ plainText: "Getippt" });
        await on.clock.advance(1000);
        await loading;

        expect(field.controller.snapshot).toMatchObject({ state, markdown: null, plainText: "Getippt" });
        // The snapshot the editor was told carries it, too, and the reason is named although the change was the user's.
        expect(last(field.snapshots)).toMatchObject({ state, plainText: "Getippt" });
        expect(hintKinds(field)).toEqual(hints);
    });
});

describe("what the user types while the field is loading", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it("has the formatting back at once when it shortened a text that was too long", async () => {
        const on = bench();
        on.api.answer("field.read", FIELD_OVERSIZE).fault("createRecord", LATE, 1, "field.read");
        const field = makeField(on);
        const loading = field.controller.load(input({ columnText: "x".repeat(LIMITS.markdownMaxLength + 1) }));
        await on.clock.settle();
        field.controller.change({ plainText: "Kurz" });
        await on.clock.advance(1000);
        await loading;

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: "Kurz", plainText: "Kurz" });
        await on.clock.advance(300);
        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.markdown]: "Kurz" });
    });

    it("leaves a text that is still too long as plain text", async () => {
        const on = bench();
        on.api.answer("field.read", FIELD_OVERSIZE).fault("createRecord", LATE, 1, "field.read");
        const field = makeField(on);
        const long = "x".repeat(LIMITS.markdownMaxLength + 1);
        const loading = field.controller.load(input({ columnText: `${long}y` }));
        await on.clock.settle();
        field.controller.change({ plainText: long });
        await on.clock.advance(1300);
        await loading;

        expect(field.controller.snapshot).toMatchObject({ state: "tooLong", markdown: null, plainText: long });
        expect(on.api.sent("draft.save")).toEqual([]);
    });

    it("is not replaced by the text of a version with other rules", async () => {
        const on = bench();
        on.api
            .answer("field.read", withResult(FIELD_CURRENT, { rulesVersion: PLAIN_TEXT_RULES_VERSION + 1 }))
            .fault("createRecord", LATE, 1, "field.read");
        const field = makeField(on);
        const loading = field.controller.load(input());
        await on.clock.settle();
        field.controller.change({ plainText: EDITED_TEXT });
        await on.clock.advance(1000);
        await loading;

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: EDITED, plainText: EDITED_TEXT });
        await on.clock.advance(300);
        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.markdown]: EDITED });
    });
});

describe("a draft that is committed while the user types on", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it("is committed for the text the form saved although a newer change came while it was stored", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.fault("createRecord", LATE, 1, "draft.save");
        field.controller.change({ markdown: EDITED });
        void field.controller.saved(SAVED);
        await on.clock.settle();
        field.controller.change({ markdown: NEWER });
        await on.clock.advance(1000);

        expect(on.api.sent("draft.commit")).toMatchObject([{ [COLUMN.sequence]: 1 }]);
        expect(on.api.sent("draft.save").map((row) => [row[COLUMN.sequence], row[COLUMN.version]])).toEqual([
            [1, 5],
            [2, 6],
        ]);
        expect(field.controller.snapshot).toMatchObject({ markdown: NEWER, commitPending: true });
    });

    it("is not committed when it does not belong to the text the form saved", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.fault("createRecord", LATE, 1, "draft.save");
        field.controller.change({ markdown: EDITED });
        void field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
        await on.clock.settle();
        field.controller.change({ markdown: NEWER });
        await on.clock.advance(1000);

        expect(on.api.sent("draft.commit")).toEqual([]);
        expect(on.api.sent("draft.save")).toHaveLength(2);
    });

    it("does not follow a refused commit with a draft of its own: the newer change is one already", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.fault("createRecord", LATE, 1, "draft.save").answer("draft.commit", rejected("DRAFT_OUTDATED", { sequence: 7 }));
        field.controller.change({ markdown: EDITED });
        void field.controller.saved(SAVED);
        await on.clock.settle();
        field.controller.change({ markdown: NEWER });
        await on.clock.advance(1000);

        expect(on.api.sent("draft.save").map((row) => [row[COLUMN.sequence], row[COLUMN.markdown]])).toEqual([
            [1, EDITED],
            [8, NEWER],
        ]);
        expect(on.api.sent("draft.commit")).toHaveLength(1);
    });

    it("commits nothing for a field that has become plain text meanwhile", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, EDITED);
        on.api.answer("draft.save", rejected("MARKDOWN_TOO_LONG"));
        await changeAndWait(on, field, NEWER);
        expect(field.controller.snapshot).toMatchObject({ state: "plainText", commitPending: false });
        const mark = on.api.calls.length;

        await field.controller.saved(SAVED);

        expect(kindsSince(on, mark)).toEqual([]);
    });

    it("keeps the hint about a newer change that is not stored when an older draft becomes the version", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, EDITED);
        lose(on, "draft.save");
        await changeAndWait(on, field, NEWER);
        expect(field.controller.snapshot.hints).toEqual([NOT_STORED]);

        // The form saved the older text: its draft is committed. The newer change goes out once more, and
        // nobody hears of that one either.
        lose(on, "draft.save");
        const mark = on.api.calls.length;
        await field.controller.saved(SAVED);

        expect(kindsSince(on, mark)).toEqual(["draft.commit", "draft.save"]);
        expect(on.api.sent("draft.commit")).toMatchObject([{ [COLUMN.sequence]: 1 }]);
        expect(field.controller.snapshot).toMatchObject({ markdown: NEWER, hints: [NOT_STORED] });
    });

    it("stores the Markdown on top of an earlier commit of its own, and commits no draft of before", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, FORMATTED);
        lose(on, "draft.commit");
        lose(on, "field.read");
        await field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
        // The next draft is stored, its commit refused: the earlier one did take effect. Storing once more fails.
        on.api
            .answer("draft.save", draftSaved(true))
            .answer("draft.commit", rejected("VERSION_CONFLICT"))
            .answer("field.read", versionRead(FORMATTED, { version: 6 }))
            .answer("draft.save", rejected("LIMIT_DRAFTS"));
        await changeAndWait(on, field, "*Hallo* **Welt**");
        expect(on.api.sent("draft.save")).toHaveLength(3);
        const mark = on.api.calls.length;

        // The draft before names a version that is not the last one any more: it is not sent to be committed.
        await field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });

        expect(kindsSince(on, mark)).toEqual([]);
        expect(field.controller.snapshot.commitPending).toBe(false);
    });
});

describe("what the form reports about a save", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it.each([
        ["no id", ""],
        ["another record", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"],
        ["no text for an id", null as unknown as string],
    ])("leaves the field and the change that is waiting alone when it names %s", async (_what, recordId) => {
        const on = bench();
        const field = await loadedField(on);
        field.controller.change({ markdown: EDITED });
        const before = field.controller.snapshot;

        await field.controller.saved({ recordId, columnText: "etwas anderes" });

        expect(field.controller.snapshot).toEqual(before);
        expect(on.api.sent("draft.save")).toEqual([]);
        // Its moment still comes.
        await on.clock.advance(300);
        expect(on.api.sent("draft.save")).toHaveLength(1);
    });

    it("takes the column at the moment it is told: what the user types after it is newer", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.fault("createRecord", LATE, 1, "draft.save");
        await changeAndWait(on, field, EDITED);

        void field.controller.saved(SAVED);
        expect(field.controller.snapshot.plainText).toBe(EDITED_TEXT);
        field.controller.change({ plainText: "Hallo neue Welt, weiter" });
        await on.clock.advance(1000);

        expect(field.controller.snapshot.plainText).toBe("Hallo neue Welt, weiter");
    });
});

describe("hints that would only flash up", () => {
    const bench = useBench();

    it("does not say that a draft is not stored while the one resend is still to come", async () => {
        const on = bench();
        answerAsUsual(on);
        const field = await loadedField(on);
        const told = field.snapshots.length;
        on.api.answer("draft.save", rejected("DRAFT_OUTDATED", { sequence: 7 })).answer("draft.save", draftSaved(false));

        await changeAndWait(on, field, EDITED);

        expect(on.api.sent("draft.save").map((row) => row[COLUMN.sequence])).toEqual([1, 8]);
        expect(field.snapshots.slice(told).flatMap((snapshot) => snapshot.hints)).toEqual([]);
    });

    it("says it with the first change, also with one that is made while the field is read again", async () => {
        const on = bench();
        answerAsUsual(on);
        const outside = "Hallo neue Welt";
        on.api
            .answer("field.read", withResult(FIELD_STALE, { storedHash: plainTextHash(outside) }))
            .answer("draft.save", rejected("HOST_NOT_WRITABLE"));
        const field = await loadedField(on, { columnText: outside });
        expect(hintKinds(field)).toEqual(["outsideChange"]);

        on.api.fault("createRecord", LATE, 1, "field.read");
        const opened = field.controller.opened(input({ columnText: outside }));
        await on.clock.settle();
        expect(hintKinds(field)).not.toContain("notStored");

        field.controller.change({ markdown: `${EDITED}!` });
        expect(hintKinds(field)).toContain("notStored");

        await on.clock.advance(1000);
        await opened;
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: `${EDITED}!` });
        expect(hintKinds(field)).toContain("notStored");
    });
});

describe("a form that is loaded anew while something is under way", () => {
    const bench = useBench();

    it("does not have a reading wait that was begun for the form before", async () => {
        const on = bench();
        answerAsUsual(on);
        const field = await loadedField(on);
        on.api.faultAlways("draft.save", UNANSWERED);
        field.controller.change({ markdown: EDITED });
        void field.controller.opened(input({ columnText: EDITED_TEXT }));
        await on.clock.settle();
        const next = input({ sourceField: "name" });
        await field.controller.load(next);
        expect(field.controller.snapshot.state).toBe("formatted");

        // Nothing of the new form is under way: it is read at once, and only once.
        void field.controller.opened(next);
        await on.clock.settle();
        expect(field.controller.snapshot.state).toBe("formatted");
        await on.clock.advance(3_600_000);
        expect(on.api.sent("field.read").map((row) => row[COLUMN.sourceField])).toEqual(["description", "name", "name"]);
    });

    it("counts what is under way for itself: a draft of the new form is waited for, one of the old form is not", async () => {
        const on = bench();
        answerAsUsual(on);
        const field = await loadedField(on);
        on.api.fault("createRecord", LATE, 1, "draft.save");
        await changeAndWait(on, field, EDITED);
        await field.controller.load(input({ sourceField: "name" }));
        on.api.fault("createRecord", LATE, 1, "draft.save").answer("draft.commit", committed(6));
        await changeAndWait(on, field, "*anders*");
        const mark = on.api.calls.length;

        const opened = field.controller.opened(input({ sourceField: "name", columnText: "anders" }));
        await on.clock.settle();
        expect(kindsSince(on, mark)).toEqual([]);
        await on.clock.advance(1000);
        await opened;

        expect(kindsSince(on, mark)).toEqual(["field.read"]);
        on.api.stopFaulting("draft.save");
        // The answer that was arranged for a commit is used up here.
        await field.controller.saved({ recordId: RECORD, columnText: "anders" });
    });
});
