import { COLUMN } from "../../src/services/text/contract";
import {
    draftData,
    draftSaveColumns,
    mentionRegisterColumns,
    readField,
    readRegistration,
    readSettings,
} from "../../src/services/text/requests";
import type { DraftToSave } from "../../src/services/text/requests";
import { webApiScenariosM2 } from "./support/contractFiles";
import { DANA, KIM, RECORD, STORED_MARKDOWN, plainRead, settingsWith, settingsWithImages } from "./support/harness";

/** What the control makes of an answer, and of what it sends, field by field. */

type Done = Parameters<typeof readField>[0];

function done(result: Readonly<Record<string, unknown>>, markdown?: string): Done {
    return { kind: "done", result, outputColumns: markdown === undefined ? {} : { [COLUMN.markdown]: markdown } };
}

const field = { recordTable: "account", recordId: RECORD, sourceField: "description" };

describe("the settings of a column", () => {
    const settings = settingsWith(true, true).result ?? {};
    const mentions = settings.mentions as Record<string, unknown>;

    it.each([
        [true, true],
        [true, false],
        [false, true],
        [false, false],
    ])("have two switches: formatting %s, mentions %s", (formatting, mentioned) => {
        expect(readSettings(done(settingsWith(formatting, mentioned, 7).result ?? {}))).toEqual({
            enabled: true,
            formatting,
            mentions: mentioned,
            images: false,
            graceSeconds: 7,
            cleanupDue: false,
        });
    });

    it("say of a plug-in that names no Markdown: formatted, and nobody is mentioned, whatever stands under mentions", () => {
        const { markdown: _markdown, ...before } = settings;

        expect(readSettings(done(before))).toMatchObject({ formatting: true, mentions: false });
    });

    it.each([
        ["Markdown that is no object", { markdown: true }],
        ["a switch for Markdown that is no truth value", { markdown: { enabled: "yes" } }],
        ["a switch for mentions that is no truth value", { mentions: { ...mentions, enabled: 1 } }],
        ["no time of grace where people are mentioned", { mentions: { enabled: true } }],
        ["a time of grace that is no count", { mentions: { ...mentions, graceSeconds: -1 } }],
        ["no mentions at all", { mentions: undefined }],
    ])("are no settings with %s", (_what, change) => {
        expect(readSettings(done({ ...settings, ...change }))).toBeNull();
    });

    it("need no time of grace where nobody is mentioned", () => {
        expect(readSettings(done({ ...settings, mentions: { enabled: false } }))).toMatchObject({ mentions: false, graceSeconds: 0 });
    });

    it("have a third switch for images, which counts only where the text is formatted", () => {
        const imagesIn = (images: boolean, formatting: boolean): unknown =>
            readSettings(done(settingsWithImages(images, formatting).result ?? {}))?.images;

        expect([imagesIn(true, true), imagesIn(false, true), imagesIn(true, false), imagesIn(false, false)]).toEqual([true, false, false, false]);
    });

    it.each([
        ["nothing about images", undefined],
        ["nothing", null],
        ["no object", true],
        ["a list", [{ enabled: true }]],
        ["no switch", { maxBytes: 1 }],
        ["a switch that is no truth value", { enabled: "true" }],
    ])("have no images where the plug-in says %s, and everything else as it is", (_what, images) => {
        expect(readSettings(done({ ...settings, images }))).toEqual({ ...readSettings(done(settings)), images: false });
        expect(readSettings(done(settings))).not.toBeNull();
    });

    it("have no images with a plug-in that names no Markdown: it does not know how one is written", () => {
        const { markdown: _markdown, ...before } = settingsWithImages(true).result ?? {};

        expect(readSettings(done(before))).toMatchObject({ formatting: true, images: false });
    });

    it("of every shared scenario that was answered can be read", () => {
        const answered = webApiScenariosM2.filter(
            (scenario) => scenario.request.kind === "settings.read" && scenario.expect.outcome === "done"
        );

        expect(answered.length).toBeGreaterThan(10);
        for (const { id, expect: expected } of answered) {
            expect({ id, isRead: readSettings(done(expected.result ?? {})) !== null }).toEqual({ id, isRead: true });
        }
    });
});

describe("a version without formatting", () => {
    const plain = plainRead([DANA], { version: 4, draftSequence: 2, storedHash: "abc" }).result ?? {};

    it("is read with whom it names, and has no Markdown, whatever the row holds", () => {
        expect(readField(done(plain, STORED_MARKDOWN))).toEqual({
            state: "plain",
            baseVersion: 4,
            directory: [DANA],
            draftSequence: 2,
            storedHash: "abc",
        });
    });

    it.each([
        ["without a directory", { directory: undefined }],
        ["with a directory that is none", { directory: [{ name: "x" }] }],
        ["without a version", { version: undefined }],
        ["without the number of the draft", { draftSequence: null }],
    ])("is no reading %s", (_what, change) => {
        expect(readField(done({ ...plain, ...change }))).toBeNull();
    });

    it("names nobody where there is no version, and a state nobody knows counts as that", () => {
        for (const state of ["none", "something new"]) {
            expect(readField(done({ ...plain, state }))).toMatchObject({ state: "none", directory: [], baseVersion: 4 });
        }
    });
});

describe("a draft", () => {
    const draft: DraftToSave = {
        ...field,
        draftId: null,
        plainHash: "abc",
        sequence: 3,
        baseVersion: 2,
        markdown: null,
        directory: [DANA],
    };

    it("without formatting has no column for Markdown, and the same row otherwise", () => {
        const row = draftSaveColumns(draft);

        expect(row).not.toHaveProperty(COLUMN.markdown);
        expect(draftSaveColumns({ ...draft, markdown: STORED_MARKDOWN })).toEqual({ ...row, [COLUMN.markdown]: STORED_MARKDOWN });
    });

    it("names of each person the name and the id, and nothing else, without white space", () => {
        const people = [{ ...DANA, email: "dana@example.com" }, KIM];

        expect(draftData(people)).toBe(JSON.stringify({ directory: [DANA, KIM] }));
        expect(draftData([])).toBe('{"directory":[]}');
    });
});

describe("a registration", () => {
    it("asks for one person in one field, and names nobody else", () => {
        expect(mentionRegisterColumns(field, DANA.userId)).toEqual({
            [COLUMN.recordTable]: "account",
            [COLUMN.recordId]: RECORD,
            [COLUMN.sourceField]: "description",
            [COLUMN.recipientUserId]: DANA.userId,
        });
    });

    it("was made, or had been made before", () => {
        expect(readRegistration(done({ eventId: "e", episode: 1, outcome: "created" }))).toEqual({ eventId: "e", isNew: true });
        expect(readRegistration(done({ eventId: "e", episode: 1, outcome: "duplicate" }))).toEqual({ eventId: "e", isNew: false });
    });

    it.each([[{}], [{ eventId: 7, outcome: "created" }], [{ eventId: "e", outcome: "maybe" }], [{ eventId: "e" }]])(
        "has no answer in %j",
        (result) => {
            expect(readRegistration(done(result))).toBeNull();
        }
    );
});
