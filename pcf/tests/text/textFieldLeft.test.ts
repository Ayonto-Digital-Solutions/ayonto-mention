import { readMarkdown } from "../../src/domain/plainText";
import { applyOutsideChange } from "../../src/domain/outsideChanges";
import { plainTextHash } from "../../src/domain/plainTextHash";
import { COLUMN, LIMITS } from "../../src/services/text/contract";
import { FakeTextFields } from "../../src/services/text/fake/fakeTextFields";
import type { FakeField } from "../../src/services/text/fake/fakeTextFields";
import type { FakeAnswer, FakeAnswerSource, FakeFault } from "../../src/services/text/fake/fakeTextWebApi";
import type { PageMemory } from "../../src/services/text/pageMemory";
import type { TextRow } from "../../src/services/text/webApi";
import type { TextFieldControllerOptions } from "../../src/textfield/textFieldController";
import type { TextFieldSnapshot } from "../../src/textfield/types";
import { doneAnswer, withResult } from "./support/contractFiles";
import {
    FIELD_CURRENT,
    FIELD_WITHHELD,
    NOT_SENT,
    OTHER_RECORD,
    OTHER_USER,
    RECORD,
    SETTINGS_ENABLED,
    STORED_MARKDOWN,
    STORED_TEXT,
    UNANSWERED,
    answerAsUsual,
    draftSaved,
    exception,
    input,
    loadedField,
    makeField,
    rejected,
    useBench,
} from "./support/harness";
import type { Bench, FieldUnderTest } from "./support/harness";
import { EDITED, EDITED_TEXT, changeAndWait, draftRequests } from "./support/stage";

/**
 * A field that is left: the form shows another record, or the control ends.
 * What the user changed and what the form saved is still sent for it. Nobody
 * waits for the answers, and they change nothing.
 */

const LATE: FakeFault = { takesEffect: true, answer: "late", delayMilliseconds: 1000 };
const HOUR = 3_600_000;
const SAVED = { recordId: RECORD, columnText: EDITED_TEXT };
const BOUND = doneAnswer("draft.bind", (result) => result.committed === true);

/** The stored text with another formatting: only the formatting changed. */
const FORMATTED = "**Hallo** *Welt*";
const NEWER = "**Hallo** neueste Welt";

type Leave = (field: FieldUnderTest) => void;

const WAYS: readonly (readonly [string, Leave])[] = [
    [
        "the form shows another record",
        (field) => {
            void field.controller.load(input({ recordId: OTHER_RECORD, columnText: "Hallo Welt" }));
        },
    ],
    [
        "the control ends",
        (field) => {
            field.controller.dispose();
        },
    ],
];

/** The requests that went out for the field that was left, in order; one the transport repeated counts once. */
function requestsFor(on: Bench, belongs: (row: TextRow) => boolean): readonly (readonly [string, TextRow])[] {
    const seen = new Set<string>();
    const requests: (readonly [string, TextRow])[] = [];
    for (const call of on.api.callsOf("createRecord")) {
        const row = call.row ?? {};
        if (!seen.has(call.id) && belongs(row)) {
            seen.add(call.id);
            requests.push([call.kind ?? "", row]);
        }
    }
    return requests;
}

/** The same without the reading of the field, which every test here begins with. */
function sentForRecord(on: Bench): readonly (readonly [string, TextRow])[] {
    return requestsFor(on, (row) => row[COLUMN.recordId] === RECORD).slice(1);
}

function kinds(requests: readonly (readonly [string, TextRow])[]): readonly string[] {
    return requests.map(([kind]) => kind);
}

interface Shown {
    readonly snapshot: TextFieldSnapshot;
    readonly told: number;
}

/** What the editor was shown once the field was left and the next one, if there is one, was read. */
async function shownAfterLeaving(on: Bench, field: FieldUnderTest): Promise<Shown> {
    await on.clock.settle();
    return { snapshot: field.controller.snapshot, told: field.snapshots.length };
}

/** Lets every answer arrive and an hour pass, and checks that nobody was told anything. */
async function expectNothingMoreToShow(on: Bench, field: FieldUnderTest, shown: Shown): Promise<void> {
    await on.clock.advance(HOUR);
    expect(field.controller.snapshot).toBe(shown.snapshot);
    expect(field.snapshots).toHaveLength(shown.told);
    expect(on.page.off).toBeNull();
    expect(on.clock.waiting).toBe(0);
}

describe.each(WAYS)("a field that is left because %s", (_way, leave) => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    describe("with a change that is waiting", () => {
        it("sends it as one draft of that field at once, and its late answer changes nothing", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.fault("createRecord", LATE, 1, "draft.save");
            field.controller.change({ markdown: EDITED });

            leave(field);
            const shown = await shownAfterLeaving(on, field);

            const [first, ...further] = sentForRecord(on);
            expect(first?.[0]).toBe("draft.save");
            expect(first?.[1]).toMatchObject({
                [COLUMN.recordTable]: "account",
                [COLUMN.recordId]: RECORD,
                [COLUMN.sourceField]: "description",
                [COLUMN.markdown]: EDITED,
                [COLUMN.plainHash]: plainTextHash(EDITED_TEXT),
                [COLUMN.sequence]: 1,
                [COLUMN.version]: 5,
            });
            expect(further).toEqual([]);
            await expectNothingMoreToShow(on, field, shown);
            // The text differs from the one that is stored: the next reading catches the commit up.
            expect(kinds(sentForRecord(on))).toEqual(["draft.save"]);
        });

        it("has it made the version when only the formatting changed, because no reading would", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.answer("draft.save", draftSaved(true)).fault("createRecord", LATE, 1, "draft.commit");
            field.controller.change({ markdown: FORMATTED });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            const requests = sentForRecord(on);
            expect(kinds(requests)).toEqual(["draft.save", "draft.commit"]);
            expect(requests[1]?.[1]).toMatchObject({
                [COLUMN.sourceField]: "description",
                [COLUMN.sequence]: 1,
                [COLUMN.version]: 5,
            });
        });

        it("reads once when its commit meets another version, and leaves the one of somebody else alone", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api
                .answer("draft.save", draftSaved(true))
                .answer("draft.commit", rejected("VERSION_CONFLICT"))
                .answerAlways("field.read", {
                    ...withResult(FIELD_CURRENT, { version: 9 }),
                    outputColumns: { [COLUMN.markdown]: "Hallo **Welt**" },
                });
            field.controller.change({ markdown: FORMATTED });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save", "draft.commit", "field.read"]);
        });

        it.each([
            ["COMMIT_DENIED", rejected("COMMIT_DENIED")],
            ["DRAFT_OUTDATED", rejected("DRAFT_OUTDATED", { sequence: 9 })],
        ])("does not try the commit again and reads nothing when it is refused with %s", async (_code, answer) => {
            const on = bench();
            const field = await loadedField(on);
            on.api.answer("draft.save", draftSaved(true)).answer("draft.commit", answer);
            field.controller.change({ markdown: FORMATTED });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save", "draft.commit"]);
        });

        it.each([
            ["is refused for a limit", rejected("LIMIT_DRAFTS")],
            ["is refused for a right", rejected("HOST_NOT_WRITABLE")],
            ["turns the field off", rejected("COLUMN_NOT_ENABLED")],
            ["would turn the page off", exception("KEY_INDEX_INACTIVE")],
        ])("sends nothing after it when it %s, and says nothing", async (_how, answer) => {
            const on = bench();
            const field = await loadedField(on);
            on.api.fault("createRecord", LATE, 1, "draft.save").answer("draft.save", answer);
            field.controller.change({ markdown: FORMATTED });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save"]);
        });

        it.each([
            ["and that is stored", draftSaved(false)],
            ["and not a second time", rejected("DRAFT_OUTDATED", { sequence: 11 })],
        ])("sends it once more under the next number when it is refused as outdated, %s", async (_then, answer) => {
            const on = bench();
            const field = await loadedField(on);
            on.api.answer("draft.save", rejected("DRAFT_OUTDATED", { sequence: 7 })).answer("draft.save", answer);
            field.controller.change({ markdown: EDITED });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(sentForRecord(on).map(([kind, row]) => [kind, row[COLUMN.sequence]])).toEqual([
                ["draft.save", 1],
                ["draft.save", 8],
            ]);
        });

        it("goes out with the Markdown of before when the field is left while it is read again", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.answer("draft.save", rejected("LIMIT_DRAFTS"));
            await changeAndWait(on, field, EDITED);
            await changeAndWait(on, field, NEWER);
            on.api.fault("createRecord", UNANSWERED, 2, "field.read").fault("retrieveRecord", UNANSWERED, 2, "field.read");
            void field.controller.opened(input());
            // The later time has come, and nobody has answered the reading yet.
            await on.clock.advance(LIMITS.retryLaterSeconds * 1000 + 1);
            expect(field.controller.snapshot.state).toBe("loading");

            leave(field);
            await on.clock.advance(HOUR);

            expect(on.api.sent("draft.save").map((row) => row[COLUMN.markdown])).toEqual([EDITED, NEWER]);
        });

        it("keeps quiet when nobody answers", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.faultAlways("draft.save", UNANSWERED);
            field.controller.change({ markdown: FORMATTED });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save"]);
        });

        it("sends one draft and no second one when the moment of the change was over and it waited for its turn", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.fault("createRecord", LATE, 1, "draft.save");
            await changeAndWait(on, field, EDITED);
            await changeAndWait(on, field, NEWER);

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            const requests = sentForRecord(on);
            expect(requests.map(([kind, row]) => [kind, row[COLUMN.sequence], row[COLUMN.markdown]])).toEqual([
                ["draft.save", 1, EDITED],
                ["draft.save", 2, NEWER],
            ]);
        });
    });

    describe("while something is under way for it", () => {
        /** A field whose first draft is under way: its answer arrives a second later. */
        async function withDraftUnderWay(
            on: Bench,
            markdown: string,
            answer: FakeAnswerSource,
            options: Partial<TextFieldControllerOptions> = {}
        ): Promise<FieldUnderTest> {
            const field = await loadedField(on, {}, options);
            on.api.answer("draft.save", answer).fault("createRecord", LATE, 1, "draft.save");
            await changeAndWait(on, field, markdown);
            return field;
        }

        it("has a draft made the version once it is stored, when only the formatting changed", async () => {
            const on = bench();
            const field = await withDraftUnderWay(on, FORMATTED, draftSaved(true));

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            expect(kinds(sentForRecord(on))).toEqual(["draft.save"]);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save", "draft.commit"]);
            expect(sentForRecord(on)[1]?.[1]).toMatchObject({ [COLUMN.sequence]: 1, [COLUMN.version]: 5 });
        });

        it("leaves a draft with another text to the next reading", async () => {
            const on = bench();
            const field = await withDraftUnderWay(on, EDITED, draftSaved(false));

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save"]);
        });

        it("commits the newer draft and not the one before it when both only change the formatting", async () => {
            const on = bench();
            const field = await withDraftUnderWay(on, FORMATTED, draftSaved(true));
            on.api.answer("draft.save", draftSaved(true));
            field.controller.change({ markdown: "*Hallo* **Welt**" });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(sentForRecord(on).map(([kind, row]) => [kind, row[COLUMN.sequence]])).toEqual([
                ["draft.save", 1],
                ["draft.save", 2],
                ["draft.commit", 2],
            ]);
        });

        it("commits neither when the newer one changes the text", async () => {
            const on = bench();
            const field = await withDraftUnderWay(on, FORMATTED, draftSaved(true));
            field.controller.change({ markdown: EDITED });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save", "draft.save"]);
        });

        it.each([
            ["is too long", `${FORMATTED} ${"x".repeat(LIMITS.markdownMaxLength)}`, null, 1],
            // It is sent once more as the field is left, and no more than that.
            ["was refused", NEWER, exception("PROTOCOL_KIND"), 3],
        ])("commits neither when the newer one %s", async (_how, markdown, answer, drafts) => {
            const on = bench();
            const field = await withDraftUnderWay(on, FORMATTED, draftSaved(true));
            if (answer !== null) {
                on.api.answer("draft.save", answer).answer("draft.save", answer);
            }
            field.controller.change({ markdown });
            await on.clock.advance(answer === null ? 0 : 1000);

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(Array.from({ length: drafts }, () => "draft.save"));
        });

        it("commits it when the user went back to it before they left", async () => {
            const on = bench();
            const field = await withDraftUnderWay(on, FORMATTED, draftSaved(true));
            field.controller.change({ markdown: `${FORMATTED} ${"x".repeat(LIMITS.markdownMaxLength)}` });
            field.controller.change({ markdown: FORMATTED });
            on.api.answer("draft.save", exception("PROTOCOL_KIND"));

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(sentForRecord(on).map(([kind, row]) => [kind, row[COLUMN.sequence]])).toEqual([
                ["draft.save", 1],
                ["draft.save", 2],
                ["draft.commit", 1],
            ]);
        });

        it.each([
            ["the form names the text", "Hallo neueste Welt"],
            ["the text is not known", null],
        ])("stores and commits the change the form saved before a newer one: %s", async (_which, columnText) => {
            const on = bench();
            const field = await withDraftUnderWay(on, EDITED, draftSaved(false));
            field.controller.change({ markdown: NEWER });
            void field.controller.saved({ recordId: RECORD, columnText });
            field.controller.change({ markdown: `${NEWER}!` });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(sentForRecord(on).map(([kind, row]) => [kind, row[COLUMN.sequence], row[COLUMN.markdown]])).toEqual([
                ["draft.save", 1, EDITED],
                ["draft.save", 2, NEWER],
                ["draft.commit", 2, undefined],
                ["draft.save", 3, `${NEWER}!`],
            ]);
        });

        it("stores and commits it also when the newer one is too long to be sent", async () => {
            const on = bench();
            const field = await withDraftUnderWay(on, EDITED, draftSaved(false));
            field.controller.change({ markdown: NEWER });
            void field.controller.saved({ recordId: RECORD, columnText: "Hallo neueste Welt" });
            field.controller.change({ markdown: `${NEWER} ${"x".repeat(LIMITS.markdownMaxLength)}` });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(sentForRecord(on).map(([kind, row]) => [kind, row[COLUMN.sequence]])).toEqual([
                ["draft.save", 1],
                ["draft.save", 2],
                ["draft.commit", 2],
            ]);
        });

        it("sends the change the form saved once, not a second time as what was left", async () => {
            const on = bench();
            const field = await withDraftUnderWay(on, EDITED, draftSaved(false));
            field.controller.change({ markdown: NEWER });
            void field.controller.saved({ recordId: RECORD, columnText: "Hallo neueste Welt" });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save", "draft.save", "draft.commit"]);
        });

        it("is waited for until everything was sent", async () => {
            const on = bench();
            const field = await withDraftUnderWay(on, EDITED, draftSaved(false));
            field.controller.change({ markdown: NEWER });
            on.api.fault("createRecord", LATE, 1, "draft.save");

            leave(field);
            const idle = jest.fn();
            void field.controller.whenIdle().then(idle);
            await on.clock.advance(1500);
            expect(kinds(sentForRecord(on))).toEqual(["draft.save", "draft.save"]);
            expect(idle).not.toHaveBeenCalled();
            await on.clock.advance(1000);
            expect(idle).toHaveBeenCalledTimes(1);
        });

        it("commits neither when the newer one cannot be sent", async () => {
            const on = bench();
            const field = await withDraftUnderWay(on, FORMATTED, draftSaved(true), {
                core: {
                    applyOutsideChange,
                    readMarkdown: (markdown) =>
                        markdown === "kaputt" ? { projection: null, failure: "unreadable" } : readMarkdown(markdown),
                },
            });
            field.controller.change({ markdown: "kaputt" });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            // The draft that is stored is not what the user left.
            expect(kinds(sentForRecord(on))).toEqual(["draft.save"]);
        });

        it("counts on from the number the answer names, and is based on the version that was known", async () => {
            const on = bench();
            const field = await withDraftUnderWay(on, EDITED, rejected("DRAFT_OUTDATED", { sequence: 7 }));
            field.controller.change({ markdown: NEWER });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(sentForRecord(on).map(([kind, row]) => [kind, row[COLUMN.sequence], row[COLUMN.version]])).toEqual([
                ["draft.save", 1, 5],
                ["draft.save", 8, 5],
            ]);
        });

        it("sends a draft once more that was refused as outdated, with the next number, and not a second time", async () => {
            const on = bench();
            const field = await withDraftUnderWay(on, EDITED, rejected("DRAFT_OUTDATED", { sequence: 7 }));
            on.api.answer("draft.save", rejected("DRAFT_OUTDATED", { sequence: 11 }));

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(sentForRecord(on).map(([kind, row]) => [kind, row[COLUMN.sequence]])).toEqual([
                ["draft.save", 1],
                ["draft.save", 8],
            ]);
        });

        it.each([
            ["a limit", rejected("LIMIT_DRAFTS")],
            ["a right the user lacks", rejected("HOST_NOT_WRITABLE")],
            ["a column that is not enabled any more", rejected("COLUMN_NOT_ENABLED")],
            ["a Markdown that is too long", rejected("MARKDOWN_TOO_LONG")],
            ["a tool that is not ready", exception("KEY_INDEX_INACTIVE")],
        ])("keeps to an answer that speaks of %s: the newer change is not sent", async (_what, answer) => {
            const on = bench();
            const field = await withDraftUnderWay(on, EDITED, answer);
            field.controller.change({ markdown: NEWER });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save"]);
        });

        it("bases the last draft on the version a commit makes that is under way", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, EDITED);
            on.api.fault("createRecord", LATE, 1, "draft.commit");
            void field.controller.saved(SAVED);
            await on.clock.settle();
            field.controller.change({ markdown: NEWER });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(sentForRecord(on).map(([kind, row]) => [kind, row[COLUMN.sequence], row[COLUMN.version]])).toEqual([
                ["draft.save", 1, 5],
                ["draft.commit", 1, 5],
                ["draft.save", 2, 6],
            ]);
        });

        it("lets a commit that is under way have its one retry, and sends no second one", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, EDITED);
            on.api.fault("createRecord", { takesEffect: false, answer: "late", delayMilliseconds: HOUR }, 1, "draft.commit");
            void field.controller.saved(SAVED);
            await on.clock.settle();

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save", "draft.commit"]);
            expect(on.api.callsOf("createRecord", "draft.commit")).toHaveLength(2);
        });
    });

    describe("after the form saved", () => {
        it("still commits the stored draft", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, EDITED);

            void field.controller.saved(SAVED);
            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save", "draft.commit"]);
            expect(sentForRecord(on)[1]?.[1]).toMatchObject({ [COLUMN.sequence]: 1, [COLUMN.version]: 5 });
        });

        it("still stores the change that was waiting, and commits it", async () => {
            const on = bench();
            const field = await loadedField(on);
            field.controller.change({ markdown: EDITED });

            void field.controller.saved(SAVED);
            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save", "draft.commit"]);
        });

        it("still commits the draft that is under way", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.fault("createRecord", LATE, 1, "draft.save");
            await changeAndWait(on, field, EDITED);

            void field.controller.saved(SAVED);
            await on.clock.settle();
            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save", "draft.commit"]);
        });

        it("commits the draft of the saved text first, then stores the newer change, which the next reading catches up", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, EDITED);

            void field.controller.saved(SAVED);
            field.controller.change({ markdown: NEWER });
            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(sentForRecord(on).map(([kind, row]) => [kind, row[COLUMN.sequence], row[COLUMN.version]])).toEqual([
                ["draft.save", 1, 5],
                ["draft.commit", 1, 5],
                ["draft.save", 2, 6],
            ]);
        });

        it("commits nothing when neither draft belongs to the saved text and the newest could not be stored", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, EDITED);
            on.api.answer("draft.save", rejected("LIMIT_DAILY_BYTES"));

            void field.controller.saved({ recordId: RECORD, columnText: "Hallo neueste Welt" });
            field.controller.change({ markdown: NEWER });
            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save", "draft.save"]);
        });

        it.each([
            ["turns the field off", rejected("COLUMN_NOT_ENABLED")],
            ["allows no draft", rejected("HOST_NOT_WRITABLE")],
            ["puts drafts off", rejected("LIMIT_DAILY_BYTES")],
        ])("does not store the newer change when the answer to that commit %s", async (_how, answer) => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, EDITED);
            on.api.answer("draft.commit", answer);

            void field.controller.saved(SAVED);
            field.controller.change({ markdown: NEWER });
            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save", "draft.commit"]);
        });

        it("does not commit a draft again that is the version already", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.answer("draft.save", draftSaved(true));
            await changeAndWait(on, field, FORMATTED);
            expect(kinds(sentForRecord(on))).toEqual(["draft.save", "draft.commit"]);

            void field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save", "draft.commit"]);
        });

        it("does not commit a change that was made after a save which had nothing to commit", async () => {
            const on = bench();
            const field = await loadedField(on);
            await field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
            field.controller.change({ markdown: EDITED });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save"]);
        });

        it("sends nothing more when what the save asked for was through", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, EDITED);
            on.api.answer("draft.commit", rejected("COMMIT_DENIED")).answer("field.read", exception("LIMIT_REQUESTS"));
            await field.controller.saved(SAVED);
            const before = sentForRecord(on).length;

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(sentForRecord(on)).toHaveLength(before);
        });
    });

    describe("sends nothing for it", () => {
        it("when nothing is waiting", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, EDITED);

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save"]);
        });

        it.each([
            ["no draft may be sent for it", rejected("HOST_NOT_WRITABLE")],
            ["a draft has to wait for a later time", rejected("LIMIT_DRAFTS")],
            ["the field is off", rejected("COLUMN_NOT_ENABLED")],
            ["it is edited as plain text", rejected("MARKDOWN_TOO_LONG")],
        ])("when %s", async (_why, answer) => {
            const on = bench();
            const field = await loadedField(on);
            on.api.answer("draft.save", answer);
            await changeAndWait(on, field, EDITED);
            field.controller.change({ markdown: NEWER });
            void field.controller.saved({ recordId: RECORD, columnText: "Hallo neueste Welt" });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save"]);
        });

        it.each([
            ["no draft may be sent for it", rejected("HOST_NOT_WRITABLE")],
            ["a draft has to wait for a later time", rejected("LIMIT_DRAFTS")],
            ["the field is off", rejected("COLUMN_NOT_ENABLED")],
        ])("when %s, not even for a draft that was stored before and that the form saved", async (_why, answer) => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, EDITED);
            on.api.answer("draft.save", answer);
            await changeAndWait(on, field, NEWER);
            void field.controller.saved(SAVED);

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save", "draft.save"]);
        });

        it("when it became plain text over a change that followed a draft of the formatting alone", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.answer("draft.save", draftSaved(true)).answer("draft.save", rejected("MARKDOWN_TOO_LONG"));
            on.api.fault("createRecord", LATE, 1, "draft.save");
            await changeAndWait(on, field, FORMATTED);
            await changeAndWait(on, field, NEWER);
            await on.clock.advance(1000);
            expect(field.controller.snapshot.state).toBe("plainText");

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save", "draft.save"]);
        });

        it("when the commit of its draft was refused", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api
                .answer("draft.save", draftSaved(true))
                .answer("draft.commit", rejected("COMMIT_DENIED"))
                // The draft is still there.
                .answer("field.read", withResult(FIELD_CURRENT, { draftSequence: 1 }));
            await changeAndWait(on, field, FORMATTED);
            expect(kinds(sentForRecord(on))).toEqual(["draft.save", "draft.commit", "field.read"]);

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save", "draft.commit", "field.read"]);
        });

        it("when it may only be read", async () => {
            const on = bench();
            on.api.answer("field.read", FIELD_WITHHELD);
            const field = await loadedField(on);
            field.controller.change({ markdown: EDITED });
            void field.controller.saved(SAVED);

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(sentForRecord(on)).toEqual([]);
        });

        it("when the change is too long", async () => {
            const on = bench();
            const field = await loadedField(on);
            field.controller.change({ markdown: "x".repeat(LIMITS.markdownMaxLength + 1) });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(sentForRecord(on)).toEqual([]);
        });

        it.each([
            ["cannot be read back", () => ({ projection: null, failure: "unreadable" as const })],
            [
                "makes the core fail",
                () => {
                    throw new Error("core");
                },
            ],
        ])("when the change %s, and no error leaves the control", async (_how, answer) => {
            const on = bench();
            let broken = false;
            const field = await loadedField(on, {}, {
                core: {
                    applyOutsideChange,
                    readMarkdown: (markdown) => (broken ? answer() : readMarkdown(markdown)),
                },
            });
            field.controller.change({ markdown: EDITED });
            broken = true;

            expect(() => {
                leave(field);
            }).not.toThrow();
            broken = false;
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            expect(sentForRecord(on)).toEqual([]);
        });
    });

    it("sends a change again once the later time has come", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.answer("draft.save", rejected("LIMIT_DRAFTS"));
        await changeAndWait(on, field, EDITED);
        await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
        field.controller.change({ markdown: NEWER });

        leave(field);
        const shown = await shownAfterLeaving(on, field);
        await expectNothingMoreToShow(on, field, shown);

        expect(sentForRecord(on).map(([kind, row]) => [kind, row[COLUMN.markdown]])).toEqual([
            ["draft.save", EDITED],
            ["draft.save", NEWER],
        ]);
    });

    describe("while the page is turned off", () => {
        it("sends nothing when it was off before", async () => {
            const on = bench();
            const field = await loadedField(on);
            field.controller.change({ markdown: EDITED });
            on.page.turnOff({ pluginInactive: false, code: null });

            leave(field);
            await on.clock.advance(HOUR);

            expect(sentForRecord(on)).toEqual([]);
        });

        it("sends nothing when it goes off before the last draft has its turn", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.fault("createRecord", LATE, 1, "draft.save");
            await changeAndWait(on, field, EDITED);
            field.controller.change({ markdown: NEWER });

            leave(field);
            await on.clock.settle();
            on.page.turnOff({ pluginInactive: false, code: null });
            await on.clock.advance(HOUR);

            expect(kinds(sentForRecord(on))).toEqual(["draft.save"]);
        });

        it("ends the last draft where it is when it goes off meanwhile", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.faultAlways("draft.save", UNANSWERED);
            field.controller.change({ markdown: EDITED });

            leave(field);
            await on.clock.settle();
            expect(on.clock.waiting).toBeGreaterThan(0);
            on.page.turnOff({ pluginInactive: false, code: null });

            expect(on.clock.waiting).toBe(0);
            await on.clock.advance(HOUR);
            expect(on.api.callsOf("createRecord", "draft.save")).toHaveLength(1);
        });
    });

    describe("of a record that is not saved", () => {
        /** The drafts under a preliminary id, and what binds one. */
        function sentForDrafts(on: Bench): readonly (readonly [string, TextRow])[] {
            return requestsFor(on, (row) => row[COLUMN.draftId] !== undefined);
        }

        it("sends the change under its preliminary id, and binds nothing", async () => {
            const on = bench();
            const field = await loadedField(on, { recordId: null });
            on.api.answer("draft.save", draftSaved(true)).answer("draft.save", draftSaved(true));
            await changeAndWait(on, field, "*eins*");
            field.controller.change({ markdown: "*zwei*" });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            const requests = sentForDrafts(on);
            expect(requests.map(([kind, row]) => [kind, row[COLUMN.sequence], row[COLUMN.markdown]])).toEqual([
                ["draft.save", 1, "*eins*"],
                ["draft.save", 2, "*zwei*"],
            ]);
            expect(requests[1]?.[1][COLUMN.draftId]).toBe(requests[0]?.[1][COLUMN.draftId]);
            for (const [, row] of requests) {
                expect(Object.keys(row)).not.toContain(COLUMN.recordId);
                expect(Object.keys(row)).not.toContain(COLUMN.version);
            }
            expect(on.api.sent("draft.bind")).toEqual([]);
            expect(on.api.sent("draft.commit")).toEqual([]);
        });

        it.each([
            ["that is stored", true],
            ["that is still waiting", false],
        ])("binds the draft %s when the form saved the record", async (_which, stored) => {
            const on = bench();
            on.api.answer("draft.bind", BOUND);
            const field = await loadedField(on, { recordId: null });
            field.controller.change({ markdown: EDITED });
            if (stored) {
                await on.clock.advance(300);
            }

            void field.controller.saved(SAVED);
            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            const requests = sentForDrafts(on);
            expect(kinds(requests)).toEqual(["draft.save", "draft.bind"]);
            expect(requests[1]?.[1]).toMatchObject({
                [COLUMN.recordId]: RECORD,
                [COLUMN.draftId]: requests[0]?.[1][COLUMN.draftId],
            });
        });

        it.each([
            ["the text of its draft", "zweite"],
            ["another text", "von anderer Hand"],
        ])("binds it also when it was left while the bind waited for another control, and only once: %s was saved", async (_which, savedText) => {
            const on = bench();
            on.api.answerAlways("draft.bind", BOUND);
            const other = await loadedField(on, { recordId: null });
            const field = await loadedField(on, { recordId: null });
            await changeAndWait(on, other, "*erste*");
            await changeAndWait(on, field, "*zweite*");
            on.api.fault("createRecord", LATE, 1, "draft.bind");
            void other.controller.saved({ recordId: RECORD, columnText: "erste" });
            void field.controller.saved({ recordId: RECORD, columnText: savedText });
            await on.clock.settle();
            expect(on.api.sent("draft.bind")).toHaveLength(1);
            field.controller.change({ markdown: "*dritte*" });

            leave(field);
            const shown = await shownAfterLeaving(on, field);
            await expectNothingMoreToShow(on, field, shown);

            const drafts = on.api.sent("draft.save");
            expect(on.api.sent("draft.bind").map((row) => row[COLUMN.draftId])).toEqual([
                drafts[0]?.[COLUMN.draftId],
                drafts[1]?.[COLUMN.draftId],
            ]);
            // The change made since is the record's own draft, on top of the version the bind made.
            expect(drafts[2]).toMatchObject({
                [COLUMN.recordId]: RECORD,
                [COLUMN.markdown]: "*dritte*",
                [COLUMN.version]: BOUND.result?.version,
            });
        });
    });
});

describe("the field that is loaded after one was left", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it("is read only after the last draft and its commit when it is the same one", async () => {
        const on = bench();
        const field = await loadedField(on);
        const mark = on.api.sentKinds.length;
        on.api.fault("createRecord", LATE, 1, "draft.save").answer("draft.save", draftSaved(true));
        field.controller.change({ markdown: FORMATTED });

        const loading = field.controller.load(input());
        await on.clock.settle();
        expect(on.api.sentKinds.slice(mark)).toEqual(["draft.save"]);
        await on.clock.advance(1000);
        await loading;

        expect(on.api.sentKinds.slice(mark)).toEqual(["draft.save", "draft.commit", "settings.read", "field.read"]);
    });

    it("is read only after the bind when it is the record that was new a moment ago", async () => {
        const on = bench();
        on.api.answer("draft.bind", BOUND).fault("createRecord", LATE, 1, "draft.save");
        const field = await loadedField(on, { recordId: null });
        const mark = on.api.sentKinds.length;
        field.controller.change({ markdown: EDITED });

        void field.controller.saved(SAVED);
        const loading = field.controller.load(input({ columnText: EDITED_TEXT }));
        await on.clock.advance(1000);
        await loading;

        expect(on.api.sentKinds.slice(mark)).toEqual(["draft.save", "draft.bind", "settings.read", "field.read"]);
    });

    it("does not wait for anything that is under way for another one", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.faultAlways("draft.save", UNANSWERED);
        await changeAndWait(on, field, EDITED);

        await field.controller.load(input({ recordId: OTHER_RECORD }));

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", plainText: STORED_TEXT, hints: [] });
        // It has a count and a base of its own.
        on.api.stopFaulting("draft.save");
        await changeAndWait(on, field, "*anders*");
        expect(on.api.sent("draft.save").at(-1)).toMatchObject({
            [COLUMN.recordId]: OTHER_RECORD,
            [COLUMN.sequence]: 1,
            [COLUMN.version]: 5,
        });
    });

    it("finds out for itself what the answer for the old one said about the page", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.answer("draft.save", exception("KEY_INDEX_INACTIVE"));
        field.controller.change({ markdown: EDITED });

        await field.controller.load(input({ recordId: OTHER_RECORD }));

        expect(on.page.off).toBeNull();
        expect(await changeAndWait(on, field, "*anders*")).toEqual(["draft.save"]);
    });

    it("reads its own version again after the one before it was saved and left within a moment", async () => {
        const on = bench();
        const field = await loadedField(on);
        const version: FakeAnswer = {
            ...withResult(FIELD_CURRENT, { version: 6, draftSequence: 1, storedHash: plainTextHash(EDITED_TEXT) }),
            outputColumns: { [COLUMN.markdown]: EDITED },
        };
        field.controller.change({ markdown: EDITED });
        void field.controller.saved(SAVED);
        on.api.answer("field.read", version);
        await field.controller.load(input({ columnText: EDITED_TEXT }));

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: EDITED, hints: [], commitPending: false });
        await changeAndWait(on, field, NEWER);
        expect(on.api.sent("draft.save").at(-1)).toMatchObject({ [COLUMN.sequence]: 2, [COLUMN.version]: 6 });
    });
});

describe("a control that ended while something was still to be sent", () => {
    const bench = useBench();

    it("takes itself out of the memory of the page once that had its turn, and not later", async () => {
        const on = bench();
        answerAsUsual(on);
        let listening = 0;
        const page: PageMemory = Object.create(on.page, {
            onOff: {
                value: (listener: Parameters<PageMemory["onOff"]>[0]) => {
                    listening += 1;
                    const stop = on.page.onOff(listener);
                    return () => {
                        listening -= 1;
                        stop();
                    };
                },
            },
        }) as PageMemory;
        const field = await loadedField(on, {}, { page });
        on.api.fault("createRecord", LATE, 1, "draft.save");
        await changeAndWait(on, field, EDITED);
        field.controller.change({ markdown: NEWER });

        field.controller.dispose();
        expect(listening).toBe(1);
        await on.clock.advance(1000);

        expect(on.api.sent("draft.save")).toHaveLength(2);
        expect(listening).toBe(0);
    });

    it.each(["settings.read", "field.read"])(
        "leaves no row behind when it is ended while %s is on its way: the row is deleted once, when the create has answered",
        async (kind) => {
            const on = bench();
            answerAsUsual(on);
            on.api.fault("createRecord", LATE, 1, kind);
            const field = makeField(on);
            void field.controller.load(input());
            await on.clock.settle();
            const row = on.api.callsOf("createRecord").at(-1);
            expect(row?.kind).toBe(kind);
            const deletes = (): number => on.api.callsOf("deleteRecord").filter((call) => call.id === row?.id).length;

            field.controller.dispose();
            await on.clock.settle();
            expect(deletes()).toBe(0);
            await on.clock.advance(HOUR);

            expect(deletes()).toBe(1);
        }
    );

    it("sends the last draft once, however often it is ended", async () => {
        const on = bench();
        answerAsUsual(on);
        const field = await loadedField(on);
        field.controller.change({ markdown: EDITED });

        field.controller.dispose();
        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(on.api.sent("draft.save")).toHaveLength(1);
    });
});

describe("whether a commit is still outstanding", () => {
    const bench = useBench();
    const pending = (field: FieldUnderTest): boolean => field.controller.snapshot.commitPending;

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it("is said from the moment a draft goes out until the form saved and the commit went through", async () => {
        const on = bench();
        const field = await loadedField(on);
        expect(pending(field)).toBe(false);
        field.controller.change({ markdown: EDITED });
        // Nothing is on its way yet: a save of the form would not be answered with a commit by itself.
        expect(pending(field)).toBe(false);
        on.api.fault("createRecord", LATE, 1, "draft.save").fault("createRecord", LATE, 1, "draft.commit");

        await on.clock.advance(300);
        expect(pending(field)).toBe(true);
        // The listener is told, although nothing else changed.
        expect(field.snapshots.at(-1)).toMatchObject({ commitPending: true, revision: 1 });
        await on.clock.advance(1000);
        expect(pending(field)).toBe(true);

        void field.controller.saved(SAVED);
        await on.clock.settle();
        expect(pending(field)).toBe(true);
        await on.clock.advance(1000);
        expect(pending(field)).toBe(false);
        expect(field.snapshots.at(-1)?.commitPending).toBe(false);

        // The next draft is a new matter.
        await changeAndWait(on, field, NEWER);
        expect(pending(field)).toBe(true);
    });

    it("is over at once when only the formatting changed", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.answer("draft.save", draftSaved(true));

        await changeAndWait(on, field, FORMATTED);

        expect(on.api.sentKinds.slice(2)).toEqual(["draft.save", "draft.commit"]);
        expect(pending(field)).toBe(false);
    });

    it.each([
        ["put off for a limit", rejected("LIMIT_DRAFTS")],
        ["refused for good", rejected("HOST_NOT_WRITABLE")],
    ])("is not said for a draft that was %s, and the listener hears of it", async (_how, answer) => {
        const on = bench();
        const field = await loadedField(on);
        on.api.answer("draft.save", answer);

        await changeAndWait(on, field, EDITED);

        expect(on.api.sent("draft.save")).toHaveLength(1);
        expect(pending(field)).toBe(false);
        expect(field.snapshots.at(-1)?.commitPending).toBe(false);
    });

    it("is said for a draft that was refused and goes out once more when the form saves", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.answer("draft.save", rejected("DRAFT_OUTDATED")).answer("draft.save", rejected("DRAFT_OUTDATED"));

        await changeAndWait(on, field, EDITED);

        expect(on.api.sent("draft.save")).toHaveLength(2);
        expect(pending(field)).toBe(true);
        expect(field.snapshots.at(-1)?.commitPending).toBe(true);
    });

    it("stays while a draft is stored whose newer state could not be", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, EDITED);
        on.api.answer("draft.save", rejected("LIMIT_DRAFTS"));

        await changeAndWait(on, field, NEWER);

        expect(pending(field)).toBe(true);
    });

    it("stays after a commit that was refused: the draft is still not the version", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, EDITED);
        on.api.answer("draft.commit", rejected("HASH_MISMATCH")).answer("field.read", exception("LIMIT_REQUESTS"));

        await field.controller.saved(SAVED);

        expect(pending(field)).toBe(true);
    });

    it("is over when the reading after an unanswered commit shows that it took effect", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, EDITED);
        on.api.fault("createRecord", NOT_SENT, 2, "draft.commit").fault("retrieveRecord", NOT_SENT, 2, "draft.commit");
        on.api.answer("field.read", {
            ...withResult(FIELD_CURRENT, { version: 6, storedHash: plainTextHash(EDITED_TEXT) }),
            outputColumns: { [COLUMN.markdown]: EDITED },
        });

        await field.controller.saved(SAVED);

        expect(pending(field)).toBe(false);
        expect(field.snapshots.at(-1)?.commitPending).toBe(false);
    });

    it("is over when somebody else's version takes the place of the draft", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, FORMATTED);
        on.api.answer("draft.commit", rejected("VERSION_CONFLICT")).answer("field.read", {
            ...withResult(FIELD_CURRENT, { version: 9 }),
            outputColumns: { [COLUMN.markdown]: "*Hallo* Welt" },
        });

        await field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });

        expect(field.controller.snapshot.markdown).toBe("*Hallo* Welt");
        expect(pending(field)).toBe(false);
    });

    it("holds for the draft of a record that is not saved, until it is bound", async () => {
        const on = bench();
        on.api.answer("draft.bind", BOUND);
        const field = await loadedField(on, { recordId: null });
        await changeAndWait(on, field, EDITED);
        expect(pending(field)).toBe(true);
        await field.controller.opened(input({ recordId: null, columnText: EDITED_TEXT }));
        expect(pending(field)).toBe(true);

        await field.controller.saved(SAVED);

        expect(pending(field)).toBe(false);
    });

    it("is not said any more once the field or the page is off", async () => {
        const on = bench();
        const field = await loadedField(on);
        const other = await loadedField(on, { sourceField: "name" });
        await changeAndWait(on, field, EDITED);
        await changeAndWait(on, other, EDITED);
        on.api.answer("draft.save", rejected("COLUMN_NOT_ENABLED"));

        await changeAndWait(on, field, NEWER);
        expect(field.controller.snapshot.state).toBe("unavailable");
        expect(pending(field)).toBe(false);

        expect(pending(other)).toBe(true);
        on.page.turnOff({ pluginInactive: false, code: null });
        expect(pending(other)).toBe(false);
        expect(other.snapshots.at(-1)?.commitPending).toBe(false);
    });

    it("begins anew with every field that is loaded", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, EDITED);
        expect(pending(field)).toBe(true);

        const loading = field.controller.load(input({ recordId: OTHER_RECORD }));
        expect(pending(field)).toBe(false);
        await loading;
        expect(pending(field)).toBe(false);
    });

    it("is not told to a listener for nothing", async () => {
        const on = bench();
        const field = makeField(on);
        await field.controller.load(input());
        const told = field.snapshots.length;
        on.api.answer("draft.save", draftSaved(false));

        await changeAndWait(on, field, EDITED);

        // Under way, and stored.
        expect(field.snapshots.slice(told).map((snapshot) => snapshot.commitPending)).toEqual([true, true]);
    });
});

describe("a draft of a field that is left, when the user has a newer one", () => {
    const bench = useBench();
    const OUTDATED = rejected("DRAFT_OUTDATED", { sequence: 7 });

    beforeEach(() => {
        answerAsUsual(bench());
    });

    function draftsSince(on: Bench, mark: number): readonly (readonly unknown[])[] {
        return draftRequests(on, mark)
            .filter(([kind]) => kind === "draft.save")
            .map(([, sequence, , markdown]) => [sequence, markdown]);
    }

    it("is not sent again when a newer state follows it", async () => {
        const on = bench();
        const field = await loadedField(on);
        const mark = on.api.calls.length;
        on.api.answer("draft.save", OUTDATED);
        field.controller.change({ markdown: EDITED });
        void field.controller.saved({ recordId: RECORD, columnText: EDITED_TEXT });
        field.controller.change({ markdown: NEWER });

        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(draftsSince(on, mark)).toEqual([
            [1, EDITED],
            [8, NEWER],
        ]);
    });

    it("is sent again although the same Markdown was refused as outdated long before", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.answer("draft.save", OUTDATED);
        await changeAndWait(on, field, EDITED);
        await changeAndWait(on, field, NEWER);
        const mark = on.api.calls.length;
        on.api.answer("draft.save", rejected("DRAFT_OUTDATED", { sequence: 20 }));

        field.controller.change({ markdown: EDITED });
        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(draftsSince(on, mark)).toEqual([
            [10, EDITED],
            [21, EDITED],
        ]);
    });

    it("is not sent a third time when the field was read again in between", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.answerAlways("draft.save", OUTDATED);
        const mark = on.api.calls.length;
        await changeAndWait(on, field, EDITED);
        expect(draftsSince(on, mark)).toHaveLength(2);
        await field.controller.opened(input({ columnText: EDITED_TEXT }));

        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(draftsSince(on, mark)).toEqual([
            [1, EDITED],
            [8, EDITED],
            [9, EDITED],
        ]);
    });

    it("goes out once more when the one that was to replace it had no answer", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, EDITED);
        const mark = on.api.calls.length;
        on.api
            .answer("draft.commit", OUTDATED)
            .fault("createRecord", NOT_SENT, 2, "draft.save")
            .fault("retrieveRecord", NOT_SENT, 2, "draft.save");
        await field.controller.saved({ recordId: RECORD, columnText: EDITED_TEXT });
        expect(draftsSince(on, mark)).toEqual([[8, EDITED]]);

        field.controller.leave();
        await on.clock.settle();

        expect(draftsSince(on, mark)).toEqual([
            [8, EDITED],
            [9, EDITED],
        ]);
    });
});

describe("what goes out when a field is left while it is read again", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it("names the directory of the version the user went on from", async () => {
        const on = bench();
        const directory = [{ name: "Some One", userId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" }];
        on.api.answerAlways("field.read", withResult(FIELD_CURRENT, { directory }));
        const field = await loadedField(on);
        on.api.fault("createRecord", LATE, 1, "field.read");
        void field.controller.opened(input());
        await on.clock.settle();

        const markdown = `${EDITED} @Some One`;
        field.controller.change({ markdown });
        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(on.api.sent("draft.save")).toMatchObject([
            { [COLUMN.markdown]: markdown, [COLUMN.data]: JSON.stringify({ directory }) },
        ]);
    });
});

describe("the last formatting of a field that is left, when the server made an earlier draft the version meanwhile", () => {
    const bench = useBench();
    const FIELD: FakeField = { recordTable: "account", recordId: RECORD, sourceField: "description" };
    const LAST = "*Hallo* **Welt**";

    /** The user formats, types on before the answer is there, and goes back to the stored text with another formatting. */
    async function adoptedOnTheWay(on: Bench): Promise<{ fields: FakeTextFields; field: FieldUnderTest }> {
        on.api.answerAlways("settings.read", SETTINGS_ENABLED);
        const fields = new FakeTextFields(on.api, on.clock)
            .save(RECORD, STORED_TEXT, OTHER_USER)
            .putVersion(FIELD, STORED_MARKDOWN, STORED_TEXT, OTHER_USER);
        const field = makeField(on);
        await field.controller.load(input());
        on.api.fault("createRecord", LATE, 1, "draft.save");
        field.controller.change({ markdown: FORMATTED });
        await on.clock.advance(400);
        field.controller.change({ markdown: `${FORMATTED} und mehr` });
        await on.clock.advance(2000);
        expect(fields.versionOf(FIELD)).toMatchObject({ version: 2, markdown: FORMATTED });
        field.controller.change({ markdown: LAST });
        return { fields, field };
    }

    it.each(WAYS)("is stored once more on top of that version, when %s", async (_way, leave) => {
        const on = bench();
        const { fields, field } = await adoptedOnTheWay(on);

        leave(field);
        await on.clock.advance(HOUR);

        expect(fields.versionOf(FIELD)).toMatchObject({ version: 3, markdown: LAST });
        expect(kinds(requestsFor(on, (row) => row[COLUMN.recordId] === RECORD)).slice(-5)).toEqual([
            "draft.save",
            "draft.commit",
            "field.read",
            "draft.save",
            "draft.commit",
        ]);
    });

    it.each([
        // The commit of the last draft is under way, or it was refused and the field is being read again.
        ["its commit is under way", "draft.commit"],
        ["the field is read again after its commit", "field.read"],
    ])("is stored once more also when the control ends while %s", async (_what, kind) => {
        const on = bench();
        const { fields, field } = await adoptedOnTheWay(on);
        on.api.fault("createRecord", LATE, 1, kind);
        await on.clock.advance(400);
        const last = on.api.sentKinds.at(-1);

        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(last).toBe(kind);
        expect(fields.versionOf(FIELD)).toMatchObject({ version: 3, markdown: LAST });
    });

    it("is stored once more also when the reading after its commit had no answer", async () => {
        const on = bench();
        const { fields, field } = await adoptedOnTheWay(on);
        on.api.fault("createRecord", UNANSWERED, 2, "field.read");
        await on.clock.advance(300_000);
        // The reading is over: it is said that the formatting is not stored.
        expect(field.controller.snapshot.hints).toMatchObject([{ kind: "notStored" }]);
        expect(fields.versionOf(FIELD)).toMatchObject({ version: 2, markdown: FORMATTED });

        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(fields.versionOf(FIELD)).toMatchObject({ version: 3, markdown: LAST });
    });

    it("is not looked for when loading stored a change from outside unasked, and the user changed nothing", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", SETTINGS_ENABLED);
        const text = `${STORED_TEXT} und mehr`;
        new FakeTextFields(on.api, on.clock)
            .save(RECORD, STORED_TEXT, OTHER_USER)
            .putVersion(FIELD, STORED_MARKDOWN, STORED_TEXT, OTHER_USER)
            .save(RECORD, text, OTHER_USER);
        on.api.answer("draft.commit", rejected("VERSION_CONFLICT")).fault("createRecord", LATE, 1, "draft.commit");
        const field = makeField(on);
        void field.controller.load(input({ columnText: text }));
        await on.clock.advance(400);
        expect(on.api.sentKinds.slice(-2)).toEqual(["draft.save", "draft.commit"]);

        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(on.api.sentKinds.at(-1)).toBe("draft.commit");
    });

    it("does not take the place of a version somebody else made", async () => {
        const on = bench();
        const { fields, field } = await adoptedOnTheWay(on);
        fields.putVersion(FIELD, "Hallo **Welt**", STORED_TEXT, OTHER_USER);

        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(fields.versionOf(FIELD)?.markdown).toBe("Hallo **Welt**");
    });
});
