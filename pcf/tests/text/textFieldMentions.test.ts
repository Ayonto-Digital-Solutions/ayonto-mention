import { plainTextHash } from "../../src/domain/plainTextHash";
import type { MentionDirectory, MentionPerson } from "../../src/domain/mentionTypes";
import { COLUMN, LIMITS } from "../../src/services/text/contract";
import { FakeTextFields } from "../../src/services/text/fake/fakeTextFields";
import type { FakeField } from "../../src/services/text/fake/fakeTextFields";
import type { FakeFault } from "../../src/services/text/fake/fakeTextWebApi";
import type { TextFieldControllerOptions } from "../../src/textfield/textFieldController";
import type { TextFieldInput } from "../../src/textfield/types";
import { doneAnswer, withResult } from "./support/contractFiles";
import {
    ANSWER_LOST,
    DANA,
    FIELD_CURRENT,
    FIELD_STALE,
    GRACE_SECONDS,
    KIM,
    NOT_SENT,
    OTHER_RECORD,
    OTHER_USER,
    RECORD,
    SETTINGS_ENABLED,
    STORED_MARKDOWN,
    STORED_TEXT,
    UNANSWERED,
    USER,
    afterDraftDelay,
    answerAsUsual,
    input,
    loadedField,
    makeField,
    pick,
    registeredBy,
    rejected,
    settingsWith,
    useBench,
} from "./support/harness";
import type { Bench, FieldUnderTest } from "./support/harness";
import { LONGEST_REQUEST, kindsSince } from "./support/stage";

/**
 * Whom a field mentions, and who is told of it. Two things that must not be
 * mixed up: everybody whose name stands in the text is stored with it, and
 * registered is only who was picked here, once.
 */

const GRACE = GRACE_SECONDS * 1000;
const HOUR = 3_600_000;
const TEXT = `${STORED_TEXT} @${DANA.name}`;
const MARKDOWN = `${STORED_MARKDOWN} @${DANA.name}`;
const FIELD: FakeField = { recordTable: "account", recordId: RECORD, sourceField: "description" };
const LATE: FakeFault = { takesEffect: true, answer: "late", delayMilliseconds: 1000 };
/** The platform did it, and answers after the control stopped waiting. */
const TOO_LATE: FakeFault = { takesEffect: true, answer: "late", delayMilliseconds: LONGEST_REQUEST };

/** A field with formatting and mentions, with the usual answers. */
async function mentioning(
    on: Bench,
    change: Partial<TextFieldInput> = {},
    options: Partial<TextFieldControllerOptions> = {}
): Promise<FieldUnderTest> {
    answerAsUsual(on);
    on.api.answerAlways("settings.read", settingsWith(true, true));
    return loadedField(on, change, options);
}

/** The table behind the field: a version that names Dana, and whose text names them too. */
function tableWithDana(on: Bench): FakeTextFields {
    on.api.answerAlways("settings.read", settingsWith(true, true));
    return new FakeTextFields(on.api, on.clock)
        .save(RECORD, TEXT, OTHER_USER)
        .putVersion(FIELD, MARKDOWN, TEXT, OTHER_USER, [DANA]);
}

/** What the editor reports when the user changes the text: the Markdown, and whom it mentions now. */
function edit({ controller }: FieldUnderTest, markdown: string, directory: MentionDirectory): void {
    controller.change({ markdown });
    controller.mentioned({ directory, picked: null });
}

function directories(on: Bench): readonly unknown[] {
    return on.api.sent("draft.save").map((row) => (JSON.parse(String(row[COLUMN.data])) as { directory: unknown }).directory);
}

describe("nobody is registered because a field is read", () => {
    const bench = useBench();

    afterEach(async () => {
        // Whatever could still come: every time of grace, every pause, the form saved, the field left.
        const on = bench();
        for (const controller of on.controllers) {
            controller.leave();
            void controller.saved({ recordId: RECORD, columnText: TEXT });
        }
        await on.clock.advance(HOUR);
        on.controllers.forEach((controller) => controller.dispose());
        await on.clock.advance(HOUR);
        expect(registeredBy(on)).toEqual([]);
    });

    it("on loading", async () => {
        const on = bench();
        tableWithDana(on);
        const field = await loadedField(on, { columnText: TEXT });

        expect(field.controller.snapshot).toMatchObject({ directory: [DANA], features: { formatting: true, mentions: true } });
    });

    it("on loading once more", async () => {
        const on = bench();
        tableWithDana(on);
        const field = await loadedField(on, { columnText: TEXT });

        await field.controller.load(input({ columnText: TEXT }));

        expect(field.controller.snapshot.directory).toEqual([DANA]);
    });

    it("on reading again", async () => {
        const on = bench();
        tableWithDana(on);
        const field = await loadedField(on, { columnText: TEXT });

        await field.controller.opened(input({ columnText: TEXT }));

        expect(field.controller.snapshot.directory).toEqual([DANA]);
    });

    it("on reading again because of a version somebody else stored, which names somebody more", async () => {
        const on = bench();
        const fields = tableWithDana(on);
        const field = await loadedField(on, { columnText: TEXT });
        const text = `${TEXT} @${KIM.name}`;
        fields.save(RECORD, text, OTHER_USER).putVersion(FIELD, `${MARKDOWN} @${KIM.name}`, text, OTHER_USER, [DANA, KIM]);

        await field.controller.opened(input({ columnText: text }));

        expect(field.controller.snapshot.directory).toEqual([DANA, KIM]);
    });

    it("on taking over a change from outside, also where it brings in a name that is known", async () => {
        const on = bench();
        const fields = tableWithDana(on);
        const text = `${TEXT} und noch einmal @${DANA.name}`;
        fields.save(RECORD, text, OTHER_USER);

        const field = await loadedField(on, { columnText: text });

        expect(field.controller.snapshot).toMatchObject({ directory: [DANA], hints: [{ kind: "outsideChange" }] });
        expect(directories(on)).toEqual([[DANA]]);
    });

    it("on a second control that shows the same field", async () => {
        const on = bench();
        tableWithDana(on);
        await loadedField(on, { columnText: TEXT });

        const second = await loadedField(on, { columnText: TEXT });

        expect(second.controller.snapshot.directory).toEqual([DANA]);
    });

    it("on typing in a text that mentions somebody already", async () => {
        const on = bench();
        tableWithDana(on);
        const field = await loadedField(on, { columnText: TEXT });

        field.controller.change({ markdown: `${MARKDOWN}!` });
        field.controller.mentioned({ directory: [DANA], picked: null });
        await on.clock.advance(GRACE);

        expect(directories(on)).toEqual([[DANA]]);
    });
});

describe("whoever was picked is registered once", () => {
    const bench = useBench();

    it("when the time of grace is over, not before, and with what the contract asks for", async () => {
        const on = bench();
        const field = await mentioning(on);

        pick(field, { markdown: MARKDOWN }, DANA);
        expect(field.controller.snapshot.commitPending).toBe(true);
        await on.clock.advance(GRACE - 1);
        expect(registeredBy(on)).toEqual([]);

        await on.clock.advance(1);
        expect(on.api.sent("mention.register")).toMatchObject([
            {
                [COLUMN.recordTable]: "account",
                [COLUMN.recordId]: RECORD,
                [COLUMN.sourceField]: "description",
                [COLUMN.recipientUserId]: DANA.userId,
            },
        ]);
        // What was picked is stored before anybody hears of it.
        expect(on.api.sentKinds.slice(2)).toEqual(["draft.save", "mention.register"]);
    });

    it("and never again: not on leaving, not on saving, not on reading again, not at the end", async () => {
        const on = bench();
        const field = await mentioning(on);
        pick(field, { markdown: MARKDOWN }, DANA);
        await on.clock.advance(GRACE);

        field.controller.leave();
        await field.controller.saved({ recordId: RECORD, columnText: TEXT });
        await field.controller.opened(input({ columnText: TEXT }));
        field.controller.leave();
        await on.clock.advance(HOUR);
        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(registeredBy(on)).toEqual([DANA.userId]);
    });

    it("when the field is left within the time of grace", async () => {
        const on = bench();
        const field = await mentioning(on);

        pick(field, { markdown: MARKDOWN }, DANA);
        field.controller.leave();
        await on.clock.settle();
        expect(registeredBy(on)).toEqual([DANA.userId]);

        await on.clock.advance(HOUR);
        expect(registeredBy(on)).toEqual([DANA.userId]);
    });

    it("when the form is saved within the time of grace, after the text became the version", async () => {
        const on = bench();
        const field = await mentioning(on);

        pick(field, { markdown: MARKDOWN }, DANA);
        await field.controller.saved({ recordId: RECORD, columnText: TEXT });

        expect(on.api.sentKinds.slice(2)).toEqual(["draft.save", "draft.commit", "mention.register"]);
        await on.clock.advance(HOUR);
        expect(registeredBy(on)).toEqual([DANA.userId]);
    });

    it.each([
        ["saved, then left", ["saved", "leave"]],
        ["left, then saved", ["leave", "saved"]],
        ["left, saved, and the control ended", ["leave", "saved", "dispose"]],
        ["saved, and the control ended", ["saved", "dispose"]],
        ["saved, read again and left", ["saved", "opened", "leave"]],
        ["left, and another record shown", ["leave", "load"]],
    ] as const)("when all of it happens at the same moment: %s", async (_what, steps) => {
        for (const wait of [0, GRACE]) {
            const on = bench();
            const before = registeredBy(on).length;
            const field = await mentioning(on);
            pick(field, { markdown: MARKDOWN }, DANA);
            // The second time around the time of grace is over at that very moment, too.
            await on.clock.advance(Math.max(0, wait - 1));
            const { controller } = field;
            const act = {
                saved: () => void controller.saved({ recordId: RECORD, columnText: TEXT }),
                leave: () => controller.leave(),
                opened: () => void controller.opened(input({ columnText: TEXT })),
                dispose: () => controller.dispose(),
                load: () => void controller.load(input({ recordId: OTHER_RECORD })),
            };
            steps.forEach((step) => act[step]());
            await on.clock.advance(1);
            await on.clock.advance(HOUR);

            expect(registeredBy(on).slice(before)).toEqual([DANA.userId]);
        }
    });

    it("in their own time, where the text that was saved before them meant somebody else by the same name", async () => {
        const on = bench();
        const field = await mentioning(on);
        const other: MentionPerson = { ...DANA, userId: KIM.userId };
        pick(field, { markdown: MARKDOWN }, DANA);
        await afterDraftDelay(on);
        edit(field, STORED_MARKDOWN, []);
        pick(field, { markdown: `${MARKDOWN} und mehr` }, other);
        await afterDraftDelay(on);

        await field.controller.saved({ recordId: RECORD, columnText: TEXT });
        expect(registeredBy(on)).toEqual([]);

        await on.clock.advance(GRACE);
        expect(registeredBy(on)).toEqual([other.userId]);
    });

    it("when the control ends within the time of grace, and only for the record the field belonged to", async () => {
        const on = bench();
        const field = await mentioning(on);

        pick(field, { markdown: MARKDOWN }, DANA);
        void field.controller.load(input({ recordId: OTHER_RECORD }));
        await on.clock.advance(HOUR);

        expect(on.api.sent("mention.register").map((row) => row[COLUMN.recordId])).toEqual([RECORD]);
    });

    it.each(["MARKDOWN_TOO_LONG", "HOST_NOT_WRITABLE"])(
        "also when the last draft of a field that is left was refused with %s",
        async (code) => {
            const on = bench();
            const field = await mentioning(on);
            on.api.answer("draft.save", rejected(code));

            pick(field, { markdown: MARKDOWN }, DANA);
            field.controller.dispose();
            await on.clock.advance(HOUR);

            expect(registeredBy(on)).toEqual([DANA.userId]);
        }
    );

    it.each(["MARKDOWN_TOO_LONG", "HOST_NOT_WRITABLE"])("also when their draft was refused with %s and the field stays open", async (code) => {
        const on = bench();
        const field = await mentioning(on);
        on.api.answer("draft.save", rejected(code));

        pick(field, { markdown: MARKDOWN }, DANA);
        await on.clock.advance(HOUR);
        await field.controller.saved({ recordId: RECORD, columnText: TEXT });

        expect(registeredBy(on)).toEqual([DANA.userId]);
        expect(field.controller.snapshot).toMatchObject({ notTold: [], commitPending: false });
    });

    it("also where the text was stored and committed long before", async () => {
        const on = bench();
        answerAsUsual(on);
        on.api.answerAlways("settings.read", settingsWith(true, true, 60));
        const field = await loadedField(on);
        pick(field, { markdown: MARKDOWN }, DANA);
        // Nobody left the field, and `saved` is what ends the time of grace: here it was refused as not of this record.
        await on.clock.advance(20_000);
        expect(registeredBy(on)).toEqual([]);

        // Nothing is left to store for the field that is left. Whom it mentions is seen to all the same.
        field.controller.dispose();
        await on.clock.settle();

        expect(registeredBy(on)).toEqual([DANA.userId]);
    });

    it("each of several people, at their own time and one after the other", async () => {
        const on = bench();
        const field = await mentioning(on);

        pick(field, { markdown: MARKDOWN }, DANA);
        await on.clock.advance(2000);
        pick(field, { markdown: `${MARKDOWN} @${KIM.name}` }, KIM, [DANA]);
        await on.clock.advance(GRACE - 2000);
        expect(registeredBy(on)).toEqual([DANA.userId]);

        await on.clock.advance(2000);
        expect(registeredBy(on)).toEqual([DANA.userId, KIM.userId]);
        expect(directories(on).at(-1)).toEqual([DANA, KIM]);
    });

    it("once where they were picked twice, and the time of grace counts from the second time", async () => {
        const on = bench();
        const field = await mentioning(on);

        pick(field, { markdown: MARKDOWN }, DANA);
        await on.clock.advance(3000);
        pick(field, { markdown: `${MARKDOWN} und @${DANA.name}` }, DANA);
        await on.clock.advance(GRACE - 1);
        expect(registeredBy(on)).toEqual([]);

        await on.clock.advance(HOUR);
        expect(registeredBy(on)).toEqual([DANA.userId]);
        expect(directories(on).at(-1)).toEqual([DANA]);
    });

    it("whichever of the two the editor reports first, the text or whom it mentions", async () => {
        const on = bench();
        const field = await mentioning(on);

        field.controller.mentioned({ directory: [DANA], picked: DANA });
        field.controller.change({ markdown: MARKDOWN });
        await on.clock.advance(GRACE);

        expect(registeredBy(on)).toEqual([DANA.userId]);
        expect(directories(on)).toEqual([[DANA]]);
    });

    it("also without a time of grace", async () => {
        const on = bench();
        answerAsUsual(on);
        on.api.answerAlways("settings.read", settingsWith(true, true, 0));
        const field = await loadedField(on);

        pick(field, { markdown: MARKDOWN }, DANA);
        await on.clock.advance(1);

        expect(registeredBy(on)).toEqual([DANA.userId]);
    });

    it("also where drafts are refused for the field: whom the user told of it has nothing to do with that", async () => {
        const on = bench();
        const field = await mentioning(on);
        on.api.answerAlways("draft.save", rejected("HOST_CREATE_DENIED"));

        pick(field, { markdown: MARKDOWN }, DANA);
        await on.clock.advance(GRACE);

        expect(registeredBy(on)).toEqual([DANA.userId]);
    });

    it("also when the version is another one by then", async () => {
        const on = bench();
        const field = await mentioning(on);
        on.api.answerAlways("draft.commit", rejected("VERSION_CONFLICT"));

        pick(field, { markdown: MARKDOWN }, DANA);
        await field.controller.saved({ recordId: RECORD, columnText: TEXT });
        await on.clock.advance(HOUR);

        expect(registeredBy(on)).toEqual([DANA.userId]);
    });
});

describe("a registration nobody answers", () => {
    const bench = useBench();

    it.each([
        ["whose answer is lost", ANSWER_LOST],
        ["whose answer comes too late", TOO_LATE],
    ])("%s is one registration: the transport asks for the same row", async (_what, fault) => {
        const on = bench();
        const fields = tableWithDana(on);
        const field = await loadedField(on, { columnText: TEXT });
        on.api.fault("createRecord", fault, 1, "mention.register");

        pick(field, { markdown: `${MARKDOWN} @${KIM.name}` }, KIM, [DANA]);
        field.controller.leave();
        await on.clock.advance(HOUR);

        expect(registeredBy(on)).toEqual([KIM.userId]);
        expect(fields.episodesOf(FIELD, KIM.userId)).toHaveLength(1);
        field.controller.leave();
        await on.clock.advance(HOUR);
        expect(registeredBy(on)).toEqual([KIM.userId]);
    });

    it("is asked again at the next occasion, and the plug-in finds the episode there already is", async () => {
        const on = bench();
        const fields = tableWithDana(on);
        const field = await loadedField(on, { columnText: TEXT });
        // It takes effect, and neither the row nor the second attempt is ever answered.
        on.api.fault("createRecord", { takesEffect: true, answer: "never" }, 2, "mention.register");
        on.api.fault("retrieveRecord", UNANSWERED, 10, "mention.register");

        pick(field, { markdown: `${MARKDOWN} @${KIM.name}` }, KIM, [DANA]);
        field.controller.leave();
        await on.clock.advance(LONGEST_REQUEST + 1000);
        expect(registeredBy(on)).toEqual([KIM.userId]);
        expect(field.controller.snapshot).toMatchObject({ hints: [], notTold: [], commitPending: true });
        on.api.stopFaulting("retrieveRecord");

        // Not by itself, and by the next occasion.
        await on.clock.advance(HOUR);
        expect(registeredBy(on)).toEqual([KIM.userId]);
        field.controller.leave();
        await on.clock.settle();

        expect(registeredBy(on)).toEqual([KIM.userId, KIM.userId]);
        expect(fields.episodesOf(FIELD, KIM.userId)).toHaveLength(1);
        field.controller.leave();
        await on.clock.advance(HOUR);
        expect(registeredBy(on)).toHaveLength(2);
    });

    it("uses up the occasion it was sent for, also where two came at the same moment", async () => {
        const on = bench();
        const field = await mentioning(on);
        on.api.fault("createRecord", UNANSWERED, LIMITS.createAttempts, "mention.register");

        pick(field, { markdown: MARKDOWN }, DANA);
        void field.controller.saved({ recordId: RECORD, columnText: TEXT });
        field.controller.leave();
        await on.clock.advance(HOUR);
        expect(registeredBy(on)).toEqual([DANA.userId]);

        field.controller.leave();
        await on.clock.advance(HOUR);
        expect(registeredBy(on)).toEqual([DANA.userId, DANA.userId]);
    });

    it("is not asked again within the time the plug-in said to wait, not even when the field is left for good", async () => {
        const on = bench();
        const field = await mentioning(on);
        on.api.answer("mention.register", rejected("LIMIT_REQUESTS"));

        pick(field, { markdown: MARKDOWN }, DANA);
        await on.clock.advance(GRACE);
        expect(registeredBy(on)).toEqual([DANA.userId]);
        field.controller.leave();
        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(registeredBy(on)).toEqual([DANA.userId]);
    });

    it("that is under way when the form is saved and the field left is not sent a second time", async () => {
        const on = bench();
        const field = await mentioning(on);
        on.api.fault("createRecord", LATE, 1, "mention.register");

        pick(field, { markdown: MARKDOWN }, DANA);
        await on.clock.advance(GRACE);
        void field.controller.saved({ recordId: RECORD, columnText: TEXT });
        field.controller.leave();
        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(registeredBy(on)).toEqual([DANA.userId]);
    });

    it("that failed while the field was left for good gets its one more turn", async () => {
        const on = bench();
        const field = await mentioning(on);
        on.api.fault("createRecord", UNANSWERED, LIMITS.createAttempts, "mention.register");

        pick(field, { markdown: MARKDOWN }, DANA);
        field.controller.leave();
        await on.clock.settle();
        expect(registeredBy(on)).toEqual([DANA.userId]);
        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(registeredBy(on)).toEqual([DANA.userId, DANA.userId]);
    });
});

describe("a name that was taken out again", () => {
    const bench = useBench();

    it("before the time of grace is over is nobody's business", async () => {
        const on = bench();
        const field = await mentioning(on);

        pick(field, { markdown: MARKDOWN }, DANA);
        await on.clock.advance(2000);
        edit(field, STORED_MARKDOWN, []);
        expect(field.controller.snapshot.directory).toEqual([]);
        await on.clock.advance(GRACE);
        field.controller.leave();
        await field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(registeredBy(on)).toEqual([]);
        expect(directories(on).at(-1)).toEqual([]);
    });

    it("and put in again is registered, when the field is left", async () => {
        const on = bench();
        const field = await mentioning(on);

        pick(field, { markdown: MARKDOWN }, DANA);
        edit(field, STORED_MARKDOWN, []);
        await on.clock.advance(GRACE);
        // Undone: the text names them again, and nobody picked them a second time.
        edit(field, MARKDOWN, [DANA]);
        expect(field.controller.snapshot.directory).toEqual([DANA]);
        await on.clock.advance(HOUR);
        expect(registeredBy(on)).toEqual([]);

        field.controller.leave();
        await on.clock.settle();
        expect(registeredBy(on)).toEqual([DANA.userId]);
    });

    it("after they were told, and picked anew once that was stored, opens a new episode", async () => {
        const on = bench();
        const fields = tableWithDana(on);
        const field = await loadedField(on, { columnText: TEXT });
        const { controller } = field;
        const text = `${TEXT} @${KIM.name}`;
        const markdown = `${MARKDOWN} @${KIM.name}`;
        pick(field, { markdown }, KIM, [DANA]);
        fields.save(RECORD, text);
        await controller.saved({ recordId: RECORD, columnText: text });

        edit(field, MARKDOWN, [DANA]);
        fields.save(RECORD, TEXT);
        await controller.saved({ recordId: RECORD, columnText: TEXT });
        expect(fields.episodesOf(FIELD, KIM.userId)).toMatchObject([{ episode: 1, isOpen: false }]);

        pick(field, { markdown }, KIM, [DANA]);
        await on.clock.advance(GRACE);
        expect(fields.episodesOf(FIELD, KIM.userId)).toMatchObject([
            { episode: 1, isOpen: false },
            { episode: 2, isOpen: true },
        ]);
    });
});

describe("a record that is new", () => {
    const bench = useBench();

    beforeEach(() => {
        bench().api.answerAlways("draft.bind", doneAnswer("draft.bind"));
    });

    it("registers nobody before it was saved for the first time, and then everybody once, after its draft was bound", async () => {
        const on = bench();
        const field = await mentioning(on, { recordId: null, columnText: "" });

        pick(field, { markdown: `@${DANA.name}` }, DANA);
        await on.clock.advance(GRACE);
        field.controller.leave();
        await on.clock.advance(HOUR);
        expect(registeredBy(on)).toEqual([]);
        expect(field.controller.snapshot.commitPending).toBe(true);

        const mark = on.api.calls.length;
        await field.controller.saved({ recordId: RECORD, columnText: `@${DANA.name}` });
        expect(kindsSince(on, mark)).toEqual(["draft.bind", "mention.register"]);
        expect(on.api.sent("mention.register")).toMatchObject([{ [COLUMN.recordId]: RECORD }]);
        expect(field.controller.snapshot.commitPending).toBe(false);
        await on.clock.advance(HOUR);
        expect(registeredBy(on)).toEqual([DANA.userId]);
    });

    it("that is never saved tells nobody", async () => {
        const on = bench();
        const field = await mentioning(on, { recordId: null, columnText: "" });

        pick(field, { markdown: `@${DANA.name}` }, DANA);
        field.controller.leave();
        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(registeredBy(on)).toEqual([]);
    });

    it("that is saved as the form closes registers them under its id", async () => {
        const on = bench();
        const field = await mentioning(on, { recordId: null, columnText: "" });

        pick(field, { markdown: `@${DANA.name}` }, DANA);
        void field.controller.saved({ recordId: RECORD, columnText: `@${DANA.name}` });
        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(on.api.sent("mention.register")).toMatchObject([{ [COLUMN.recordId]: RECORD }]);
    });

    it.each([
        ["left and saved", 0],
        ["saved as the time of grace is over", GRACE],
    ])("that is %s at the same moment registers them right after its draft is bound", async (_when, wait) => {
        const on = bench();
        const field = await mentioning(on, { recordId: null, columnText: "" });
        const mark = on.api.calls.length;

        pick(field, { markdown: `@${DANA.name}` }, DANA);
        // The draft is still under way when the form saves.
        on.api.fault("createRecord", { takesEffect: true, answer: "late", delayMilliseconds: GRACE }, 1, "draft.save");
        await on.clock.advance(wait);
        if (wait === 0) {
            field.controller.leave();
        }
        const saved = field.controller.saved({ recordId: RECORD, columnText: `@${DANA.name}` });
        await on.clock.advance(GRACE);
        await saved;

        expect(kindsSince(on, mark)).toEqual(["draft.save", "draft.bind", "mention.register"]);
    });

    it("whose draft could not be bound registers them all the same", async () => {
        const on = bench();
        const field = await mentioning(on, { recordId: null, columnText: "" });
        on.api.answerAlways("draft.bind", rejected("DRAFT_NOT_FOUND"));

        pick(field, { markdown: `@${DANA.name}` }, DANA);
        await field.controller.saved({ recordId: RECORD, columnText: `@${DANA.name}` });
        await on.clock.advance(HOUR);

        expect(on.api.sent("mention.register")).toMatchObject([{ [COLUMN.recordId]: RECORD }]);
    });
});

describe("two controls that show one field", () => {
    const bench = useBench();

    it.each([
        ["still stands in the text", ` @${DANA.name}!`, [DANA.userId]],
        ["was taken out there", "!", []],
    ])("of a new record register whoever was picked in one, when the user went on in the other, and the name %s", async (_what, end, told) => {
        const on = bench();
        on.api.answerAlways("settings.read", settingsWith(true, true));
        const fields = new FakeTextFields(on.api, on.clock);
        const one = await loadedField(on, { recordId: null });
        const two = await loadedField(on, { recordId: null });

        pick(one, { markdown: TEXT }, DANA);
        one.controller.leave();
        await two.controller.opened(input({ recordId: null, columnText: TEXT }));
        const text = `${STORED_TEXT}${end}`;
        two.controller.change({ markdown: text });
        await on.clock.advance(300);
        fields.save(RECORD, text);
        for (const { controller } of [one, two]) {
            void controller.saved({ recordId: RECORD, columnText: text });
        }
        await on.clock.advance(HOUR);

        expect(registeredBy(on)).toEqual(told);
        expect(fields.directoryOf(FIELD).map((person) => person.userId)).toEqual(told);

        // What the first one holds is older than what was saved, also when it goes.
        one.controller.dispose();
        await on.clock.advance(HOUR);
        expect(registeredBy(on)).toEqual(told);
    });

    it("of a new record know in the one that was loaded later whom the other one mentions, also after the first save", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", settingsWith(true, true));
        const fields = new FakeTextFields(on.api, on.clock);
        const one = await loadedField(on, { recordId: null });
        pick(one, { markdown: TEXT }, DANA);
        await on.clock.advance(300);
        const two = await loadedField(on, { recordId: null, columnText: TEXT });
        fields.save(RECORD, TEXT);
        for (const { controller } of [one, two]) {
            void controller.saved({ recordId: RECORD, columnText: TEXT });
        }
        await on.clock.advance(HOUR);

        two.controller.change({ markdown: `${TEXT}!` });
        await on.clock.advance(300);

        expect(two.controller.snapshot.directory).toEqual([DANA]);
        expect(directories(on).at(-1)).toEqual([DANA]);
    });

    it.each([
        ["was saved", true],
        ["was given up", false],
    ])("know nobody any more in the next new record, after the one before %s", async (_what, isSaved) => {
        const on = bench();
        on.api.answerAlways("settings.read", settingsWith(true, true));
        const fields = new FakeTextFields(on.api, on.clock);
        const first = await loadedField(on, { recordId: null });
        pick(first, { markdown: TEXT }, DANA);
        await on.clock.advance(300);
        if (isSaved) {
            fields.save(RECORD, TEXT);
            await first.controller.saved({ recordId: RECORD, columnText: TEXT });
            expect(fields.directoryOf(FIELD)).toEqual([DANA]);
        }
        first.controller.dispose();
        await on.clock.advance(HOUR);

        // Here the name is typed, and nobody is picked: it must not look as if Dana was told.
        const next = await loadedField(on, { recordId: null, columnText: "" });
        next.controller.change({ markdown: TEXT });
        await on.clock.advance(300);

        expect(next.controller.snapshot.directory).toEqual([]);
        expect(directories(on).at(-1)).toEqual([]);

        // Nor where the form begins with a text that has the name in it.
        const filled = await loadedField(on, { recordId: null, columnText: TEXT });
        expect(filled.controller.snapshot.directory).toEqual([]);
    });

    it.each([
        ["with formatting", true],
        ["without formatting", false],
    ])("know in both whom one of them mentions, %s", async (_how, formatting) => {
        const on = bench();
        on.api.answerAlways("settings.read", settingsWith(formatting, true));
        const fields = new FakeTextFields(on.api, on.clock).save(RECORD, STORED_TEXT, OTHER_USER);
        const one = await loadedField(on);
        const two = await loadedField(on);

        pick(one, formatting ? { markdown: TEXT } : { plainText: TEXT }, DANA);
        one.controller.leave();
        await two.controller.opened(input({ columnText: TEXT }));
        expect(two.controller.snapshot.directory).toEqual([DANA]);

        // The user goes on in the other one, and saves.
        const text = `${TEXT}!`;
        two.controller.change(formatting ? { markdown: text } : { plainText: text });
        await on.clock.advance(300);
        fields.save(RECORD, text);
        for (const { controller } of [one, two]) {
            void controller.saved({ recordId: RECORD, columnText: text });
        }
        await on.clock.advance(HOUR);

        expect(fields.versionOf(FIELD)).toMatchObject({ plainHash: plainTextHash(text) });
        expect(fields.directoryOf(FIELD)).toEqual([DANA]);
        expect(registeredBy(on)).toEqual([DANA.userId]);
    });

    it.each([
        ["with formatting", true],
        ["without formatting", false],
    ])("of a new record register nobody whose name was taken out in the other one, also when the form closes, %s", async (_how, formatting) => {
        const on = bench();
        on.api.answerAlways("settings.read", settingsWith(formatting, true));
        const fields = new FakeTextFields(on.api, on.clock);
        const inEditor = (text: string) => (formatting ? { markdown: text } : { plainText: text });
        const one = await loadedField(on, { recordId: null });
        const two = await loadedField(on, { recordId: null });

        pick(one, inEditor(TEXT), DANA);
        // The draft of the first one is under way for long: what the form tells it has to wait.
        on.api.fault("createRecord", LATE, 1, "draft.save");
        one.controller.leave();
        await two.controller.opened(input({ recordId: null, columnText: TEXT }));
        two.controller.change(inEditor(STORED_TEXT));
        void one.controller.opened(input({ recordId: null, columnText: STORED_TEXT }));
        fields.save(RECORD, STORED_TEXT);
        for (const { controller } of [one, two]) {
            void controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
        }
        one.controller.dispose();
        two.controller.dispose();
        await on.clock.advance(HOUR);

        expect(registeredBy(on)).toEqual([]);
        expect(fields.directoryOf(FIELD)).toEqual([]);
    });

    it("without formatting take a name out of the version that was picked in the other one", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", settingsWith(false, true));
        const fields = new FakeTextFields(on.api, on.clock).save(RECORD, STORED_TEXT, OTHER_USER);
        const one = await loadedField(on);
        const two = await loadedField(on);
        const saveAs = async (text: string): Promise<void> => {
            fields.save(RECORD, text);
            for (const { controller } of [one, two]) {
                void controller.saved({ recordId: RECORD, columnText: text });
            }
            await on.clock.advance(HOUR);
        };

        pick(one, { plainText: TEXT }, DANA);
        one.controller.leave();
        // The second one reads the field before the draft of the first one is there.
        await two.controller.opened(input({ columnText: TEXT }));
        await saveAs(TEXT);
        expect(fields.directoryOf(FIELD)).toEqual([DANA]);

        two.controller.change({ plainText: STORED_TEXT });
        await on.clock.advance(300);
        await saveAs(STORED_TEXT);

        expect(fields.directoryOf(FIELD)).toEqual([]);
    });

    it("both mean whoever was picked last, where another one has the same name", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", settingsWith(true, true));
        const fields = new FakeTextFields(on.api, on.clock);
        const other = { name: DANA.name, userId: KIM.userId };
        const one = await loadedField(on, { recordId: null });
        const two = await loadedField(on, { recordId: null });
        const text = `Neu: ${TEXT}`;

        pick(one, { markdown: TEXT }, DANA);
        await two.controller.opened(input({ recordId: null, columnText: TEXT }));
        pick(one, { markdown: text }, other);
        one.controller.leave();
        await two.controller.opened(input({ recordId: null, columnText: text }));
        two.controller.change({ markdown: `${text}!` });
        void one.controller.opened(input({ recordId: null, columnText: `${text}!` }));
        await on.clock.advance(300);
        fields.save(RECORD, `${text}!`);
        for (const { controller } of [one, two]) {
            void controller.saved({ recordId: RECORD, columnText: `${text}!` });
        }
        await on.clock.advance(HOUR);

        expect(fields.directoryOf(FIELD)).toEqual([other]);
        expect(registeredBy(on)).toEqual([other.userId]);
    });

    it("know whoever is picked in one of them between the first save and the draft being bound", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", settingsWith(true, true));
        const fields = new FakeTextFields(on.api, on.clock);
        const one = await loadedField(on, { recordId: null });
        const two = await loadedField(on, { recordId: null });
        one.controller.change({ markdown: `${STORED_TEXT}!` });
        fields.save(RECORD, `${STORED_TEXT}!`);
        // The first one has its draft to store before it is the record's. The second one is that at once.
        on.api.fault("createRecord", LATE, 1, "draft.save");
        for (const { controller } of [one, two]) {
            void controller.saved({ recordId: RECORD, columnText: `${STORED_TEXT}!` });
        }
        await on.clock.advance(100);

        pick(one, { markdown: TEXT }, DANA);
        void two.controller.opened(input({ columnText: TEXT }));
        await on.clock.advance(HOUR);

        expect(two.controller.snapshot.directory).toEqual([DANA]);
    });

    it("are of one record: a second new record that is open at the same time knows nobody of the first", async () => {
        const on = bench();
        await mentioning(on);
        const first = await loadedField(on, { recordId: null });
        const second = await loadedField(on, { recordId: null, columnText: "" });

        pick(first, { markdown: TEXT }, DANA);
        // Here the name is typed, and nobody is picked.
        second.controller.change({ markdown: TEXT });
        await on.clock.advance(300);

        expect(second.controller.snapshot.directory).toEqual([]);
        expect(first.controller.snapshot.directory).toEqual([DANA]);
    });

    it("mean whom the version names when the form shows the record again, whoever was picked before that", async () => {
        const on = bench();
        const fields = tableWithDana(on);
        const field = await loadedField(on, { columnText: TEXT });
        pick(field, { markdown: MARKDOWN }, { name: DANA.name, userId: KIM.userId });
        await on.clock.advance(300);
        await field.controller.load(input({ recordId: OTHER_RECORD }));
        await on.clock.advance(HOUR);
        fields.putVersion(FIELD, MARKDOWN, TEXT, OTHER_USER, [DANA]);

        await field.controller.load(input({ columnText: TEXT }));

        expect(field.controller.snapshot.directory).toEqual([DANA]);
    });

    it("forget whoever was picked and taken out again when the form shows another record in between", async () => {
        const on = bench();
        const field = await mentioning(on);
        pick(field, { markdown: MARKDOWN }, DANA);
        edit(field, STORED_MARKDOWN, []);
        await on.clock.advance(300);
        await field.controller.load(input({ recordId: OTHER_RECORD }));
        await field.controller.load(input());

        // Typed, not picked.
        field.controller.change({ markdown: MARKDOWN });
        await on.clock.advance(300);

        expect(field.controller.snapshot.directory).toEqual([]);
        expect(registeredBy(on)).toEqual([]);
    });

    it("register whoever was picked in one of them once", async () => {
        const on = bench();
        const first = await mentioning(on);
        const second = await loadedField(on);

        pick(first, { markdown: MARKDOWN }, DANA);
        void second.controller.opened(input({ columnText: TEXT }));
        await on.clock.advance(GRACE);
        for (const { controller } of [first, second]) {
            controller.leave();
            void controller.saved({ recordId: RECORD, columnText: TEXT });
        }
        await on.clock.advance(HOUR);
        first.controller.dispose();
        second.controller.dispose();
        await on.clock.advance(HOUR);

        expect(registeredBy(on)).toEqual([DANA.userId]);
    });
});

describe("somebody who will not be told", () => {
    const bench = useBench();

    it("stays in the text and in the directory, and is named once with the code", async () => {
        const on = bench();
        const field = await mentioning(on);
        on.api.answerAlways("mention.register", rejected("RECIPIENT_INVALID"));

        pick(field, { markdown: MARKDOWN }, DANA);
        await on.clock.advance(GRACE);
        expect(field.controller.snapshot).toMatchObject({
            markdown: MARKDOWN,
            directory: [DANA],
            notTold: [{ person: DANA, code: "RECIPIENT_INVALID" }],
            hints: [],
            commitPending: true,
        });

        await field.controller.saved({ recordId: RECORD, columnText: TEXT });
        expect(field.controller.snapshot.notTold).toHaveLength(1);
        expect(field.controller.snapshot.commitPending).toBe(false);
        expect(registeredBy(on)).toEqual([DANA.userId]);
    });

    it("is not named any more once the name does not stand in the text", async () => {
        const on = bench();
        const field = await mentioning(on);
        on.api.answerAlways("mention.register", rejected("LIMIT_COOLDOWN"));
        pick(field, { markdown: MARKDOWN }, DANA);
        await on.clock.advance(GRACE);

        const heard = field.snapshots.length;
        edit(field, STORED_MARKDOWN, []);

        expect(field.controller.snapshot.notTold).toEqual([]);
        expect(field.snapshots).toHaveLength(heard + 1);
    });

    it("is not named any more either when the editor only reports the text", async () => {
        const on = bench();
        const field = await mentioning(on);
        on.api.answerAlways("mention.register", rejected("LIMIT_COOLDOWN"));
        pick(field, { markdown: MARKDOWN }, DANA);
        await on.clock.advance(GRACE);

        field.controller.change({ markdown: STORED_MARKDOWN });
        await on.clock.advance(300);

        expect(field.controller.snapshot).toMatchObject({ notTold: [], directory: [] });
    });

    it("is not named any more after the form was loaded again, and still is after the field was read again", async () => {
        const on = bench();
        const field = await mentioning(on);
        on.api.answerAlways("mention.register", rejected("LIMIT_COOLDOWN"));
        on.api.answerAlways("field.read", withResult(FIELD_CURRENT, { markdown: MARKDOWN, directory: [DANA] }));
        pick(field, { markdown: MARKDOWN }, DANA);
        await on.clock.advance(GRACE);

        await field.controller.opened(input({ columnText: TEXT }));
        expect(field.controller.snapshot.notTold).toHaveLength(1);

        await field.controller.load(input({ columnText: TEXT }));
        expect(field.controller.snapshot.notTold).toEqual([]);
    });

    it("does not keep the others from being told", async () => {
        const on = bench();
        const field = await mentioning(on);
        on.api.answer("mention.register", rejected("LIMIT_RECIPIENTS_FIELD"));

        pick(field, { markdown: MARKDOWN }, DANA);
        pick(field, { markdown: `${MARKDOWN} @${KIM.name}` }, KIM, [DANA]);
        await on.clock.advance(GRACE);

        expect(registeredBy(on)).toEqual([DANA.userId, KIM.userId]);
        expect(field.controller.snapshot.notTold).toEqual([{ person: DANA, code: "LIMIT_RECIPIENTS_FIELD" }]);
    });
});

describe("a column nobody can be mentioned in", () => {
    const bench = useBench();

    it.each([
        ["because the switch is off", settingsWith(true, false)],
        ["because the plug-in is one of 2.0", SETTINGS_ENABLED],
    ])("registers nobody, %s, and still stores whom the text names", async (_what, settings) => {
        const on = bench();
        answerAsUsual(on);
        on.api.answerAlways("settings.read", settings);
        on.api.answerAlways("field.read", withResult(FIELD_CURRENT, { markdown: MARKDOWN, directory: [DANA] }));
        const field = await loadedField(on, { columnText: TEXT });
        expect(field.controller.snapshot).toMatchObject({ features: { formatting: true, mentions: false }, directory: [DANA] });

        pick(field, { markdown: `${MARKDOWN}!` }, DANA);
        await field.controller.saved({ recordId: RECORD, columnText: `${TEXT}!` });
        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(registeredBy(on)).toEqual([]);
        expect(directories(on)).toEqual([[DANA]]);
    });

    it("says nothing about anybody it does not register", async () => {
        const on = bench();
        answerAsUsual(on);
        on.api.answerAlways("settings.read", settingsWith(true, false));
        const field = await loadedField(on);

        pick(field, { markdown: MARKDOWN }, DANA);
        await field.controller.saved({ recordId: RECORD, columnText: TEXT });

        expect(field.controller.snapshot).toMatchObject({ notTold: [], hints: [], commitPending: false });
    });
});

describe("the directory of a field", () => {
    const bench = useBench();

    it("is that of the text, whatever the picker reports: whoever stands in it, in its order, and nobody else", async () => {
        const on = bench();
        const field = await mentioning(on);
        const { controller } = field;
        const store = async (markdown: string): Promise<unknown> => {
            controller.change({ markdown });
            await on.clock.advance(300);
            expect(controller.snapshot.directory).toEqual(directories(on).at(-1));
            return directories(on).at(-1);
        };

        pick(field, { markdown: MARKDOWN }, DANA);
        pick(field, { markdown: `@${KIM.name} ${MARKDOWN}` }, KIM, [DANA]);
        await on.clock.advance(300);
        expect(directories(on)).toEqual([[KIM, DANA]]);

        expect(await store(`@${KIM.name} ${STORED_MARKDOWN}`)).toEqual([KIM]);
        expect(await store(`${STORED_MARKDOWN} @${KIM.name}a`)).toEqual([]);
        // Known they are still: undoing brings them back.
        expect(await store(MARKDOWN)).toEqual([DANA]);
    });

    it("follows the picker without the listener being called for it", async () => {
        const on = bench();
        const field = await mentioning(on);
        const heard = field.snapshots.length;

        edit(field, MARKDOWN, [DANA]);

        expect(field.controller.snapshot.directory).toEqual([DANA]);
        expect(field.snapshots).toHaveLength(heard);
    });

    it("finds a name in a heading, which the plain text writes in capitals", async () => {
        const on = bench();
        const field = await mentioning(on);

        pick(field, { markdown: `# @${DANA.name}` }, DANA);
        await on.clock.advance(GRACE);

        expect(field.controller.snapshot).toMatchObject({ directory: [DANA] });
        expect(directories(on)).toEqual([[DANA]]);
        expect(registeredBy(on)).toEqual([DANA.userId]);
    });

    it("belongs to the text from the first reading on, with a new number", async () => {
        const on = bench();
        tableWithDana(on);
        const field = await loadedField(on, { columnText: TEXT });

        expect(field.snapshots.at(-1)).toMatchObject({ revision: 1, directory: [DANA], markdown: MARKDOWN });
    });

    it("goes to the plug-in when only who is meant changed, and the text did not", async () => {
        const on = bench();
        const fields = tableWithDana(on);
        const field = await loadedField(on, { columnText: TEXT });
        const other = { name: DANA.name, userId: KIM.userId };

        // The name was typed over with the same name of somebody else, picked anew.
        pick(field, { markdown: MARKDOWN }, other);
        fields.save(RECORD, TEXT);
        await field.controller.saved({ recordId: RECORD, columnText: TEXT });

        expect(directories(on)).toEqual([[other]]);
        expect(fields.directoryOf(FIELD)).toEqual([other]);
        expect(registeredBy(on)).toEqual([KIM.userId]);
    });

    it("means whom the version names again when picking somebody of the same name was undone", async () => {
        const on = bench();
        const fields = tableWithDana(on);
        const field = await loadedField(on, { columnText: TEXT });

        pick(field, { markdown: MARKDOWN }, { name: DANA.name, userId: KIM.userId });
        await on.clock.advance(300);
        edit(field, MARKDOWN, [DANA]);
        await on.clock.advance(300);
        // Something else changes the column: it still means the same person.
        const text = `Neu: ${TEXT}`;
        fields.save(RECORD, text);
        await field.controller.opened(input({ columnText: text }));
        await on.clock.advance(HOUR);

        expect(field.controller.snapshot.directory).toEqual([DANA]);
        expect(directories(on).at(-1)).toEqual([DANA]);
        expect(registeredBy(on)).toEqual([]);
    });

    it("goes out once more before the commit when a draft with the same text means somebody else", async () => {
        const on = bench();
        const fields = tableWithDana(on);
        const field = await loadedField(on, { columnText: TEXT });
        const other = { name: KIM.name, userId: "77777777-7777-4777-8777-777777777777" };
        const text = `${TEXT} @${KIM.name}`;
        pick(field, { markdown: `${MARKDOWN} @${KIM.name}` }, KIM, [DANA]);
        await on.clock.advance(300);
        expect(directories(on)).toEqual([[DANA, KIM]]);

        pick(field, { markdown: `${MARKDOWN} @${KIM.name}` }, other, [DANA]);
        fields.save(RECORD, text);
        await field.controller.saved({ recordId: RECORD, columnText: text });

        expect(directories(on)).toEqual([[DANA, KIM], [DANA, other]]);
        // No version in between that names the one who was not meant.
        expect(fields.versionsOf(FIELD)).toHaveLength(2);
        expect(fields.directoryOf(FIELD)).toEqual([DANA, other]);
        expect(registeredBy(on)).toEqual([other.userId]);
    });

    it("leaves out an entry the plug-in would refuse the whole draft for", async () => {
        const on = bench();
        const field = await mentioning(on);

        field.controller.change({ markdown: MARKDOWN });
        field.controller.mentioned({ directory: [{ name: DANA.name, userId: "dana" }], picked: { name: DANA.name, userId: "dana" } });
        await on.clock.advance(GRACE);

        expect(directories(on)).toEqual([[]]);
        expect(registeredBy(on)).toEqual([]);
    });

    it("takes ids in the form they are stored in", async () => {
        const on = bench();
        const field = await mentioning(on);

        pick(field, { markdown: MARKDOWN }, { name: DANA.name, userId: `{${DANA.userId.toUpperCase()}}` });
        await on.clock.advance(GRACE);

        expect(directories(on)).toEqual([[DANA]]);
        expect(registeredBy(on)).toEqual([DANA.userId]);
    });

    it("counts the number up when a reading brings nothing but somebody known now", async () => {
        const on = bench();
        const field = await mentioning(on);
        // The name was typed, and nobody was picked for it.
        field.controller.change({ markdown: MARKDOWN });
        await on.clock.advance(300);
        const { revision } = field.controller.snapshot;
        expect(field.controller.snapshot.directory).toEqual([]);
        // Meanwhile somebody else stored a version that knows them.
        on.api.answer("field.read", withResult(FIELD_CURRENT, { markdown: MARKDOWN, directory: [DANA], version: 6 }));

        await field.controller.opened(input({ columnText: TEXT }));

        expect(field.controller.snapshot).toMatchObject({ directory: [DANA], markdown: MARKDOWN });
        expect(field.controller.snapshot.revision).toBeGreaterThan(revision);
    });

    it("keeps whoever stands in the text when a change from outside takes the rest away", async () => {
        const on = bench();
        answerAsUsual(on);
        on.api.answerAlways("settings.read", settingsWith(true, true));
        on.api.answer(
            "field.read",
            withResult(FIELD_STALE, {
                markdown: `${MARKDOWN} @${KIM.name}`,
                directory: [DANA, KIM],
                storedHash: plainTextHash(TEXT),
                draftSequence: 0,
            })
        );

        const field = await loadedField(on, { columnText: TEXT });

        expect(field.controller.snapshot.directory).toEqual([DANA]);
        expect(directories(on)).toEqual([[DANA]]);
    });
});

describe("a field that reports before it can take it", () => {
    const bench = useBench();

    it("does not fail before it was loaded or after it ended, and sends nothing", async () => {
        const on = bench();
        const field = makeField(on);

        field.controller.mentioned({ directory: [DANA], picked: DANA });
        field.controller.dispose();
        field.controller.mentioned({ directory: [DANA], picked: DANA });
        await on.clock.advance(HOUR);

        expect(on.api.calls).toEqual([]);
    });

    it("registers nobody for a field that may only be read", async () => {
        const on = bench();
        const field = await mentioning(on, { readOnly: true });

        pick(field, { markdown: MARKDOWN }, DANA);
        field.controller.leave();
        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect(registeredBy(on)).toEqual([]);
    });

    it("names the caller nowhere: who mentions is the plug-in's to know", async () => {
        const on = bench();
        const field = await mentioning(on);
        pick(field, { markdown: MARKDOWN }, DANA);
        await on.clock.advance(GRACE);

        expect(Object.values(on.api.sent("mention.register")[0] ?? {})).not.toContain(USER);
    });
});
