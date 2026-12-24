import { COLUMN, LIMITS } from "../../src/services/text/contract";
import {
    RECORD,
    SETTINGS_CLEANUP_DUE,
    STORED_MARKDOWN,
    STORED_TEXT,
    UNANSWERED,
    answerAsUsual,
    exception,
    input,
    loadedField,
    makeField,
    rejected,
    useBench,
} from "./support/harness";
import { EDITED, EDITED_TEXT, LONGEST_REQUEST, changeAndWait, kindsSince } from "./support/stage";

const PAGE_OFF_HINT = { kind: "unavailable", scope: "page", code: null };

describe("what a field does when the tool does not do what was asked", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    describe("the plug-in is not active", () => {
        it("is seen at the first call: plain text, and no control of the page sends anything more", async () => {
            const on = bench();
            on.api.pluginActive = false;
            on.api.answerAlways("settings.read", SETTINGS_CLEANUP_DUE);

            const first = await loadedField(on);
            const calls = on.api.calls.length;
            const second = await loadedField(on, { sourceField: "name" });
            first.controller.change({ plainText: "x" });
            await first.controller.saved({ recordId: RECORD, columnText: "x" });
            await first.controller.load(input());
            await on.clock.advance(LIMITS.cleanupIntervalMinutes * 60_000);

            // One request went out, came back as it was sent, and was removed.
            expect(on.api.calls.slice(0, calls).map((call) => [call.call, call.kind])).toEqual([
                ["createRecord", "settings.read"],
                ["retrieveRecord", "settings.read"],
                ["deleteRecord", "settings.read"],
            ]);
            expect(on.api.calls).toHaveLength(calls);
            expect(on.page.off).toEqual({ pluginInactive: true, code: null });
            for (const field of [first, second]) {
                expect(field.controller.snapshot).toMatchObject({ state: "pluginInactive", markdown: null, hints: [PAGE_OFF_HINT] });
            }
            expect(first.controller.snapshot.plainText).toBe(STORED_TEXT);
        });

        it("is seen at a later call: every field of the page turns to plain text and keeps its text", async () => {
            const on = bench();
            const first = await loadedField(on);
            const second = await loadedField(on, { sourceField: "name" });
            on.api.pluginActive = false;

            expect(await changeAndWait(on, first, EDITED)).toEqual(["draft.save"]);
            const calls = on.api.calls.length;
            second.controller.change({ markdown: "*x*" });
            second.controller.leave();
            await first.controller.saved({ recordId: RECORD, columnText: EDITED_TEXT });
            await on.clock.advance(60_000);

            expect(on.api.calls).toHaveLength(calls);
            expect(first.controller.snapshot).toMatchObject({ state: "pluginInactive", markdown: null, plainText: EDITED_TEXT });
            expect(second.controller.snapshot).toMatchObject({ state: "pluginInactive", markdown: null, plainText: STORED_TEXT });
            expect(first.snapshots[first.snapshots.length - 1]?.hints).toEqual([PAGE_OFF_HINT]);
            expect(second.snapshots[second.snapshots.length - 1]?.hints).toEqual([PAGE_OFF_HINT]);
        });
    });

    describe("the page is turned off while another field has a request under way", () => {
        it("ends that request where it stands: no second create, no read, and no time limit left running", async () => {
            const on = bench();
            const first = await loadedField(on);
            on.api.fault("createRecord", UNANSWERED, 1, "draft.save");
            first.controller.change({ markdown: EDITED });
            await on.clock.advance(300);
            expect(on.api.callsOf("createRecord", "draft.save")).toHaveLength(1);
            expect(on.clock.waiting).toBe(1);

            // A second field of the form finds that the plug-in is not active.
            on.api.pluginActive = false;
            const second = await loadedField(on, { sourceField: "name" });
            expect(on.page.off).toEqual({ pluginInactive: true, code: null });
            expect(on.clock.waiting).toBe(0);
            const calls = on.api.calls.length;
            await on.clock.advance(LONGEST_REQUEST + 1000);

            expect(on.api.callsOf("createRecord", "draft.save")).toHaveLength(1);
            expect(on.api.calls).toHaveLength(calls);
            for (const field of [first, second]) {
                expect(field.controller.snapshot).toMatchObject({ state: "pluginInactive", markdown: null });
            }
            expect(first.controller.snapshot.plainText).toBe(EDITED_TEXT);
        });
    });

    describe("the platform has no id to give", () => {
        const noId = (): string => {
            throw new Error("no generator");
        };

        it("shows a new record as plain text with a hint, sends nothing, and lets no error out", async () => {
            const on = bench();
            const field = makeField(on, { newId: noId });

            await expect(field.controller.load(input({ recordId: null }))).resolves.toBeUndefined();

            expect(field.controller.snapshot).toMatchObject({
                state: "plainText",
                markdown: null,
                plainText: STORED_TEXT,
                rewriteColumn: false,
                hints: [{ kind: "error" }],
            });
            // The field stays the user's: the text follows, and what the form reports is taken without a word.
            field.controller.change({ plainText: "x" });
            field.controller.change({ markdown: "*x*" });
            field.controller.leave();
            await field.controller.saved({ recordId: RECORD, columnText: "x" });
            await on.clock.advance(1000);
            expect(field.controller.snapshot).toMatchObject({ state: "plainText", plainText: "x" });
            expect(on.api.calls).toEqual([]);
        });

        it("ends the loading of a saved record without formatting, and lets no error out", async () => {
            const on = bench();
            const field = makeField(on, { newId: noId });

            await expect(field.controller.load(input())).resolves.toBeUndefined();

            expect(field.controller.snapshot).toMatchObject({ markdown: null, plainText: STORED_TEXT });
            expect(field.controller.snapshot.state).not.toBe("loading");
            expect(on.api.calls).toEqual([]);
        });
    });

    describe("DRAFT_OUTDATED, once", () => {
        it("sends the draft once more with the number after the reported one, and says nothing", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.answer("draft.save", rejected("DRAFT_OUTDATED", { sequence: 7 }));

            expect(await changeAndWait(on, field, EDITED)).toEqual(["draft.save", "draft.save"]);

            const sent = on.api.sent("draft.save");
            expect(sent.map((row) => row[COLUMN.sequence])).toEqual([1, 8]);
            expect(sent[1]).toMatchObject({ [COLUMN.markdown]: EDITED, [COLUMN.version]: 5 });
            expect(sent[1]?.[COLUMN.id]).not.toBe(sent[0]?.[COLUMN.id]);
            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: EDITED, hints: [] });
        });

        it("does not go below its own count when the reported number is the smaller one", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, "*eins*");
            await changeAndWait(on, field, "*zwei*");
            on.api.answer("draft.save", rejected("DRAFT_OUTDATED", { sequence: 1 }));

            await changeAndWait(on, field, "*drei*");

            expect(on.api.sent("draft.save").map((row) => row[COLUMN.sequence])).toEqual([1, 2, 3, 4]);
        });

        it("stores the draft anew and commits it when it was the commit that was refused", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, EDITED);
            on.api.answer("draft.commit", rejected("DRAFT_OUTDATED", { sequence: 3 }));
            const mark = on.api.calls.length;

            await field.controller.saved({ recordId: RECORD, columnText: EDITED_TEXT });
            await on.clock.settle();

            expect(kindsSince(on, mark)).toEqual(["draft.commit", "draft.save", "draft.commit"]);
            expect(on.api.sent("draft.commit").map((row) => row[COLUMN.sequence])).toEqual([1, 4]);
            expect(field.controller.snapshot.hints).toEqual([]);
            // The next draft is based on the version the second commit made.
            await changeAndWait(on, field, "*danach*");
            expect(on.api.sent("draft.save").map((row) => [row[COLUMN.version], row[COLUMN.sequence]])).toEqual([
                [5, 1],
                [5, 4],
                [6, 5],
            ]);
        });
    });

    describe("VERSION_CONFLICT", () => {
        it("does not send the draft again and reads the field once", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.answer("draft.save", rejected("VERSION_CONFLICT"));

            expect(await changeAndWait(on, field, EDITED)).toEqual(["draft.save", "field.read"]);
            await on.clock.advance(60_000);

            expect(on.api.sent("draft.save")).toHaveLength(1);
            expect(on.api.sent("field.read")).toHaveLength(2);
            expect(field.controller.snapshot.state).toBe("formatted");
        });
    });

    describe("MARKDOWN_TOO_LONG", () => {
        it("turns the field to plain text until it is loaded again", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.answer("draft.save", rejected("MARKDOWN_TOO_LONG"));

            await changeAndWait(on, field, EDITED);

            expect(field.controller.snapshot).toMatchObject({
                state: "plainText",
                markdown: null,
                plainText: EDITED_TEXT,
                hints: [{ kind: "notStored", reaction: "plainText", code: "MARKDOWN_TOO_LONG" }],
            });
            expect(await changeAndWait(on, field, "*x*")).toEqual([]);
            field.controller.change({ plainText: "x" });
            await on.clock.advance(1000);
            expect(on.api.sent("draft.save")).toHaveLength(1);

            await field.controller.load(input());
            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: STORED_MARKDOWN, hints: [] });
        });
    });

    describe("without the right to write", () => {
        it.each(["HOST_NOT_WRITABLE", "HOST_CREATE_DENIED"])("sends no further draft after %s, and the field stays as it is", async (code) => {
            const on = bench();
            const field = await loadedField(on);
            on.api.answer("draft.save", rejected(code));

            await changeAndWait(on, field, EDITED);
            expect(await changeAndWait(on, field, "*zwei*")).toEqual([]);
            field.controller.leave();
            const mark = on.api.calls.length;
            await field.controller.saved({ recordId: RECORD, columnText: "zwei" });
            await on.clock.advance(3_600_000);

            expect(kindsSince(on, mark)).toEqual([]);
            expect(on.api.sent("draft.save")).toHaveLength(1);
            expect(field.controller.snapshot).toMatchObject({
                state: "formatted",
                markdown: "*zwei*",
                hints: [{ kind: "notStored", reaction: "noDraft", code }],
            });
        });

        it("does not promise the next change when a commit is refused after that", async () => {
            const on = bench();
            const field = await loadedField(on);
            // Stored before the right to write was gone.
            await changeAndWait(on, field, EDITED);
            on.api.answer("draft.save", rejected("HOST_NOT_WRITABLE")).answer("draft.commit", rejected("COMMIT_DENIED"));
            await changeAndWait(on, field, `${EDITED}!`);

            await field.controller.saved({ recordId: RECORD, columnText: EDITED_TEXT });
            expect(on.api.sent("draft.commit")).toHaveLength(1);

            // Until the form is loaded again nothing goes out, whatever the user changes.
            expect(field.controller.snapshot.hints).toEqual([
                { kind: "notStored", reaction: "noDraft", code: "HOST_NOT_WRITABLE" },
            ]);
        });

        it("says it again with the next change after the draft from before became the version", async () => {
            const on = bench();
            const field = await loadedField(on);
            await changeAndWait(on, field, EDITED);
            on.api.answer("draft.save", rejected("HOST_NOT_WRITABLE"));
            await changeAndWait(on, field, `${EDITED}!`);
            await changeAndWait(on, field, EDITED);

            await field.controller.saved({ recordId: RECORD, columnText: EDITED_TEXT });
            // What the user has is stored, so there is nothing to say.
            expect(field.controller.snapshot.hints).toEqual([]);

            expect(await changeAndWait(on, field, "*zwei*")).toEqual([]);
            expect(field.controller.snapshot.hints).toEqual([
                { kind: "notStored", reaction: "noDraft", code: "HOST_NOT_WRITABLE" },
            ]);
        });

        it("keeps it that way when the field is read again, and asks anew when the form is loaded", async () => {
            const on = bench();
            const field = await loadedField(on);
            on.api.answer("draft.save", rejected("HOST_NOT_WRITABLE"));
            await changeAndWait(on, field, EDITED);

            await field.controller.opened(input({ columnText: EDITED_TEXT }));
            // The change is still not stored, and still nothing will store it.
            expect(field.controller.snapshot).toMatchObject({
                markdown: EDITED,
                hints: [{ kind: "notStored", reaction: "noDraft", code: "HOST_NOT_WRITABLE" }],
            });
            expect(await changeAndWait(on, field, "*zwei*")).toEqual([]);
            // Now there is something that will not be stored.
            expect(field.controller.snapshot.hints).toEqual([
                { kind: "notStored", reaction: "noDraft", code: "HOST_NOT_WRITABLE" },
            ]);

            await field.controller.load(input());
            expect(await changeAndWait(on, field, "*drei*")).toEqual(["draft.save"]);
            expect(field.controller.snapshot.hints).toEqual([]);
        });
    });

    describe("the settings of a second field on the form are not to be had", () => {
        it.each([
            ["nobody answers", [], null],
            ["the plug-in fails twice", [exception("INTERNAL"), exception("INTERNAL")], null],
            ["they are refused", [exception("PROTOCOL_CALLER")], "PROTOCOL_CALLER"],
            ["the user may not read the column", [rejected("HOST_NOT_READABLE")], "HOST_NOT_READABLE"],
        ] as const)("when %s, that field is off until the form is loaded again, and the first one goes on", async (_how, answers, code) => {
            const on = bench();
            const first = await loadedField(on);
            await changeAndWait(on, first, EDITED);
            const shown = first.controller.snapshot;
            answers.forEach((answer) => on.api.answer("settings.read", answer));
            if (answers.length === 0) {
                on.api.faultAlways("settings.read", UNANSWERED);
            }
            const second = makeField(on);
            void second.controller.load(input({ sourceField: "name" }));
            await on.clock.settle();

            // The first field works while the other one still waits.
            expect(await changeAndWait(on, first, "*zwei*")).toEqual(["draft.save"]);
            await on.clock.advance(LONGEST_REQUEST + 1000);

            expect(on.page.off).toBeNull();
            expect(second.controller.snapshot).toMatchObject({
                state: "unavailable",
                markdown: null,
                plainText: STORED_TEXT,
                hints: [{ kind: "unavailable", scope: "field", code }],
            });
            expect(first.controller.snapshot).toMatchObject({ state: "formatted", markdown: "*zwei*", revision: shown.revision, hints: [] });
            expect(await changeAndWait(on, first, "*drei*")).toEqual(["draft.save"]);

            // Read again in the same form it asks nothing; loaded anew it asks again.
            on.api.stopFaulting("settings.read");
            const mark = on.api.calls.length;
            await second.controller.opened(input({ sourceField: "name" }));
            expect(await changeAndWait(on, second, "*x*")).toEqual([]);
            expect(kindsSince(on, mark)).toEqual([]);
            await second.controller.load(input({ sourceField: "name" }));
            expect(kindsSince(on, mark)).toEqual(["settings.read", "field.read"]);
            expect(second.controller.snapshot.state).toBe("formatted");
        });
    });

    describe("the column does not use the tool any more", () => {
        it("turns the field off until the form is loaded again, and leaves the other fields alone", async () => {
            const on = bench();
            const field = await loadedField(on);
            const other = await loadedField(on, { sourceField: "name" });
            on.api.answer("draft.save", rejected("COLUMN_NOT_ENABLED"));

            await changeAndWait(on, field, EDITED);
            const mark = on.api.calls.length;
            await field.controller.opened(input());
            field.controller.change({ plainText: "x" });
            await on.clock.advance(1000);

            expect(kindsSince(on, mark)).toEqual([]);
            expect(field.controller.snapshot).toMatchObject({
                state: "unavailable",
                markdown: null,
                hints: [{ kind: "unavailable", scope: "field", code: "COLUMN_NOT_ENABLED" }],
            });
            expect(on.page.off).toBeNull();
            expect(other.controller.snapshot.state).toBe("formatted");
            expect(await changeAndWait(on, other, "*x*")).toEqual(["draft.save"]);

            await field.controller.load(input());
            expect(field.controller.snapshot.state).toBe("formatted");
        });
    });
});
