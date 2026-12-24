import type { MentionPerson } from "../../src/domain/mentionTypes";
import { COLUMN, LIMITS } from "../../src/services/text/contract";
import type { FakeFault } from "../../src/services/text/fake/fakeTextWebApi";
import { doneAnswer } from "./support/contractFiles";
import {
    DANA,
    KIM,
    NOT_SENT,
    OTHER_RECORD,
    RECORD,
    STORED_MARKDOWN,
    STORED_TEXT,
    afterDraftDelay,
    answerAsUsual,
    draftSaved,
    input,
    loadedField,
    pick,
    rejected,
    settingsWith,
    useBench,
} from "./support/harness";
import type { Bench, FieldUnderTest } from "./support/harness";
import { plainTextOf } from "./support/reread";
import { EDITED, changeAndWait, draftRequests } from "./support/stage";

/**
 * What a save of the form brings out, whatever else is under way. Three rules
 * hold in every case: the last draft that goes out is the newest state; what
 * the form saved is stored and committed once; and nothing is committed for a
 * text the form did not save.
 */

const LATE: FakeFault = { takesEffect: true, answer: "late", delayMilliseconds: 1000 };
const HOUR = 3_600_000;
const FIRST = "**Hallo** neue *Welt*";
const SECOND = "**Hallo** neueste *Welt*";
const THIRD = "**Hallo** allerneueste Welt";
/** The text of `FIRST` with another formatting. */
const FIRST_REFORMATTED = "Hallo **neue** *Welt*";
const BOUND = doneAnswer("draft.bind", (result) => result.committed === true);
const BOUND_VERSION = BOUND.result?.version;

function saved(markdown: string): { recordId: string; columnText: string } {
    return { recordId: RECORD, columnText: plainTextOf(markdown) };
}

type GoOn = (on: Bench, field: FieldUnderTest) => void;

/** The field stays, or it is left right after the last call. */
const WAYS: readonly (readonly [string, GoOn])[] = [
    ["the field stays", () => undefined],
    [
        "the control ends",
        (_on, field) => {
            field.controller.dispose();
        },
    ],
    [
        "the form shows another record",
        (_on, field) => {
            void field.controller.load(input({ recordId: OTHER_RECORD }));
        },
    ],
];

describe.each(WAYS)("a change the form saved while an older draft was under way, and %s", (_way, goOn) => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
        bench().api.answerAlways("draft.bind", BOUND);
    });

    /** The first draft is under way; the change after it had its moment and waits for its turn when the form saves. */
    async function savedInTheQueue(
        on: Bench,
        { change = FIRST, typedOn = SECOND, columnText = plainTextOf(change), recordId = RECORD }: {
            change?: string;
            typedOn?: string;
            columnText?: string | null;
            recordId?: string | null;
        } = {}
    ): Promise<number> {
        const field = await loadedField(on, { recordId });
        const mark = on.api.calls.length;
        on.api.fault("createRecord", LATE, 1, "draft.save");
        await changeAndWait(on, field, EDITED);
        // Its moment passes: the task that stores it stands in the queue.
        await changeAndWait(on, field, change);
        void field.controller.saved({ recordId: RECORD, columnText });
        field.controller.change({ markdown: typedOn });
        goOn(on, field);
        await on.clock.advance(HOUR);
        return mark;
    }

    it.each([
        ["the form names the text", plainTextOf(FIRST)],
        ["the text is not known", null],
    ])("is stored and committed once, and the newest state comes last: %s", async (_which, columnText) => {
        const on = bench();
        const mark = await savedInTheQueue(on, { columnText });

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 1, 5, EDITED],
            ["draft.save", 2, 5, FIRST],
            ["draft.commit", 2, 5, undefined],
            ["draft.save", 3, 6, SECOND],
        ]);
    });

    it("is stored and bound once for a record that was new, and the newest state comes last", async () => {
        const on = bench();
        const mark = await savedInTheQueue(on, { recordId: null });

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 1, undefined, EDITED],
            ["draft.save", 2, undefined, FIRST],
            ["draft.bind", undefined, undefined, undefined],
            ["draft.save", 3, BOUND_VERSION, SECOND],
        ]);
    });

    it("is committed once also when the user changed nothing but the formatting since", async () => {
        const on = bench();
        // The column holds the text from the moment the form saved it.
        on.api.answer("draft.save", draftSaved(false)).answerAlways("draft.save", draftSaved(true));
        const mark = await savedInTheQueue(on, { typedOn: FIRST_REFORMATTED });

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 1, 5, EDITED],
            ["draft.save", 2, 5, FIRST],
            ["draft.commit", 2, 5, undefined],
            ["draft.save", 3, 6, FIRST_REFORMATTED],
            ["draft.commit", 3, 6, undefined],
        ]);
    });

    it("is committed once when it was being committed already as a change of the formatting", async () => {
        const on = bench();
        on.api.answerAlways("draft.save", draftSaved(true)).fault("createRecord", LATE, 1, "draft.commit");
        const field = await loadedField(on);
        const mark = on.api.calls.length;
        await changeAndWait(on, field, "Hallo **Welt**");
        void field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
        field.controller.change({ markdown: "*Hallo* **Welt**" });
        goOn(on, field);

        await on.clock.advance(HOUR);

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 1, 5, "Hallo **Welt**"],
            ["draft.commit", 1, 5, undefined],
            ["draft.save", 2, 6, "*Hallo* **Welt**"],
            ["draft.commit", 2, 6, undefined],
        ]);
    });

    it("is not sent a second time when it was under way already", async () => {
        const on = bench();
        const field = await loadedField(on);
        const mark = on.api.calls.length;
        on.api.fault("createRecord", LATE, 1, "draft.save");
        await changeAndWait(on, field, FIRST);
        void field.controller.saved(saved(FIRST));
        goOn(on, field);

        await on.clock.advance(HOUR);

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 1, 5, FIRST],
            ["draft.commit", 1, 5, undefined],
        ]);
    });

    it("is the draft under way when nothing else was waiting and the text is not known", async () => {
        const on = bench();
        const field = await loadedField(on);
        const mark = on.api.calls.length;
        on.api.fault("createRecord", LATE, 1, "draft.save");
        await changeAndWait(on, field, FIRST);
        void field.controller.saved({ recordId: RECORD, columnText: null });
        field.controller.change({ markdown: SECOND });
        goOn(on, field);

        await on.clock.advance(HOUR);

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 1, 5, FIRST],
            ["draft.commit", 1, 5, undefined],
            ["draft.save", 2, 6, SECOND],
        ]);
    });

    it("gives way to the next save when the form saves twice, and that one is followed to its end", async () => {
        const on = bench();
        const field = await loadedField(on);
        const mark = on.api.calls.length;
        on.api.fault("createRecord", LATE, 1, "draft.save");
        await changeAndWait(on, field, EDITED);
        field.controller.change({ markdown: FIRST });
        void field.controller.saved(saved(FIRST));
        field.controller.change({ markdown: SECOND });
        void field.controller.saved(saved(SECOND));
        field.controller.change({ markdown: THIRD });
        goOn(on, field);

        await on.clock.advance(HOUR);

        // The column does not hold the first text any more: the plug-in would refuse its commit.
        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 1, 5, EDITED],
            ["draft.save", 2, 5, SECOND],
            ["draft.commit", 2, 5, undefined],
            ["draft.save", 3, 6, THIRD],
        ]);
    });

    it("is still followed when the form saves the same text again and the change since is another text", async () => {
        const on = bench();
        const field = await loadedField(on);
        const mark = on.api.calls.length;
        on.api.fault("createRecord", LATE, 1, "draft.save");
        await changeAndWait(on, field, EDITED);
        field.controller.change({ markdown: FIRST });
        void field.controller.saved(saved(FIRST));
        field.controller.change({ markdown: SECOND });
        void field.controller.saved(saved(FIRST));
        goOn(on, field);

        await on.clock.advance(HOUR);

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 1, 5, EDITED],
            ["draft.save", 2, 5, FIRST],
            ["draft.commit", 2, 5, undefined],
            ["draft.save", 3, 6, SECOND],
        ]);
    });

    it("is stored and nothing is committed when the form saved another text", async () => {
        const on = bench();
        const field = await loadedField(on);
        const mark = on.api.calls.length;
        field.controller.change({ markdown: FIRST });
        void field.controller.saved({ recordId: RECORD, columnText: "von anderer Hand" });
        goOn(on, field);

        await on.clock.advance(HOUR);

        expect(draftRequests(on, mark)).toEqual([["draft.save", 1, 5, FIRST]]);
    });
});

describe("a save while what the save before it began is under way", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
        bench().api.answerAlways("draft.bind", BOUND);
    });

    /** The form saved the first change, and the request that follows from it has no answer yet. */
    async function whileUnderWay(on: Bench, kind: string, recordId: string | null = RECORD): Promise<{
        field: FieldUnderTest;
        mark: number;
    }> {
        const field = await loadedField(on, { recordId });
        const mark = on.api.calls.length;
        on.api.fault("createRecord", LATE, 1, kind);
        field.controller.change({ markdown: FIRST });
        void field.controller.saved(saved(FIRST));
        await on.clock.settle();
        field.controller.change({ markdown: SECOND });
        void field.controller.saved(saved(SECOND));
        field.controller.change({ markdown: THIRD });
        return { field, mark };
    }

    it("is not forgotten when the commit before it goes out and the control ends", async () => {
        const on = bench();
        const { field, mark } = await whileUnderWay(on, "draft.commit");
        field.controller.dispose();

        await on.clock.advance(HOUR);

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 1, 5, FIRST],
            ["draft.commit", 1, 5, undefined],
            ["draft.save", 2, 6, SECOND],
            ["draft.commit", 2, 6, undefined],
            ["draft.save", 3, 6, THIRD],
        ]);
    });

    it("has the draft of the text before it not committed any more", async () => {
        const on = bench();
        const { mark } = await whileUnderWay(on, "draft.save");

        await on.clock.advance(HOUR);

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 1, 5, FIRST],
            ["draft.save", 2, 5, SECOND],
            ["draft.commit", 2, 5, undefined],
            ["draft.save", 3, 6, THIRD],
        ]);
    });

    it("binds the draft of a record that was new before it stores the next one for the record", async () => {
        const on = bench();
        const { mark } = await whileUnderWay(on, "draft.bind", null);

        await on.clock.advance(HOUR);

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 1, undefined, FIRST],
            ["draft.bind", undefined, undefined, undefined],
            ["draft.save", 2, BOUND_VERSION, SECOND],
            ["draft.commit", 2, BOUND_VERSION, undefined],
            ["draft.save", 3, 6, THIRD],
        ]);
    });

    it("binds it first also when it waits for another control of the field", async () => {
        const on = bench();
        const other = await loadedField(on, { recordId: null });
        await changeAndWait(on, other, EDITED);
        const field = await loadedField(on, { recordId: null });
        await changeAndWait(on, field, FIRST);
        const mark = on.api.calls.length;
        on.api.fault("createRecord", LATE, 1, "draft.bind");
        void other.controller.saved(saved(EDITED));
        void field.controller.saved(saved(FIRST));
        await on.clock.settle();
        // The bind of the first one is under way, and the second one waits for its turn.
        field.controller.change({ markdown: SECOND });
        void field.controller.saved(saved(SECOND));

        await on.clock.advance(HOUR);

        expect(draftRequests(on, mark).map(([kind, , , markdown]) => [kind, markdown])).toEqual([
            ["draft.bind", undefined],
            ["draft.bind", undefined],
            ["draft.save", SECOND],
            ["draft.commit", undefined],
        ]);
        expect(on.api.sent("draft.save").slice(-1)).toMatchObject([{ [COLUMN.recordId]: RECORD }]);
    });

    it("stores an older state the form saved, and the newest one after it although that was sent before", async () => {
        const on = bench();
        // The first draft is refused as outdated late, and its resend is the newest state already.
        on.api.fault("createRecord", LATE, 1, "draft.save").answer("draft.save", rejected("DRAFT_OUTDATED", { sequence: 3 }));
        const field = await loadedField(on);
        const mark = on.api.calls.length;
        await changeAndWait(on, field, EDITED);
        field.controller.change({ markdown: FIRST });
        void field.controller.saved(saved(FIRST));
        field.controller.change({ markdown: SECOND });

        await on.clock.advance(HOUR);

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 1, 5, EDITED],
            ["draft.save", 4, 5, SECOND],
            ["draft.save", 5, 5, FIRST],
            ["draft.commit", 5, 5, undefined],
            ["draft.save", 6, 6, SECOND],
        ]);
    });
});

describe.each(WAYS)("a text the form saved whose draft gave way to a newer one, and %s", (_way, goOn) => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
        bench().api.answerAlways("draft.bind", BOUND);
    });

    /** Both drafts are stored, the newer one in place of the first, before the form says what it saved. */
    async function savedBehind(on: Bench, recordId: string | null): Promise<{ field: FieldUnderTest; mark: number }> {
        const field = await loadedField(on, { recordId });
        await changeAndWait(on, field, FIRST);
        await changeAndWait(on, field, SECOND);
        return { field, mark: on.api.calls.length };
    }

    it("is stored once more and committed, and the newer one follows", async () => {
        const on = bench();
        const { field, mark } = await savedBehind(on, RECORD);
        expect([FIRST, SECOND, STORED_MARKDOWN, THIRD].map((text) => field.controller.wasStored(plainTextOf(text)))).toEqual([
            true,
            true,
            false,
            false,
        ]);

        void field.controller.saved(saved(FIRST));
        goOn(on, field);
        await on.clock.advance(HOUR);

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 3, 5, FIRST],
            ["draft.commit", 3, 5, undefined],
            ["draft.save", 4, 6, SECOND],
        ]);
    });

    it("is stored once more and bound for a record that was new", async () => {
        const on = bench();
        const { field, mark } = await savedBehind(on, null);

        void field.controller.saved(saved(FIRST));
        goOn(on, field);
        await on.clock.advance(HOUR);

        expect(draftRequests(on, mark).map(([kind, , , markdown]) => [kind, markdown])).toEqual([
            ["draft.save", FIRST],
            ["draft.bind", undefined],
            ["draft.save", SECOND],
        ]);
    });

    it("does not take the place of a newer formatting of that text that has its turn yet", async () => {
        const on = bench();
        const { field, mark } = await savedBehind(on, RECORD);
        field.controller.change({ markdown: FIRST_REFORMATTED });
        void field.controller.saved(saved(FIRST));
        field.controller.change({ markdown: SECOND });
        void field.controller.saved(saved(FIRST));
        goOn(on, field);
        await on.clock.advance(HOUR);

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 3, 5, FIRST_REFORMATTED],
            ["draft.commit", 3, 5, undefined],
            ["draft.save", 4, 6, SECOND],
        ]);
    });
});

describe("a text the form saved whose draft gave way to a newer one", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it("is looked for no more once it is the version, and not in the text the field was read with", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, FIRST);
        // Back to what was read: that is stored as a draft, and is the version all the same.
        await changeAndWait(on, field, STORED_MARKDOWN);
        await changeAndWait(on, field, THIRD);
        await changeAndWait(on, field, SECOND);
        expect(field.controller.wasStored(STORED_TEXT)).toBe(false);
        expect(field.controller.wasStored(plainTextOf(THIRD))).toBe(true);
        await field.controller.saved(saved(FIRST));
        await on.clock.advance(HOUR);
        const mark = on.api.calls.length;

        expect(field.controller.wasStored(plainTextOf(THIRD))).toBe(false);
        expect(field.controller.wasStored(plainTextOf(FIRST))).toBe(false);
        await field.controller.saved(saved(FIRST));
        await on.clock.advance(HOUR);
        expect(draftRequests(on, mark)).toEqual([]);
    });

    it("comes with the last formatting that was stored for it", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, FIRST);
        await changeAndWait(on, field, FIRST_REFORMATTED);
        await changeAndWait(on, field, SECOND);
        const mark = on.api.calls.length;

        await field.controller.saved(saved(FIRST));

        expect(draftRequests(on, mark)[0]).toEqual(["draft.save", 4, 5, FIRST_REFORMATTED]);
    });

    it("names whom it named then, also where the name means somebody else by now", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", settingsWith(true, true));
        const field = await loadedField(on);
        const other: MentionPerson = { ...DANA, userId: KIM.userId };
        const pickNow = async (markdown: string, person: MentionPerson): Promise<void> => {
            pick(field, { markdown }, person);
            await afterDraftDelay(on);
        };
        await pickNow(`${FIRST} @${DANA.name}`, DANA);
        await pickNow(`${SECOND} @${DANA.name}`, other);
        const mark = on.api.sent("draft.save").length;

        await field.controller.saved(saved(`${FIRST} @${DANA.name}`));

        const [again] = on.api.sent("draft.save").slice(mark);
        expect(again).toMatchObject({ [COLUMN.markdown]: `${FIRST} @${DANA.name}` });
        expect(JSON.parse(String(again?.[COLUMN.data]))).toMatchObject({ directory: [DANA] });
    });

    it.each([
        ["stays", false],
        ["is left", true],
    ])("is not sent while the text is too long: the field %s", async (_what, isLeft) => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, FIRST);
        await changeAndWait(on, field, "x".repeat(LIMITS.markdownMaxLength + 1));
        const mark = on.api.calls.length;

        void field.controller.saved(saved(FIRST));
        if (isLeft) {
            field.controller.dispose();
        }
        await on.clock.advance(HOUR);

        expect(draftRequests(on, mark).filter(([kind]) => kind === "draft.save")).toEqual([]);
    });

    it("is still known after the field was read again, and in no other record", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, FIRST);
        await changeAndWait(on, field, SECOND);
        await field.controller.opened(input({ columnText: plainTextOf(SECOND) }));
        expect(field.controller.wasStored(plainTextOf(FIRST))).toBe(true);

        await field.controller.load(input({ recordId: OTHER_RECORD }));
        expect(field.controller.wasStored(plainTextOf(FIRST))).toBe(false);
        field.controller.dispose();
        expect(field.controller.wasStored(plainTextOf(SECOND))).toBe(false);
    });
});

describe("the newer change of a record that was new", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
        bench().api.answerAlways("draft.bind", BOUND);
    });

    /** The draft is bound, and the newest state is on its way to the record. */
    async function storedForTheRecord(on: Bench): Promise<{ field: FieldUnderTest; mark: number }> {
        const field = await loadedField(on, { recordId: null });
        const mark = on.api.calls.length;
        await changeAndWait(on, field, FIRST);
        field.controller.change({ markdown: FIRST_REFORMATTED });
        void field.controller.saved({ recordId: RECORD, columnText: plainTextOf(EDITED) });
        field.controller.change({ markdown: SECOND });
        return { field, mark };
    }

    it("is stored in the queue of the record: the bind of another control waits for it", async () => {
        const on = bench();
        const other = await loadedField(on, { recordId: null });
        await changeAndWait(on, other, EDITED);
        const { field, mark } = await storedForTheRecord(on);
        field.controller.leave();
        on.api.fault("createRecord", LATE, 1, "draft.save");
        void other.controller.saved(saved(EDITED));
        await on.clock.advance(HOUR);

        // Every request of the record ended before the next one began.
        const open = new Set<string>();
        for (const call of on.api.calls.slice(mark)) {
            const ofRecord = call.row?.[COLUMN.recordId] === RECORD;
            if (call.call === "createRecord" && ofRecord) {
                expect([...open]).toEqual([]);
                open.add(call.id);
            } else if (call.call === "deleteRecord") {
                open.delete(call.id);
            }
        }
        expect(open.size).toBe(0);
        expect(draftRequests(on, mark).filter(([kind]) => kind === "draft.bind")).toHaveLength(2);
    });

    it("is let through and committed when the control ends while it is on its way", async () => {
        const on = bench();
        const field = await loadedField(on, { recordId: null });
        await changeAndWait(on, field, FIRST);
        const mark = on.api.calls.length;
        void field.controller.saved(saved(FIRST));
        field.controller.change({ markdown: FIRST_REFORMATTED });
        field.controller.leave();
        on.api.answerAlways("draft.save", draftSaved(true)).fault("createRecord", LATE, 1, "draft.save");
        await on.clock.settle();
        expect(draftRequests(on, mark).map(([kind]) => kind)).toEqual(["draft.bind", "draft.save"]);

        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(draftRequests(on, mark)).toEqual([
            ["draft.bind", undefined, undefined, undefined],
            ["draft.save", 2, BOUND_VERSION, FIRST_REFORMATTED],
            ["draft.commit", 2, BOUND_VERSION, undefined],
        ]);
    });

    it("is stored only after the bind when the control ends while that waits for its turn", async () => {
        const on = bench();
        const other = await loadedField(on, { recordId: null });
        await changeAndWait(on, other, EDITED);
        const field = await loadedField(on, { recordId: null });
        await changeAndWait(on, field, FIRST);
        const mark = on.api.calls.length;
        on.api.answerAlways("draft.save", draftSaved(true)).fault("createRecord", LATE, 1, "draft.bind");
        void other.controller.saved(saved(EDITED));
        void field.controller.saved(saved(FIRST));
        await on.clock.settle();
        // Only the formatting is another one: the text is still the one the form saved.
        field.controller.change({ markdown: FIRST_REFORMATTED });
        field.controller.dispose();

        await on.clock.advance(HOUR);

        expect(draftRequests(on, mark).map(([kind, , , markdown]) => [kind, markdown])).toEqual([
            ["draft.bind", undefined],
            ["draft.bind", undefined],
            ["draft.save", FIRST_REFORMATTED],
            ["draft.commit", undefined],
        ]);
    });
});

describe("a change the form saved that cannot be stored", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    /** Which draft is stored when the form saves, and what is committed for the save. */
    it.each([
        ["nothing is committed when the draft before it has another text", "**Hallo** alte Welt", []],
        ["the draft before it is committed when it has the same text", EDITED, [["draft.commit", undefined]]],
    ])("leaves the newest state to go out after it, and %s", async (_what, before, commits) => {
        const on = bench();
        const field = await loadedField(on);
        const mark = on.api.calls.length;
        on.api.fault("createRecord", LATE, 1, "draft.save");
        await changeAndWait(on, field, before);
        field.controller.change({ markdown: FIRST });
        void field.controller.saved(saved(FIRST));
        field.controller.change({ markdown: SECOND });
        await on.clock.settle();
        on.api.fault("createRecord", NOT_SENT, 2, "draft.save").fault("retrieveRecord", NOT_SENT, 1, "draft.save");

        await on.clock.advance(HOUR);

        expect(draftRequests(on, mark).map(([kind, , , markdown]) => [kind, markdown])).toEqual([
            ["draft.save", before],
            ["draft.save", FIRST],
            ...commits,
            ["draft.save", SECOND],
        ]);
    });
});

describe("what a save brings out, and when", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    function sentSince(on: Bench, mark: number): readonly (readonly unknown[])[] {
        return draftRequests(on, mark).map(([kind, sequence, , markdown]) => [kind, sequence, markdown]);
    }

    /** An older draft is under way for a second. */
    async function behindADraft(on: Bench): Promise<{ field: FieldUnderTest; mark: number }> {
        const field = await loadedField(on);
        on.api.fault("createRecord", LATE, 1, "draft.save");
        await changeAndWait(on, field, EDITED);
        return { field, mark: on.api.calls.length };
    }

    it("leaves a change that is waiting for its moment waiting, also when the commit is through before", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, FIRST);
        const mark = on.api.calls.length;
        on.api.fault("createRecord", LATE, 1, "draft.commit");
        void field.controller.saved(saved(FIRST));
        await on.clock.advance(900);

        field.controller.change({ markdown: SECOND });
        await on.clock.advance(299);
        expect(sentSince(on, mark)).toEqual([["draft.commit", 1, undefined]]);
        // The commit is through, and the change has not been sent: it goes out by itself.
        expect(field.controller.snapshot.commitPending).toBe(false);
        await on.clock.advance(1);

        expect(sentSince(on, mark)).toEqual([
            ["draft.commit", 1, undefined],
            ["draft.save", 2, SECOND],
        ]);
        expect(field.controller.snapshot.commitPending).toBe(true);
    });

    it("does not commit a change of the formatting a second time that was refused as soon as it was stored", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.answer("draft.save", draftSaved(true)).answer("draft.commit", rejected("NAME_CONFLICT"));
        const mark = on.api.calls.length;

        field.controller.change({ markdown: "Hallo *Welt*" });
        await field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });

        expect(sentSince(on, mark)).toEqual([
            ["draft.save", 1, "Hallo *Welt*"],
            ["draft.commit", 1, undefined],
        ]);
    });

    it("commits nothing for a text the form has replaced, also when its second report comes late", async () => {
        const on = bench();
        const { field, mark } = await behindADraft(on);
        field.controller.change({ markdown: FIRST });
        void field.controller.saved(saved(FIRST));
        field.controller.change({ markdown: SECOND });
        field.controller.change({ markdown: THIRD });
        // The form saved the second text, and says so only now: what belongs to it is not known any more.
        void field.controller.saved(saved(SECOND));

        await on.clock.advance(HOUR);

        expect(sentSince(on, mark)).toEqual([["draft.save", 2, THIRD]]);
    });

    it("commits the newer formatting only, when the form saved the same text twice", async () => {
        const on = bench();
        const { field, mark } = await behindADraft(on);
        field.controller.change({ markdown: FIRST });
        void field.controller.saved(saved(FIRST));
        field.controller.change({ markdown: FIRST_REFORMATTED });
        void field.controller.saved(saved(FIRST));

        await on.clock.advance(HOUR);

        expect(sentSince(on, mark)).toEqual([
            ["draft.save", 2, FIRST_REFORMATTED],
            ["draft.commit", 2, undefined],
        ]);
    });

    it.each(WAYS)("commits a draft once for two saves of its text, also when that is refused, and %s", async (_way, goOn) => {
        const on = bench();
        const { field, mark } = await behindADraft(on);
        on.api.answerAlways("draft.commit", rejected("NAME_CONFLICT"));
        void field.controller.saved(saved(EDITED));
        void field.controller.saved(saved(EDITED));
        goOn(on, field);

        await on.clock.advance(HOUR);

        expect(sentSince(on, mark)).toEqual([["draft.commit", 1, undefined]]);
    });

    it("repeats a refused commit once, however often the form saved the text while it was under way", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, FIRST);
        on.api.answerAlways("draft.commit", rejected("NAME_CONFLICT")).fault("createRecord", LATE, 1, "draft.commit");
        const mark = on.api.calls.length;
        void field.controller.saved(saved(FIRST));
        await on.clock.settle();
        void field.controller.saved(saved(FIRST));
        void field.controller.saved(saved(FIRST));
        void field.controller.saved(saved(FIRST));

        await on.clock.advance(HOUR);

        expect(sentSince(on, mark)).toEqual([
            ["draft.commit", 1, undefined],
            ["draft.commit", 1, undefined],
        ]);
    });

    it.each([
        ["a commit", RECORD, "draft.commit"],
        ["a bind", null, "draft.bind"],
    ])("does not repeat %s that was put off to a later time: that takes a new change", async (_what, recordId, kind) => {
        const on = bench();
        const field = await loadedField(on, { recordId });
        await changeAndWait(on, field, FIRST);
        on.api.answer(kind, rejected("LIMIT_REQUESTS"));
        const mark = on.api.calls.length;

        await field.controller.saved(saved(FIRST));
        await on.clock.advance(10_000);
        await field.controller.saved(saved(FIRST));
        await on.clock.advance(HOUR);
        await field.controller.saved(saved(FIRST));
        field.controller.leave();
        await on.clock.settle();
        expect(draftRequests(on, mark).map(([sent]) => sent)).toEqual([kind]);
        expect(field.controller.snapshot).toMatchObject({ markdown: FIRST, commitPending: false });
        expect(field.controller.snapshot.hints).toEqual([{ kind: "notStored", reaction: "later", code: "LIMIT_REQUESTS" }]);

        await changeAndWait(on, field, SECOND);
        await field.controller.saved(saved(SECOND));

        expect(draftRequests(on, mark).map(([sent]) => sent)).toEqual([kind, "draft.save", "draft.commit"]);
        expect(field.controller.snapshot).toMatchObject({ markdown: SECOND, commitPending: false, hints: [] });
    });
});
