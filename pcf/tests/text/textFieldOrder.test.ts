import { plainTextHash } from "../../src/domain/plainTextHash";
import { COLUMN } from "../../src/services/text/contract";
import type { FakeAnswer, FakeFault } from "../../src/services/text/fake/fakeTextWebApi";
import type { Scheduler } from "../../src/services/text/webApi";
import { doneAnswer, withResult } from "./support/contractFiles";
import {
    FIELD_CURRENT,
    FIELD_STALE,
    OTHER_RECORD,
    RECORD,
    STORED_MARKDOWN,
    STORED_TEXT,
    USER,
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
import { EDITED, EDITED_TEXT, changeAndWait, kindsSince } from "./support/stage";

const LATE: FakeFault = { takesEffect: true, answer: "late", delayMilliseconds: 1000 };
const SAVED = { recordId: RECORD, columnText: EDITED_TEXT };
const BOUND = doneAnswer("draft.bind", (result) => result.committed === true);

/** The field as the plug-in reports it once the edited Markdown is the valid version. */
const FIELD_EDITED: FakeAnswer = {
    ...withResult(FIELD_CURRENT, { version: 6, storedHash: plainTextHash(EDITED_TEXT), actorUserId: USER }),
    outputColumns: { [COLUMN.markdown]: EDITED },
};

function drafts(on: Bench): readonly (readonly [unknown, unknown])[] {
    return on.api.sent("draft.save").map((row) => [row[COLUMN.sequence], row[COLUMN.markdown]] as const);
}

/**
 * The editor reports what happens in the form as it happens, and does not wait
 * for the controller in between. What it began is carried out in that order.
 */
describe("the order of what the editor reports", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    describe("reading the field again right after the form saved", () => {
        it("carries out what the save began, and reads after it", async () => {
            const on = bench();
            const field = await loadedField(on);
            const mark = on.api.calls.length;
            on.api.answer("field.read", FIELD_EDITED);

            field.controller.change({ markdown: EDITED });
            void field.controller.saved(SAVED);
            const opened = field.controller.opened(input({ columnText: EDITED_TEXT }));
            await on.clock.settle();
            await opened;

            expect(kindsSince(on, mark)).toEqual(["draft.save", "draft.commit", "field.read"]);
            expect(on.api.sent("draft.commit")[0]).toMatchObject({ [COLUMN.sequence]: 1, [COLUMN.version]: 5 });
            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: EDITED, plainText: EDITED_TEXT, hints: [] });
            // What is known after it is what was read: the next draft is based on the version the commit made.
            await changeAndWait(on, field, "*danach*");
            expect(on.api.sent("draft.save")[1]).toMatchObject({ [COLUMN.version]: 6 });
        });

        it("stores a change that is still waiting for its moment before it reads", async () => {
            const on = bench();
            const field = await loadedField(on);
            const mark = on.api.calls.length;

            field.controller.change({ markdown: EDITED });
            const opened = field.controller.opened(input({ columnText: EDITED_TEXT }));
            // Nothing is shown as loading while the draft is on its way.
            expect(field.controller.snapshot.state).toBe("formatted");
            await on.clock.settle();
            await opened;

            expect(kindsSince(on, mark)).toEqual(["draft.save", "field.read"]);
            expect(drafts(on)).toEqual([[1, EDITED]]);
        });

        it("stores what the user changes while it waits as well, and reads after that", async () => {
            const on = bench();
            const field = await loadedField(on);
            const mark = on.api.calls.length;
            on.api.fault("createRecord", LATE, 1, "draft.save");

            field.controller.change({ markdown: EDITED });
            void field.controller.saved(SAVED);
            const opened = field.controller.opened(input({ columnText: EDITED_TEXT }));
            await on.clock.settle();
            field.controller.change({ markdown: "*später*" });
            await on.clock.advance(1000);
            await opened;

            // The draft that belongs to the text the form saved is committed before the newer one replaces it.
            expect(kindsSince(on, mark)).toEqual(["draft.save", "draft.commit", "draft.save", "field.read"]);
            expect(drafts(on)).toEqual([
                [1, EDITED],
                [2, "*später*"],
            ]);
            expect(on.api.sent("draft.commit")).toMatchObject([{ [COLUMN.sequence]: 1, [COLUMN.version]: 5 }]);
            expect(on.api.sent("draft.save")[1]).toMatchObject({ [COLUMN.version]: 6 });
            expect(field.controller.snapshot).toMatchObject({ markdown: "*später*", plainText: "später" });
        });

        it("stores a change as well that had not waited its moment when everything else was through", async () => {
            const on = bench();
            const field = await loadedField(on);
            const mark = on.api.calls.length;
            on.api.fault("createRecord", LATE, 1, "draft.save");

            field.controller.change({ markdown: EDITED });
            const opened = field.controller.opened(input({ columnText: EDITED_TEXT }));
            await on.clock.advance(900);
            field.controller.change({ markdown: "*später*" });
            await on.clock.advance(100);
            await opened;

            expect(kindsSince(on, mark)).toEqual(["draft.save", "draft.save", "field.read"]);
            expect(drafts(on)).toEqual([
                [1, EDITED],
                [2, "*später*"],
            ]);
        });

        describe("while the user types on", () => {
            const OLDER = { columnText: EDITED_TEXT };
            const NEWER = "**Hallo** neueste *Welt*";
            const NEWER_TEXT = "Hallo neueste Welt";

            /** The form saved, and asked for a reading at once. The save is not through yet. */
            async function savedAndOpened(on: Bench): Promise<{ field: FieldUnderTest; opened: Promise<void> }> {
                const field = await loadedField(on);
                on.api.fault("createRecord", LATE, 1, "draft.commit");
                on.api.answer("field.read", withResult(FIELD_EDITED, { draftSequence: 2 }));
                field.controller.change({ markdown: EDITED });
                void field.controller.saved(SAVED);
                const opened = field.controller.opened(input(OLDER));
                await on.clock.settle();
                return { field, opened };
            }

            it("shows what they made of it, and not the text the form held before", async () => {
                const on = bench();
                const { field, opened } = await savedAndOpened(on);
                field.controller.change({ markdown: NEWER });
                await on.clock.advance(1000);
                await opened;

                expect(field.controller.snapshot).toMatchObject({ markdown: NEWER, plainText: NEWER_TEXT, hints: [] });
                for (const snapshot of field.snapshots.slice(-3)) {
                    expect(snapshot.plainText).toBe(NEWER_TEXT);
                }
                await on.clock.advance(300);
                expect(on.api.sent("draft.save").at(-1)).toMatchObject({ [COLUMN.markdown]: NEWER });
            });

            it("shows the text of the form again when that asks once more after it", async () => {
                const on = bench();
                const { field, opened } = await savedAndOpened(on);
                field.controller.change({ markdown: NEWER });
                void field.controller.opened(input({ columnText: `${NEWER_TEXT} heute` }));
                await on.clock.advance(1000);
                await opened;

                expect(field.controller.snapshot).toMatchObject({ plainText: `${NEWER_TEXT} heute` });
                expect(field.controller.snapshot.hints).toMatchObject([{ kind: "outsideChange", outcome: "carried" }]);
            });

            it("shows the text of the form when it is another record that is read", async () => {
                const on = bench();
                const { field, opened } = await savedAndOpened(on);
                void field.controller.opened(input({ recordId: OTHER_RECORD, columnText: STORED_TEXT }));
                // It is still the first record they type in.
                field.controller.change({ markdown: NEWER });
                await on.clock.advance(1000);
                await opened;

                expect(field.controller.snapshot).toMatchObject({ plainText: STORED_TEXT });
                expect(on.api.sent("draft.save").at(-1)).toMatchObject({ [COLUMN.recordId]: RECORD, [COLUMN.markdown]: NEWER });
            });

            it("shows what they typed into a field that had no formatting, as a change of theirs", async () => {
                const on = bench();
                const other = await loadedField(on);
                on.api.answer("field.read", exception("LIMIT_REQUESTS"));
                const field = await loadedField(on);
                expect(field.controller.snapshot).toMatchObject({ state: "plainText", markdown: null });
                // Another control of the same field is not through yet: what this one is told has to wait.
                on.api.fault("createRecord", LATE, 1, "draft.save");
                await changeAndWait(on, other, EDITED);
                void field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
                const opened = field.controller.opened(input());
                field.controller.change({ plainText: EDITED_TEXT });
                await on.clock.advance(1000);
                await opened;

                expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: EDITED, plainText: EDITED_TEXT });
                expect(field.controller.snapshot.hints).not.toContainEqual(expect.objectContaining({ kind: "outsideChange" }));
                await on.clock.advance(300);
                expect(on.api.sent("draft.save").at(-1)).toMatchObject({ [COLUMN.markdown]: EDITED });
            });
        });

        it("commits a draft that was stored before, and reads after it", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, EDITED);
            const mark = on.api.calls.length;
            on.api.answer("field.read", FIELD_EDITED);

            void field.controller.saved(SAVED);
            const opened = field.controller.opened(input({ columnText: EDITED_TEXT }));
            expect(field.controller.snapshot.state).toBe("formatted");
            await on.clock.settle();
            await opened;

            expect(kindsSince(on, mark)).toEqual(["draft.commit", "field.read"]);
            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: EDITED, hints: [] });
        });

        it("reads once, for the last call, when it is called again while it waits", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.answer("field.read", withResult(FIELD_CURRENT, { draftSequence: 1 }));
            const mark = on.api.calls.length;

            field.controller.change({ markdown: EDITED });
            const first = field.controller.opened(input({ columnText: EDITED_TEXT }));
            const second = field.controller.opened(input({ columnText: STORED_TEXT }));
            await on.clock.settle();
            await Promise.all([first, second]);

            expect(kindsSince(on, mark)).toEqual(["draft.save", "field.read"]);
            expect(field.controller.snapshot).toMatchObject({ state: "formatted", plainText: STORED_TEXT });
            // The next call reads again: nothing of the wait is left behind.
            await field.controller.opened(input());
            expect(kindsSince(on, mark)).toEqual(["draft.save", "field.read", "field.read"]);
        });

        it("reads at once when nothing is waiting or under way", async () => {
            const on = bench();
            const field = await loadedField(on);

            const opened = field.controller.opened(input());

            expect(field.controller.snapshot.state).toBe("loading");
            await opened;
            expect(field.controller.snapshot.state).toBe("formatted");
        });

        it("gives way to a form that is loaded anew: the old field is not read, and what was saved is still sent for it", async () => {
            const on = bench();
            const field = await loadedField(on);
            const mark = on.api.calls.length;

            field.controller.change({ markdown: EDITED });
            void field.controller.saved(SAVED);
            const opened = field.controller.opened(input({ columnText: EDITED_TEXT }));
            const loaded = field.controller.load(input({ sourceField: "name" }));
            await on.clock.settle();
            await Promise.all([opened, loaded]);

            expect(kindsSince(on, mark).sort()).toEqual(["draft.commit", "draft.save", "field.read", "settings.read"]);
            expect(on.api.sent("field.read").map((row) => row[COLUMN.sourceField])).toEqual(["description", "name"]);
            for (const kind of ["draft.save", "draft.commit"]) {
                expect(on.api.sent(kind)).toMatchObject([{ [COLUMN.sourceField]: "description", [COLUMN.sequence]: 1 }]);
            }
            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: STORED_MARKDOWN });
        });

        it("does not read for a controller that was ended while it waited", async () => {
            const on = bench();
            const field = await loadedField(on);
            const mark = on.api.calls.length;
            on.api.fault("createRecord", LATE, 1, "draft.save");

            field.controller.change({ markdown: EDITED });
            const opened = field.controller.opened(input({ columnText: EDITED_TEXT }));
            await on.clock.settle();
            field.controller.dispose();
            await on.clock.advance(1000);
            await opened;

            expect(kindsSince(on, mark)).toEqual(["draft.save"]);
        });

        it.each([
            ["is still waiting for its moment", false],
            ["has had its moment", true],
        ])("reads over a change that has to wait for a later time and %s, and goes round no circle", async (_, momentOver) => {
            const on = bench();
            on.api.answer("draft.save", rejected("LIMIT_DRAFTS"));
            // The controller asks for the time whenever it holds a draft back. The guard ends what would never end.
            let asked = 0;
            const scheduler: Scheduler = {
                setTimeout: (callback, milliseconds) => on.clock.setTimeout(callback, milliseconds),
                clearTimeout: (handle) => {
                    on.clock.clearTimeout(handle);
                },
                now: () => {
                    asked += 1;
                    if (asked > 100) {
                        throw new Error("asked for the time over and over");
                    }
                    return on.clock.now();
                },
            };
            const field = makeField(on, { scheduler });
            await field.controller.load(input());
            // Refused for now: what the user changes next is kept and waits until the time is up.
            expect(await changeAndWait(on, field, EDITED)).toEqual(["draft.save"]);
            field.controller.change({ markdown: "**Hallo** neueste Welt" });
            if (momentOver) {
                await on.clock.advance(300);
            }
            const mark = on.api.calls.length;
            const before = asked;

            const opened = field.controller.opened(input({ columnText: "Hallo neueste Welt" }));
            await on.clock.settle();
            await opened;

            expect(asked - before).toBeLessThan(5);
            expect(kindsSince(on, mark)).toEqual(["field.read"]);
            // What the user made of it is stored nowhere else: it stays, and so does what is said about it.
            expect(field.controller.snapshot).toMatchObject({
                state: "formatted",
                markdown: "**Hallo** neueste Welt",
                hints: [{ kind: "notStored", reaction: "later", code: "LIMIT_DRAFTS" }],
            });
        });
    });

    describe("the form saves while a newer change is waiting", () => {
        it("commits the draft that belongs to the saved text first, and stores the newer state after it", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, EDITED);
            const mark = on.api.calls.length;

            // The user types on; the form saved the text as it was a moment ago.
            field.controller.change({ markdown: "**Hallo** neue Welt, hallo" });
            await field.controller.saved(SAVED);
            await on.clock.settle();

            expect(kindsSince(on, mark)).toEqual(["draft.commit", "draft.save"]);
            expect(on.api.sent("draft.commit")[0]).toMatchObject({ [COLUMN.sequence]: 1, [COLUMN.version]: 5 });
            expect(on.api.sent("draft.save")[1]).toMatchObject({
                [COLUMN.sequence]: 2,
                [COLUMN.version]: 6,
                [COLUMN.markdown]: "**Hallo** neue Welt, hallo",
            });
            expect(field.controller.snapshot.hints).toEqual([]);
        });

        it("stores the newest state first when the stored draft does not belong to the saved text", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, "*etwas anderes*");
            const mark = on.api.calls.length;

            field.controller.change({ markdown: EDITED });
            await field.controller.saved(SAVED);
            await on.clock.settle();

            expect(kindsSince(on, mark)).toEqual(["draft.save", "draft.commit"]);
            expect(on.api.sent("draft.commit")[0]).toMatchObject({ [COLUMN.sequence]: 2 });
        });

        it("sends nothing a second time when that commit finds a newer draft of the user", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, EDITED);
            const mark = on.api.calls.length;
            on.api.answer("draft.commit", rejected("DRAFT_OUTDATED", { sequence: 4 }));

            field.controller.change({ markdown: "**Hallo** neue Welt, hallo" });
            await field.controller.saved(SAVED);
            await on.clock.settle();

            // The newer state follows under the next number; the draft that is gone is not sent again.
            expect(kindsSince(on, mark)).toEqual(["draft.commit", "draft.save"]);
            expect(drafts(on)).toEqual([
                [1, EDITED],
                [5, "**Hallo** neue Welt, hallo"],
            ]);
        });
    });

    describe("a commit that was wanted for one resend", () => {
        it("is not left over for the next change when the resend was refused too", async () => {
            const on = bench();
            const field = await loadedField(on);
            // A change of the formatting alone is committed at once. Another session of the user was faster, twice.
            on.api
                .answer("draft.save", draftSaved(true))
                .answer("draft.commit", rejected("DRAFT_OUTDATED", { sequence: 3 }))
                .answer("draft.save", rejected("DRAFT_OUTDATED", { sequence: 5 }));
            expect(await changeAndWait(on, field, "*Hallo* Welt")).toEqual(["draft.save", "draft.commit", "draft.save"]);

            // The next change is a draft like any other: the form has not saved, so nothing is committed.
            expect(await changeAndWait(on, field, EDITED)).toEqual(["draft.save"]);
            expect(on.api.sent("draft.commit")).toHaveLength(1);
        });
    });

    describe("a change while the field is loading", () => {
        const TYPED_TEXT = "Hallo liebe Welt";

        it("is the user's change: it is stored like any other, and is not reported as one from outside", async () => {
            const on = bench();
            on.api.fault("retrieveRecord", LATE, 1, "field.read");
            const field = makeField(on);

            const loading = field.controller.load(input());
            await on.clock.settle();
            expect(field.controller.snapshot.state).toBe("loading");
            field.controller.change({ plainText: TYPED_TEXT });
            await on.clock.advance(1000);
            await loading;

            expect(field.controller.snapshot).toMatchObject({
                state: "formatted",
                markdown: "**Hallo** liebe Welt",
                plainText: TYPED_TEXT,
                hints: [],
            });
            expect(drafts(on)).toEqual([]);
            await on.clock.advance(299);
            expect(drafts(on)).toEqual([]);
            await on.clock.advance(1);
            expect(drafts(on)).toEqual([[1, "**Hallo** liebe Welt"]]);
            expect(on.api.sent("draft.save")[0]).toMatchObject({ [COLUMN.plainHash]: plainTextHash(TYPED_TEXT) });
        });

        it("goes before what loading would store unasked for a stale version", async () => {
            const on = bench();
            on.api.answer("field.read", FIELD_STALE).answerAlways("draft.save", draftSaved(true));
            on.api.fault("retrieveRecord", LATE, 1, "field.read");
            const field = makeField(on);

            const loading = field.controller.load(input({ columnText: EDITED_TEXT }));
            await on.clock.settle();
            field.controller.change({ plainText: "Hallo neue Welt, hallo" });
            await on.clock.advance(1000);
            await loading;

            // Shown with the hint a stale version brings, and nothing is stored before the user's moment is up.
            expect(field.controller.snapshot.hints).toMatchObject([{ kind: "outsideChange", stored: false }]);
            expect(on.api.sentKinds).toEqual(["settings.read", "field.read"]);
            await on.clock.advance(300);
            expect(on.api.sentKinds).toEqual(["settings.read", "field.read", "draft.save", "draft.commit"]);
            expect(on.api.sent("draft.save")[0]).toMatchObject({ [COLUMN.plainHash]: plainTextHash("Hallo neue Welt, hallo") });
        });

        it("stays the user's change when it is the very text the plug-in sees in the column", async () => {
            const on = bench();
            // The form still shows the old text; the column was changed outside, and the user types just that.
            on.api
                .answer("field.read", FIELD_STALE)
                .answer("draft.save", rejected("DRAFT_OUTDATED", { sequence: 3 }))
                .answerAlways("draft.save", draftSaved(true));
            on.api.fault("retrieveRecord", LATE, 1, "field.read");
            const field = makeField(on);

            const loading = field.controller.load(input());
            await on.clock.settle();
            field.controller.change({ plainText: EDITED_TEXT });
            await on.clock.advance(1000);
            await loading;

            // Every condition for storing unasked holds, and still nothing is stored before the user's moment is up.
            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: EDITED, plainText: EDITED_TEXT });
            expect(on.api.sentKinds).toEqual(["settings.read", "field.read"]);
            await on.clock.advance(300);

            // It is the user's draft: refused as outdated, it is sent once more, which the unasked one never is.
            expect(on.api.sentKinds).toEqual(["settings.read", "field.read", "draft.save", "draft.save", "draft.commit"]);
            expect(drafts(on)).toEqual([
                [1, EDITED],
                [4, EDITED],
            ]);
        });

        it("is taken as the text of a field that has no version yet", async () => {
            const on = bench();
            on.api.answer("field.read", doneAnswer("field.read", (result) => result.state === "none"));
            on.api.fault("retrieveRecord", LATE, 1, "field.read");
            const field = makeField(on);

            const loading = field.controller.load(input());
            await on.clock.settle();
            field.controller.change({ plainText: TYPED_TEXT });
            await on.clock.advance(1000);
            await loading;
            await on.clock.advance(300);

            expect(drafts(on)).toEqual([[1, TYPED_TEXT]]);
        });
    });

    describe("a record that is new and is read again before its first save", () => {
        it("goes on counting, keeps its formatting, and binds the draft it had stored", async () => {
            const on = bench();
            const field = await loadedField(on, { recordId: null });
            await changeAndWait(on, field, "*eins*");
            const draftId = on.api.sent("draft.save")[0]?.[COLUMN.draftId];

            await field.controller.opened(input({ recordId: null, columnText: "eins" }));

            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: "*eins*", plainText: "eins", hints: [] });
            await changeAndWait(on, field, "*zwei*");
            expect(on.api.sent("draft.save").map((row) => [row[COLUMN.draftId], row[COLUMN.sequence]])).toEqual([
                [draftId, 1],
                [draftId, 2],
            ]);
        });

        it("binds the stored draft after the save although nothing was changed since the field was read again", async () => {
            const on = bench();
            const field = await loadedField(on, { recordId: null });
            await changeAndWait(on, field, "*eins*");
            const draftId = on.api.sent("draft.save")[0]?.[COLUMN.draftId];
            on.api.answer("draft.bind", BOUND);

            await field.controller.opened(input({ recordId: null, columnText: "eins" }));
            const mark = on.api.calls.length;
            await field.controller.saved({ recordId: RECORD, columnText: "eins" });
            await on.clock.settle();

            expect(kindsSince(on, mark)).toEqual(["draft.bind"]);
            expect(on.api.sent("draft.bind")[0]).toMatchObject({ [COLUMN.recordId]: RECORD, [COLUMN.draftId]: draftId });
        });

        it("says that a change from outside is stored once its draft was bound and made the valid version", async () => {
            const on = bench();
            const field = await loadedField(on, { recordId: null });
            await changeAndWait(on, field, "*eins*");
            on.api.answer("draft.bind", BOUND);

            // Something else wrote the column of the form that is not saved yet.
            await field.controller.opened(input({ recordId: null, columnText: "eins zwei" }));
            expect(field.controller.snapshot.hints).toMatchObject([{ kind: "outsideChange", stored: false }]);
            expect(on.api.sentKinds).toEqual(["settings.read", "draft.save"]);
            await changeAndWait(on, field, "*eins* **zwei**");
            await field.controller.saved({ recordId: RECORD, columnText: "eins zwei" });
            await on.clock.settle();

            expect(field.controller.snapshot.hints).toMatchObject([{ kind: "outsideChange", stored: true }]);
        });

        it("lets two controls of the field bind their drafts one after the other", async () => {
            const on = bench();
            const first = await loadedField(on, { recordId: null });
            const second = await loadedField(on, { recordId: null });
            await changeAndWait(on, first, "*erste*");
            await changeAndWait(on, second, "*zweite*");
            on.api.answerAlways("draft.bind", BOUND);
            on.api.fault("createRecord", LATE, 1, "draft.bind");

            void first.controller.saved({ recordId: RECORD, columnText: "erste" });
            void second.controller.saved({ recordId: RECORD, columnText: "zweite" });
            await on.clock.settle();
            expect(on.api.sent("draft.bind")).toHaveLength(1);
            await on.clock.advance(999);
            expect(on.api.sent("draft.bind")).toHaveLength(1);
            await on.clock.advance(1);

            expect(on.api.sent("draft.bind")).toHaveLength(2);
            const ids = on.api.sent("draft.bind").map((row) => row[COLUMN.draftId]);
            expect(new Set(ids).size).toBe(2);
        });
    });

    describe("the instruction to write the column in the form of its plain text", () => {
        /** A text with half a pair of code units: the column has to be written in its canonical form. */
        const BROKEN = "Hallo \ud83d Welt";
        const CANONICAL = "Hallo \ufffd Welt";

        it("is taken back once the form saved the column in that form", async () => {
            const on = bench();
            on.api.answerAlways("field.read", doneAnswer("field.read", (result) => result.state === "none"));
            const field = await loadedField(on, { columnText: BROKEN });
            expect(field.controller.snapshot).toMatchObject({ rewriteColumn: true, plainText: CANONICAL });

            await field.controller.saved({ recordId: RECORD, columnText: CANONICAL });

            expect(field.controller.snapshot.rewriteColumn).toBe(false);
            expect(field.snapshots[field.snapshots.length - 1]?.rewriteColumn).toBe(false);
        });

        it.each([
            ["the column was saved as it was", BROKEN],
            ["the form does not say what it saved", null],
        ])("stays when %s", async (_name, columnText) => {
            const on = bench();
            on.api.answerAlways("field.read", doneAnswer("field.read", (result) => result.state === "none"));
            const field = await loadedField(on, { columnText: BROKEN });

            await field.controller.saved({ recordId: RECORD, columnText });

            expect(field.controller.snapshot.rewriteColumn).toBe(true);
        });
    });
});
