import { applyOutsideChange } from "../../src/domain/outsideChanges";
import { readMarkdown } from "../../src/domain/plainText";
import { plainTextHash } from "../../src/domain/plainTextHash";
import { AFTER_REREAD, COLUMN, LIMITS } from "../../src/services/text/contract";
import type { RereadKind, RereadRow } from "../../src/services/text/contract";
import type { FakeAnswer } from "../../src/services/text/fake/fakeTextWebApi";
import { rereadRowFor } from "../../src/services/text/reactions";
import { readField } from "../../src/services/text/requests";
import type { TextFieldHint } from "../../src/textfield/types";
import { withResult } from "./support/contractFiles";
import {
    FIELD_CURRENT,
    FIELD_NONE,
    FIELD_OVERSIZE,
    FIELD_STALE,
    FIELD_WITHHELD,
    OTHER_RECORD,
    OTHER_USER,
    RECORD,
    STORED_MARKDOWN,
    STORED_TEXT,
    UNANSWERED,
    USER,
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
import { DENIED, expectRow, failOnce, plainTextOf, stageReread } from "./support/reread";
import type { SessionFacts } from "./support/reread";
import { LONGEST_REQUEST, changeAndWait, kindsSince } from "./support/stage";

/**
 * What holds after the field was read again: every row of the table for both
 * request kinds, the one request that is sent once more, the reading that is
 * not done, and the chains in which a commit took effect although nobody
 * heard of it.
 */

/** The Markdown of the session: the stored text with another formatting. */
const OWN = "**Hallo** *Welt*";
/** Another formatting of the same text, by somebody else. */
const FOREIGN = "*Hallo* Welt";

const FACTS: Readonly<Record<RereadKind, SessionFacts>> = {
    "draft.commit": { after: "draft.commit", baseVersion: 5, sequence: 2, markdown: OWN },
    "draft.bind": { after: "draft.bind", baseVersion: 0, sequence: 2, markdown: OWN },
};
const COMMIT = FACTS["draft.commit"];

/** A valid version that belongs to its text, as a reading shows it. */
function versionRead(markdown: string, change: Readonly<Record<string, unknown>> = {}): FakeAnswer {
    return {
        ...withResult(FIELD_CURRENT, { storedHash: plainTextHash(plainTextOf(markdown)), ...change }),
        outputColumns: { [COLUMN.markdown]: markdown },
    };
}

/** The old version, and the draft of the session still waiting: the commit did nothing. */
const NOT_ADOPTED = versionRead(STORED_MARKDOWN, { version: 5, draftSequence: 2 });

function rowNamed(after: RereadKind, name: string): RereadRow {
    const row = AFTER_REREAD[after].find((candidate) => candidate.name === name);
    if (row === undefined) {
        throw new Error(`the table of ${after} has no row ${name}`);
    }
    return row;
}

function tableHints(field: FieldUnderTest): readonly TextFieldHint[] {
    return field.controller.snapshot.hints.filter((hint) => hint.kind === "notStored" || hint.kind === "otherVersion");
}

function last<T>(items: readonly T[]): T | undefined {
    return items[items.length - 1];
}

interface Case {
    readonly after: RereadKind;
    /** The row the reading must fall under. */
    readonly row: string;
    readonly shows: string;
    readonly reading: FakeAnswer;
}

const CASES: readonly Case[] = [
    {
        after: "draft.commit",
        row: "ownAdopted",
        shows: "the Markdown of the session as a newer version",
        reading: versionRead(OWN, { version: 6, actorUserId: USER }),
    },
    {
        after: "draft.commit",
        row: "ownAdopted",
        shows: "the same Markdown as a newer version of somebody else",
        reading: versionRead(OWN, { version: 6, actorUserId: OTHER_USER }),
    },
    {
        after: "draft.commit",
        row: "foreignVersion",
        shows: "another formatting of the same text as a newer version",
        reading: versionRead(FOREIGN, { version: 6 }),
    },
    {
        after: "draft.commit",
        row: "foreignVersion",
        shows: "another formatting by the same user, from another window",
        reading: versionRead(FOREIGN, { version: 6, actorUserId: USER }),
    },
    {
        after: "draft.commit",
        row: "foreignVersion",
        shows: "a newer version with another text",
        reading: versionRead("**Hallo** schöne Welt", { version: 8 }),
    },
    {
        after: "draft.commit",
        row: "notAdopted",
        shows: "the old version and the draft of the session",
        reading: NOT_ADOPTED,
    },
    {
        after: "draft.commit",
        row: "noOwnDraft",
        shows: "the old version and no draft",
        reading: versionRead(STORED_MARKDOWN, { version: 5, draftSequence: 0 }),
    },
    {
        after: "draft.commit",
        row: "noOwnDraft",
        shows: "the old version and a later draft of the user",
        reading: versionRead(STORED_MARKDOWN, { version: 5, draftSequence: 4 }),
    },
    { after: "draft.commit", row: "oversize", shows: "a column that is too long", reading: FIELD_OVERSIZE },
    {
        after: "draft.commit",
        row: "otherState",
        shows: "the old version, which does not belong to the text, and the draft of the session",
        reading: withResult(FIELD_STALE, { version: 5, draftSequence: 2 }),
    },
    {
        after: "draft.commit",
        row: "otherState",
        shows: "a newer version that does not belong to the text",
        reading: withResult(FIELD_STALE, { version: 6 }),
    },
    {
        after: "draft.commit",
        row: "otherState",
        shows: "a version older than the one the draft is based on, and the draft of the session",
        reading: versionRead(STORED_MARKDOWN, { version: 4, draftSequence: 2 }),
    },
    { after: "draft.commit", row: "otherState", shows: "a version that is withheld", reading: FIELD_WITHHELD },
    { after: "draft.commit", row: "otherState", shows: "no version at all", reading: FIELD_NONE },
    {
        after: "draft.bind",
        row: "ownAdopted",
        shows: "the Markdown of the session as the first version",
        reading: versionRead(OWN, { version: 1, actorUserId: USER }),
    },
    {
        after: "draft.bind",
        row: "foreignVersion",
        shows: "another formatting as the first version",
        reading: versionRead(FOREIGN, { version: 1 }),
    },
    {
        after: "draft.bind",
        row: "bound",
        shows: "no version, and the draft of the session at the record",
        reading: withResult(FIELD_NONE, { draftSequence: 2 }),
    },
    {
        after: "draft.bind",
        row: "bound",
        shows: "a version that does not belong to the text, and the draft of the session at the record",
        reading: withResult(FIELD_STALE, { version: 3, draftSequence: 2 }),
    },
    { after: "draft.bind", row: "notBound", shows: "no version and no draft at the record", reading: FIELD_NONE },
    {
        after: "draft.bind",
        row: "notBound",
        shows: "another draft of the user at the record",
        reading: withResult(FIELD_NONE, { draftSequence: 7 }),
    },
    { after: "draft.bind", row: "oversize", shows: "a column that is too long", reading: FIELD_OVERSIZE },
    { after: "draft.bind", row: "otherState", shows: "a version that is withheld", reading: FIELD_WITHHELD },
];

/** The row that needs a chain of its own to come about: it has tests of its own below. */
const BY_A_CHAIN = "ownEarlierAdopted";

describe("every row of the table", () => {
    const bench = useBench();

    it.each(["draft.commit", "draft.bind"] as const)("of %s has a case here", (after) => {
        const covered = new Set(CASES.filter((each) => each.after === after).map((each) => each.row));
        covered.add(BY_A_CHAIN);

        expect([...covered].sort()).toEqual(AFTER_REREAD[after].map((row) => row.name).sort());
    });

    it.each(CASES.map((each) => [each.after, each.shows, each.row, each] as const))(
        "after %s, a reading that shows %s falls under %s",
        (_after, _shows, _row, each) => {
            const { result, outputColumns } = each.reading;
            const reading = readField({ kind: "done", result: result ?? {}, outputColumns: { ...outputColumns } as Record<string, string> });
            if (reading === null) {
                throw new Error("the reading of the case cannot be read");
            }

            expect(rereadRowFor({ ...FACTS[each.after], remembered: [] }, reading).name).toBe(each.row);
        }
    );

    describe.each([
        ["ended without an answer", true],
        ["was refused with a code", false],
    ] as const)("when the request %s", (_how, unanswered) => {
        it.each(CASES.map((each) => [each.after, each.shows, each.row, each] as const))(
            "%s, and the reading shows %s: the control does what %s says",
            async (_after, _shows, _row, each) => {
                const on = bench();
                const code = unanswered ? null : DENIED[each.after];

                const staged = await stageReread(on, FACTS[each.after], {
                    first: code === null ? "unanswered" : rejected(code),
                    arrange: (page) => page.api.answer("field.read", each.reading),
                });

                await expectRow(staged, rowNamed(each.after, each.row), { reading: each.reading, unanswered, firstCode: code });
            }
        );
    });

    it("an earlier Markdown of the session is its own for a bind too, were it ever read after one", () => {
        // A session binds once, before any commit of it, and its own Markdown falls under the row
        // before. So the row cannot come about after a bind through the control; the table has it all the same.
        const reading = readField({
            kind: "done",
            result: versionRead(FOREIGN, { version: 1 }).result ?? {},
            outputColumns: { [COLUMN.markdown]: FOREIGN },
        });
        if (reading === null) {
            throw new Error("the reading cannot be read");
        }

        expect(rereadRowFor({ ...FACTS["draft.bind"], remembered: [FOREIGN] }, reading).name).toBe(BY_A_CHAIN);
        expect(rereadRowFor({ ...FACTS["draft.bind"], remembered: [] }, reading).name).toBe("foreignVersion");
    });
});

describe("the session's own version, read again", () => {
    const bench = useBench();

    it("is the valid version from then on: the form saving once more sends nothing", async () => {
        const on = bench();
        const { field } = await stageReread(on, COMMIT, {
            first: "unanswered",
            arrange: (page) => page.api.answer("field.read", versionRead(OWN, { version: 6 })),
        });
        const mark = on.api.calls.length;

        await field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
        await on.clock.settle();

        expect(kindsSince(on, mark)).toEqual([]);
        expect(field.controller.snapshot.hints).toEqual([]);
    });

    it("takes back the hint an earlier draft left behind", async () => {
        const on = bench();
        answerAsUsual(on);
        const field = await loadedField(on);
        failOnce(on, "draft.save");
        await changeAndWait(on, field, "**Hallo** *Welt* (1)");
        expect(tableHints(field)).toHaveLength(1);
        await changeAndWait(on, field, OWN);
        failOnce(on, "draft.commit");
        on.api.answer("field.read", versionRead(OWN, { version: 6 }));

        await field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
        await on.clock.settle();

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: OWN, hints: [] });
    });
});

describe("a newer version that is not the session's", () => {
    const bench = useBench();
    const TYPED_ON = "**Hallo** *Welt*, und mehr";
    const TYPED_ON_TEXT = "Hallo Welt, und mehr";

    it("takes the place of the formatting, and what the user typed since is carried into it", async () => {
        const on = bench();
        const merged = applyOutsideChange(FOREIGN, TYPED_ON_TEXT);
        const { field, mark, before } = await stageReread(on, COMMIT, {
            first: "unanswered",
            arrange: (page) => page.api.answer("field.read", versionRead(FOREIGN, { version: 6 })).answer("draft.commit", committed(7)),
            meanwhile: (typing) => typing.controller.change({ markdown: TYPED_ON }),
        });
        await on.clock.advance(300);

        // The version that was read is the ground, the text of the session is what it has to say.
        expect(merged.plainText).toBe(TYPED_ON_TEXT);
        expect(merged.markdown).not.toBe(TYPED_ON);
        expect(field.controller.snapshot).toMatchObject({
            state: "formatted",
            markdown: merged.markdown,
            plainText: TYPED_ON_TEXT,
            revision: before.revision + 1,
        });
        expect(tableHints(field)).toEqual([{ kind: "otherVersion" }]);
        // No hint of a change from outside: the text is the user's own.
        expect(field.controller.snapshot.hints.filter((hint) => hint.kind === "outsideChange")).toEqual([]);
        // It goes on as any change of the user: a draft of its own, on top of the version that was read.
        expect(kindsSince(on, mark)).toEqual(["draft.commit", "field.read", "draft.save"]);
        expect(last(on.api.sent("draft.save"))).toMatchObject({
            [COLUMN.sequence]: 3,
            [COLUMN.version]: 6,
            [COLUMN.markdown]: merged.markdown,
            [COLUMN.plainHash]: plainTextHash(TYPED_ON_TEXT),
        });

        // Once that is the valid version, nothing stands in its place any more.
        await field.controller.saved({ recordId: RECORD, columnText: TYPED_ON_TEXT });
        await on.clock.settle();
        expect(last(on.api.sent("draft.commit"))).toMatchObject({ [COLUMN.sequence]: 3, [COLUMN.version]: 6 });
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: merged.markdown, hints: [] });
    });

    it("shows both at once: no snapshot has the version without the hint, or the hint without the version", async () => {
        const on = bench();
        const { field } = await stageReread(on, COMMIT, {
            first: "unanswered",
            arrange: (page) => page.api.answer("field.read", versionRead(FOREIGN, { version: 6 })),
        });

        for (const snapshot of field.snapshots) {
            const hinted = snapshot.hints.some((hint) => hint.kind === "otherVersion");
            expect({ markdown: snapshot.markdown, hinted }).toEqual({ markdown: snapshot.markdown, hinted: snapshot.markdown === FOREIGN });
        }
        expect(field.controller.snapshot.markdown).toBe(FOREIGN);
    });

    it("takes the place of the hint that an earlier change was not stored", async () => {
        const on = bench();
        answerAsUsual(on);
        const field = await loadedField(on);
        failOnce(on, "draft.save");
        await changeAndWait(on, field, OWN);
        expect(tableHints(field)).toEqual([expect.objectContaining({ kind: "notStored" })]);
        on.api.answer("draft.save", rejected("VERSION_CONFLICT")).answer("field.read", versionRead(FOREIGN, { version: 6 }));

        expect(await changeAndWait(on, field, "*Hallo* **Welt**")).toEqual(["draft.save", "field.read"]);

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: FOREIGN });
        expect(tableHints(field)).toEqual([{ kind: "otherVersion" }]);
    });

    it("brings the directory it was stored with: the next draft hands that one back", async () => {
        const on = bench();
        const directory = [{ id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", name: "Some One", type: "systemuser" }];
        const { field } = await stageReread(on, COMMIT, {
            first: "unanswered",
            arrange: (page) => page.api.answer("field.read", versionRead(FOREIGN, { version: 6, directory })),
        });
        expect(last(on.api.sent("draft.save"))?.[COLUMN.data]).toBe(JSON.stringify({ directory: [] }));

        await changeAndWait(on, field, "*Hallo* **Welt**");

        expect(last(on.api.sent("draft.save"))?.[COLUMN.data]).toBe(JSON.stringify({ directory }));
    });

    it("leaves the draft of the session where it is: it is not committed any more, and its number counts on", async () => {
        const on = bench();
        const { field } = await stageReread(on, COMMIT, {
            first: "unanswered",
            arrange: (page) => page.api.answer("field.read", versionRead(FOREIGN, { version: 6 })),
        });
        const mark = on.api.calls.length;

        await field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
        await on.clock.settle();
        expect(kindsSince(on, mark)).toEqual([]);

        expect(await changeAndWait(on, field, "*Hallo* **Welt**")).toEqual(["draft.save"]);
        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.sequence]: 3, [COLUMN.version]: 6 });
        // The hint stays until the session's Markdown is the valid version.
        expect(tableHints(field)).toEqual([{ kind: "otherVersion" }]);
        await field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
        await on.clock.settle();
        expect(tableHints(field)).toEqual([]);
    });

    it("is found after a draft that was refused for the state of the field, too", async () => {
        const on = bench();
        answerAsUsual(on);
        const field = await loadedField(on);
        on.api.answer("draft.save", rejected("VERSION_CONFLICT")).answer("field.read", versionRead(FOREIGN, { version: 6 }));

        expect(await changeAndWait(on, field, OWN)).toEqual(["draft.save", "field.read"]);

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: FOREIGN, plainText: STORED_TEXT });
        expect(tableHints(field)).toEqual([{ kind: "otherVersion" }]);
    });

    it("leaves the Markdown the user's when that cannot be read back, and says that it is not stored", async () => {
        const on = bench();
        answerAsUsual(on);
        // A core that cannot read the Markdown back once the commit is on its way.
        let readable = true;
        const core = {
            applyOutsideChange,
            readMarkdown: (markdown: string) => {
                const real = jest.requireActual<typeof import("../../src/domain/plainText")>("../../src/domain/plainText");
                return readable ? real.readMarkdown(markdown) : { ...real.readMarkdown(markdown), projection: null, failure: "unreadable" as const };
            },
        };
        const field = await loadedField(on, {}, { core });
        await changeAndWait(on, field, OWN);
        failOnce(on, "draft.commit");
        on.api.answer("field.read", versionRead(FOREIGN, { version: 6 }));
        const before = field.controller.snapshot;

        readable = false;
        await field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
        await on.clock.settle();

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: OWN, revision: before.revision });
        expect(tableHints(field)).toEqual([{ kind: "notStored", reaction: "keepAndSendWithNextChange", code: null }]);
        // The version that was read is the base all the same.
        readable = true;
        await changeAndWait(on, field, "*Hallo* **Welt**");
        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.sequence]: 2, [COLUMN.version]: 6 });
    });

    it.each([
        ["cannot be read back", "unreadable", "plainText"],
        ["is too long", "too-long", "tooLong"],
    ] as const)("still shows the text the user typed on when what becomes of it %s", async (_how, reason, state) => {
        const on = bench();
        answerAsUsual(on);
        const typed = "**Hallo** *Welt* und weiter";
        let failing = false;
        const field = await loadedField(on, {}, {
            core: {
                readMarkdown,
                applyOutsideChange: (markdown, plainText) =>
                    failing
                        ? { ...applyOutsideChange(markdown, plainText), projection: null, outcome: "replaced", reason }
                        : applyOutsideChange(markdown, plainText),
            },
        });
        await changeAndWait(on, field, OWN);
        on.api.answer("draft.commit", rejected("VERSION_CONFLICT")).answer("field.read", versionRead(FOREIGN, { version: 6 }));
        on.api.fault("createRecord", { takesEffect: true, answer: "late", delayMilliseconds: 100 }, 1, "draft.commit");
        void field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
        await on.clock.settle();
        // Typed on while the commit is under way; no draft has read it back yet.
        field.controller.change({ markdown: typed });
        failing = true;
        await on.clock.advance(100);

        expect(field.controller.snapshot).toMatchObject({ state, markdown: null, plainText: plainTextOf(typed) });
        expect(last(field.snapshots)).toMatchObject({ state, plainText: plainTextOf(typed) });
    });
});

describe("a column that turns out to be too long", () => {
    const bench = useBench();

    it("ends what the draft of the session was waiting for: no commit is outstanding any more", async () => {
        const on = bench();
        const { field } = await stageReread(on, COMMIT, {
            first: "unanswered",
            arrange: (page) => page.api.answer("field.read", FIELD_OVERSIZE),
        });

        expect(field.controller.snapshot).toMatchObject({ state: "tooLong", markdown: null, commitPending: false });
    });
});

describe("the one request that is sent once more", () => {
    const bench = useBench();

    it("is for the draft the first one was about, not for what the user typed since", async () => {
        const on = bench();
        const typedOn = "*Hallo* **Welt**";
        const { field, mark } = await stageReread(on, COMMIT, {
            first: "unanswered",
            arrange: (page) => page.api.answer("field.read", NOT_ADOPTED),
            meanwhile: (typing) => typing.controller.change({ markdown: typedOn }),
        });
        await on.clock.advance(300);
        const commits = on.api.callsOf("createRecord", "draft.commit").filter((call) => on.api.calls.indexOf(call) >= mark);
        const ids = [...new Set(commits.map((call) => call.id))];

        expect(kindsSince(on, mark)).toEqual(["draft.commit", "field.read", "draft.commit", "draft.save"]);
        expect(ids).toHaveLength(2);
        for (const id of ids) {
            expect(commits.find((call) => call.id === id)?.row).toMatchObject({ [COLUMN.sequence]: 2, [COLUMN.version]: 5 });
        }
        // What the user typed follows as the next draft, on top of the version the commit made.
        expect(last(on.api.sent("draft.save"))).toMatchObject({
            [COLUMN.sequence]: 3,
            [COLUMN.version]: 6,
            [COLUMN.markdown]: typedOn,
        });
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: typedOn, hints: [] });
    });

    it("makes the draft the valid version when it goes through: the next draft is based on it", async () => {
        const on = bench();
        const { field } = await stageReread(on, COMMIT, {
            first: "unanswered",
            arrange: (page) => page.api.answer("field.read", NOT_ADOPTED).answer("draft.commit", committed(9)),
        });

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: OWN, hints: [] });
        await changeAndWait(on, field, "*Hallo* **Welt**");
        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.sequence]: 3, [COLUMN.version]: 9 });
    });

    it.each([
        ["is refused because a newer draft is stored", [rejected("DRAFT_OUTDATED", { sequence: 7 })], "DRAFT_OUTDATED"],
        ["is refused as too long", [rejected("MARKDOWN_TOO_LONG")], "MARKDOWN_TOO_LONG"],
        ["is refused for a limit", [rejected("LIMIT_DAILY_BYTES")], "LIMIT_DAILY_BYTES"],
        ["is refused for a newer version", [rejected("VERSION_CONFLICT")], "VERSION_CONFLICT"],
        ["finds no draft", [rejected("DRAFT_NOT_FOUND")], "DRAFT_NOT_FOUND"],
        ["is refused for a right the user lacks", [rejected("HOST_NOT_WRITABLE")], "HOST_NOT_WRITABLE"],
        ["ends with a code the transport retries, twice", [exception("INTERNAL"), exception("INTERNAL")], null],
        ["gets no answer either", [], null],
    ] as const)("leaves the Markdown and says so when it %s, and nothing is read or sent after it", async (_how, answers, code) => {
        const on = bench();
        const { field, mark } = await stageReread(on, COMMIT, {
            first: "unanswered",
            arrange: (page) => {
                page.api.answer("field.read", NOT_ADOPTED);
                answers.forEach((answer) => page.api.answer("draft.commit", answer));
                if (answers.length === 0) {
                    failOnce(page, "draft.commit");
                }
            },
        });
        const sent = ["draft.commit", "field.read", "draft.commit"];

        expect(kindsSince(on, mark)).toEqual(sent);
        expect(on.page.off).toBeNull();
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: OWN });
        expect(tableHints(field)).toEqual([{ kind: "notStored", reaction: "keepAndHint", code }]);
        await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
        expect(kindsSince(on, mark)).toEqual(sent);

        // None of the classes applies: no wait, no field without drafts, no plain text. The next change stores.
        const before = on.api.calls.length;
        field.controller.change({ markdown: "*Hallo* **Welt**" });
        await on.clock.advance(300);
        expect(kindsSince(on, before)).toEqual(["draft.save"]);
        // A newer draft that was reported is counted on from.
        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.sequence]: code === "DRAFT_OUTDATED" ? 8 : 3 });
    });

    it("turns the field off when it says the column does not use the tool any more", async () => {
        const on = bench();
        const { field, mark } = await stageReread(on, COMMIT, {
            first: "unanswered",
            arrange: (page) => page.api.answer("field.read", NOT_ADOPTED).answer("draft.commit", rejected("COLUMN_NOT_ENABLED")),
        });

        expect(on.page.off).toBeNull();
        expect(field.controller.snapshot).toMatchObject({
            state: "unavailable",
            markdown: null,
            hints: [{ kind: "unavailable", scope: "field", code: "COLUMN_NOT_ENABLED" }],
        });
        expect(await changeAndWait(on, field, OWN)).toEqual([]);
        expect(kindsSince(on, mark)).toEqual(["draft.commit", "field.read", "draft.commit"]);
    });

    it("turns the page off when it ends with a code that says so", async () => {
        const on = bench();
        const { field } = await stageReread(on, COMMIT, {
            first: "unanswered",
            arrange: (page) => page.api.answer("field.read", NOT_ADOPTED).answer("draft.commit", exception("PROTOCOL_VERSION")),
        });

        expect(on.page.off).not.toBeNull();
        expect(field.controller.snapshot).toMatchObject({ state: "unavailable", markdown: null });
    });

    it("turns the page off when its row comes back without a status", async () => {
        const on = bench();
        let asked = 0;
        const { field, mark } = await stageReread(on, COMMIT, {
            first: "unanswered",
            arrange: (page) =>
                page.api.answer("field.read", () => {
                    // The reading is answered, at its retrieve; whatever comes after it finds no plug-in.
                    asked += 1;
                    if (asked === 2) {
                        page.api.pluginActive = false;
                    }
                    return NOT_ADOPTED;
                }),
        });

        expect(kindsSince(on, mark)).toEqual(["draft.commit", "field.read", "draft.commit"]);
        expect(on.page.off).not.toBeNull();
        expect(field.controller.snapshot).toMatchObject({ state: "pluginInactive", markdown: null });
        expect(on.api.rowIds).toEqual([]);
    });

    it("is a bind for the same draft and the same record, under a new id", async () => {
        const on = bench();
        const { field, mark } = await stageReread(on, FACTS["draft.bind"], {
            first: "unanswered",
            arrange: (page) => page.api.answer("field.read", FIELD_NONE).answer("draft.bind", rejected("DRAFT_NOT_FOUND")),
        });
        const binds = on.api.sent("draft.bind");

        expect(kindsSince(on, mark)).toEqual(["draft.bind", "field.read", "draft.bind"]);
        expect(last(binds)?.[COLUMN.draftId]).toBe(binds[0]?.[COLUMN.draftId]);
        expect(last(binds)?.[COLUMN.recordId]).toBe(RECORD);
        // The draft is gone under its preliminary id: that is said, and nothing is read after it.
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: OWN });
        expect(tableHints(field)).toEqual([{ kind: "notStored", reaction: "keepAndHint", code: "DRAFT_NOT_FOUND" }]);
        // From here on the field is the record's.
        await changeAndWait(on, field, "*Hallo* **Welt**");
        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.recordId]: RECORD, [COLUMN.sequence]: 3 });
        expect(Object.keys(last(on.api.sent("draft.save")) ?? {})).not.toContain(COLUMN.draftId);
    });
});

describe("the number the next draft has", () => {
    const bench = useBench();

    it("counts on from the draft that was read, when another window of the user stored later ones", async () => {
        const on = bench();
        const { field } = await stageReread(on, COMMIT, {
            first: rejected("DRAFT_NOT_FOUND"),
            arrange: (page) => page.api.answer("field.read", versionRead(STORED_MARKDOWN, { version: 5, draftSequence: 9 })),
        });

        expect(await changeAndWait(on, field, "*Hallo* **Welt**")).toEqual(["draft.save"]);

        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.sequence]: 10, [COLUMN.version]: 5 });
    });
});

describe("the reading itself", () => {
    const bench = useBench();

    it.each([
        ["is refused for a limit", [exception("LIMIT_REQUESTS")], "LIMIT_REQUESTS"],
        ["is refused with a code of a draft", [rejected("DRAFT_OUTDATED")], "DRAFT_OUTDATED"],
        ["is refused as too long", [rejected("MARKDOWN_TOO_LONG")], "MARKDOWN_TOO_LONG"],
        ["is refused with a code after which a field is read again", [rejected("VERSION_CONFLICT")], "VERSION_CONFLICT"],
        ["is refused for a right the user lacks", [rejected("HOST_NOT_WRITABLE")], "HOST_NOT_WRITABLE"],
        ["is refused with a code no class names", [exception("PROTOCOL_OWNER")], "PROTOCOL_OWNER"],
        ["ends with a code the transport retries, twice", [exception("CONCURRENT_UPDATE"), exception("CONCURRENT_UPDATE")], null],
        ["has a result that cannot be read", [{ outcome: "done", result: { state: "current" } }], null],
    ] as const)("leaves the Markdown and shows no plain text when it %s", async (_how, answers, code) => {
        const on = bench();
        const { field, mark } = await stageReread(on, COMMIT, {
            first: "unanswered",
            arrange: (page) => answers.forEach((answer) => page.api.answer("field.read", answer)),
        });

        expect(kindsSince(on, mark)).toEqual(["draft.commit", "field.read"]);
        expect(on.page.off).toBeNull();
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: OWN });
        expect(tableHints(field)).toEqual([{ kind: "notStored", reaction: "keepAndHint", code }]);
        await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
        expect(kindsSince(on, mark)).toEqual(["draft.commit", "field.read"]);

        // The base is what it was, and the next change stores at once.
        const before = on.api.calls.length;
        field.controller.change({ markdown: "*Hallo* **Welt**" });
        await on.clock.advance(300);
        expect(kindsSince(on, before)).toEqual(["draft.save"]);
        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.sequence]: 3, [COLUMN.version]: 5 });
    });

    it.each(["COLUMN_NOT_ENABLED", "COLUMN_NOT_SUPPORTED", "HOST_NOT_READABLE"])(
        "turns the field off, and only the field, when it is refused with %s",
        async (code) => {
            const on = bench();
            const { field } = await stageReread(on, COMMIT, {
                first: "unanswered",
                arrange: (page) => page.api.answer("field.read", rejected(code)),
            });

            expect(on.page.off).toBeNull();
            expect(field.controller.snapshot).toMatchObject({
                state: "unavailable",
                markdown: null,
                plainText: STORED_TEXT,
                hints: [{ kind: "unavailable", scope: "field", code }],
            });
        }
    );

    it.each(["KEY_INDEX_INACTIVE", "PROTOCOL_VERSION"])("turns the page off when it ends with %s", async (code) => {
        const on = bench();
        const { field } = await stageReread(on, COMMIT, {
            first: "unanswered",
            arrange: (page) => page.api.answer("field.read", exception(code)),
        });

        expect(on.page.off).not.toBeNull();
        expect(field.controller.snapshot).toMatchObject({ state: "unavailable", markdown: null, plainText: STORED_TEXT });
    });

    it("turns the page off when its row comes back without a status", async () => {
        const on = bench();
        const { field, mark } = await stageReread(on, COMMIT, {
            first: "unanswered",
            arrange: (page) => {
                page.api.pluginActive = false;
            },
        });

        expect(kindsSince(on, mark)).toEqual(["draft.commit", "field.read"]);
        expect(on.page.off).not.toBeNull();
        expect(field.controller.snapshot).toMatchObject({ state: "pluginInactive", markdown: null, plainText: STORED_TEXT });
        expect(on.api.rowIds).toEqual([]);
    });
});

describe("a column that turned out too long when the field was read again", () => {
    const bench = useBench();

    it("is edited as plain text, and nothing is stored or committed for it", async () => {
        const on = bench();
        const { field, mark } = await stageReread(on, COMMIT, {
            first: "unanswered",
            arrange: (page) => page.api.answer("field.read", FIELD_OVERSIZE),
        });
        const sent = ["draft.commit", "field.read"];

        expect(field.controller.snapshot).toMatchObject({ state: "tooLong", markdown: null, plainText: STORED_TEXT, hints: [] });
        field.controller.leave();
        await field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
        await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
        expect(kindsSince(on, mark)).toEqual(sent);
    });

    it("goes on like a field without a version once the text is short enough; the number counts on", async () => {
        const on = bench();
        const { field, mark, before } = await stageReread(on, COMMIT, {
            first: "unanswered",
            arrange: (page) => page.api.answer("field.read", FIELD_OVERSIZE),
        });

        field.controller.change({ plainText: "Kurz genug" });
        await on.clock.advance(300);

        expect(field.controller.snapshot).toMatchObject({
            state: "formatted",
            markdown: "Kurz genug",
            plainText: "Kurz genug",
            revision: before.revision + 1,
        });
        expect(kindsSince(on, mark)).toEqual(["draft.commit", "field.read", "draft.save"]);
        // The reading named no version: the base stays the one the session knew, and so does its count.
        expect(last(on.api.sent("draft.save"))).toMatchObject({
            [COLUMN.sequence]: 3,
            [COLUMN.version]: 5,
            [COLUMN.markdown]: "Kurz genug",
        });
    });
});

describe("a draft that is refused for the state of the field", () => {
    const bench = useBench();

    it("has the field read once, and is never sent once more, whatever the reading shows", async () => {
        const on = bench();
        answerAsUsual(on);
        const field = await loadedField(on);
        // The reading says the draft with this number is there, and the version is the old one.
        on.api.answer("draft.save", rejected("HASH_MISMATCH")).answer("field.read", versionRead(STORED_MARKDOWN, { version: 5, draftSequence: 1 }));

        expect(await changeAndWait(on, field, OWN)).toEqual(["draft.save", "field.read"]);

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: OWN });
        expect(tableHints(field)).toEqual([{ kind: "notStored", reaction: "keepAndSendWithNextChange", code: "HASH_MISMATCH" }]);
        await on.clock.advance(LIMITS.retryLaterSeconds * 1000);
        expect(on.api.sent("draft.save")).toHaveLength(1);
        expect(on.api.sent("draft.commit")).toHaveLength(0);
    });
});

describe("a commit that took effect although nobody heard of it", () => {
    const bench = useBench();
    /** The draft n, whose commit is not heard of, and what the user makes of it afterwards. */
    const FIRST = OWN;
    const SECOND = "*Hallo* **Welt**";
    const SAVED = { recordId: RECORD, columnText: STORED_TEXT };

    /** The version the commit of the draft n made, as a later reading shows it. */
    const FIRST_AS_VERSION = versionRead(FIRST, { version: 6, actorUserId: USER });

    /** A field whose first draft is stored, and is not made the version by itself. */
    async function fieldWithDraft(on: Bench): Promise<FieldUnderTest> {
        answerAsUsual(on);
        const field = await loadedField(on);
        expect(await changeAndWait(on, field, FIRST)).toEqual(["draft.save"]);
        return field;
    }

    /** The answer is lost, and the reading after it fails too: the session knows nothing. */
    async function commitUnheardOf(on: Bench, field: FieldUnderTest): Promise<void> {
        failOnce(on, "draft.commit");
        failOnce(on, "field.read");
        await field.controller.saved(SAVED);
        await on.clock.settle();

        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: FIRST });
        expect(tableHints(field)).toEqual([{ kind: "notStored", reaction: "keepAndHint", code: null }]);
    }

    /**
     * The user formats on. The draft is stored, since storing asks for no
     * version; its commit is refused for the newer one; the reading shows the
     * Markdown of the draft n as that newer version.
     */
    async function formatOn(on: Bench, field: FieldUnderTest, reading: FakeAnswer = FIRST_AS_VERSION): Promise<string[]> {
        on.api
            .answer("draft.save", draftSaved(true))
            .answer("draft.commit", rejected("VERSION_CONFLICT"))
            .answer("field.read", reading)
            .answer("draft.save", draftSaved(true))
            .answer("draft.commit", committed(7));
        return changeAndWait(on, field, SECOND);
    }

    it("is not taken for somebody else's when it is read later: the Markdown stays, and is stored once more", async () => {
        const on = bench();
        const field = await fieldWithDraft(on);
        await commitUnheardOf(on, field);
        const before = field.controller.snapshot;
        const shown = field.snapshots.length;

        expect(await formatOn(on, field)).toEqual(["draft.save", "draft.commit", "field.read", "draft.save", "draft.commit"]);

        // The base stayed 5 for the draft that was refused; the one after the reading is based on what was read.
        expect(on.api.sent("draft.save").map((row) => [row[COLUMN.sequence], row[COLUMN.version], row[COLUMN.markdown]])).toEqual([
            [1, 5, FIRST],
            [2, 5, SECOND],
            [3, 6, SECOND],
        ]);
        expect(on.api.sent("draft.commit").map((row) => [row[COLUMN.sequence], row[COLUMN.version]])).toEqual([
            [1, 5],
            [1, 5],
            [2, 5],
            [3, 6],
        ]);
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: SECOND, revision: before.revision, hints: [] });
        // Never replaced, never said to be somebody else's.
        for (const snapshot of field.snapshots.slice(shown)) {
            expect(snapshot.markdown).toBe(SECOND);
            expect(snapshot.hints.filter((hint) => hint.kind === "otherVersion")).toEqual([]);
        }
        // And on it goes, from the version the last commit made.
        await changeAndWait(on, field, "**Hallo Welt**");
        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.sequence]: 4, [COLUMN.version]: 7 });
    });

    it("is not taken for somebody else's when the first request only took longer and the second found no draft", async () => {
        const on = bench();
        const field = await fieldWithDraft(on);
        // Nobody answers the commit in time; the reading still shows the old version and the draft;
        // by the time the commit is sent once more the first one has taken effect, and the draft is gone.
        on.api.fault("createRecord", UNANSWERED, 2, "draft.commit").fault("retrieveRecord", UNANSWERED, 2, "draft.commit");
        on.api
            .answer("field.read", versionRead(STORED_MARKDOWN, { version: 5, draftSequence: 1 }))
            .answer("draft.commit", rejected("DRAFT_NOT_FOUND"));
        void field.controller.saved(SAVED);
        await on.clock.advance(LONGEST_REQUEST + 1000);

        expect(on.api.sentKinds.slice(-3)).toEqual(["draft.commit", "field.read", "draft.commit"]);
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: FIRST });
        expect(tableHints(field)).toEqual([{ kind: "notStored", reaction: "keepAndHint", code: "DRAFT_NOT_FOUND" }]);
        const before = field.controller.snapshot;

        expect(await formatOn(on, field)).toEqual(["draft.save", "draft.commit", "field.read", "draft.save", "draft.commit"]);

        expect(last(on.api.sent("draft.save"))).toMatchObject({
            [COLUMN.sequence]: 3,
            [COLUMN.version]: 6,
            [COLUMN.markdown]: SECOND,
        });
        expect(last(on.api.sent("draft.commit"))).toMatchObject({ [COLUMN.sequence]: 3, [COLUMN.version]: 6 });
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: SECOND, revision: before.revision, hints: [] });
    });

    it("stays the session's own when the form reads the field again and still finds the old version", async () => {
        const on = bench();
        const field = await fieldWithDraft(on);
        await commitUnheardOf(on, field);

        // The form shows the record again; the commit has not taken effect yet as the field is read.
        // What the user made of it is not the version there is, and stays.
        await field.controller.opened(input());
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: FIRST });

        expect(await formatOn(on, field)).toEqual(["draft.save", "draft.commit", "field.read", "draft.save", "draft.commit"]);
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: SECOND, hints: [] });
    });

    it.each([
        ["the form reads the field again and finds the newer version", (field: FieldUnderTest) => field.controller.opened(input())],
        ["the form is loaded anew", (field: FieldUnderTest) => field.controller.load(input())],
    ] as const)("is what the field goes on from once %s: what it was based on before is not its own any more", async (_when, again) => {
        const on = bench();
        const field = await fieldWithDraft(on);
        await commitUnheardOf(on, field);
        on.api.answer("field.read", FIRST_AS_VERSION);
        await again(field);
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: FIRST, hints: [] });

        // The Markdown of the version 5 as a still newer version: somebody else went back to it.
        const kinds = await formatOn(on, field, versionRead(STORED_MARKDOWN, { version: 7, actorUserId: OTHER_USER }));

        expect(kinds).toEqual(["draft.save", "draft.commit", "field.read"]);
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: STORED_MARKDOWN });
        expect(tableHints(field)).toEqual([{ kind: "otherVersion" }]);
        // The answers that were not asked for are not left over for the checks at the end.
        await changeAndWait(on, field, SECOND);
        expect(last(on.api.sent("draft.commit"))).toMatchObject({ [COLUMN.version]: 7 });
    });

    it.each([
        ["the form shows another record without loading anew", (field: FieldUnderTest) => field.controller.opened(input({ recordId: OTHER_RECORD }))],
        ["the form is loaded anew and the old version is read", (field: FieldUnderTest) => field.controller.load(input())],
    ] as const)("is remembered only for its record in its form: not once %s", async (_when, again) => {
        const on = bench();
        const field = await fieldWithDraft(on);
        await commitUnheardOf(on, field);
        await again(field);
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: STORED_MARKDOWN });

        const kinds = await formatOn(on, field, versionRead(FIRST, { version: 6, actorUserId: OTHER_USER }));

        expect(kinds).toEqual(["draft.save", "draft.commit", "field.read"]);
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: FIRST });
        expect(tableHints(field)).toEqual([{ kind: "otherVersion" }]);
        await changeAndWait(on, field, SECOND);
    });

    describe("when the text was changed after it, and the form saved that", () => {
        const LONGER = "**Hallo** *Welt* und mehr";
        const EVEN_LONGER = "**Hallo** *Welt* und noch mehr";
        const SAVED_LONGER = { recordId: RECORD, columnText: plainTextOf(LONGER) };

        /** The commit of the changed text is refused for the version nobody heard of. */
        async function textChanged(on: Bench): Promise<FieldUnderTest> {
            const field = await fieldWithDraft(on);
            await commitUnheardOf(on, field);
            expect(await changeAndWait(on, field, LONGER)).toEqual(["draft.save"]);
            on.api.answer("draft.commit", rejected("VERSION_CONFLICT")).answer("field.read", FIRST_AS_VERSION);
            return field;
        }

        it("the draft that is stored once more is committed too, though it does not match by itself", async () => {
            const on = bench();
            const field = await textChanged(on);
            const mark = on.api.calls.length;

            await field.controller.saved(SAVED_LONGER);
            await on.clock.settle();

            expect(kindsSince(on, mark)).toEqual(["draft.commit", "field.read", "draft.save", "draft.commit"]);
            expect(last(on.api.sent("draft.commit"))).toMatchObject({ [COLUMN.sequence]: 3, [COLUMN.version]: 6 });
            expect(field.controller.snapshot).toMatchObject({ markdown: LONGER, hints: [], commitPending: false });
        });

        it("what the user typed since is stored and waits for the form to save", async () => {
            const on = bench();
            const field = await textChanged(on);
            on.api.fault("createRecord", { takesEffect: true, answer: "late", delayMilliseconds: 100 }, 1, "draft.commit");
            const mark = on.api.calls.length;

            void field.controller.saved(SAVED_LONGER);
            await on.clock.settle();
            field.controller.change({ markdown: EVEN_LONGER });
            await on.clock.advance(100);

            expect(kindsSince(on, mark)).toEqual(["draft.commit", "field.read", "draft.save"]);
            expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.version]: 6, [COLUMN.markdown]: EVEN_LONGER });
            expect(field.controller.snapshot).toMatchObject({ markdown: EVEN_LONGER, hints: [], commitPending: true });
        });
    });

    it("is not remembered any longer once a commit of the session went through", async () => {
        const on = bench();
        const field = await fieldWithDraft(on);
        await commitUnheardOf(on, field);
        await formatOn(on, field);
        expect(field.controller.snapshot).toMatchObject({ markdown: SECOND, hints: [] });

        // Later the same old Markdown is read as a version above the one the session made.
        on.api
            .answer("draft.save", draftSaved(true))
            .answer("draft.commit", rejected("VERSION_CONFLICT"))
            .answer("field.read", versionRead(FIRST, { version: 8, actorUserId: OTHER_USER }));
        const kinds = await changeAndWait(on, field, "**Hallo Welt**");

        expect(kinds).toEqual(["draft.save", "draft.commit", "field.read"]);
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: FIRST });
        expect(tableHints(field)).toEqual([{ kind: "otherVersion" }]);
    });

    it("is the session's own also when its commit was refused: somebody else's reading can have caught it up", async () => {
        const on = bench();
        const field = await fieldWithDraft(on);
        on.api.answer("draft.commit", rejected("COMMIT_DENIED"));
        failOnce(on, "field.read");
        await field.controller.saved(SAVED);
        await on.clock.settle();

        const kinds = await formatOn(on, field, versionRead(FIRST, { version: 6, actorUserId: OTHER_USER }));

        expect(kinds).toEqual(["draft.save", "draft.commit", "field.read", "draft.save", "draft.commit"]);
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: SECOND, hints: [] });
    });
});

describe("a newer version in which nobody changed anything", () => {
    const bench = useBench();
    const FORMATTED = "*Hallo* **Welt**";
    const CONFLICT = ["draft.save", "draft.commit", "field.read"];

    beforeEach(() => {
        answerAsUsual(bench());
    });

    /** The user formats the text, and the commit finds a version above the one the draft is based on. */
    async function formatOver(on: Bench, field: FieldUnderTest, reading: FakeAnswer, markdown = FORMATTED): Promise<string[]> {
        on.api
            .answerAlways("draft.save", draftSaved(true))
            .answer("draft.commit", rejected("VERSION_CONFLICT"))
            .answer("field.read", reading)
            .answer("draft.commit", committed(7));
        return changeAndWait(on, field, markdown);
    }

    function expectKept(on: Bench, field: FieldUnderTest, kinds: readonly string[]): void {
        expect(kinds).toEqual([...CONFLICT, "draft.save", "draft.commit"]);
        expect(last(on.api.sent("draft.commit"))).toMatchObject({ [COLUMN.version]: 6 });
        expect(field.controller.snapshot).toMatchObject({ markdown: FORMATTED, hints: [], commitPending: false });
        expect(field.snapshots.flatMap((snapshot) => snapshot.hints).filter((hint) => hint.kind === "otherVersion")).toEqual([]);
    }

    it("leaves the formatting: another window stored again what this one goes on from", async () => {
        const on = bench();
        const field = await loadedField(on);

        const kinds = await formatOver(on, field, versionRead(STORED_MARKDOWN, { version: 6 }));

        expectKept(on, field, kinds);
    });

    it("leaves the formatting: the version is what this session made with its last commit", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api.answer("draft.save", draftSaved(true)).answer("draft.commit", committed(5));
        await changeAndWait(on, field, OWN);

        const kinds = await formatOver(on, field, versionRead(OWN, { version: 6 }));

        expectKept(on, field, kinds);
    });

    it("leaves the formatting: two windows stored the same when they were loaded", async () => {
        const on = bench();
        const stale = withResult(FIELD_STALE, { storedHash: plainTextHash("Hallo neue Welt") });
        const carried = "**Hallo** neue Welt";
        const typed = "**Hallo** neue *Welt*";
        on.api
            .answerAlways("draft.save", draftSaved(true))
            .answer("field.read", stale)
            .answer("draft.commit", rejected("VERSION_CONFLICT"))
            .answer("field.read", versionRead(carried, { version: 6 }))
            .answer("draft.commit", committed(7))
            .fault("createRecord", { takesEffect: true, answer: "late", delayMilliseconds: 1000 }, 1, "draft.commit");
        const field = makeField(on);
        const loading = field.controller.load(input({ columnText: "Hallo neue Welt" }));
        await on.clock.settle();
        // What loading stored is on its way to become the version. The user formats meanwhile.
        field.controller.change({ markdown: typed });
        await on.clock.advance(2000);
        await loading;

        expect(field.controller.snapshot).toMatchObject({ markdown: typed, commitPending: false });
        expect(field.snapshots.flatMap((snapshot) => snapshot.hints).filter((hint) => hint.kind === "otherVersion")).toEqual([]);
        expect(on.api.sent("draft.save").map((row) => [row[COLUMN.version], row[COLUMN.markdown]])).toEqual([
            [5, carried],
            [6, typed],
        ]);
        expect(last(on.api.sent("draft.commit"))).toMatchObject({ [COLUMN.version]: 6 });
    });

    it("leaves the formatting: the reading of somebody else made an earlier draft the version", async () => {
        const on = bench();
        const field = await loadedField(on);
        // Stored and heard of, and never sent to be committed.
        await changeAndWait(on, field, OWN);

        const kinds = await formatOver(on, field, versionRead(OWN, { version: 6, actorUserId: OTHER_USER }));

        expectKept(on, field, kinds);
    });

    it.each([
        ["what the field goes on from", STORED_MARKDOWN],
        ["an earlier draft", OWN],
    ])("leaves the formatting when the form reads the field again and finds %s", async (_what, markdown) => {
        const on = bench();
        const field = await loadedField(on);
        await changeAndWait(on, field, OWN);
        await changeAndWait(on, field, FORMATTED);
        on.api.answer("field.read", versionRead(markdown, { version: 6, draftSequence: 0, actorUserId: OTHER_USER }));

        await field.controller.opened(input());
        await on.clock.advance(300);

        expect(field.controller.snapshot).toMatchObject({ markdown: FORMATTED, hints: [], commitPending: true });
        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.version]: 6, [COLUMN.markdown]: FORMATTED });
    });

    it("is stored on top of it once, and not again when it goes on like this", async () => {
        const on = bench();
        const field = await loadedField(on);
        on.api
            .answer("draft.save", draftSaved(true))
            .answer("draft.commit", rejected("VERSION_CONFLICT"))
            .answer("field.read", versionRead(STORED_MARKDOWN, { version: 6 }))
            .answer("draft.save", draftSaved(true))
            .answer("draft.commit", rejected("VERSION_CONFLICT"))
            .answer("field.read", versionRead(STORED_MARKDOWN, { version: 7 }));

        const kinds = await changeAndWait(on, field, FORMATTED);

        expect(kinds).toEqual([...CONFLICT, ...CONFLICT]);
        // It is in no draft that could become the version. It goes out again when the form saves.
        expect(field.controller.snapshot).toMatchObject({ markdown: FORMATTED, commitPending: true });
        expect(tableHints(field)).toEqual([
            { kind: "notStored", reaction: "keepAndSendWithNextChange", code: "VERSION_CONFLICT" },
        ]);
        // The next change goes on from the version that was read last.
        await changeAndWait(on, field, OWN);
        expect(last(on.api.sent("draft.save"))).toMatchObject({ [COLUMN.version]: 7, [COLUMN.markdown]: OWN });
    });
});
