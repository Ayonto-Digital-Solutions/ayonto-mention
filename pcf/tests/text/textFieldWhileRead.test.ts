import type { FakeFault } from "../../src/services/text/fake/fakeTextWebApi";
import { LIMITS } from "../../src/services/text/contract";
import { FakeTextFields } from "../../src/services/text/fake/fakeTextFields";
import { plainTextHash } from "../../src/domain/plainTextHash";
import { doneAnswer, withResult } from "./support/contractFiles";
import {
    FIELD_CURRENT,
    FIELD_NONE,
    FIELD_STALE,
    FIELD_WITHHELD,
    OTHER_USER,
    RECORD,
    SETTINGS_ENABLED,
    STORED_MARKDOWN,
    STORED_TEXT,
    answerAsUsual,
    input,
    loadedField,
    makeField,
    rejected,
    useBench,
} from "./support/harness";
import type { Bench, FieldUnderTest } from "./support/harness";
import { plainTextOf } from "./support/reread";
import { EDITED, EDITED_TEXT, changeAndWait, draftRequests } from "./support/stage";

/**
 * The editor stays open while the field is read, and reports what the user
 * does in it. When the field is read again that is Markdown, and it is theirs
 * like any other change. Before the first reading nobody knows the formatting
 * the field has, so only the text counts.
 */

const LATE: FakeFault = { takesEffect: true, answer: "late", delayMilliseconds: 1000 };
/** The formatting of these cannot be told from the version and the text alone. */
const STRONG = "**Hallo** neue **Welt**";
const FORMATTED = "**Hallo** *Welt*";
const NEWER = "**Hallo** neueste *Welt*";
const NEWER_TEXT = "Hallo neueste Welt";
const TOO_LONG = "x".repeat(LIMITS.markdownMaxLength + 1);

describe("Markdown the editor reports while the field is read again", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    /** `opened` was called, and the reading that follows has no answer yet. */
    async function readAgain(on: Bench, field: FieldUnderTest, columnText = STORED_TEXT): Promise<void> {
        on.api.fault("createRecord", LATE, 1, "field.read");
        void field.controller.opened(input({ columnText }));
        await on.clock.settle();
        expect(field.controller.snapshot.state).toBe("loading");
    }

    it.each([
        ["another text", STRONG],
        ["only another formatting", FORMATTED],
    ])("is the Markdown of the field afterwards, and is stored: %s", async (_what, markdown) => {
        const on = bench();
        const field = await loadedField(on);
        await readAgain(on, field);
        const mark = on.api.calls.length;

        field.controller.change({ markdown });
        await on.clock.advance(1000);

        expect(field.controller.snapshot).toMatchObject({
            state: "formatted",
            markdown,
            plainText: plainTextOf(markdown),
            hints: [],
        });
        await on.clock.advance(300);
        expect(draftRequests(on, mark)).toEqual([["draft.save", 1, 5, markdown]]);
    });

    it("counts when a change before it is in no draft yet, and the last one wins", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.answer("draft.save", rejected("RETRY_LATER_UNKNOWN"));
        await changeAndWait(on, field, EDITED);
        await readAgain(on, field, EDITED_TEXT);

        field.controller.change({ markdown: STRONG });
        field.controller.change({ markdown: NEWER });
        await on.clock.advance(1300);

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: NEWER, plainText: NEWER_TEXT });
        expect(on.api.sent("draft.save").at(-1)?.ayonto_markdown).toBe(NEWER);
    });

    it("loses its formatting, and not its text, when it cannot be stored", async () => {
        const on = bench();
        const field = await loadedField(on);
        await readAgain(on, field);

        field.controller.change({ markdown: TOO_LONG });
        await on.clock.advance(1300);

        expect(field.controller.snapshot.plainText).toBe(TOO_LONG);
        expect(field.controller.snapshot.state).not.toBe("loading");
        expect(on.api.sent("draft.save")).toEqual([]);
    });

    it("counts for nothing in a field that may only be read", async () => {
        const on = bench();
        on.api.answerAlways("field.read", FIELD_WITHHELD);
        const field = await loadedField(on);
        await readAgain(on, field);
        const before = field.controller.snapshot.plainText;

        field.controller.change({ markdown: STRONG });
        await on.clock.advance(1300);

        expect(field.controller.snapshot).toMatchObject({ state: "readOnly", plainText: before });
        expect(on.api.sent("draft.save")).toEqual([]);
    });

    it("is stored when the field is left before the reading is through", async () => {
        const on = bench();
        const field = await loadedField(on);
        await readAgain(on, field);
        const mark = on.api.calls.length;

        field.controller.change({ markdown: FORMATTED });
        field.controller.dispose();
        await on.clock.advance(3_600_000);

        expect(draftRequests(on, mark)[0]).toEqual(["draft.save", 1, 5, FORMATTED]);
    });

    it("has the plain text brought in that the user typed after it, when the field is left", async () => {
        const on = bench();
        const field = await loadedField(on);
        await readAgain(on, field);
        const mark = on.api.calls.length;

        field.controller.change({ markdown: STRONG });
        field.controller.change({ plainText: NEWER_TEXT });
        field.controller.dispose();
        await on.clock.advance(3_600_000);

        const [first] = draftRequests(on, mark);
        expect(first?.slice(0, 3)).toEqual(["draft.save", 1, 5]);
        expect(plainTextOf(String(first?.[3]))).toBe(NEWER_TEXT);
        expect(first?.[3]).toContain("**Hallo**");
    });
});

describe("Markdown the editor reports before the field was read for the first time", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it.each([
        ["of a saved record", RECORD, "field.read", STORED_TEXT],
        ["of a record that is new", null, "settings.read", ""],
    ])("counts with its text: %s", async (_which, recordId, slow, columnText) => {
        const on = bench();
        on.api.fault("createRecord", LATE, 1, slow);
        const field = makeField(on);
        void field.controller.load(input({ recordId, columnText }));
        await on.clock.settle();
        expect(field.controller.snapshot.state).toBe("loading");

        field.controller.change({ markdown: "Hallo *neue* Welt" });
        await on.clock.advance(1000);

        // The formatting is that of the version. What was typed is the user's, and no change from outside.
        expect(field.controller.snapshot).toMatchObject({
            state: "formatted",
            markdown: recordId === null ? EDITED_TEXT : EDITED,
            plainText: EDITED_TEXT,
            hints: [],
        });
        await on.clock.advance(300);
        expect(on.api.sent("draft.save")).toHaveLength(1);
    });
});

describe("a reading that was asked for before the record had an id", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
        bench().api.answerAlways("draft.bind", doneAnswer("draft.bind", (result) => result.committed === true));
    });

    it("reads the record that was saved meanwhile, and has stored what the user made", async () => {
        const on = bench();
        const field = await loadedField(on, { recordId: null, columnText: "" });
        on.api.fault("createRecord", LATE, 1, "draft.save").answer("field.read", FIELD_CURRENT);
        await changeAndWait(on, field, FORMATTED);

        // The draft is under way, so the reading waits for its turn.
        void field.controller.opened(input({ recordId: null, columnText: STORED_TEXT }));
        void field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
        await on.clock.advance(5000);

        expect(on.api.sent("field.read")).toHaveLength(1);
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", plainText: STORED_TEXT });
        expect([STORED_MARKDOWN, FORMATTED]).toContain(field.controller.snapshot.markdown);
        expect(on.api.sent("draft.save").map((row) => row.ayonto_markdown)).toContain(FORMATTED);
    });
});

describe("a save of the form while the field is read again", () => {
    const bench = useBench();
    const STRONG_TEXT = plainTextOf(STRONG);

    beforeEach(() => {
        answerAsUsual(bench());
    });

    /** The user changes the field while it is read, the form saves that, and the user goes on. */
    async function savedWhileRead(on: Bench, change: () => { markdown: string } | { plainText: string }): Promise<{
        field: FieldUnderTest;
        mark: number;
    }> {
        const field = await loadedField(on);
        on.api.fault("createRecord", LATE, 1, "field.read");
        void field.controller.opened(input());
        await on.clock.settle();
        const mark = on.api.calls.length;
        field.controller.change({ markdown: STRONG });
        field.controller.change(change());
        void field.controller.saved({ recordId: RECORD, columnText: field.controller.snapshot.plainText });
        field.controller.change({ markdown: NEWER });
        return { field, mark };
    }

    it.each([
        ["the reading is through", false],
        ["the control ends", true],
    ])("has the change made the version that the form saved, before the newest one goes out, when %s", async (_when, ends) => {
        const on = bench();
        const { field, mark } = await savedWhileRead(on, () => ({ markdown: STRONG }));
        if (ends) {
            field.controller.dispose();
        }
        await on.clock.advance(3_600_000);

        expect(draftRequests(on, mark)).toEqual([
            ["draft.save", 1, 5, STRONG],
            ["draft.commit", 1, 5, undefined],
            ["draft.save", 2, 6, NEWER],
        ]);
    });

    it("takes the plain text into it that the user typed", async () => {
        const on = bench();
        const { mark } = await savedWhileRead(on, () => ({ plainText: `${STRONG_TEXT} heute` }));
        await on.clock.advance(3_600_000);

        const [first, ...rest] = draftRequests(on, mark);
        expect(plainTextOf(String(first?.[3]))).toBe(`${STRONG_TEXT} heute`);
        expect(first?.[3]).toContain("**Hallo** neue **Welt");
        expect(rest).toEqual([
            ["draft.commit", 1, 5, undefined],
            ["draft.save", 2, 6, NEWER],
        ]);
    });

    it.each([
        ["the reading is through", false],
        ["the control ends", true],
    ])("does not send a change again that was put off to a later time, when %s", async (_when, ends) => {
        const on = bench();
        const field = await loadedField(on);
        on.api.answer("draft.save", rejected("LIMIT_DAILY_BYTES"));
        await changeAndWait(on, field, STRONG);
        await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
        on.api.fault("createRecord", LATE, 1, "field.read");
        void field.controller.opened(input({ columnText: STRONG_TEXT }));
        await on.clock.settle();
        const mark = on.api.calls.length;

        void field.controller.saved({ recordId: RECORD, columnText: STRONG_TEXT });
        if (ends) {
            field.controller.dispose();
        }
        await on.clock.advance(3_600_000);

        expect(draftRequests(on, mark)).toEqual([]);
    });

    it("has a change made the version the form saved before the user took it back", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", SETTINGS_ENABLED);
        const fields = new FakeTextFields(on.api, on.clock);
        const place = { recordTable: "account", recordId: RECORD, sourceField: "description" };
        fields.save(RECORD, STORED_TEXT).putVersion(place, STORED_MARKDOWN, STORED_TEXT, OTHER_USER);
        const field = makeField(on);
        await field.controller.load(input());
        await changeAndWait(on, field, STRONG);
        // The reading catches the commit up that nobody asked for yet.
        fields.save(RECORD, STRONG_TEXT);
        on.api.fault("createRecord", LATE, 1, "field.read");
        void field.controller.opened(input({ columnText: STRONG_TEXT }));
        await on.clock.settle();

        field.controller.change({ markdown: NEWER });
        fields.save(RECORD, NEWER_TEXT);
        void field.controller.saved({ recordId: RECORD, columnText: NEWER_TEXT });
        field.controller.change({ markdown: STRONG });
        await on.clock.advance(3_600_000);

        expect(fields.versionOf(place)?.markdown).toBe(NEWER);
        expect(field.controller.snapshot).toMatchObject({ markdown: STRONG, hints: [] });
        expect(fields.draftOf(place)?.markdown).toBe(STRONG);
    });

    it("stores nothing when the user changed nothing", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.fault("createRecord", LATE, 1, "field.read");
        void field.controller.opened(input());
        await on.clock.settle();
        const mark = on.api.calls.length;

        void field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
        await on.clock.advance(3_600_000);

        expect(draftRequests(on, mark)).toEqual([]);
    });

    it("gives it the formatting of a version of somebody else that is read", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", SETTINGS_ENABLED);
        const fields = new FakeTextFields(on.api, on.clock);
        const place = { recordTable: "account", recordId: RECORD, sourceField: "description" };
        fields.save(RECORD, STORED_TEXT, OTHER_USER).putVersion(place, STORED_MARKDOWN, STORED_TEXT, OTHER_USER);
        const field = makeField(on);
        await field.controller.load(input());
        fields.putVersion(place, "*Hallo* Welt", STORED_TEXT, OTHER_USER);
        on.api.fault("createRecord", LATE, 1, "field.read");
        void field.controller.opened(input());
        await on.clock.settle();

        field.controller.change({ markdown: STRONG });
        fields.save(RECORD, STRONG_TEXT);
        void field.controller.saved({ recordId: RECORD, columnText: STRONG_TEXT });
        field.controller.change({ markdown: NEWER });
        await on.clock.advance(3_600_000);

        expect(field.controller.snapshot.hints).toMatchObject([{ kind: "otherVersion" }]);
        expect(fields.versionOf(place)?.markdown).toBe("*Hallo* neue Welt");
        expect(fields.draftOf(place)?.markdown).toBe("*Hallo* neueste Welt");
    });
});

describe("a version that already has the text the user typed while the field was read", () => {
    const bench = useBench();
    const place = { recordTable: "account", recordId: RECORD, sourceField: "description" };

    function storedByOther(on: Bench): FakeTextFields {
        on.api.answerAlways("settings.read", SETTINGS_ENABLED);
        const fields = new FakeTextFields(on.api, on.clock);
        fields.save(RECORD, STORED_TEXT, OTHER_USER).putVersion(place, STORED_MARKDOWN, STORED_TEXT, OTHER_USER);
        return fields;
    }

    it("is not stored again in the user's name, and they are told whose it is", async () => {
        const on = bench();
        const fields = storedByOther(on);
        const field = makeField(on);
        await field.controller.load(input());
        fields.putVersion(place, "*Hallo* Welt", STORED_TEXT, OTHER_USER);
        on.api.fault("createRecord", LATE, 1, "field.read");
        void field.controller.opened(input());
        await on.clock.settle();
        const mark = on.api.calls.length;

        field.controller.change({ markdown: FORMATTED });
        await on.clock.advance(3_600_000);
        field.controller.leave();
        await on.clock.settle();

        expect(draftRequests(on, mark)).toEqual([]);
        expect(fields.versionOf(place)?.actorUserId).toBe(OTHER_USER);
        expect(field.controller.snapshot).toMatchObject({
            state: "formatted",
            markdown: "*Hallo* Welt",
            plainText: STORED_TEXT,
            hints: [{ kind: "otherVersion" }],
            commitPending: false,
        });
    });

    it("is not stored again when it is read for the first time", async () => {
        const on = bench();
        storedByOther(on);
        const field = makeField(on);
        on.api.fault("createRecord", LATE, 1, "field.read");
        void field.controller.load(input());
        await on.clock.settle();

        field.controller.change({ plainText: `${STORED_TEXT}!` });
        field.controller.change({ plainText: STORED_TEXT });
        await on.clock.advance(3_600_000);

        expect(draftRequests(on, 0)).toEqual([]);
        expect(field.controller.snapshot).toMatchObject({
            state: "formatted",
            markdown: STORED_MARKDOWN,
            hints: [],
            commitPending: false,
        });
    });
});

describe("a field without a version that is empty again when it was read", () => {
    const bench = useBench();

    it("has nothing stored for what the user typed and took back", async () => {
        const on = bench();
        answerAsUsual(on);
        on.api.answer("field.read", FIELD_NONE).fault("createRecord", LATE, 1, "field.read");
        const field = makeField(on);
        void field.controller.load(input({ columnText: "" }));
        await on.clock.settle();

        field.controller.change({ plainText: "Hallo" });
        field.controller.change({ plainText: "" });
        await on.clock.advance(3_600_000);

        expect(draftRequests(on, 0)).toEqual([]);
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: "", commitPending: false });
    });
});

describe("a change from outside in a field the user types in before it was read", () => {
    const bench = useBench();

    it.each([
        ["and goes on", false],
        ["and saves", true],
    ])("is said, because the version belongs to another text than the form had: the user types %s", async (_what, saves) => {
        const on = bench();
        answerAsUsual(on);
        on.api
            .answer("field.read", withResult(FIELD_STALE, { storedHash: plainTextHash(saves ? NEWER_TEXT : "von anderer Hand") }))
            .fault("createRecord", LATE, 1, "field.read");
        const field = makeField(on);
        void field.controller.load(input({ columnText: "von anderer Hand" }));
        await on.clock.settle();

        field.controller.change({ plainText: NEWER_TEXT });
        if (saves) {
            void field.controller.saved({ recordId: RECORD, columnText: NEWER_TEXT });
        }
        await on.clock.advance(1000);

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", plainText: NEWER_TEXT });
        expect(field.controller.snapshot.hints).toMatchObject([{ kind: "outsideChange" }]);
    });

    it("is said when the version had the text the form held, but it was not the form that saved another", async () => {
        const on = bench();
        answerAsUsual(on);
        on.api
            .answer("field.read", withResult(FIELD_STALE, { storedHash: plainTextHash("von anderer Hand") }))
            .fault("createRecord", LATE, 1, "field.read");
        const field = makeField(on);
        void field.controller.load(input());
        await on.clock.settle();

        field.controller.change({ plainText: NEWER_TEXT });
        await on.clock.advance(1000);

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", plainText: NEWER_TEXT });
        expect(field.controller.snapshot.hints).toMatchObject([{ kind: "outsideChange" }]);
    });

    it("is not said when the version had the text the form held, and the form saved the user's meanwhile", async () => {
        const on = bench();
        answerAsUsual(on);
        on.api
            .answer("field.read", withResult(FIELD_STALE, { storedHash: plainTextHash(NEWER_TEXT) }))
            .fault("createRecord", LATE, 1, "field.read");
        const field = makeField(on);
        void field.controller.load(input());
        await on.clock.settle();

        field.controller.change({ plainText: NEWER_TEXT });
        void field.controller.saved({ recordId: RECORD, columnText: NEWER_TEXT });
        await on.clock.advance(1000);

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", plainText: NEWER_TEXT, hints: [] });
    });
});
