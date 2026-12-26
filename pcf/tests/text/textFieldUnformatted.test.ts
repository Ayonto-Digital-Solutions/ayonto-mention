import type { MentionDirectory } from "../../src/domain/mentionTypes";
import { plainTextHash } from "../../src/domain/plainTextHash";
import { COLUMN, LIMITS } from "../../src/services/text/contract";
import { FakeTextFields } from "../../src/services/text/fake/fakeTextFields";
import type { FakeField } from "../../src/services/text/fake/fakeTextFields";
import type { FakeAnswer } from "../../src/services/text/fake/fakeTextWebApi";
import type { TextFieldInput } from "../../src/textfield/types";
import { readUnformatted, takeUnformatted } from "../../src/textfield/withoutFormatting";
import { withResult } from "./support/contractFiles";
import {
    CLEANUP_FINISHED,
    DANA,
    FIELD_CURRENT,
    FIELD_NONE,
    FIELD_OVERSIZE,
    FIELD_WITHHELD,
    GRACE_SECONDS,
    KIM,
    OTHER_USER,
    RECORD,
    SETTINGS_ENABLED,
    STORED_MARKDOWN,
    STORED_TEXT,
    UNANSWERED,
    answerAsUsual,
    input,
    loadedField,
    pick,
    plainRead,
    registeredBy,
    rejected,
    settingsWith,
    settingsWithImages,
    useBench,
} from "./support/harness";
import type { Bench, FieldUnderTest } from "./support/harness";
import { LONGEST_REQUEST, changeAndWait, kindsSince } from "./support/stage";

/**
 * The two switches of a column (contract, section 6.14): what each of the four
 * combinations shows and sends, and the field without formatting, whose text is
 * plain on purpose and is stored only where it names somebody.
 */

const GRACE = GRACE_SECONDS * 1000;
const HOUR = 3_600_000;
const TEXT = `${STORED_TEXT} @${DANA.name}`;
const FIELD: FakeField = { recordTable: "account", recordId: RECORD, sourceField: "description" };
/** How the table holds a version without formatting. */
const NO_MARKDOWN = "";

/** A field without formatting in which people can be mentioned. */
async function unformatted(
    on: Bench,
    reading: FakeAnswer = FIELD_NONE,
    change: Partial<TextFieldInput> = {}
): Promise<FieldUnderTest> {
    answerAsUsual(on);
    on.api.answerAlways("settings.read", settingsWith(false, true));
    on.api.answerAlways("field.read", reading);
    return loadedField(on, change);
}

/** The table behind it, with the text in the column and no version yet. */
function tableOf(on: Bench, text: string, formatting = false): FakeTextFields {
    on.api.answerAlways("settings.read", settingsWith(formatting, true));
    return new FakeTextFields(on.api, on.clock).save(RECORD, text, OTHER_USER);
}

function edit({ controller }: FieldUnderTest, plainText: string, directory: MentionDirectory): void {
    controller.change({ plainText });
    controller.mentioned({ directory, picked: null });
}

/** The form saves the column, and the control hears of it. */
async function save(fields: FakeTextFields, field: FieldUnderTest, text: string): Promise<void> {
    fields.save(RECORD, text);
    await field.controller.saved({ recordId: RECORD, columnText: text });
}

function drafts(on: Bench): readonly unknown[] {
    return on.api.sent("draft.save").map((row) => ({
        ...(COLUMN.markdown in row ? { markdown: row[COLUMN.markdown] } : {}),
        directory: (JSON.parse(String(row[COLUMN.data])) as { directory: unknown }).directory,
    }));
}

describe("the four combinations of the two switches", () => {
    const bench = useBench();

    it.each([
        ["formatting alone, as in 2.0", true, false, "formatted"],
        ["formatting and mentions", true, true, "formatted"],
        ["mentions alone", false, true, "unformatted"],
        ["neither", false, false, "notEnabled"],
    ] as const)("%s", async (_what, formatting, mentions, state) => {
        const on = bench();
        answerAsUsual(on);
        on.api.answerAlways("settings.read", settingsWith(formatting, mentions));

        const field = await loadedField(on);

        expect(field.controller.snapshot).toMatchObject({
            state,
            features: { formatting, mentions },
            markdown: formatting ? STORED_MARKDOWN : null,
            plainText: STORED_TEXT,
            hints: [],
        });
        expect(on.api.sentKinds).toEqual(formatting || mentions ? ["settings.read", "field.read"] : ["settings.read"]);
    });

    it("a plug-in of 2.0 says nothing about Markdown: the text is formatted, and nobody can be mentioned", async () => {
        const on = bench();
        answerAsUsual(on);
        expect(SETTINGS_ENABLED.result).not.toHaveProperty("markdown");

        const field = await loadedField(on);

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", features: { formatting: true, mentions: false } });
    });

    it("with neither, nothing goes out but the question for the settings, whatever happens to the field", async () => {
        const on = bench();
        answerAsUsual(on);
        on.api.answerAlways("settings.read", settingsWith(false, false));
        const field = await loadedField(on, { columnText: TEXT });

        pick(field, { plainText: `${TEXT}!` }, DANA);
        await on.clock.advance(GRACE);
        field.controller.leave();
        await field.controller.saved({ recordId: RECORD, columnText: `${TEXT}!` });
        await field.controller.opened(input({ columnText: `${TEXT}!` }));
        field.controller.dispose();
        await on.clock.advance(HOUR);

        expect([...new Set(on.api.sentKinds)]).toEqual(["settings.read"]);
        expect(field.controller.snapshot).toMatchObject({ state: "notEnabled", notTold: [], commitPending: false });
    });

    it("with neither, a clean-up that is due is still run", async () => {
        const on = bench();
        answerAsUsual(on);
        on.api.answerAlways(
            "settings.read",
            withResult(settingsWith(false, false), { cleanup: { lastRunOn: null, due: true } })
        );
        on.api.answerAlways("cleanup.run", CLEANUP_FINISHED);

        await loadedField(on);
        await on.clock.advance(1000);

        expect(on.api.sentKinds).toEqual(["settings.read", "cleanup.run"]);
    });

    it("a tool that is off for the column is off, whatever the two switches say", async () => {
        const on = bench();
        answerAsUsual(on);
        on.api.answerAlways("settings.read", withResult(settingsWith(true, true), { enabled: false }));

        const field = await loadedField(on);

        expect(field.controller.snapshot).toMatchObject({
            state: "notEnabled",
            features: { formatting: false, mentions: false },
        });
        expect(on.api.sentKinds).toEqual(["settings.read"]);
    });
});

describe("the switch for images", () => {
    const bench = useBench();

    async function withImages(settings: FakeAnswer): Promise<{ readonly on: Bench; readonly field: FieldUnderTest }> {
        const on = bench();
        answerAsUsual(on);
        on.api.answerAlways("settings.read", settings);
        return { on, field: await loadedField(on) };
    }

    it.each([
        ["on, with formatting", settingsWithImages(true), true],
        ["off, with formatting", settingsWithImages(false), false],
        ["on in a column without formatting", withResult(settingsWithImages(true, false), { mentions: { enabled: true, graceSeconds: 5 } }), false],
        ["on where the tool is off", withResult(settingsWithImages(true), { enabled: false }), false],
        ["not there, from a plug-in of 2.2.0", settingsWith(true, true), false],
        ["not there, from a plug-in of 2.0", SETTINGS_ENABLED, false],
    ])("%s", async (_what, settings, images) => {
        const { field } = await withImages(settings);

        expect(field.controller.snapshot.features).toMatchObject({ images });
    });

    it("counts only as long as the text is followed: what is added later would be words", async () => {
        const { on, field } = await withImages(settingsWithImages(true));
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", features: { images: true } });
        on.api.answer("draft.save", rejected("MARKDOWN_TOO_LONG"));

        await changeAndWait(on, field, `${STORED_MARKDOWN}!`);
        await on.clock.advance(HOUR);

        expect(field.controller.snapshot).toMatchObject({ state: "plainText", features: { formatting: true, images: false } });
    });

    it.each([
        ["pluginInactive", { pluginInactive: true, code: null }],
        ["unavailable", { pluginInactive: false, code: "KEY_INDEX_INACTIVE" }],
    ] as const)("is off once the page is %s", async (state, cause) => {
        const { on, field } = await withImages(settingsWithImages(true));

        on.page.turnOff(cause);
        await changeAndWait(on, field, `${STORED_MARKDOWN}!`);
        await on.clock.advance(HOUR);

        expect(field.controller.snapshot.state).toBe(state);
        expect(field.controller.snapshot.features?.images ?? false).toBe(false);
    });
});

describe("a text without formatting", () => {
    const bench = useBench();

    it("is the column's, and signs in it are signs", async () => {
        const on = bench();
        const field = await unformatted(on, FIELD_NONE, { columnText: "**nicht** fett\n- und kein Punkt" });

        expect(field.controller.snapshot).toMatchObject({
            state: "unformatted",
            markdown: null,
            plainText: "**nicht** fett\n- und kein Punkt",
            revision: 1,
        });
        const text = `**nicht** fett\n- und kein Punkt @${DANA.name}`;
        pick(field, { plainText: text }, DANA);
        await on.clock.advance(300);

        expect(field.controller.snapshot.plainText).toBe(text);
        expect(on.api.sent("draft.save")).toMatchObject([{ [COLUMN.plainHash]: plainTextHash(text) }]);
        expect(on.api.sent("draft.save")[0]).not.toHaveProperty(COLUMN.markdown);
    });

    it("is stored only from the moment on in which it names somebody", async () => {
        const on = bench();
        const field = await unformatted(on);

        for (const text of ["Hallo", "Hallo @niemand", `Hallo ${DANA.name}`]) {
            edit(field, text, []);
            await on.clock.advance(300);
            field.controller.leave();
            await field.controller.saved({ recordId: RECORD, columnText: text });
        }
        expect(kindsSince(on, 0)).toEqual(["settings.read", "field.read"]);
        expect(field.controller.snapshot.commitPending).toBe(false);

        pick(field, { plainText: TEXT }, DANA);
        await on.clock.advance(300);
        expect(drafts(on)).toEqual([{ directory: [DANA] }]);
        expect(field.controller.snapshot.commitPending).toBe(true);
    });

    it("is stored once more without anybody when the last name goes, and after that no more", async () => {
        const on = bench();
        const fields = tableOf(on, TEXT).putVersion(FIELD, NO_MARKDOWN, TEXT, OTHER_USER, [DANA]);
        const field = await loadedField(on, { columnText: TEXT });
        expect(field.controller.snapshot.directory).toEqual([DANA]);

        edit(field, STORED_TEXT, []);
        await on.clock.advance(300);
        await save(fields, field, STORED_TEXT);
        expect(drafts(on)).toEqual([{ directory: [] }]);
        expect(fields.versionOf(FIELD)).toMatchObject({ version: 2, plainHash: plainTextHash(STORED_TEXT) });
        expect(fields.directoryOf(FIELD)).toEqual([]);

        const mark = on.api.calls.length;
        edit(field, `${STORED_TEXT}!`, []);
        await on.clock.advance(300);
        await save(fields, field, `${STORED_TEXT}!`);
        expect(kindsSince(on, mark)).toEqual([]);
    });

    it("whose name was put in and taken out before it was saved leaves no draft behind that names them", async () => {
        const on = bench();
        const fields = tableOf(on, STORED_TEXT);
        const field = await loadedField(on);

        pick(field, { plainText: TEXT }, DANA);
        await on.clock.advance(300);
        edit(field, STORED_TEXT, []);
        await on.clock.advance(300);
        await save(fields, field, STORED_TEXT);
        await on.clock.advance(HOUR);

        expect(fields.draftOf(FIELD)).toBeNull();
        expect(fields.directoryOf(FIELD)).toEqual([]);
        expect(field.controller.snapshot.commitPending).toBe(false);
        expect(registeredBy(on)).toEqual([]);
    });

    it("takes a name out again of a draft that became the version without anybody hearing of it", async () => {
        const on = bench();
        const fields = tableOf(on, STORED_TEXT);
        const field = await loadedField(on);
        pick(field, { plainText: TEXT }, DANA);
        await on.clock.advance(300);
        // The commit takes effect. Its answer is lost, and so is the reading after it.
        on.api.fault("createRecord", { ...UNANSWERED, takesEffect: true }, 1, "draft.commit");
        on.api.fault("retrieveRecord", UNANSWERED, 2, "draft.commit");
        on.api.fault("createRecord", UNANSWERED, LIMITS.createAttempts, "field.read");
        const saved = save(fields, field, TEXT);
        await on.clock.advance(HOUR);
        await saved;
        expect(fields.directoryOf(FIELD)).toEqual([DANA]);

        edit(field, STORED_TEXT, []);
        await on.clock.advance(300);
        const again = save(fields, field, STORED_TEXT);
        await on.clock.advance(HOUR);
        await again;

        expect(fields.versionOf(FIELD)).toMatchObject({ plainHash: plainTextHash(STORED_TEXT) });
        expect(fields.directoryOf(FIELD)).toEqual([]);
    });

    it.each([
        ["", false],
        [", and the field was read again in between", true],
    ])("takes a name out again of a draft whose text the form saved before the control heard of it%s", async (_what, isReadAgain) => {
        const on = bench();
        const fields = tableOf(on, STORED_TEXT);
        const field = await loadedField(on);
        pick(field, { plainText: TEXT }, DANA);
        await on.clock.advance(300);

        if (isReadAgain) {
            await field.controller.opened(input({ columnText: TEXT }));
        }
        fields.save(RECORD, TEXT);
        edit(field, STORED_TEXT, []);
        await on.clock.advance(300);
        void field.controller.saved({ recordId: RECORD, columnText: TEXT });
        await field.controller.opened(input({ columnText: STORED_TEXT }));
        await save(fields, field, STORED_TEXT);
        await on.clock.advance(HOUR);

        expect(fields.versionOf(FIELD)).toMatchObject({ plainHash: plainTextHash(STORED_TEXT) });
        expect(fields.directoryOf(FIELD)).toEqual([]);
    });

    it("registers whoever was picked like one with formatting, after the text became the version", async () => {
        const on = bench();
        const fields = tableOf(on, STORED_TEXT);
        const field = await loadedField(on);
        const mark = on.api.calls.length;

        pick(field, { plainText: TEXT }, DANA);
        await save(fields, field, TEXT);

        expect(kindsSince(on, mark)).toEqual(["draft.save", "draft.commit", "mention.register"]);
        expect(fields.versionOf(FIELD)).toMatchObject({ version: 1, plainHash: plainTextHash(TEXT) });
        expect(fields.directoryOf(FIELD)).toEqual([DANA]);
        expect(fields.episodesOf(FIELD, DANA.userId)).toMatchObject([{ episode: 1, isOpen: true }]);
        expect(field.controller.snapshot).toMatchObject({ state: "unformatted", commitPending: false, hints: [] });
    });

    it("binds the draft of a new record, and registers after that", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", settingsWith(false, true));
        const fields = new FakeTextFields(on.api, on.clock);
        const field = await loadedField(on, { recordId: null, columnText: "" });

        pick(field, { plainText: `@${DANA.name}` }, DANA);
        await on.clock.advance(GRACE);
        expect(registeredBy(on)).toEqual([]);
        const mark = on.api.calls.length;
        await save(fields, field, `@${DANA.name}`);

        expect(kindsSince(on, mark)).toEqual(["draft.bind", "mention.register"]);
        expect(fields.directoryOf(FIELD)).toEqual([DANA]);
    });

    it("is written into the column in its canonical form with the user's first change, and not before", async () => {
        const on = bench();
        // Half a character, as a program can leave it behind. Line ends alone are no other form.
        const broken = "eins\r\nzwei \ud83d";
        const field = await unformatted(on, FIELD_NONE, { columnText: broken });
        expect(field.controller.snapshot).toMatchObject({ plainText: "eins\nzwei \ufffd", rewriteColumn: false });
        field.controller.leave();
        await on.clock.advance(HOUR);
        expect(field.controller.snapshot.rewriteColumn).toBe(false);

        const heard = field.snapshots.length;
        edit(field, "eins\nzwei", []);
        expect(field.controller.snapshot).toMatchObject({ plainText: "eins\nzwei", rewriteColumn: true });
        expect(field.snapshots.length).toBeGreaterThan(heard);

        await field.controller.saved({ recordId: RECORD, columnText: "eins\nzwei" });
        expect(field.controller.snapshot.rewriteColumn).toBe(false);
        // It has that form now. The next change does not ask for it again.
        edit(field, "eins\nzwei!", []);
        expect(field.controller.snapshot.rewriteColumn).toBe(false);
    });

    it("takes what the user types while it is read, and mentions somebody they pick in that time", async () => {
        const on = bench();
        answerAsUsual(on);
        on.api.answerAlways("settings.read", settingsWith(false, true)).answerAlways("field.read", FIELD_NONE);
        const field = await loadedField(on);
        on.api.fault("retrieveRecord", { takesEffect: true, answer: "late", delayMilliseconds: 1000 }, 1, "field.read");

        void field.controller.opened(input());
        await on.clock.settle();
        expect(field.controller.snapshot.state).toBe("loading");
        pick(field, { plainText: TEXT }, DANA);
        await on.clock.advance(GRACE);

        expect(field.controller.snapshot).toMatchObject({ state: "unformatted", plainText: TEXT, directory: [DANA] });
        expect(drafts(on)).toEqual([{ directory: [DANA] }]);
        expect(registeredBy(on)).toEqual([DANA.userId]);
    });
});

describe("what somebody else wrote into a column without formatting", () => {
    const bench = useBench();

    it("is taken over as it is, without a hint and without anything being stored", async () => {
        const on = bench();
        const fields = tableOf(on, TEXT).putVersion(FIELD, NO_MARKDOWN, TEXT, OTHER_USER, [DANA, KIM]);
        const text = `Ganz anders, aber mit @${KIM.name}`;
        fields.save(RECORD, text, OTHER_USER);

        const field = await loadedField(on, { columnText: text });
        field.controller.leave();
        await on.clock.advance(HOUR);

        expect(field.controller.snapshot).toMatchObject({ state: "unformatted", plainText: text, directory: [KIM], hints: [] });
        expect(kindsSince(on, 0)).toEqual(["settings.read", "field.read"]);
    });

    it("comes with the next reading of the field, under a new number", async () => {
        const on = bench();
        const fields = tableOf(on, STORED_TEXT);
        const field = await loadedField(on);
        fields.save(RECORD, "von außen", OTHER_USER);

        await field.controller.opened(input({ columnText: "von außen" }));

        expect(field.controller.snapshot).toMatchObject({ plainText: "von außen", revision: 2, hints: [] });
    });
});

describe("a problem in a field without formatting", () => {
    const bench = useBench();

    it.each([
        ["HOST_CREATE_DENIED"],
        ["LIMIT_DRAFTS"],
        ["NAME_CONFLICT"],
        ["MARKDOWN_TOO_LONG"],
        ["SOME_NEW_CODE"],
    ])("never says that formatting is not stored: %s", async (code) => {
        const on = bench();
        const field = await unformatted(on);
        on.api.answerAlways("draft.save", rejected(code));

        pick(field, { plainText: TEXT }, DANA);
        await on.clock.advance(GRACE);
        await field.controller.saved({ recordId: RECORD, columnText: TEXT });

        expect(field.snapshots.flatMap((snapshot) => snapshot.hints).filter((hint) => hint.kind !== "unavailable")).toEqual([]);
        expect(field.controller.snapshot.plainText).toBe(TEXT);
        // Whom the user told of it has nothing to do with the draft.
        expect(registeredBy(on)).toEqual([DANA.userId]);
    });

    it("says nothing about a version the user may not see, and keeps the text", async () => {
        const on = bench();
        const field = await unformatted(on, FIELD_WITHHELD);

        expect(field.controller.snapshot).toMatchObject({ plainText: STORED_TEXT, markdown: null });
        expect(field.controller.snapshot.hints.filter((hint) => hint.kind === "outsideChange")).toEqual([]);
    });

    it("shows a text that is too long as it is, and sends nothing for it", async () => {
        const on = bench();
        const long = "x".repeat(LIMITS.markdownMaxLength + 1);
        const field = await unformatted(on, FIELD_OVERSIZE, { columnText: long });
        const mark = on.api.calls.length;

        expect(field.controller.snapshot).toMatchObject({ state: "tooLong", plainText: long, features: { formatting: false, mentions: true } });
        edit(field, `${long}!`, []);
        await on.clock.advance(300);
        field.controller.leave();
        expect(kindsSince(on, mark)).toEqual([]);

        // Short enough again, and somebody is named: it goes on.
        pick(field, { plainText: TEXT }, DANA);
        await on.clock.advance(300);
        expect(field.controller.snapshot).toMatchObject({ state: "unformatted", plainText: TEXT });
        expect(drafts(on)).toEqual([{ directory: [DANA] }]);
    });
});

describe("a commit without an answer, or with one that sends the field back to be read", () => {
    const bench = useBench();

    const NEWER = plainRead([KIM], { version: 9, draftSequence: 0 });

    it("leaves the text alone, adds whom the version names, and sends nothing again by itself", async () => {
        const on = bench();
        const field = await unformatted(on, FIELD_NONE);
        pick(field, { plainText: TEXT }, DANA);
        await on.clock.advance(GRACE);
        on.api.answer("draft.commit", rejected("VERSION_CONFLICT")).answer("field.read", NEWER);
        const { revision } = field.controller.snapshot;
        const mark = on.api.calls.length;

        await field.controller.saved({ recordId: RECORD, columnText: TEXT });
        await on.clock.advance(HOUR);

        expect(kindsSince(on, mark)).toEqual(["draft.commit", "field.read"]);
        expect(field.controller.snapshot).toMatchObject({ plainText: TEXT, directory: [DANA], hints: [], revision });

        // The next change stores on top of what was read, and knows both.
        const both = `${TEXT} @${KIM.name}`;
        edit(field, both, [DANA, KIM]);
        await on.clock.advance(300);
        expect(drafts(on).at(-1)).toEqual({ directory: [DANA, KIM] });
        expect(on.api.sent("draft.save").at(-1)).toMatchObject({ [COLUMN.plainHash]: plainTextHash(both) });
        await field.controller.saved({ recordId: RECORD, columnText: both });
        expect(on.api.sent("draft.commit").at(-1)).toMatchObject({ [COLUMN.version]: 9 });
    });

    it("counts the number up where a name in the text gets somebody by it", async () => {
        const on = bench();
        const field = await unformatted(on, FIELD_NONE);
        const text = `${TEXT} @${KIM.name}`;
        pick(field, { plainText: text }, DANA);
        await on.clock.advance(GRACE);
        expect(field.controller.snapshot.directory).toEqual([DANA]);
        on.api.answer("draft.commit", rejected("VERSION_CONFLICT")).answer("field.read", NEWER);
        const { revision } = field.controller.snapshot;

        await field.controller.saved({ recordId: RECORD, columnText: text });

        expect(field.controller.snapshot).toMatchObject({ plainText: text, directory: [DANA, KIM], revision: revision + 1 });
        expect(field.snapshots.at(-1)).toMatchObject({ directory: [DANA, KIM], revision: revision + 1 });
    });

    it("lets whom the session means by a name go before whom the version means by it", async () => {
        const on = bench();
        const field = await unformatted(on, FIELD_NONE);
        pick(field, { plainText: TEXT }, DANA);
        await on.clock.advance(GRACE);
        on.api
            .answer("draft.commit", rejected("VERSION_CONFLICT"))
            .answer("field.read", plainRead([{ name: DANA.name, userId: KIM.userId }], { version: 9, draftSequence: 0 }));

        await field.controller.saved({ recordId: RECORD, columnText: TEXT });

        expect(field.controller.snapshot.directory).toEqual([DANA]);
    });

    it("is read once when nobody answered, and not committed a second time", async () => {
        const on = bench();
        const field = await unformatted(on, FIELD_NONE);
        pick(field, { plainText: TEXT }, DANA);
        await on.clock.advance(GRACE);
        on.api.fault("createRecord", UNANSWERED, LIMITS.createAttempts, "draft.commit");
        on.api.answer("field.read", plainRead([DANA], { version: 6, draftSequence: 0 }));
        const mark = on.api.calls.length;

        void field.controller.saved({ recordId: RECORD, columnText: TEXT });
        await on.clock.advance(LONGEST_REQUEST + 1000);
        await on.clock.advance(HOUR);

        expect(kindsSince(on, mark)).toEqual(["draft.commit", "field.read"]);
        expect(field.controller.snapshot).toMatchObject({ plainText: TEXT, directory: [DANA], hints: [] });
    });
});

describe("a column whose formatting was switched off or on", () => {
    const bench = useBench();

    const MARKDOWN = `${STORED_MARKDOWN} @${DANA.name}`;

    it("off: the version with formatting stays where it is until a draft of the user takes its place", async () => {
        const on = bench();
        const fields = tableOf(on, TEXT).putVersion(FIELD, MARKDOWN, TEXT, OTHER_USER, [DANA]);

        const field = await loadedField(on, { columnText: TEXT });
        field.controller.leave();
        await save(fields, field, TEXT);
        await on.clock.advance(HOUR);

        expect(field.controller.snapshot).toMatchObject({ state: "unformatted", markdown: null, plainText: TEXT, directory: [DANA] });
        expect(kindsSince(on, 0)).toEqual(["settings.read", "field.read"]);
        expect(fields.versionOf(FIELD)).toMatchObject({ version: 1, markdown: MARKDOWN });

        edit(field, `${TEXT}!`, [DANA]);
        await save(fields, field, `${TEXT}!`);
        expect(fields.versionsOf(FIELD)).toHaveLength(2);
        expect(drafts(on)).toEqual([{ directory: [DANA] }]);
    });

    it("off: a version with formatting that names nobody stays, also when the text changes", async () => {
        const on = bench();
        const fields = tableOf(on, STORED_TEXT).putVersion(FIELD, STORED_MARKDOWN, STORED_TEXT, OTHER_USER);
        const field = await loadedField(on);

        edit(field, `${STORED_TEXT}!`, []);
        await save(fields, field, `${STORED_TEXT}!`);
        await on.clock.advance(HOUR);

        expect(drafts(on)).toEqual([]);
        expect(fields.versionsOf(FIELD)).toMatchObject([{ markdown: STORED_MARKDOWN }]);
    });

    it("on: the field begins with the plain text, keeps who it names, and stores nothing by itself", async () => {
        const on = bench();
        const text = `**wörtlich** @${DANA.name}`;
        const fields = tableOf(on, text, true).putVersion(FIELD, NO_MARKDOWN, text, OTHER_USER, [DANA]);

        const field = await loadedField(on, { columnText: text });
        field.controller.leave();
        await on.clock.advance(HOUR);

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", plainText: text, directory: [DANA], hints: [] });
        // The signs of the text are signs in the Markdown, too.
        expect(field.controller.snapshot.markdown).toContain("\\*\\*");
        expect(kindsSince(on, 0)).toEqual(["settings.read", "field.read"]);

        const markdown = `**fett** @${DANA.name}`;
        field.controller.change({ markdown });
        await save(fields, field, `fett @${DANA.name}`);
        expect(fields.versionOf(FIELD)).toMatchObject({ version: 2, markdown });
        expect(fields.directoryOf(FIELD)).toEqual([DANA]);
    });

    it("on: a version without formatting is no version that is not shown", async () => {
        const on = bench();
        answerAsUsual(on);
        on.api.answerAlways("settings.read", settingsWith(true, true));
        on.api.answerAlways("field.read", plainRead([DANA], { version: 3, draftSequence: 0 }));
        const field = await loadedField(on, { columnText: TEXT });

        field.controller.change({ markdown: `**${STORED_TEXT}** @${DANA.name}` });
        await field.controller.saved({ recordId: RECORD, columnText: TEXT });

        expect(on.api.sent("draft.commit")).toMatchObject([{ [COLUMN.version]: 3 }]);
    });

    it("the current version with formatting is read, and shown as the text of the column", async () => {
        const on = bench();
        const field = await unformatted(on, FIELD_CURRENT, { columnText: "**Hallo** Welt" });

        expect(field.controller.snapshot).toMatchObject({ state: "unformatted", markdown: null, plainText: "**Hallo** Welt" });
    });
});

describe("the plain text as a document of its own", () => {
    it("means what it says", () => {
        expect(readUnformatted("**a**\r\nb")).toMatchObject({ projection: { text: "**a**\nb" }, failure: null });
        expect(readUnformatted("x".repeat(LIMITS.markdownMaxLength))).toMatchObject({ failure: null });
        expect(readUnformatted("x".repeat(LIMITS.markdownMaxLength + 1))).toEqual({ projection: null, failure: "too-long" });
    });

    it("is replaced whole by what is written from outside, and says whether that is another text", () => {
        expect(takeUnformatted("a", "a")).toMatchObject({ outcome: "unchanged", markdown: "a", plainText: "a" });
        expect(takeUnformatted("a", "*b*\r\n")).toMatchObject({ outcome: "carried", reason: null, unformatted: [], joined: [] });
        const long = "x".repeat(LIMITS.markdownMaxLength + 1);
        expect(takeUnformatted("a", long)).toMatchObject({ outcome: "replaced", reason: "too-long", projection: null, plainText: long });
    });
});
