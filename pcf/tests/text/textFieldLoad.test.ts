import { applyOutsideChange } from "../../src/domain/outsideChanges";
import type { OutsideChangeResult } from "../../src/domain/outsideChanges";
import { readMarkdown } from "../../src/domain/plainText";
import { COLUMN, LIMITS } from "../../src/services/text/contract";
import type { FakeAnswer } from "../../src/services/text/fake/fakeTextWebApi";
import type { PageMemory } from "../../src/services/text/pageMemory";
import { TextFieldController } from "../../src/textfield/textFieldController";
import type { TextCore } from "../../src/textfield/textFieldController";
import type { TextFieldSnapshot } from "../../src/textfield/types";
import { withResult } from "./support/contractFiles";
import {
    FIELD_CURRENT,
    FIELD_NONE,
    FIELD_OVERSIZE,
    FIELD_STALE,
    FIELD_WITHHELD,
    RECORD,
    SETTINGS_NOT_ENABLED,
    STORED_MARKDOWN,
    STORED_TEXT,
    UNANSWERED,
    afterDraftDelay,
    answerAsUsual,
    input,
    loadedField,
    makeField,
    rejected,
    useBench,
} from "./support/harness";
import { changeAndWait, kindsSince } from "./support/stage";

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

function withMarkdown(answer: FakeAnswer, markdown: string): FakeAnswer {
    return { ...answer, outputColumns: { [COLUMN.markdown]: markdown } };
}

const TOO_LONG_TEXT = "x".repeat(LIMITS.markdownMaxLength + 1);

describe("loading a field", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it("asks for the settings first, then reads the field, and shows the valid version", async () => {
        const on = bench();
        const field = makeField(on);

        const loading = field.controller.load(input());
        expect(field.controller.snapshot).toEqual({
            state: "loading",
            features: null,
            markdown: null,
            plainText: STORED_TEXT,
            rewriteColumn: false,
            directory: [],
            revision: 0,
            commitPending: false,
            hints: [],
            notTold: [],
        });
        await loading;

        expect(on.api.sentKinds).toEqual(["settings.read", "field.read"]);
        expect(field.controller.snapshot).toEqual({
            state: "formatted",
            features: { formatting: true, mentions: false, images: false },
            markdown: STORED_MARKDOWN,
            plainText: STORED_TEXT,
            rewriteColumn: false,
            directory: [],
            revision: 1,
            commitPending: false,
            hints: [],
            notTold: [],
        });
        expect(field.snapshots.map((snapshot) => snapshot.state)).toEqual(["loading", "formatted"]);
        expect(on.api.rowIds).toEqual([]);
    });

    it("sends the names in lower case and the id without braces", async () => {
        const on = bench();

        await loadedField(on, { recordTable: " Account ", sourceField: "Description", recordId: `{${RECORD.toUpperCase()}}` });

        expect(on.api.sent("settings.read")[0]).toMatchObject({
            [COLUMN.recordTable]: "account",
            [COLUMN.sourceField]: "description",
        });
        expect(on.api.sent("field.read")[0]).toMatchObject({
            [COLUMN.recordTable]: "account",
            [COLUMN.sourceField]: "description",
            [COLUMN.recordId]: RECORD,
        });
    });

    it("lets no content leave the browser before the settings are answered", async () => {
        const on = bench();
        on.api.fault("createRecord", { takesEffect: true, answer: "late", delayMilliseconds: 5000 });
        const field = makeField(on);

        void field.controller.load(input());
        field.controller.change({ markdown: "*geheim*" });
        field.controller.leave();
        await on.clock.advance(4999);

        expect(on.api.calls.map((call) => call.kind)).toEqual(["settings.read"]);
        expect(JSON.stringify(on.api.calls)).not.toContain("geheim");
        expect(JSON.stringify(on.api.calls)).not.toContain(STORED_TEXT);
        await on.clock.advance(1);
    });

    it("sends the two readings and nothing else when the valid version belongs to the text", async () => {
        const on = bench();

        const field = await loadedField(on);
        field.controller.leave();
        await on.clock.advance(3_600_000);

        expect(field.controller.snapshot.state).toBe("formatted");
        expect(on.api.sentKinds).toEqual(["settings.read", "field.read"]);
    });

    it("stores nothing unasked when the text of a stale version was replaced, whatever the reason", async () => {
        // What is stored without a change of the user, and when, is the subject of textFieldOutsideStore.test.ts.
        const on = bench();
        on.api.answer("field.read", FIELD_STALE);

        const field = await loadedField(on, { columnText: "Hallo Erde" }, { core: coreAnswering({ outcome: "replaced", reason: "limit" }) });
        field.controller.leave();
        await on.clock.advance(3_600_000);

        expect(field.controller.snapshot.state).toBe("formatted");
        expect(on.api.sentKinds).toEqual(["settings.read", "field.read"]);
    });

    describe("the states", () => {
        it("is 'not enabled' when the column does not use the tool, and reads nothing", async () => {
            const on = bench();
            on.api.answer("settings.read", SETTINGS_NOT_ENABLED);

            const field = await loadedField(on);

            expect(field.controller.snapshot).toMatchObject({ state: "notEnabled", markdown: null, plainText: STORED_TEXT, hints: [] });
            expect(await changeAndWait(on, field, "*x*")).toEqual([]);
            field.controller.change({ plainText: "x" });
            await field.controller.saved({ recordId: RECORD, columnText: "x" });
            expect(on.api.sentKinds).toEqual(["settings.read"]);
        });

        it.each(["HOST_NOT_WRITABLE", "VERSION_CONFLICT", "DRAFT_OUTDATED"])(
            "does not stay in 'loading' when the reading is refused with %s, a code that is about drafts",
            async (code) => {
                const on = bench();
                on.api.answer("field.read", rejected(code));

                const field = await loadedField(on);

                expect(field.controller.snapshot).toMatchObject({ state: "plainText", markdown: null, plainText: STORED_TEXT });
                expect(field.controller.snapshot.hints).toContainEqual({ kind: "unavailable", scope: "field", code: null });
                expect(on.api.sentKinds).toEqual(["settings.read", "field.read"]);
            }
        );

        it("brings a version that does not belong to the plain text in line with it, and says so", async () => {
            const on = bench();
            on.api.answer("field.read", FIELD_STALE);

            const field = await loadedField(on, { columnText: "Hallo Erde" });

            expect(field.controller.snapshot).toMatchObject({
                state: "formatted",
                markdown: "**Hallo** Erde",
                plainText: "Hallo Erde",
                hints: [{ kind: "outsideChange", outcome: "carried", reason: null, unformatted: [], joined: [] }],
            });
        });

        it("writes the plain text down as the first Markdown when there is no version, without a hint", async () => {
            const on = bench();
            on.api.answer("field.read", FIELD_NONE);

            const field = await loadedField(on, { columnText: "# Titel *x*" });

            expect(field.controller.snapshot).toMatchObject({
                state: "formatted",
                markdown: "\\# Titel \\*x\\*",
                plainText: "# Titel *x*",
                revision: 1,
                hints: [],
            });
        });

        it("treats a state of the field it does not know like 'none'", async () => {
            const on = bench();
            on.api.answer("field.read", withResult(FIELD_NONE, { state: "archived" }));

            const field = await loadedField(on);

            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: STORED_TEXT });
        });

        it("is 'too long' when the plain text is longer than the limit, and reads nothing again", async () => {
            const on = bench();
            on.api.answer("field.read", FIELD_OVERSIZE);

            const field = await loadedField(on, { columnText: TOO_LONG_TEXT });
            await on.clock.advance(60_000);

            expect(field.controller.snapshot).toMatchObject({ state: "tooLong", markdown: null, plainText: TOO_LONG_TEXT, hints: [] });
            expect(on.api.sentKinds).toEqual(["settings.read", "field.read"]);
        });

        it("is 'read only' when the version is withheld from somebody who may not write", async () => {
            const on = bench();
            on.api.answer("field.read", FIELD_WITHHELD);

            const field = await loadedField(on, { columnText: "Hallo Erde" });

            expect(field.controller.snapshot).toMatchObject({ state: "readOnly", markdown: null, plainText: "Hallo Erde" });
            expect(await changeAndWait(on, field, "*x*")).toEqual([]);
        });

        it("is 'read only' with the version when the form says the field is not to be written", async () => {
            const on = bench();

            const field = await loadedField(on, { readOnly: true });
            field.controller.change({ markdown: "*x*" });
            field.controller.change({ plainText: "x" });
            expect(field.controller.snapshot).toMatchObject({ markdown: STORED_MARKDOWN, plainText: STORED_TEXT });
            field.controller.leave();
            await field.controller.saved({ recordId: RECORD, columnText: STORED_TEXT });
            await on.clock.advance(1000);

            expect(field.controller.snapshot).toMatchObject({
                state: "readOnly",
                markdown: STORED_MARKDOWN,
                plainText: STORED_TEXT,
                rewriteColumn: false,
            });
            expect(on.api.sentKinds).toEqual(["settings.read", "field.read"]);
        });

        it("reads no field for a record that is not saved, and writes its text down as Markdown", async () => {
            const on = bench();

            const field = await loadedField(on, { recordId: null });
            const empty = await loadedField(on, { recordId: "", columnText: null, sourceField: "name" });

            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: STORED_TEXT, hints: [] });
            expect(empty.controller.snapshot).toMatchObject({ state: "formatted", markdown: "", plainText: "", hints: [] });
            expect(on.api.sentKinds).toEqual(["settings.read", "settings.read"]);
        });

        it("is 'not available' and sends nothing when the form names no column", async () => {
            const on = bench();

            const field = await loadedField(on, { sourceField: " " });

            expect(field.controller.snapshot).toMatchObject({
                state: "unavailable",
                hints: [{ kind: "unavailable", scope: "field", code: null }],
            });
            expect(on.api.calls).toEqual([]);
        });

        it("derives the plain text from the Markdown when the version was written with other rules", async () => {
            const on = bench();
            on.api.answer("field.read", withResult(FIELD_CURRENT, { rulesVersion: 2 }));

            const field = await loadedField(on, { columnText: "Hallo  Welt" });

            // Not the other way round: the Markdown is not brought in line with the column.
            expect(field.controller.snapshot).toMatchObject({
                state: "formatted",
                markdown: STORED_MARKDOWN,
                plainText: STORED_TEXT,
                rewriteColumn: true,
                hints: [],
            });
        });
    });

    describe("the hints of the reconciliation", () => {
        const outcomes = ["carried", "partly", "replaced"] as const;
        const reasons = [null, "rewritten", "limit", "unreadable", "too-long"] as const;
        const cases = outcomes.flatMap((outcome) => reasons.map((reason) => [outcome, reason] as const));

        it.each(cases)("hands on the outcome %s with the reason %s and both lists of ranges", async (outcome, reason) => {
            const on = bench();
            const unformatted = [{ from: 0, to: 5 }];
            const joined = [{ from: 6, to: 10 }];

            const field = await loadedField(on, {}, { core: coreAnswering({ outcome, reason, unformatted, joined }) });

            expect(field.controller.snapshot.state).toBe("formatted");
            expect(field.controller.snapshot.hints).toEqual([
                { kind: "outsideChange", outcome, reason, unformatted, joined, stored: false },
            ]);
        });

        it("says nothing when nothing changed", async () => {
            const field = await loadedField(bench());

            expect(field.controller.snapshot.hints).toEqual([]);
        });

        it.each(["limit", "unreadable"] as const)(
            "shows plain text with the hint when the Markdown could not be read back (%s)",
            async (reason) => {
                const on = bench();

                const field = await loadedField(on, {}, { core: coreAnswering({ outcome: "replaced", reason, projection: null }) });

                expect(field.controller.snapshot).toMatchObject({ state: "plainText", markdown: null, plainText: STORED_TEXT });
                expect(field.controller.snapshot.hints).toEqual([
                    { kind: "outsideChange", outcome: "replaced", reason, unformatted: [], joined: [], stored: false },
                ]);
                expect(await changeAndWait(on, field, "*x*")).toEqual([]);
                // The next loading tries again.
                const reload = on.api.calls.length;
                await field.controller.load(input());
                expect(kindsSince(on, reload)).toEqual(["settings.read", "field.read"]);
            }
        );

        it("is 'too long' when the text is too long to be read back at all", async () => {
            const on = bench();
            on.api.answer("field.read", FIELD_NONE);

            const field = await loadedField(on, { columnText: TOO_LONG_TEXT });

            expect(field.controller.snapshot).toMatchObject({ state: "tooLong", markdown: null, plainText: TOO_LONG_TEXT });
        });

        it("takes Markdown that lost its formatting to stay within the limit as valid, with the hint", async () => {
            const on = bench();
            const text = "x".repeat(LIMITS.markdownMaxLength - 2);
            on.api.answer("field.read", withMarkdown(FIELD_STALE, `**${text}**`));

            const field = await loadedField(on, { columnText: text });

            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: text });
            expect(field.controller.snapshot.hints).toMatchObject([{ kind: "outsideChange", outcome: "replaced", reason: "too-long" }]);
        });

        it("tells the editor to write the column when its text is not in the canonical form", async () => {
            const on = bench();
            const broken = "Hallo \ud83d Welt";
            on.api.answerAlways("field.read", FIELD_NONE);

            const field = await loadedField(on, { columnText: broken });
            const readOnly = await loadedField(on, { columnText: broken, readOnly: true, sourceField: "name" });
            const lineEnds = await loadedField(on, { columnText: "Hallo\r\nWelt", sourceField: "telephone1" });

            expect(field.controller.snapshot).toMatchObject({ state: "formatted", rewriteColumn: true });
            expect(field.controller.snapshot.plainText).not.toBe(broken);
            expect(readOnly.controller.snapshot).toMatchObject({ state: "readOnly", rewriteColumn: false });
            // Line ends alone are no reason to write.
            expect(lineEnds.controller.snapshot).toMatchObject({ state: "formatted", plainText: "Hallo\nWelt", rewriteColumn: false });
        });
    });

    describe("reading the field again within the same loading of the form", () => {
        it("asks for the field only, and the editor is told to take the Markdown anew", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.answer("field.read", withMarkdown(withResult(FIELD_CURRENT, { version: 6 }), "*Hallo* Welt"));
            const mark = on.api.calls.length;

            await field.controller.opened(input());

            expect(kindsSince(on, mark)).toEqual(["field.read"]);
            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: "*Hallo* Welt", revision: 2 });
        });

        it("asks for the settings again when it is another column", async () => {
            const on = bench();
            const field = await loadedField(on);
            const mark = on.api.calls.length;

            await field.controller.opened(input({ sourceField: "name" }));

            expect(kindsSince(on, mark)).toEqual(["settings.read", "field.read"]);
        });
    });

    describe("when something goes wrong that should not", () => {
        it("shows plain text and stays usable when the plain text core throws", async () => {
            const on = bench();
            const field = makeField(on, {
                core: {
                    ...REAL_CORE,
                    applyOutsideChange: () => {
                        throw new Error("a programming error in the core");
                    },
                },
            });

            await expect(field.controller.load(input())).resolves.toBeUndefined();

            expect(field.controller.snapshot).toMatchObject({
                state: "plainText",
                markdown: null,
                plainText: STORED_TEXT,
                hints: [{ kind: "error" }],
            });
            expect(() => {
                field.controller.change({ markdown: "*x*" });
                field.controller.change({ plainText: "x" });
                field.controller.leave();
            }).not.toThrow();
            await expect(field.controller.saved({ recordId: RECORD, columnText: "x" })).resolves.toBeUndefined();
            await afterDraftDelay(on);
            expect(on.api.sentKinds).toEqual(["settings.read", "field.read"]);
        });

        it("shows plain text when the core throws while a draft is read back", async () => {
            const on = bench();
            let broken = false;
            const field = await loadedField(
                on,
                {},
                {
                    core: {
                        ...REAL_CORE,
                        readMarkdown: (markdown) => {
                            if (broken) {
                                throw new Error("a programming error in the core");
                            }
                            return readMarkdown(markdown);
                        },
                    },
                }
            );
            broken = true;

            expect(await changeAndWait(on, field, "*x*")).toEqual([]);

            // The plain text is the last one that was read back; the core cannot be asked for a newer one.
            expect(field.controller.snapshot).toMatchObject({
                state: "plainText",
                markdown: null,
                plainText: STORED_TEXT,
                hints: [{ kind: "error" }],
            });
            await expect(field.controller.saved({ recordId: RECORD, columnText: "x" })).resolves.toBeUndefined();
        });

        it("goes on when the editor's own listener throws", async () => {
            const on = bench();
            const seen: TextFieldSnapshot[] = [];
            const field = makeField(on, {
                onChange: (snapshot) => {
                    seen.push(snapshot);
                    throw new Error("the editor failed");
                },
            });

            await expect(field.controller.load(input())).resolves.toBeUndefined();

            expect(seen.map((snapshot) => snapshot.state)).toEqual(["loading", "formatted"]);
            expect(await changeAndWait(on, field, "*x*")).toEqual(["draft.save"]);
        });

        it("works without a listener and without the id of the user", async () => {
            const on = bench();
            const controller = new TextFieldController({ api: on.api, scheduler: on.clock, page: on.page, newId: on.newId });
            on.controllers.push(controller);

            await controller.load(input());

            expect(controller.snapshot.state).toBe("formatted");
        });
    });

    describe("a loading that is overtaken", () => {
        it("discards the answer for the record the form showed before", async () => {
            const on = bench();
            on.api
                .answer("field.read", withMarkdown(FIELD_CURRENT, "**erster**"))
                .answer("field.read", withMarkdown(FIELD_CURRENT, "**zweiter**"))
                .fault("retrieveRecord", { takesEffect: true, answer: "late", delayMilliseconds: 1000 }, 1, "field.read");
            const field = makeField(on);

            void field.controller.load(input({ columnText: "erster" }));
            await on.clock.settle();
            const second = field.controller.load(input({ recordId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", columnText: "zweiter" }));
            await on.clock.advance(1000);
            await second;

            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: "**zweiter**" });
            expect(field.snapshots.map((snapshot) => snapshot.markdown)).not.toContain("**erster**");
            expect(on.api.sent("field.read").map((row) => row[COLUMN.recordId])).toEqual([RECORD, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"]);
        });
    });

    describe("a page that is turned off", () => {
        it("keeps what the user typed last as plain text, also what no draft has carried yet", async () => {
            const on = bench();
            const field = await loadedField(on);
            const other = await loadedField(on, { sourceField: "name" });
            field.controller.change({ markdown: "**Hallo** neue Welt" });

            on.page.turnOff({ pluginInactive: false, code: "KEY_INDEX_INACTIVE" });
            await on.clock.advance(1000);

            expect(field.controller.snapshot).toMatchObject({ state: "unavailable", markdown: null, plainText: "Hallo neue Welt" });
            expect(other.controller.snapshot).toMatchObject({ state: "unavailable", markdown: null, plainText: STORED_TEXT });
            expect(on.api.sent("draft.save")).toHaveLength(0);
        });

        it("is not turned on again by an answer that was still under way", async () => {
            const on = bench();
            on.api.fault("retrieveRecord", { takesEffect: true, answer: "late", delayMilliseconds: 1000 }, 1, "field.read");
            const field = makeField(on);
            const loading = field.controller.load(input());
            await on.clock.settle();

            on.page.turnOff({ pluginInactive: true, code: null });
            await on.clock.advance(2000);
            await loading;

            expect(field.controller.snapshot).toMatchObject({ state: "pluginInactive", markdown: null });
            expect(field.snapshots.map((snapshot) => snapshot.state)).toEqual(["loading", "pluginInactive"]);
        });
    });

    describe("ending the controller", () => {
        it("stops a request that is under way: its time limit is cleared and it is not sent again", async () => {
            const on = bench();
            on.api.faultAlways("field.read", UNANSWERED);
            const field = makeField(on);
            void field.controller.load(input());
            await on.clock.settle();
            expect(on.clock.waiting).toBe(1);

            field.controller.dispose();
            expect(on.clock.waiting).toBe(0);
            await on.clock.advance(300_000);

            expect(on.api.calls.filter((call) => call.kind === "field.read").map((call) => call.call)).toEqual(["createRecord"]);
        });

        it("takes itself out of the memory of the page, which outlives it", async () => {
            const on = bench();
            let listening = 0;
            const page: PageMemory = {
                get off() {
                    return on.page.off;
                },
                turnOff: (cause) => on.page.turnOff(cause),
                onOff: (listener) => {
                    listening += 1;
                    const stop = on.page.onOff(listener);
                    return () => {
                        listening -= 1;
                        stop();
                    };
                },
                queueOf: (key) => on.page.queueOf(key),
                get changes() {
                    return on.page.changes;
                },
                countChange: () => on.page.countChange(),
                noteSent: (key, change) => on.page.noteSent(key, change),
                isOvertaken: (key, change) => on.page.isOvertaken(key, change),
                pickedIn: (key) => on.page.pickedIn(key),
                notePicked: (key, person) => on.page.notePicked(key, person),
                forgetPicked: (key) => on.page.forgetPicked(key),
                get cleanupStartedAt() {
                    return on.page.cleanupStartedAt;
                },
                set cleanupStartedAt(value) {
                    on.page.cleanupStartedAt = value;
                },
            };
            const field = await loadedField(on, {}, { page });
            expect(listening).toBe(1);

            field.controller.dispose();

            expect(listening).toBe(0);
        });

        it("stops the timer of a draft that was waiting: it goes out at once, and only once", async () => {
            const on = bench();
            const field = await loadedField(on);
            field.controller.change({ markdown: "*x*" });
            expect(on.clock.waiting).toBe(1);

            field.controller.dispose();
            expect(on.clock.waiting).toBe(0);
            await on.clock.advance(1000);

            expect(on.api.sentKinds).toEqual(["settings.read", "field.read", "draft.save"]);
        });

        it("discards an answer that arrives afterwards, and tells the editor nothing more", async () => {
            const on = bench();
            on.api.fault("retrieveRecord", { takesEffect: true, answer: "late", delayMilliseconds: 1000 }, 1, "field.read");
            const field = makeField(on);
            const loading = field.controller.load(input());
            await on.clock.settle();
            const told = field.snapshots.length;

            field.controller.dispose();
            await on.clock.advance(2000);

            await expect(loading).resolves.toBeUndefined();
            await expect(field.controller.whenIdle()).resolves.toBeUndefined();
            expect(field.snapshots).toHaveLength(told);
            expect(field.controller.snapshot.state).toBe("loading");
            expect(on.clock.waiting).toBe(0);
        });

        it("ignores everything that is called afterwards", async () => {
            const on = bench();
            const field = await loadedField(on);
            const mark = on.api.calls.length;

            field.controller.dispose();
            field.controller.dispose();
            field.controller.change({ markdown: "*x*" });
            field.controller.leave();
            await field.controller.saved({ recordId: RECORD, columnText: "x" });
            await field.controller.load(input());
            await field.controller.opened(input());
            await on.clock.advance(1000);

            expect(on.api.calls).toHaveLength(mark);
            expect(field.controller.snapshot.state).toBe("formatted");
        });

        it("is not told that the page was turned off afterwards", async () => {
            const on = bench();
            const field = await loadedField(on);
            field.controller.dispose();

            on.page.turnOff({ pluginInactive: true, code: null });

            expect(field.controller.snapshot.state).toBe("formatted");
        });
    });
});
