import type { FakeFault } from "../../src/services/text/fake/fakeTextWebApi";
import type { TextFieldInput } from "../../src/textfield/types";
import { doneAnswer } from "./support/contractFiles";
import {
    FIELD_CURRENT,
    FIELD_NONE,
    FIELD_OVERSIZE,
    RECORD,
    STORED_TEXT,
    UNANSWERED,
    answerAsUsual,
    input,
    loadedField,
    makeField,
    rejected,
    useBench,
} from "./support/harness";
import type { Bench, FieldUnderTest } from "./support/harness";
import { plainTextOf } from "./support/reread";
import { changeAndWait } from "./support/stage";

/**
 * The form reports a save late, with a text the user has changed since. The
 * report says what the column holds. It never takes the place of what the user
 * typed: neither in what is shown, nor in what the field is read with.
 */

const LATE: FakeFault = { takesEffect: true, answer: "late", delayMilliseconds: 1000 };
const FIRST = "Hallo neue Welt";
const SECOND = "Hallo neueste Welt";
const LATE_REPORT = { recordId: RECORD, columnText: FIRST };
const TOO_LONG = "x".repeat(100_001);

describe("a save the form reports after the user typed on", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
        bench().api.answerAlways("draft.bind", doneAnswer("draft.bind", (result) => result.committed === true));
    });

    async function expectSecond(on: Bench, field: FieldUnderTest): Promise<void> {
        expect(field.controller.snapshot.plainText).toBe(SECOND);
        await on.clock.advance(1000);
        const { state, markdown, plainText, hints } = field.controller.snapshot;
        expect({ state, plainText, text: plainTextOf(markdown ?? "") }).toEqual({
            state: "formatted",
            plainText: SECOND,
            text: SECOND,
        });
        // It is the user's own text, and nobody else's change.
        expect(hints).toEqual([]);
    }

    it.each<[string, Partial<TextFieldInput>, string]>([
        ["of a record that is new", { recordId: null, columnText: null }, "settings.read"],
        ["of a saved record", {}, "field.read"],
    ])("leaves the newer text as it is while the field is loaded: %s", async (_which, change, slow) => {
        const on = bench();
        on.api.fault("createRecord", LATE, 1, slow);
        const field = makeField(on);
        void field.controller.load(input(change));
        await on.clock.settle();
        expect(field.controller.snapshot.state).toBe("loading");

        field.controller.change({ plainText: FIRST });
        field.controller.change({ plainText: SECOND });
        void field.controller.saved(LATE_REPORT);

        await expectSecond(on, field);
    });

    it("leaves it as it is while a record that is not saved is opened again", async () => {
        const on = bench();
        const field = await loadedField(on, { recordId: null, columnText: null });
        await changeAndWait(on, field, "**Hallo** neueste Welt");
        const opened = field.controller.opened(input({ recordId: null, columnText: SECOND }));
        expect(field.controller.snapshot.state).toBe("loading");

        void field.controller.saved(LATE_REPORT);

        await expectSecond(on, field);
        await opened;
        expect(field.controller.snapshot.markdown).toBe("**Hallo** neueste Welt");
    });

    it("leaves it as it is while a saved record is read again", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, "**Hallo** neueste Welt");
        on.api.answer("field.read", FIELD_CURRENT).fault("createRecord", LATE, 1, "field.read");
        void field.controller.opened(input({ columnText: SECOND }));
        await on.clock.settle();

        void field.controller.saved(LATE_REPORT);

        await expectSecond(on, field);
        expect(field.controller.snapshot.markdown).toBe("**Hallo** neueste Welt");
    });

    it("leaves it as it is in plain text", async () => {
        const on = bench();
        on.api.answer("field.read", rejected("COMMIT_DENIED"));
        const field = await loadedField(on);
        expect(field.controller.snapshot.state).toBe("plainText");

        field.controller.change({ plainText: SECOND });
        await field.controller.saved(LATE_REPORT);

        expect(field.controller.snapshot).toMatchObject({ state: "plainText", plainText: SECOND });
    });

    it("leaves it as it is while the text is too long, and once it is short enough", async () => {
        const on = bench();
        on.api.answer("field.read", FIELD_OVERSIZE);
        const field = await loadedField(on, { columnText: TOO_LONG });
        field.controller.change({ plainText: `${TOO_LONG}x` });

        await field.controller.saved({ recordId: RECORD, columnText: TOO_LONG });

        expect(field.controller.snapshot).toMatchObject({ state: "tooLong", plainText: `${TOO_LONG}x` });
        field.controller.change({ plainText: SECOND });
        await field.controller.saved({ recordId: RECORD, columnText: TOO_LONG });
        await expectSecond(on, field);
    });

    it("leaves it as it is where the text can be formatted", async () => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, "**Hallo** neueste Welt");

        await field.controller.saved(LATE_REPORT);

        expect(field.controller.snapshot).toMatchObject({ plainText: SECOND, markdown: "**Hallo** neueste Welt" });
    });

    it("still says that the column needs no writing any more", async () => {
        const on = bench();
        on.api.answerAlways("field.read", FIELD_NONE);
        const field = await loadedField(on, { columnText: "Hallo \ud83d Welt" });
        expect(field.controller.snapshot.rewriteColumn).toBe(true);
        field.controller.change({ markdown: "**Hallo** neueste Welt" });

        await field.controller.saved({ recordId: RECORD, columnText: "Hallo \ufffd Welt" });

        expect(field.controller.snapshot.rewriteColumn).toBe(false);
    });
});

describe("a field the user emptied while it was read", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it.each([
        ["reports null for the empty column", "", null],
        ["reports the line breaks in another form", "eins\nzwei", "eins\r\nzwei"],
    ])("is taken for the user's change when the form %s", async (_how, typed, columnText) => {
        const on = bench();
        on.api.fault("createRecord", LATE, 1, "field.read");
        const field = makeField(on);
        void field.controller.load(input());
        await on.clock.settle();
        field.controller.change({ plainText: typed });

        void field.controller.opened(input({ columnText }));
        await on.clock.advance(1000);

        // Not a change from outside: nothing is said about it, and it is stored.
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", plainText: typed, hints: [] });
        await on.clock.advance(300);
        expect(on.api.sent("draft.save")).toHaveLength(1);
    });

    it("has nothing of the user's when nobody typed", async () => {
        const on = bench();
        on.api.fault("createRecord", UNANSWERED, 1, "settings.read");
        const field = makeField(on);
        void field.controller.load(input());
        await on.clock.settle();
        void field.controller.opened(input({ columnText: STORED_TEXT }));
        await on.clock.advance(60_000);

        expect(on.api.sent("draft.save")).toEqual([]);
    });
});
