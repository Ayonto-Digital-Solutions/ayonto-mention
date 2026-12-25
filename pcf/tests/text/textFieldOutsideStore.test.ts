import { applyOutsideChange } from "../../src/domain/outsideChanges";
import type { OutsideChangeResult } from "../../src/domain/outsideChanges";
import { readMarkdown } from "../../src/domain/plainText";
import { plainTextHash } from "../../src/domain/plainTextHash";
import { COLUMN } from "../../src/services/text/contract";
import { createPageMemory } from "../../src/services/text/pageMemory";
import { readField } from "../../src/services/text/requests";
import type { FakeAnswer, FakeFault } from "../../src/services/text/fake/fakeTextWebApi";
import type { TextCore } from "../../src/textfield/textFieldController";
import type { TextFieldHint, TextFieldInput } from "../../src/textfield/types";
import { withResult } from "./support/contractFiles";
import {
    FIELD_CURRENT,
    FIELD_STALE,
    FIELD_WITHHELD,
    NOT_SENT,
    OTHER_USER,
    RECORD,
    SETTINGS_NOT_ENABLED,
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
import { LONGEST_REQUEST, changeAndWait, kindsSince } from "./support/stage";

/** The text of the shared scenario in which the field was changed outside, and what the core makes of it. */
const OUTSIDE_TEXT = "Hallo neue Welt";
const CARRIED = "**Hallo** neue Welt";
const LOADING = ["settings.read", "field.read"];
const STORING = [...LOADING, "draft.save", "draft.commit"];
const LATE: FakeFault = { takesEffect: true, answer: "late", delayMilliseconds: 1000 };
const HOUR = 3_600_000;

const REAL_CORE: TextCore = {
    applyOutsideChange: (markdown, plainText) => applyOutsideChange(markdown, plainText),
    readMarkdown: (markdown) => readMarkdown(markdown),
};

/** A core whose reconciliation answers with what the test wants, on top of what it really says. */
function coreAnswering(change: Partial<OutsideChangeResult>): TextCore {
    return {
        ...REAL_CORE,
        applyOutsideChange: (markdown, plainText) => ({ ...applyOutsideChange(markdown, plainText), ...change }),
    };
}

function last<T>(items: readonly T[]): T | undefined {
    return items[items.length - 1];
}

function withMarkdown(answer: FakeAnswer, markdown: string): FakeAnswer {
    return { ...answer, outputColumns: { [COLUMN.markdown]: markdown } };
}

/** The stale version, as the plug-in reports it for a column that holds this text. */
function staleFor(text: string, change: Readonly<Record<string, unknown>> = {}): FakeAnswer {
    return withResult(FIELD_STALE, { storedHash: plainTextHash(text), ...change });
}

/** The version the plug-in reports once what was carried over is the valid one. */
const FIELD_CARRIED: FakeAnswer = withMarkdown(
    withResult(FIELD_CURRENT, { version: 6, storedHash: plainTextHash(OUTSIDE_TEXT), actorUserId: USER }),
    CARRIED
);

/** The next reading finds the stale version, and a draft that is stored fits the column. */
function answerStale(on: Bench, reading: FakeAnswer = FIELD_STALE): void {
    on.api.answer("field.read", reading).answerAlways("draft.save", draftSaved(true));
}

function outside(change: Partial<TextFieldInput> = {}): Partial<TextFieldInput> {
    return { columnText: OUTSIDE_TEXT, ...change };
}

function failFor(on: Bench, kind: string): void {
    on.api.fault("createRecord", NOT_SENT, 2, kind).fault("retrieveRecord", NOT_SENT, 2, kind);
}

function outsideHint(field: FieldUnderTest): TextFieldHint | undefined {
    return field.controller.snapshot.hints.find((hint) => hint.kind === "outsideChange");
}

/**
 * The requests that were sent, one entry each: a create the transport repeated
 * under the same id is the same request, not a second one.
 */
function requestsOf(on: Bench): readonly string[] {
    const ids = new Set<string>();
    const kinds: string[] = [];
    for (const entry of on.api.calls) {
        if (entry.call === "createRecord" && !ids.has(entry.id)) {
            ids.add(entry.id);
            kinds.push(entry.kind ?? "");
        }
    }
    return kinds;
}

/** Lets everything happen that the control would do without being asked, and says which requests were sent. */
async function leftAlone(on: Bench, field: FieldUnderTest): Promise<readonly string[]> {
    field.controller.leave();
    await on.clock.advance(HOUR);
    return requestsOf(on);
}

/** All the user is told while what loading brought in line is not stored. */
const NOT_STORED_YET: TextFieldHint = {
    kind: "outsideChange",
    outcome: "carried",
    reason: null,
    unformatted: [],
    joined: [],
    stored: false,
};

/** The hints a field ever gave about formatting that is not stored or did not become the version. */
function toldAbout(field: FieldUnderTest): readonly TextFieldHint[] {
    return field.snapshots.flatMap((snapshot) =>
        snapshot.hints.filter((hint) => hint.kind === "notStored" || hint.kind === "otherVersion")
    );
}

/** A second window of the same user: the same tool table, nothing else in common. */
function otherWindow(on: Bench): FieldUnderTest {
    return makeField(on, { page: createPageMemory() });
}

/** What every draft that was sent says: who it is from shows in its Markdown. */
function draftsOf(on: Bench): readonly (readonly [unknown, unknown])[] {
    return on.api.sent("draft.save").map((row) => [row[COLUMN.sequence], row[COLUMN.markdown]] as const);
}

describe("the hash of the column in the result of field.read", () => {
    const done = (storedHash: unknown): Parameters<typeof readField>[0] => ({
        kind: "done",
        result: { ...FIELD_STALE.result, storedHash },
        outputColumns: { [COLUMN.markdown]: STORED_MARKDOWN },
    });

    it("is handed on as it was reported", () => {
        expect(readField(done("abc"))).toMatchObject({ state: "version", stale: true, storedHash: "abc" });
    });

    it.each([[7], [null], [["abc"]]])("counts as unknown when it is %j, and the reading stays usable", (storedHash) => {
        expect(readField(done(storedHash))).toMatchObject({ state: "version", markdown: STORED_MARKDOWN, storedHash: null });
    });
});

describe("storing an outside change when the field is loaded", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it("stores what was carried into the Markdown as a draft and has it made the valid version", async () => {
        const on = bench();
        answerStale(on);

        const field = await loadedField(on, outside());

        expect(on.api.sentKinds).toEqual(STORING);
        expect(on.api.sent("draft.save")[0]).toMatchObject({
            [COLUMN.recordId]: RECORD,
            [COLUMN.markdown]: CARRIED,
            [COLUMN.plainHash]: plainTextHash(OUTSIDE_TEXT),
            [COLUMN.sequence]: 1,
            [COLUMN.version]: 5,
            [COLUMN.rulesVersion]: 1,
        });
        expect(on.api.sent("draft.commit")[0]).toMatchObject({ [COLUMN.sequence]: 1, [COLUMN.version]: 5 });
        expect(field.controller.snapshot).toEqual({
            state: "formatted",
            features: { formatting: true, mentions: false, images: false },
            markdown: CARRIED,
            plainText: OUTSIDE_TEXT,
            rewriteColumn: false,
            directory: [],
            revision: 1,
            commitPending: false,
            hints: [{ kind: "outsideChange", outcome: "carried", reason: null, unformatted: [], joined: [], stored: true }],
            notTold: [],
        });
        expect(await leftAlone(on, field)).toEqual(STORING);
    });

    it("shows the Markdown at once and does not wait for it to be stored", async () => {
        const on = bench();
        answerStale(on);
        on.api.fault("createRecord", LATE, 1, "draft.save");
        const field = makeField(on);

        void field.controller.load(input(outside()));
        await on.clock.settle();

        expect(on.api.sentKinds).toEqual([...LOADING, "draft.save"]);
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: CARRIED, revision: 1 });
        expect(outsideHint(field)).toMatchObject({ outcome: "carried", stored: false });
        await on.clock.advance(1000);

        expect(outsideHint(field)).toMatchObject({ outcome: "carried", stored: true });
        // Shown once, and never taken back or shown anew while it was stored.
        const shown = field.snapshots.map((snapshot) => `${snapshot.state} ${String(snapshot.revision)}`);
        expect([...new Set(shown)]).toEqual(["loading 0", "formatted 1"]);
        expect(field.snapshots.every((snapshot) => snapshot.state === "loading" || snapshot.markdown === CARRIED)).toBe(true);
    });

    it("bases the next draft of the user on the version it made, and counts on", async () => {
        const on = bench();
        answerStale(on);
        const field = await loadedField(on, outside());

        await changeAndWait(on, field, "**Hallo** neue *Welt*");

        expect(on.api.sent("draft.save")[1]).toMatchObject({ [COLUMN.sequence]: 2, [COLUMN.version]: 6 });
    });

    describe("each condition, broken on its own, leaves it at the two readings", () => {
        it("the version belongs to the plain text", async () => {
            const on = bench();
            on.api.answerAlways("draft.save", draftSaved(true));

            const field = await loadedField(on, {}, { core: coreAnswering({ outcome: "carried" }) });

            expect(outsideHint(field)).toMatchObject({ outcome: "carried", stored: false });
            expect(await leftAlone(on, field)).toEqual(LOADING);
        });

        it("the Markdown is withheld from somebody who may not write", async () => {
            const on = bench();
            answerStale(on, FIELD_WITHHELD);

            const field = await loadedField(on, outside());

            expect(field.controller.snapshot).toMatchObject({ state: "readOnly", markdown: null });
            expect(await leftAlone(on, field)).toEqual(LOADING);
        });

        it.each(["unchanged", "replaced"] as const)("the reconciliation says '%s'", async (outcome) => {
            const on = bench();
            answerStale(on);

            const field = await loadedField(on, outside(), {
                core: coreAnswering({ outcome, reason: outcome === "replaced" ? "rewritten" : null }),
            });

            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: CARRIED });
            expect(await leftAlone(on, field)).toEqual(LOADING);
        });

        it("the column has to be written anew", async () => {
            const on = bench();
            const broken = "Hallo neue \ud83d Welt";
            answerStale(on, staleFor(broken));

            const field = await loadedField(on, { columnText: broken });

            expect(field.controller.snapshot).toMatchObject({ state: "formatted", rewriteColumn: true });
            expect(outsideHint(field)).toMatchObject({ stored: false });
            expect(await leftAlone(on, field)).toEqual(LOADING);
        });

        it("the same text in its canonical form is stored, to show that only the form held it back", async () => {
            const on = bench();
            const canonical = "Hallo neue \ufffd Welt";
            answerStale(on, staleFor(canonical));

            const field = await loadedField(on, { columnText: canonical });

            expect(field.controller.snapshot).toMatchObject({ state: "formatted", rewriteColumn: false });
            expect(on.api.sentKinds).toEqual(STORING);
        });

        it.each([
            ["names another text", plainTextHash("Hallo andere Welt")],
            ["is empty", ""],
            ["is no text", 7],
        ])("the hash the plug-in reports for the column %s", async (_name, storedHash) => {
            const on = bench();
            answerStale(on, withResult(FIELD_STALE, { storedHash }));

            const field = await loadedField(on, outside());

            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: CARRIED });
            expect(outsideHint(field)).toMatchObject({ stored: false });
            expect(await leftAlone(on, field)).toEqual(LOADING);
        });

        it("the plain text of the Markdown is not the text of the column", async () => {
            const on = bench();
            const other = "**Hallo** andere Welt";
            answerStale(on);

            const field = await loadedField(on, outside(), {
                core: coreAnswering({ markdown: other, projection: readMarkdown(other).projection }),
            });

            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: other });
            expect(await leftAlone(on, field)).toEqual(LOADING);
        });

        it("the form does not let the user change the field", async () => {
            const on = bench();
            answerStale(on);

            const field = await loadedField(on, outside({ readOnly: true }));

            expect(field.controller.snapshot).toMatchObject({ state: "readOnly", markdown: CARRIED });
            expect(outsideHint(field)).toMatchObject({ stored: false });
            expect(await leftAlone(on, field)).toEqual(LOADING);
        });

        it("the column does not use the tool", async () => {
            const on = bench();
            on.api.answer("settings.read", SETTINGS_NOT_ENABLED);
            answerStale(on);

            const field = await loadedField(on, outside());

            expect(field.controller.snapshot.state).toBe("notEnabled");
            expect(await leftAlone(on, field)).toEqual(["settings.read"]);
            // The answer that was not asked for is taken by the reading that follows.
            await field.controller.load(input(outside()));
            expect(on.api.sentKinds).toEqual(["settings.read", ...STORING]);
        });

        it("the settings were not answered", async () => {
            const on = bench();
            failFor(on, "settings.read");

            const field = await loadedField(on, outside());

            expect(field.controller.snapshot.markdown).toBeNull();
            expect(await leftAlone(on, field)).toEqual(["settings.read"]);
            // The transport tried its request a second time, as for every request. Nothing else was created.
            expect(on.api.sentKinds).toEqual(["settings.read", "settings.read"]);
        });

        it("the user has a draft of their own for the field", async () => {
            const on = bench();
            answerStale(on, withResult(FIELD_STALE, { draftSequence: 3 }));

            const field = await loadedField(on, outside());

            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: CARRIED });
            expect(outsideHint(field)).toMatchObject({ stored: false });
            expect(await leftAlone(on, field)).toEqual(LOADING);
            // The next change of the user counts on from that draft.
            await changeAndWait(on, field, "**Hallo** neue *Welt*");
            expect(on.api.sent("draft.save")[0]).toMatchObject({ [COLUMN.sequence]: 4, [COLUMN.version]: 5 });
        });
    });

    describe("each outcome of the reconciliation", () => {
        it("stores what was carried over in part, and says where the formatting was given up", async () => {
            const on = bench();
            const unformatted = [{ from: 6, to: 10 }];
            answerStale(on);

            const field = await loadedField(on, outside(), { core: coreAnswering({ outcome: "partly", unformatted }) });

            expect(on.api.sentKinds).toEqual(STORING);
            expect(outsideHint(field)).toEqual({
                kind: "outsideChange",
                outcome: "partly",
                reason: null,
                unformatted,
                joined: [],
                stored: true,
            });
        });

        it.each(["rewritten", "limit", "unreadable", "too-long"] as const)(
            "never stores a Markdown that replaced the old one because of '%s' without a change of the user",
            async (reason) => {
                const on = bench();
                answerStale(on);

                const field = await loadedField(on, outside(), { core: coreAnswering({ outcome: "replaced", reason }) });

                expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: CARRIED });
                expect(outsideHint(field)).toMatchObject({ outcome: "replaced", reason, stored: false });
                expect(await leftAlone(on, field)).toEqual(LOADING);

                // The user's own change stores it, and then it is the valid version.
                expect(await changeAndWait(on, field, "**Hallo** neue *Welt*")).toEqual(["draft.save", "draft.commit"]);
                expect(outsideHint(field)).toMatchObject({ outcome: "replaced", reason, stored: true });
            }
        );

        it("has nothing to store when the text was not changed outside", async () => {
            const on = bench();

            const field = await loadedField(on);

            expect(field.controller.snapshot).toMatchObject({ markdown: STORED_MARKDOWN, plainText: STORED_TEXT, hints: [] });
            expect(await leftAlone(on, field)).toEqual(LOADING);
        });
    });

    describe("when storing it does not go through", () => {
        it("keeps and shows the Markdown, follows the contract for the code, and does not try again", async () => {
            const on = bench();
            answerStale(on);
            on.api.answer("draft.save", rejected("LIMIT_DAILY_BYTES"));

            const field = await loadedField(on, outside());

            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: CARRIED, plainText: OUTSIDE_TEXT });
            expect(field.controller.snapshot.hints).toEqual([NOT_STORED_YET]);
            expect(await leftAlone(on, field)).toEqual([...LOADING, "draft.save"]);

            // The user's next change stores it, as after any draft that was refused.
            expect(await changeAndWait(on, field, "**Hallo** neue *Welt*")).toEqual(["draft.save", "draft.commit"]);
            expect(on.api.sent("draft.save")[1]).toMatchObject({ [COLUMN.sequence]: 2 });
            expect(field.controller.snapshot.hints).toEqual([
                { kind: "outsideChange", outcome: "carried", reason: null, unformatted: [], joined: [], stored: true },
            ]);
        });

        it("does not send again when another session of the user stored a newer draft meanwhile", async () => {
            const on = bench();
            answerStale(on);
            on.api.answer("draft.save", rejected("DRAFT_OUTDATED", { sequence: 7 }));

            const field = await loadedField(on, outside());

            expect(outsideHint(field)).toMatchObject({ stored: false });
            expect(await leftAlone(on, field)).toEqual([...LOADING, "draft.save"]);
            await changeAndWait(on, field, "**Hallo** neue *Welt*");
            expect(on.api.sent("draft.save")[1]).toMatchObject({ [COLUMN.sequence]: 8 });
        });

        it("does not try again when the draft could not be sent at all", async () => {
            const on = bench();
            answerStale(on);
            failFor(on, "draft.save");

            const field = await loadedField(on, outside());

            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: CARRIED, hints: [NOT_STORED_YET] });
            expect(await leftAlone(on, field)).toEqual([...LOADING, "draft.save"]);
            // What the transport repeated is the same draft under the same number, not a newer one.
            expect(draftsOf(on)).toEqual([
                [1, CARRIED],
                [1, CARRIED],
            ]);
        });

        it("reads once more when the commit is refused for a newer version, and leaves it at that", async () => {
            const on = bench();
            answerStale(on);
            on.api.answer("draft.commit", rejected("VERSION_CONFLICT"));

            const field = await loadedField(on, outside());

            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: CARRIED });
            expect(outsideHint(field)).toMatchObject({ stored: false });
            expect(await leftAlone(on, field)).toEqual([...STORING, "field.read"]);
        });

        it("reads once more when the commit could not be sent, and leaves it at that", async () => {
            const on = bench();
            answerStale(on);
            failFor(on, "draft.commit");

            const field = await loadedField(on, outside());

            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: CARRIED });
            expect(outsideHint(field)).toMatchObject({ stored: false });
            expect(await leftAlone(on, field)).toEqual([...STORING, "field.read"]);
            expect(draftsOf(on)).toEqual([[1, CARRIED]]);
            expect(on.api.sent("draft.commit").map((row) => row[COLUMN.sequence])).toEqual([1, 1]);
        });

        it("does not send again when the commit finds a newer draft of the user", async () => {
            const on = bench();
            answerStale(on);
            on.api.answer("draft.commit", rejected("DRAFT_OUTDATED", { sequence: 4 }));

            const field = await loadedField(on, outside());

            expect(outsideHint(field)).toMatchObject({ stored: false });
            expect(await leftAlone(on, field)).toEqual(STORING);
            expect(draftsOf(on)).toEqual([[1, CARRIED]]);
            // The next change of the user counts on from the draft that was found.
            await changeAndWait(on, field, "**Hallo** neue *Welt*");
            expect(on.api.sent("draft.save")[1]).toMatchObject({ [COLUMN.sequence]: 5 });
        });

        it("does not commit a draft that does not fit the column the plug-in sees", async () => {
            const on = bench();
            answerStale(on);
            on.api.answer("draft.save", draftSaved(false));

            const field = await loadedField(on, outside());

            expect(outsideHint(field)).toMatchObject({ stored: false });
            expect(await leftAlone(on, field)).toEqual([...LOADING, "draft.save"]);
        });

        it("turns the field off when the plug-in says the column does not use the tool any more", async () => {
            const on = bench();
            answerStale(on);
            on.api.answer("draft.save", rejected("COLUMN_NOT_ENABLED"));

            const field = await loadedField(on, outside());

            expect(field.controller.snapshot).toMatchObject({ state: "unavailable", markdown: null, plainText: OUTSIDE_TEXT });
            expect(await leftAlone(on, field)).toEqual([...LOADING, "draft.save"]);
        });
    });

    describe("nobody asked for it, so the user is told nothing about it", () => {
        const TYPED = "**Hallo** neue *Welt*";
        type Course = readonly [how: string, arrange: (on: Bench) => void, hint: TextFieldHint, sentAfterwards: readonly string[]];
        const notStored = (reaction: string, code: string | null): TextFieldHint =>
            ({ kind: "notStored", reaction, code }) as TextFieldHint;

        const COURSES: readonly Course[] = [
            [
                "the draft is put off",
                (on) => on.api.answer("draft.save", rejected("LIMIT_DAILY_BYTES")),
                notStored("later", "LIMIT_DAILY_BYTES"),
                [],
            ],
            [
                "the user may not write",
                (on) => on.api.answer("draft.save", rejected("HOST_NOT_WRITABLE")),
                notStored("noDraft", "HOST_NOT_WRITABLE"),
                [],
            ],
            [
                "the draft gets no answer",
                (on) => failFor(on, "draft.save"),
                notStored("keepAndSendWithNextChange", null),
                ["draft.save", "draft.commit"],
            ],
            [
                "the draft is refused with a code no class names",
                (on) => on.api.answer("draft.save", exception("PROTOCOL_KIND")),
                notStored("keepAndHint", "PROTOCOL_KIND"),
                ["draft.save", "draft.commit"],
            ],
            [
                "the user has a newer draft",
                (on) => on.api.answer("draft.save", rejected("DRAFT_OUTDATED", { sequence: 7 })),
                notStored("resendOnce", "DRAFT_OUTDATED"),
                ["draft.save", "draft.commit"],
            ],
            [
                "the commit finds a newer draft of the user",
                (on) => on.api.answer("draft.commit", rejected("DRAFT_OUTDATED", { sequence: 7 })),
                notStored("resendOnce", "DRAFT_OUTDATED"),
                ["draft.save", "draft.commit"],
            ],
            [
                "the commit is put off",
                (on) => on.api.answer("draft.commit", rejected("LIMIT_DAILY_BYTES")),
                notStored("later", "LIMIT_DAILY_BYTES"),
                [],
            ],
            [
                "the commit is refused and the version is still the stale one",
                (on) => on.api.answer("draft.commit", rejected("COMMIT_DENIED")),
                notStored("keepAndSendWithNextChange", "COMMIT_DENIED"),
                ["draft.save", "draft.commit"],
            ],
            [
                "the commit gets no answer and the version is still the stale one",
                (on) => failFor(on, "draft.commit"),
                notStored("keepAndSendWithNextChange", null),
                ["draft.save", "draft.commit"],
            ],
            [
                "the commit gets no answer, and neither does the reading after it",
                (on) => {
                    failFor(on, "draft.commit");
                    // The first reading is the one of loading. Only the second one fails.
                    on.api.answer("field.read", exception("PROTOCOL_OWNER"));
                },
                notStored("keepAndHint", "PROTOCOL_OWNER"),
                ["draft.save", "draft.commit"],
            ],
        ];

        it.each(COURSES)("when %s; with their first change it is said, and what the reaction does holds", async (_how, arrange, hint, sent) => {
            const on = bench();
            answerStale(on);
            arrange(on);
            on.api.answerAlways("field.read", FIELD_STALE);

            const field = await loadedField(on, outside());
            await on.clock.advance(1000);

            // That was the one attempt: nothing is outstanding that a save of the form could commit.
            expect(field.controller.snapshot).toMatchObject({
                state: "formatted",
                markdown: CARRIED,
                hints: [NOT_STORED_YET],
                commitPending: false,
            });
            expect(toldAbout(field)).toEqual([]);

            // The first change of theirs.
            const mark = on.api.calls.length;
            field.controller.change({ markdown: TYPED });
            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: TYPED, hints: [NOT_STORED_YET, hint] });
            expect(field.snapshots[field.snapshots.length - 1]).toEqual(field.controller.snapshot);
            await on.clock.advance(300);

            expect(kindsSince(on, mark)).toEqual(sent);
            // Where it goes out it is stored, and the hint is gone; where it does not, the hint stays.
            expect(field.controller.snapshot.hints).toEqual(
                sent.length > 0 ? [{ ...NOT_STORED_YET, stored: true }] : [NOT_STORED_YET, hint]
            );
        });

        it("when the plug-in finds the Markdown too long: the field shows plain text, and says why with their first change", async () => {
            const on = bench();
            answerStale(on);
            on.api.answer("draft.save", rejected("MARKDOWN_TOO_LONG"));

            const field = await loadedField(on, outside());

            expect(field.controller.snapshot).toMatchObject({
                state: "plainText",
                markdown: null,
                plainText: OUTSIDE_TEXT,
                hints: [NOT_STORED_YET],
            });
            expect(toldAbout(field)).toEqual([]);
            field.controller.change({ plainText: "Hallo Welt, neu" });
            expect(field.controller.snapshot).toMatchObject({
                state: "plainText",
                plainText: "Hallo Welt, neu",
                hints: [NOT_STORED_YET, { kind: "notStored", reaction: "plainText", code: "MARKDOWN_TOO_LONG" }],
            });
        });

        it.each([
            ["the column does not use the tool any more", rejected("COLUMN_NOT_ENABLED"), "field", "COLUMN_NOT_ENABLED"],
            ["the plug-in knows another version of the protocol", exception("PROTOCOL_VERSION"), "page", "PROTOCOL_VERSION"],
        ] as const)("but what concerns the field itself is shown as ever: %s", async (_how, answer, scope, code) => {
            const on = bench();
            answerStale(on);
            on.api.answer("draft.save", answer);

            const field = await loadedField(on, outside());

            expect(field.controller.snapshot).toMatchObject({ state: "unavailable", markdown: null });
            expect(field.controller.snapshot.hints).toContainEqual({ kind: "unavailable", scope, code });
        });

        it("but they are once they change the field while it is being stored", async () => {
            const on = bench();
            answerStale(on);
            on.api.answer("draft.save", rejected("LIMIT_DAILY_BYTES")).fault("createRecord", LATE, 1, "draft.save");
            const field = makeField(on);
            void field.controller.load(input(outside()));
            await on.clock.settle();

            field.controller.change({ markdown: TYPED });
            expect(toldAbout(field)).toEqual([]);
            await on.clock.advance(1000);

            expect(field.controller.snapshot.hints).toEqual([NOT_STORED_YET, notStored("later", "LIMIT_DAILY_BYTES")]);
        });

        it("nor after the field was read again in the same form, whatever the user did before", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, "**Hallo** *Welt*");
            answerStale(on);
            on.api.answer("draft.save", rejected("LIMIT_DAILY_BYTES"));

            await field.controller.opened(input(outside()));

            expect(field.controller.snapshot.hints).toEqual([NOT_STORED_YET]);
            expect(toldAbout(field)).toEqual([]);
        });
    });

    describe("one draft and one commit, and nothing after them", () => {
        /** The reading that makes the control send a commit of the user's once more. */
        const NOT_ADOPTED = withResult(FIELD_CURRENT, { version: 5, draftSequence: 1, storedHash: plainTextHash(OUTSIDE_TEXT) });

        it("sends no commit once more, even where the reading says the draft is still waiting", async () => {
            const on = bench();
            answerStale(on);
            failFor(on, "draft.commit");
            on.api.answer("field.read", NOT_ADOPTED);

            const field = await loadedField(on, outside());

            expect(await leftAlone(on, field)).toEqual([...STORING, "field.read"]);
            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: CARRIED, hints: [NOT_STORED_YET] });
        });

        it("nor when the user changed the field meanwhile: their own draft follows, and says what there is to say", async () => {
            const on = bench();
            answerStale(on);
            on.api
                .answer("draft.save", draftSaved(true))
                .answer("draft.save", rejected("LIMIT_DAILY_BYTES"))
                .answer("field.read", NOT_ADOPTED)
                .fault("createRecord", UNANSWERED, 2, "draft.commit")
                .fault("retrieveRecord", UNANSWERED, 2, "draft.commit");
            const field = makeField(on);
            void field.controller.load(input(outside()));
            await on.clock.settle();
            expect(requestsOf(on)).toEqual(STORING);

            field.controller.change({ markdown: "**Hallo** neue *Welt*" });
            await on.clock.advance(LONGEST_REQUEST + 1000);

            expect(requestsOf(on)).toEqual([...STORING, "field.read", "draft.save"]);
            expect(field.controller.snapshot.hints).toEqual([
                NOT_STORED_YET,
                { kind: "notStored", reaction: "later", code: "LIMIT_DAILY_BYTES" },
            ]);
        });

        it("nor when it finds an earlier commit of the session that nobody heard of: the user's change goes out by itself", async () => {
            const on = bench();
            const first = "**Hallo** *Welt*";
            const typed = "**Hallo** neue *Welt*";
            answerAsUsual(on);
            const field = await loadedField(on);
            // The user formats, the commit takes effect unheard of, and they take the formatting back.
            await changeAndWait(on, field, first);
            failFor(on, "draft.commit");
            failFor(on, "field.read");
            await field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
            await on.clock.settle();
            await changeAndWait(on, field, STORED_MARKDOWN);
            // Read again twice: with nothing left to store, and then with a change from outside.
            await field.controller.opened(input());
            answerStale(on);
            on.api
                .answer("draft.commit", rejected("VERSION_CONFLICT"))
                .answer(
                    "field.read",
                    withMarkdown(withResult(FIELD_CURRENT, { version: 6, storedHash: plainTextHash(STORED_TEXT) }), first)
                )
                .fault("createRecord", LATE, 1, "draft.commit");
            const mark = on.api.calls.length;
            void field.controller.opened(input(outside()));
            await on.clock.advance(900);
            field.controller.change({ markdown: typed });
            await on.clock.advance(100);
            // The commit was refused, and the version that was read is the session's own: nothing is sent at once.
            expect(kindsSince(on, mark)).toEqual(["field.read", "draft.save", "draft.commit", "field.read"]);
            await on.clock.advance(200);

            expect(kindsSince(on, mark)).toEqual(["field.read", "draft.save", "draft.commit", "field.read", "draft.save", "draft.commit"]);
            // One draft of the user's, not one more of the state it was read for.
            expect(draftsOf(on).slice(-2).map(([, markdown]) => markdown)).toEqual([CARRIED, typed]);
            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: typed });
        });

        it("does not commit it when the form is saved later: the next change of the user stores the field", async () => {
            const on = bench();
            answerStale(on);
            on.api.answer("draft.commit", rejected("COMMIT_DENIED")).answer("field.read", FIELD_STALE);
            const field = await loadedField(on, outside());
            const mark = on.api.calls.length;

            await field.controller.saved({ recordId: RECORD, columnText: OUTSIDE_TEXT });
            await on.clock.settle();
            expect(kindsSince(on, mark)).toEqual([]);
            expect(field.controller.snapshot.hints).toEqual([NOT_STORED_YET]);

            expect(await changeAndWait(on, field, "**Hallo** neue *Welt*")).toEqual(["draft.save", "draft.commit"]);
        });
    });

    describe("two users who load the field at the same time", () => {
        /** The second user, in a browser of their own. */
        function secondUser(on: Bench): FieldUnderTest {
            return makeField(on, { page: createPageMemory(), userId: OTHER_USER });
        }

        /** Both read the stale version before either stores; the first one's commit goes through, the second one's is refused. */
        async function bothLoad(on: Bench, thenRead: FakeAnswer): Promise<readonly [FieldUnderTest, FieldUnderTest]> {
            answerStale(on);
            on.api
                .answer("field.read", FIELD_STALE)
                .answer("draft.commit", committed(6))
                .answer("draft.commit", rejected("VERSION_CONFLICT"))
                .answer("field.read", thenRead);
            const first = makeField(on);
            const second = secondUser(on);
            const loading = [first.controller.load(input(outside())), second.controller.load(input(outside()))];
            await Promise.all(loading);
            await on.clock.settle();
            return [first, second];
        }

        it("neither is told anything, and both go on from the version that was made", async () => {
            const on = bench();

            const [first, second] = await bothLoad(on, FIELD_CARRIED);

            expect(on.api.sent("draft.save")).toHaveLength(2);
            expect(on.api.sent("draft.commit")).toHaveLength(2);
            for (const field of [first, second]) {
                expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: CARRIED, revision: 1 });
                expect(field.controller.snapshot.hints).toEqual([{ ...NOT_STORED_YET, stored: true }]);
                expect(toldAbout(field)).toEqual([]);
            }
            await changeAndWait(on, second, "**Hallo** neue *Welt*");
            expect(on.api.sent("draft.save")[2]).toMatchObject({ [COLUMN.sequence]: 2, [COLUMN.version]: 6 });
        });

        it("a version that differs is shown as loading would have shown it, without a word", async () => {
            const on = bench();
            const other = "Hallo **neue** Welt";

            const [, second] = await bothLoad(on, withMarkdown(FIELD_CARRIED, other));

            expect(second.controller.snapshot).toMatchObject({
                state: "formatted",
                markdown: other,
                plainText: OUTSIDE_TEXT,
                revision: 2,
                hints: [],
            });
            expect(toldAbout(second)).toEqual([]);
            const mark = on.api.calls.length;
            second.controller.leave();
            await on.clock.advance(HOUR);
            expect(kindsSince(on, mark)).toEqual([]);
            await changeAndWait(on, second, "**Hallo** neue *Welt*");
            expect(on.api.sent("draft.save")[2]).toMatchObject({ [COLUMN.sequence]: 2, [COLUMN.version]: 6 });
        });
    });

    describe("a change of the user while it is being stored", () => {
        it("goes first: its draft follows in the same queue with the higher number, and only it is committed", async () => {
            const on = bench();
            const typed = "**Hallo** neue *Welt*";
            answerStale(on);
            on.api.fault("createRecord", LATE, 1, "draft.save");
            const field = makeField(on);

            void field.controller.load(input(outside()));
            await on.clock.settle();
            field.controller.change({ markdown: typed });
            await on.clock.advance(300);

            // The draft of the loading is still under way; the user's waits behind it.
            expect(on.api.sentKinds).toEqual([...LOADING, "draft.save"]);
            await on.clock.advance(700);

            expect(on.api.sentKinds).toEqual([...LOADING, "draft.save", "draft.save", "draft.commit"]);
            expect(on.api.sent("draft.save").map((row) => [row[COLUMN.sequence], row[COLUMN.markdown]])).toEqual([
                [1, CARRIED],
                [2, typed],
            ]);
            expect(on.api.sent("draft.commit")).toHaveLength(1);
            expect(on.api.sent("draft.commit")[0]).toMatchObject({ [COLUMN.sequence]: 2, [COLUMN.version]: 5 });
            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: typed, revision: 1 });
            expect(outsideHint(field)).toMatchObject({ stored: true });
        });

        it("waits for the commit that is under way and is then based on the version it made", async () => {
            const on = bench();
            const typed = "**Hallo** neue *Welt*";
            answerStale(on);
            on.api.answer("draft.commit", committed(6)).answer("draft.commit", committed(7));
            on.api.fault("createRecord", LATE, 1, "draft.commit");
            const field = makeField(on);

            void field.controller.load(input(outside()));
            await on.clock.settle();
            field.controller.change({ markdown: typed });
            await on.clock.advance(300);

            expect(on.api.sentKinds).toEqual(STORING);
            await on.clock.advance(700);

            expect(on.api.sentKinds).toEqual([...STORING, "draft.save", "draft.commit"]);
            expect(on.api.sent("draft.save")[1]).toMatchObject({ [COLUMN.sequence]: 2, [COLUMN.version]: 6 });
            expect(on.api.sent("draft.commit")[1]).toMatchObject({ [COLUMN.sequence]: 2, [COLUMN.version]: 6 });
        });
    });

    describe("two controls of the same field that load at the same time", () => {
        it("store it once: the second reads after the first is through and finds the valid version", async () => {
            const on = bench();
            answerStale(on);
            on.api.answer("field.read", FIELD_CARRIED);
            on.api.fault("createRecord", LATE, 1, "draft.save").fault("createRecord", LATE, 1, "draft.commit");
            const first = makeField(on);
            const second = makeField(on);

            const loading = [first.controller.load(input(outside())), second.controller.load(input(outside()))];
            await on.clock.settle();
            expect(on.api.sentKinds).toEqual([...LOADING, "draft.save"]);
            await on.clock.advance(1000);
            expect(on.api.sentKinds).toEqual(STORING);
            await on.clock.advance(1000);
            await Promise.all(loading);

            expect(on.api.sentKinds).toEqual([...STORING, ...LOADING]);
            expect(first.controller.snapshot).toMatchObject({ state: "formatted", markdown: CARRIED });
            expect(second.controller.snapshot).toMatchObject({ state: "formatted", markdown: CARRIED, hints: [] });
            expect(outsideHint(first)).toMatchObject({ stored: true });

            // Both go on from the version that was made.
            await changeAndWait(on, second, "**Hallo** neue *Welt*");
            expect(on.api.sent("draft.save")[1]).toMatchObject({ [COLUMN.sequence]: 1, [COLUMN.version]: 6 });
        });
    });

    describe("two windows of the same user", () => {
        const TYPED = "**Hallo** *Welt*";

        it("stores it in the window that reads first; the other one finds the valid version", async () => {
            const on = bench();
            answerStale(on);
            on.api.answer("field.read", FIELD_CARRIED);

            const first = await loadedField(on, outside());
            const second = otherWindow(on);
            await second.controller.load(input(outside()));

            expect(on.api.sentKinds).toEqual([...STORING, ...LOADING]);
            expect(outsideHint(first)).toMatchObject({ stored: true });
            expect(second.controller.snapshot).toMatchObject({ state: "formatted", markdown: CARRIED, hints: [] });
            expect(await leftAlone(on, second)).toEqual([...STORING, ...LOADING]);
        });

        it("leaves the draft alone that the user has in the window that was open before", async () => {
            const on = bench();
            // Window X shows the field as it was and the user types in it. Its draft is the user's one draft.
            const x = await loadedField(on);
            expect(await changeAndWait(on, x, TYPED)).toEqual(["draft.save"]);
            // Then the column is changed from outside, and the user opens the record in window Y.
            answerStale(on, withResult(FIELD_STALE, { draftSequence: 1 }));
            const y = otherWindow(on);

            await y.controller.load(input(outside()));

            expect(y.controller.snapshot).toMatchObject({ state: "formatted", markdown: CARRIED });
            expect(outsideHint(y)).toMatchObject({ stored: false });
            await leftAlone(on, y);
            expect(draftsOf(on)).toEqual([[1, TYPED]]);
            expect(on.api.sent("draft.commit")).toEqual([]);
        });

        it("does not put its draft over one the user stored after this window read the field", async () => {
            const on = bench();
            const x = await loadedField(on);
            const y = otherWindow(on);
            // Y reads the field while X has no draft, and its answer is on its way when the user types in X.
            answerStale(on);
            on.api.fault("retrieveRecord", LATE, 1, "field.read");
            on.api.answer("draft.save", draftSaved(false)).answer("draft.save", rejected("DRAFT_OUTDATED", { sequence: 1 }));

            void y.controller.load(input(outside()));
            await on.clock.settle();
            expect(await changeAndWait(on, x, TYPED)).toEqual(["draft.save"]);
            await on.clock.advance(1000);

            // Y sent its draft under the number it knew, was refused, and left it at that.
            expect(draftsOf(on)).toEqual([
                [1, TYPED],
                [1, CARRIED],
            ]);
            expect(outsideHint(y)).toMatchObject({ stored: false });
            await leftAlone(on, y);
            expect(draftsOf(on)).toHaveLength(2);
            expect(on.api.sent("draft.commit")).toEqual([]);
        });

        it("does not send again when the user's draft from the other window came between its draft and its commit", async () => {
            const on = bench();
            const x = await loadedField(on);
            const y = otherWindow(on);
            answerStale(on);
            // Y's draft is stored; while its answer is on the way, the user types in X.
            on.api.fault("createRecord", LATE, 1, "draft.save");
            on.api
                .answer("draft.save", draftSaved(true))
                .answer("draft.save", rejected("DRAFT_OUTDATED", { sequence: 1 }))
                .answer("draft.save", draftSaved(false))
                .answer("draft.commit", rejected("DRAFT_OUTDATED", { sequence: 2 }));

            void y.controller.load(input(outside()));
            await on.clock.settle();
            expect(draftsOf(on)).toEqual([[1, CARRIED]]);
            // X is told of the newer draft and sends its own once more: it is the user's change.
            expect(await changeAndWait(on, x, TYPED)).toEqual(["draft.save", "draft.save"]);
            await on.clock.advance(1000);

            // Y's commit names the draft that is gone. A draft of Y's after that would replace what the user typed.
            expect(on.api.sent("draft.commit").map((row) => row[COLUMN.sequence])).toEqual([1]);
            expect(draftsOf(on)).toEqual([
                [1, CARRIED],
                [1, TYPED],
                [2, TYPED],
            ]);
            expect(outsideHint(y)).toMatchObject({ stored: false });
            await leftAlone(on, y);
            expect(draftsOf(on)).toHaveLength(3);
            expect(on.api.sent("draft.commit")).toHaveLength(1);
        });

        it("stores it once when both windows read before either stored", async () => {
            const on = bench();
            on.api.answer("field.read", FIELD_STALE).answer("field.read", FIELD_STALE);
            on.api.answer("draft.save", draftSaved(true)).answer("draft.save", rejected("DRAFT_OUTDATED", { sequence: 1 }));
            on.api.fault("createRecord", LATE, 1, "draft.save");
            const x = makeField(on);
            const y = otherWindow(on);

            void x.controller.load(input(outside()));
            await on.clock.settle();
            void y.controller.load(input(outside()));
            await on.clock.advance(1000);

            expect(draftsOf(on)).toEqual([
                [1, CARRIED],
                [1, CARRIED],
            ]);
            expect(on.api.sent("draft.commit").map((row) => row[COLUMN.sequence])).toEqual([1]);
            expect(outsideHint(x)).toMatchObject({ stored: true });
            expect(outsideHint(y)).toMatchObject({ stored: false });
            await leftAlone(on, y);
            expect(draftsOf(on)).toHaveLength(2);
            expect(on.api.sent("draft.commit")).toHaveLength(1);
        });
    });

    describe("once for each loading of the form", () => {
        it("does not store a second time when the field is read again in the same form", async () => {
            const on = bench();
            answerStale(on);
            failFor(on, "draft.save");
            const field = await loadedField(on, outside());
            const mark = on.api.calls.length;
            answerStale(on);

            await field.controller.opened(input(outside()));

            expect(kindsSince(on, mark)).toEqual(["field.read"]);
            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: CARRIED, revision: 2 });
            expect(outsideHint(field)).toMatchObject({ stored: false });
            await on.clock.advance(HOUR);
            expect(kindsSince(on, mark)).toEqual(["field.read"]);
        });

        it("stores when the field is read again and nothing was stored in this form yet", async () => {
            const on = bench();
            const field = await loadedField(on);
            const mark = on.api.calls.length;
            answerStale(on);

            await field.controller.opened(input(outside()));

            expect(kindsSince(on, mark)).toEqual(["field.read", "draft.save", "draft.commit"]);
            expect(outsideHint(field)).toMatchObject({ stored: true });
        });

        it("stores again when the form was loaded anew", async () => {
            const on = bench();
            answerStale(on);
            failFor(on, "draft.save");
            const field = await loadedField(on, outside());
            const mark = on.api.calls.length;
            answerStale(on);

            await field.controller.load(input(outside()));

            expect(kindsSince(on, mark)).toEqual(STORING);
            expect(outsideHint(field)).toMatchObject({ stored: true });
        });
    });

    it("still has what it was storing made the version when the form shows another field meanwhile, without a word", async () => {
        const on = bench();
        answerStale(on);
        on.api.fault("createRecord", LATE, 1, "draft.save");
        const field = makeField(on);

        void field.controller.load(input(outside()));
        await on.clock.settle();
        await field.controller.load(input({ sourceField: "name" }));
        // The field that is shown now waits for nothing of the old one.
        expect(on.api.sentKinds).toEqual([...LOADING, "draft.save", ...LOADING]);
        const shown = field.controller.snapshot;
        expect(shown).toMatchObject({ state: "formatted", markdown: STORED_MARKDOWN, hints: [] });
        const told = field.snapshots.length;
        await on.clock.advance(1000);

        // One draft and one commit are the one attempt of a loading; the second half of it still goes out.
        expect(on.api.sentKinds).toEqual([...LOADING, "draft.save", ...LOADING, "draft.commit"]);
        expect(last(on.api.sent("draft.commit"))).toMatchObject({ [COLUMN.sourceField]: "description", [COLUMN.sequence]: 1 });
        expect(field.controller.snapshot).toBe(shown);
        expect(field.snapshots).toHaveLength(told);
    });
});
