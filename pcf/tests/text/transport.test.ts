import { COLUMN, LIMITS, REQUEST_STATUS, TEXT_TABLE } from "../../src/services/text/contract";
import { pluginError } from "../../src/services/text/fake/fakeTextWebApi";
import { fieldReadColumns, settingsReadColumns } from "../../src/services/text/requests";
import { RequestTransport, evaluateRow, pluginCodeOf, retrieveOptions } from "../../src/services/text/transport";
import type { RequestOutcome } from "../../src/services/text/transport";
import { choiceValue } from "./support/contractFiles";
import {
    ANSWER_LOST,
    CLEANUP_FINISHED,
    FIELD_CURRENT,
    NOT_SENT,
    RECORD,
    SETTINGS_ENABLED,
    STORED_MARKDOWN,
    UNANSWERED,
    bench,
    exception,
    expectRowsToFollowContract,
} from "./support/harness";
import type { Bench } from "./support/harness";

const TIME_LIMIT = LIMITS.callTimeoutSeconds * 1000;
const COLUMN_OF_FIELD = { recordTable: "account", sourceField: "description" };
const SETTINGS = settingsReadColumns(COLUMN_OF_FIELD);
const FIELD = fieldReadColumns({ ...COLUMN_OF_FIELD, recordId: RECORD });

describe("one request to the tool table (contract, section 6.1)", () => {
    let on: Bench;
    let transport: RequestTransport;

    beforeEach(() => {
        on = bench();
        transport = new RequestTransport({ api: on.api, scheduler: on.clock, newId: on.newId });
    });

    afterEach(async () => {
        transport.dispose();
        await on.clock.settle();
        expectRowsToFollowContract(on.api);
    });

    /** Sends a request and lets the clock run until it has ended. */
    async function sendAndWait(kind: "settings.read" | "field.read" | "cleanup.run", columns = SETTINGS) {
        let outcome: RequestOutcome | null = null;
        void transport.send(kind, columns).then((result) => {
            outcome = result;
            return result;
        });
        await on.clock.advance(TIME_LIMIT * 5);
        return outcome as RequestOutcome | null;
    }

    function counts(): Record<string, number> {
        return {
            creates: on.api.callsOf("createRecord").length,
            retrieves: on.api.callsOf("retrieveRecord").length,
            deletes: on.api.callsOf("deleteRecord").length,
        };
    }

    describe("when nothing goes wrong", () => {
        it("creates the row, reads it with the columns of the answer, and deletes it", async () => {
            on.api.answer("field.read", FIELD_CURRENT);

            const outcome = await transport.send("field.read", FIELD);
            await on.clock.settle();

            expect(outcome).toMatchObject({ kind: "done", outputColumns: { [COLUMN.markdown]: STORED_MARKDOWN } });
            expect(on.api.calls.map((call) => call.call)).toEqual(["createRecord", "retrieveRecord", "deleteRecord"]);
            expect(new Set(on.api.calls.map((call) => call.id)).size).toBe(1);
            expect(on.api.callsOf("retrieveRecord")[0]?.options).toBe(
                "?$select=ayonto_requeststatus,ayonto_errorcode,ayonto_result,ayonto_markdown"
            );
            expect(retrieveOptions("settings.read")).toBe("?$select=ayonto_requeststatus,ayonto_errorcode,ayonto_result");
            expect(on.api.rowIds).toEqual([]);
        });

        it("does not wait for the delete", async () => {
            on.api.answer("settings.read", SETTINGS_ENABLED).fault("deleteRecord", UNANSWERED);

            const outcome = await transport.send("settings.read", SETTINGS);

            expect(outcome.kind).toBe("done");
            expect(counts()).toEqual({ creates: 1, retrieves: 1, deletes: 1 });
        });

        it("keeps a failing delete to itself", async () => {
            on.api.answer("settings.read", SETTINGS_ENABLED).fault("deleteRecord", NOT_SENT);

            const outcome = await transport.send("settings.read", SETTINGS);
            await on.clock.settle();

            expect(outcome.kind).toBe("done");
        });

        it("knows the request by its id only while it is under way", async () => {
            on.api.answer("settings.read", SETTINGS_ENABLED).fault("createRecord", { takesEffect: true, answer: "late", delayMilliseconds: 10 });

            const sending = transport.send("settings.read", SETTINGS);
            expect(transport.openRequestIds).toEqual(["00000000-0000-4000-9000-000000000001"]);
            await on.clock.advance(10);
            await sending;

            expect(transport.openRequestIds).toEqual([]);
        });
    });

    describe("step 1: create", () => {
        it("ends as rejected after a code of the plug-in, without a second create and without a read", async () => {
            on.api.answer("settings.read", exception("PROTOCOL_FIELDS"));

            const outcome = await transport.send("settings.read", SETTINGS);
            await on.clock.settle();

            expect(outcome).toEqual({ kind: "rejected", code: "PROTOCOL_FIELDS", result: {}, from: "create" });
            // There is no row, so there is nothing to delete either.
            expect(counts()).toEqual({ creates: 1, retrieves: 0, deletes: 0 });
        });

        it.each(["INTERNAL", "CONCURRENT_UPDATE"])("creates once more after %s, under the same id", async (code) => {
            on.api.answer("settings.read", exception(code)).answer("settings.read", SETTINGS_ENABLED);

            const outcome = await transport.send("settings.read", SETTINGS);

            expect(outcome.kind).toBe("done");
            expect(on.api.callsOf("createRecord").map((call) => call.id)).toEqual([
                "00000000-0000-4000-9000-000000000001",
                "00000000-0000-4000-9000-000000000001",
            ]);
            expect(on.api.callsOf("retrieveRecord")).toHaveLength(1);
        });

        it("has no third create: twice INTERNAL is a request without a result", async () => {
            on.api.answerAlways("settings.read", exception("INTERNAL"));

            const outcome = await transport.send("settings.read", SETTINGS);
            await on.clock.settle();

            expect(outcome).toEqual({ kind: "failed", cause: "transport" });
            expect(counts()).toEqual({ creates: LIMITS.createAttempts, retrieves: 1, deletes: 0 });
        });

        it("looks for the row after an error without a code, and creates once more when it is not there", async () => {
            on.api.answer("settings.read", SETTINGS_ENABLED).fault("createRecord", NOT_SENT);

            const outcome = await transport.send("settings.read", SETTINGS);

            expect(outcome.kind).toBe("done");
            expect(on.api.calls.map((call) => call.call)).toEqual([
                "createRecord",
                "retrieveRecord",
                "createRecord",
                "retrieveRecord",
                "deleteRecord",
            ]);
        });

        it("never creates again when the look finds the row: the answer to the create was lost", async () => {
            on.api.answer("settings.read", SETTINGS_ENABLED).fault("createRecord", ANSWER_LOST);

            const outcome = await transport.send("settings.read", SETTINGS);
            await on.clock.settle();

            expect(outcome.kind).toBe("done");
            expect(counts()).toEqual({ creates: 1, retrieves: 1, deletes: 1 });
            expect(on.api.rowIds).toEqual([]);
        });

        it("finds the row of the first create after the second one failed at its key", async () => {
            on.api.answer("settings.read", SETTINGS_ENABLED).fault("createRecord", ANSWER_LOST).fault("retrieveRecord", NOT_SENT);

            const outcome = await transport.send("settings.read", SETTINGS);
            await on.clock.settle();

            expect(outcome.kind).toBe("done");
            expect(counts()).toEqual({ creates: 2, retrieves: 2, deletes: 1 });
        });

        it("reads once more even when the second create failed with a code, and takes the row it finds", async () => {
            on.api
                .putOpenRequests(49)
                .answer("settings.read", SETTINGS_ENABLED)
                .fault("createRecord", ANSWER_LOST)
                .fault("retrieveRecord", NOT_SENT);

            const outcome = await transport.send("settings.read", SETTINGS);

            // The second create met the limit of open requests; the row of the first one answers.
            expect(outcome.kind).toBe("done");
            expect(counts()).toMatchObject({ creates: 2, retrieves: 2 });
        });

        it("ends as rejected with the code of the second create when no row is found", async () => {
            on.api.answer("settings.read", exception("LIMIT_REQUESTS")).fault("createRecord", NOT_SENT);

            const outcome = await transport.send("settings.read", SETTINGS);
            await on.clock.settle();

            expect(outcome).toEqual({ kind: "rejected", code: "LIMIT_REQUESTS", result: {}, from: "create" });
            expect(counts()).toMatchObject({ creates: 2, retrieves: 2 });
        });

        it("ends without a result when both creates and both looks fail", async () => {
            on.api.fault("createRecord", NOT_SENT, 2).fault("retrieveRecord", NOT_SENT, 2);

            const outcome = await transport.send("settings.read", SETTINGS);
            await on.clock.settle();

            expect(outcome).toEqual({ kind: "failed", cause: "transport" });
            // Nobody knows whether a row was written, so the delete is sent.
            expect(counts()).toEqual({ creates: 2, retrieves: 2, deletes: 1 });
        });
    });

    describe("step 2: read", () => {
        it("reads exactly once more after a read that failed", async () => {
            on.api.answer("settings.read", SETTINGS_ENABLED).fault("retrieveRecord", NOT_SENT);

            const outcome = await transport.send("settings.read", SETTINGS);

            expect(outcome.kind).toBe("done");
            expect(counts()).toMatchObject({ creates: 1, retrieves: 2 });
        });

        it("gives up after the second read, never creates again, and deletes the row", async () => {
            on.api.answer("settings.read", SETTINGS_ENABLED).fault("retrieveRecord", NOT_SENT, 3);

            const outcome = await transport.send("settings.read", SETTINGS);
            await on.clock.settle();

            expect(outcome).toEqual({ kind: "failed", cause: "transport" });
            expect(counts()).toEqual({ creates: 1, retrieves: LIMITS.retrieveAttempts, deletes: 1 });
        });
    });

    describe("step 2: the result step fails with a code of the plug-in", () => {
        /** Answers the create, and then each read with what the test names, in order. */
        function answerReads(...reads: Parameters<typeof on.api.answer>[1][]): void {
            let asked = 0;
            on.api.answer("settings.read", (request) => {
                asked += 1;
                const source = asked === 1 ? SETTINGS_ENABLED : (reads[asked - 2] ?? SETTINGS_ENABLED);
                return typeof source === "function" ? source(request) : source;
            });
        }

        it("reads exactly once more, and takes what that read says", async () => {
            answerReads(exception("INTERNAL"));

            const outcome = await transport.send("settings.read", SETTINGS);

            expect(outcome.kind).toBe("done");
            expect(counts()).toMatchObject({ creates: 1, retrieves: 2 });
        });

        it("has no result when it fails twice, whatever code it names, and never creates again", async () => {
            answerReads(exception("HOST_NOT_READABLE"), exception("HOST_NOT_READABLE"));

            const outcome = await transport.send("settings.read", SETTINGS);
            await on.clock.settle();

            expect(outcome).toEqual({ kind: "failed", cause: "transport" });
            expect(counts()).toEqual({ creates: 1, retrieves: LIMITS.retrieveAttempts, deletes: 1 });
        });
    });

    describe("the time limit of a call", () => {
        it("waits 30 seconds for the create and not a moment less", async () => {
            on.api.answerAlways("settings.read", SETTINGS_ENABLED).fault("createRecord", UNANSWERED);

            let outcome: RequestOutcome | null = null;
            void transport.send("settings.read", SETTINGS).then((result) => {
                outcome = result;
                return result;
            });
            await on.clock.advance(TIME_LIMIT - 1);
            expect(on.api.calls).toHaveLength(1);
            expect(outcome).toBeNull();

            await on.clock.advance(1);

            // The look found nothing, the second create went through.
            expect(outcome).toMatchObject({ kind: "done" });
            expect(counts()).toMatchObject({ creates: 2, retrieves: 2 });
        });

        it("ends without a result when nothing is ever answered, after four calls", async () => {
            on.api.fault("createRecord", UNANSWERED, 2).fault("retrieveRecord", UNANSWERED, 2);

            const outcome = await sendAndWait("settings.read");

            expect(outcome).toEqual({ kind: "failed", cause: "transport" });
            expect(counts()).toEqual({ creates: 2, retrieves: 2, deletes: 1 });
            expect(on.clock.waiting).toBe(0);
        });

        it("discards the answer to a create that comes after the limit", async () => {
            on.api
                .answer("settings.read", SETTINGS_ENABLED)
                .fault("createRecord", { takesEffect: true, answer: "late", delayMilliseconds: TIME_LIMIT + 1000 });

            const outcome = await sendAndWait("settings.read");

            // The row was written all the same: the look finds it, and nothing is created twice.
            expect(outcome).toMatchObject({ kind: "done" });
            expect(counts()).toEqual({ creates: 1, retrieves: 1, deletes: 1 });
        });

        it("discards a late error as well, without an unhandled rejection", async () => {
            on.api
                .answer("settings.read", exception("PROTOCOL_FIELDS"))
                .answer("settings.read", SETTINGS_ENABLED)
                .fault("createRecord", { takesEffect: true, answer: "late", delayMilliseconds: TIME_LIMIT + 1000 });

            const outcome = await sendAndWait("settings.read");

            // The code came too late to count. The second create is the one that is evaluated.
            expect(outcome).toMatchObject({ kind: "done" });
            expect(counts()).toMatchObject({ creates: 2 });
        });

        it("reads once more after a read that took too long, and discards its late answer", async () => {
            on.api
                .answer("settings.read", SETTINGS_ENABLED)
                .fault("retrieveRecord", { takesEffect: true, answer: "late", delayMilliseconds: TIME_LIMIT + 1000 });

            const outcome = await sendAndWait("settings.read");

            expect(outcome).toMatchObject({ kind: "done" });
            expect(counts()).toEqual({ creates: 1, retrieves: 2, deletes: 1 });
        });
    });

    describe("cleanup.run is never sent twice", () => {
        it("neither reads nor creates again after an error without a code, but deletes what may exist", async () => {
            on.api.fault("createRecord", ANSWER_LOST).answer("cleanup.run", CLEANUP_FINISHED);

            const outcome = await transport.send("cleanup.run", {});
            await on.clock.settle();

            expect(outcome).toEqual({ kind: "failed", cause: "transport" });
            expect(counts()).toEqual({ creates: 1, retrieves: 0, deletes: 1 });
        });

        it.each(["INTERNAL", "CONCURRENT_UPDATE"])("does not create again after %s", async (code) => {
            on.api.answer("cleanup.run", exception(code));

            const outcome = await transport.send("cleanup.run", {});
            await on.clock.settle();

            expect(outcome).toEqual({ kind: "failed", cause: "transport" });
            expect(counts()).toEqual({ creates: 1, retrieves: 0, deletes: 0 });
        });

        it("ends as rejected after any other code", async () => {
            on.api.answer("cleanup.run", exception("KEY_INDEX_INACTIVE"));

            const outcome = await transport.send("cleanup.run", {});

            expect(outcome).toMatchObject({ kind: "rejected", code: "KEY_INDEX_INACTIVE", from: "create" });
            expect(counts()).toMatchObject({ creates: 1, retrieves: 0 });
        });

        it("gives up after 30 seconds without an answer", async () => {
            on.api.fault("createRecord", UNANSWERED);

            const outcome = await sendAndWait("cleanup.run", {});

            expect(outcome).toEqual({ kind: "failed", cause: "transport" });
            expect(counts()).toEqual({ creates: 1, retrieves: 0, deletes: 1 });
        });
    });

    describe("disposing of the transport", () => {
        it("ends a request under way as cancelled and leaves no timer behind", async () => {
            on.api.fault("createRecord", UNANSWERED);
            const sending = transport.send("settings.read", SETTINGS);
            await on.clock.settle();

            transport.dispose();

            await expect(sending).resolves.toEqual({ kind: "cancelled" });
            expect(on.clock.waiting).toBe(0);
            // The create is still on its way: nobody knows of a row, nothing is deleted.
            expect(counts()).toEqual({ creates: 1, retrieves: 0, deletes: 0 });
        });

        it("discards an answer that arrives afterwards", async () => {
            on.api
                .answer("settings.read", SETTINGS_ENABLED)
                .fault("retrieveRecord", { takesEffect: true, answer: "late", delayMilliseconds: 500 });
            const sending = transport.send("settings.read", SETTINGS);
            await on.clock.settle();

            transport.dispose();
            const outcome = await sending;
            await on.clock.advance(1000);

            expect(outcome).toEqual({ kind: "cancelled" });
            // The row was created for sure, so its delete still goes out.
            expect(counts()).toEqual({ creates: 1, retrieves: 1, deletes: 1 });
        });

        it("deletes the row when the create answers afterwards after all", async () => {
            on.api.answer("settings.read", SETTINGS_ENABLED).fault("createRecord", {
                takesEffect: true,
                answer: "late",
                delayMilliseconds: 500,
            });
            const sending = transport.send("settings.read", SETTINGS);
            await on.clock.settle();

            transport.dispose();
            // Nobody waits for it.
            await expect(sending).resolves.toEqual({ kind: "cancelled" });
            expect(counts()).toEqual({ creates: 1, retrieves: 0, deletes: 0 });
            await on.clock.advance(60_000);

            expect(counts()).toEqual({ creates: 1, retrieves: 0, deletes: 1 });
            expect(on.clock.waiting).toBe(0);
        });

        it("deletes the row once more when the second create answers afterwards: the first delete can have come before it", async () => {
            on.api
                .answer("settings.read", SETTINGS_ENABLED)
                .fault("createRecord", NOT_SENT)
                .fault("createRecord", { takesEffect: true, answer: "late", delayMilliseconds: 500 });
            const sending = transport.send("settings.read", SETTINGS);
            await on.clock.settle();
            expect(counts()).toEqual({ creates: 2, retrieves: 1, deletes: 0 });

            transport.dispose();
            await sending;
            // The first create failed on its way: there can be a row.
            expect(counts()).toMatchObject({ deletes: 1 });
            await on.clock.advance(60_000);

            expect(counts()).toEqual({ creates: 2, retrieves: 1, deletes: 2 });
        });

        it("deletes the row for each of two creates that answer afterwards: the second one can write it anew", async () => {
            const answers: (() => void)[] = [];
            let deletes = 0;
            const slow = new RequestTransport({
                scheduler: on.clock,
                newId: on.newId,
                api: {
                    createRecord: () =>
                        new Promise((resolve) => {
                            answers.push(() => {
                                resolve({ id: "" });
                            });
                        }),
                    retrieveRecord: () => Promise.reject(new Error("not reached")),
                    deleteRecord: () => {
                        deletes += 1;
                        return Promise.resolve({ id: "" });
                    },
                },
            });
            const sending = slow.send("settings.read", SETTINGS);
            await on.clock.advance(TIME_LIMIT);
            expect(answers).toHaveLength(2);

            slow.dispose();
            await expect(sending).resolves.toEqual({ kind: "cancelled" });
            // The first create had no answer: there can be a row.
            expect(deletes).toBe(1);
            for (const [index, answer] of answers.entries()) {
                answer();
                await on.clock.settle();
                expect(deletes).toBe(index + 2);
            }
        });

        it("deletes nothing when the create fails afterwards", async () => {
            on.api.fault("createRecord", { takesEffect: false, answer: "late", delayMilliseconds: 500 });
            const sending = transport.send("settings.read", SETTINGS);
            await on.clock.settle();

            transport.dispose();
            await sending;
            await on.clock.advance(60_000);

            expect(counts()).toEqual({ creates: 1, retrieves: 0, deletes: 0 });
        });

        it("sends nothing afterwards", async () => {
            transport.dispose();

            await expect(transport.send("settings.read", SETTINGS)).resolves.toEqual({ kind: "cancelled" });
            expect(on.api.calls).toEqual([]);
        });
    });

    it("ends without a result, not with an error, when the platform has no id to give", async () => {
        const broken = new RequestTransport({
            api: on.api,
            scheduler: on.clock,
            newId: () => {
                throw new Error("no generator");
            },
        });

        await expect(broken.send("settings.read", SETTINGS)).resolves.toEqual({ kind: "failed", cause: "transport" });
        expect(on.api.calls).toEqual([]);
        expect(broken.openRequestIds).toEqual([]);
        expect(on.clock.waiting).toBe(0);
    });

    it("ends without a result, not with an error, when the Web API throws instead of answering", async () => {
        const broken = new RequestTransport({
            api: {
                createRecord: () => {
                    throw new Error("not a promise");
                },
                retrieveRecord: () => {
                    throw new Error("not a promise");
                },
                deleteRecord: () => {
                    throw new Error("not a promise");
                },
            },
            scheduler: on.clock,
            newId: on.newId,
        });

        await expect(broken.send("settings.read", SETTINGS)).resolves.toEqual({ kind: "failed", cause: "transport" });
    });
});

describe("step 3: what a row that was read means", () => {
    const done = REQUEST_STATUS.done;
    const settingsResult = JSON.stringify(SETTINGS_ENABLED.result);

    it("is 'plug-in not active' without a status", () => {
        expect(evaluateRow("settings.read", { [COLUMN.recordTable]: "account" })).toEqual({ kind: "pluginInactive" });
        expect(evaluateRow("settings.read", { [COLUMN.requestStatus]: null })).toEqual({ kind: "pluginInactive" });
    });

    it("is rejected with the code of the row, and with the result only where one is stored", () => {
        const row = { [COLUMN.requestStatus]: REQUEST_STATUS.rejected, [COLUMN.errorCode]: "DRAFT_OUTDATED" };

        expect(evaluateRow("draft.save", { ...row, [COLUMN.result]: '{"sequence":7}' })).toEqual({
            kind: "rejected",
            code: "DRAFT_OUTDATED",
            result: { sequence: 7 },
            from: "row",
        });
        expect(evaluateRow("draft.save", { ...row, [COLUMN.result]: null })).toMatchObject({ result: {} });
    });

    it.each([undefined, null, "", "lower_case", 7])("is not available when a rejected row names the code %p", (code) => {
        const row = { [COLUMN.requestStatus]: REQUEST_STATUS.rejected, [COLUMN.errorCode]: code };

        expect(evaluateRow("draft.save", row)).toEqual({ kind: "failed", cause: "status" });
    });

    it.each([choiceValue("ayonto_requeststatus", "pending"), 0, "done"])("is not available with the status %p", (status) => {
        expect(evaluateRow("settings.read", { [COLUMN.requestStatus]: status, [COLUMN.result]: settingsResult })).toEqual({
            kind: "failed",
            cause: "status",
        });
    });

    it.each([undefined, null, "", "not json", "[]", '"text"', "null", "7"])(
        "is not available when a done row carries the result %p",
        (result) => {
            expect(evaluateRow("settings.read", { [COLUMN.requestStatus]: done, [COLUMN.result]: result })).toEqual({
                kind: "failed",
                cause: "incomplete",
            });
        }
    );

    it.each(Object.keys(SETTINGS_ENABLED.result ?? {}))(
        "is not available, and never 'not enabled', when settings.read lacks the field %s",
        (field) => {
            const result: Record<string, unknown> = { ...SETTINGS_ENABLED.result };
            delete result[field];

            expect(
                evaluateRow("settings.read", { [COLUMN.requestStatus]: done, [COLUMN.result]: JSON.stringify(result) })
            ).toEqual({ kind: "failed", cause: "incomplete" });
        }
    );

    it("takes a field that is null as given", () => {
        const result = { ...SETTINGS_ENABLED.result, templates: null };

        expect(
            evaluateRow("settings.read", { [COLUMN.requestStatus]: done, [COLUMN.result]: JSON.stringify(result) })
        ).toMatchObject({ kind: "done" });
    });

    it("needs every field of the case of field.read the result names", () => {
        const current = { ...FIELD_CURRENT.result };
        const row = (result: Record<string, unknown>) => ({
            [COLUMN.requestStatus]: done,
            [COLUMN.result]: JSON.stringify(result),
            [COLUMN.markdown]: STORED_MARKDOWN,
        });

        expect(evaluateRow("field.read", row(current))).toMatchObject({ kind: "done" });
        for (const field of Object.keys(current).filter((name) => name !== "state" && name !== "withheld")) {
            const lacking: Record<string, unknown> = { ...current };
            delete lacking[field];
            expect({ field, outcome: evaluateRow("field.read", row(lacking)) }).toEqual({
                field,
                outcome: { kind: "failed", cause: "incomplete" },
            });
        }
        // Without the field that tells the cases apart the result fits none.
        expect(evaluateRow("field.read", row({ ...current, withheld: undefined }))).toEqual({
            kind: "failed",
            cause: "incomplete",
        });
        expect(evaluateRow("field.read", row({ state: "oversize" }))).toMatchObject({ kind: "done" });
    });

    it("treats a state of field.read it does not know like 'none'", () => {
        const row = (result: Record<string, unknown>) => ({ [COLUMN.requestStatus]: done, [COLUMN.result]: JSON.stringify(result) });

        expect(evaluateRow("field.read", row({ state: "archived", version: 2, storedHash: "x", draftSequence: 0 }))).toMatchObject({
            kind: "done",
        });
        expect(evaluateRow("field.read", row({ state: "archived" }))).toEqual({ kind: "failed", cause: "incomplete" });
    });

    it("hands over the output columns of the case as text, an empty one as empty text", () => {
        const row = { [COLUMN.requestStatus]: done, [COLUMN.result]: JSON.stringify(FIELD_CURRENT.result) };

        expect(evaluateRow("field.read", { ...row, [COLUMN.markdown]: null })).toMatchObject({
            outputColumns: { [COLUMN.markdown]: "" },
        });
        expect(evaluateRow("field.read", row)).toMatchObject({ outputColumns: { [COLUMN.markdown]: "" } });
    });

    it.each([undefined, null, "row", 7, []])("is no result when the read answers with %p", (row) => {
        expect(evaluateRow("settings.read", row)).toEqual({ kind: "failed", cause: "transport" });
    });
});

describe("the code of the plug-in in an error", () => {
    it("is found in the message, with text of the platform before and behind", () => {
        expect(pluginCodeOf(pluginError("LIMIT_REQUESTS"))).toBe("LIMIT_REQUESTS");
        expect(pluginCodeOf(new Error("x AYONTO_TEXT|HOST_NOT_READABLE|no access y"))).toBe("HOST_NOT_READABLE");
        expect(pluginCodeOf("AYONTO_TEXT|INTERNAL|")).toBe("INTERNAL");
    });

    // Which of them the host fills is not known before the control runs in one.
    it.each([
        ["raw", { message: "An error occurred.", raw: '{"message":"AYONTO_TEXT|LIMIT_REQUESTS|too many"}' }],
        ["innerror.message", { message: "An error occurred.", innerror: { message: "x AYONTO_TEXT|LIMIT_REQUESTS|too many" } }],
        ["error.message", { error: { code: "0x80040265", message: "AYONTO_TEXT|LIMIT_REQUESTS|too many" } }],
        ["raw, beside a message that is no text", { message: { value: "x" }, raw: "AYONTO_TEXT|LIMIT_REQUESTS|too many" }],
    ])("is found in %s as well", (_where, error) => {
        expect(pluginCodeOf(error)).toBe("LIMIT_REQUESTS");
    });

    it("is the one of the message where there is more than one", () => {
        expect(pluginCodeOf({ message: "AYONTO_TEXT|INTERNAL|a", raw: "AYONTO_TEXT|LIMIT_REQUESTS|b" })).toBe("INTERNAL");
    });

    it("is looked for without an error, also in an object that throws when it is read", () => {
        const broken = {
            get message(): string {
                throw new Error("not to be read");
            },
            raw: "AYONTO_TEXT|INTERNAL|",
        };

        expect(pluginCodeOf(broken)).toBe("INTERNAL");
    });

    it.each([
        undefined,
        null,
        7,
        {},
        { message: 7 },
        { message: "Failed to fetch" },
        { message: "AYONTO_TEXT|lower|x" },
        { message: "AYONTO_TEXT|NO_SECOND_BAR" },
        { raw: 7, innerror: { message: 7 }, error: { message: null } },
        { message: ["AYONTO_TEXT|LIMIT_REQUESTS|a list that reads like the text"] },
        { innerror: "AYONTO_TEXT|INTERNAL|not where a text is looked for", error: null },
        { details: "AYONTO_TEXT|INTERNAL|not where a text is looked for" },
        { code: "INTERNAL", message: "a code of the platform is not one of the plug-in" },
    ])("is not there in %p", (error) => {
        expect(pluginCodeOf(error)).toBeNull();
    });
});

describe("the table every call names", () => {
    it("is the tool table", async () => {
        const on = bench();
        const seen: string[] = [];
        const transport = new RequestTransport({
            api: {
                createRecord: (table, data) => {
                    seen.push(table);
                    return on.api.createRecord(table, data);
                },
                retrieveRecord: (table, id, options) => {
                    seen.push(table);
                    return on.api.retrieveRecord(table, id, options);
                },
                deleteRecord: (table, id) => {
                    seen.push(table);
                    return on.api.deleteRecord(table, id);
                },
            },
            scheduler: on.clock,
            newId: on.newId,
        });
        on.api.answer("settings.read", SETTINGS_ENABLED);

        await transport.send("settings.read", SETTINGS);

        expect(seen).toEqual([TEXT_TABLE, TEXT_TABLE, TEXT_TABLE]);
    });
});
