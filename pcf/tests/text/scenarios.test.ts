import { LIMITS, RETRY_CODES, SENT_REQUEST_KINDS, TEXT_SCHEMA_VERSION, TEXT_TABLE } from "../../src/services/text/contract";
import type { RequestKind } from "../../src/services/text/contract";
import { reactionTo, reactionToCode } from "../../src/services/text/reactions";
import { RequestTransport } from "../../src/services/text/transport";
import type { RequestOutcome } from "../../src/services/text/transport";
import { answerOf, requestColumns, scenarioFile, scenarios, webApiScenarios } from "./support/contractFiles";
import type { Scenario } from "./support/contractFiles";
import { ANSWER_LOST, UNANSWERED, bench, useBench, watchUnhandledRejections } from "./support/harness";
import type { Bench } from "./support/harness";
import { LONGEST_REQUEST, expectReaction, kindsSince, stage } from "./support/stage";

/**
 * The runner for the scenarios the plug-in's tests and the control's tests
 * share. It takes every scenario of the file that names the fake of the Web
 * API and knows none of them by name: what it does with one follows from the
 * request kind, the transport and the outcome the scenario states.
 */

/**
 * Request kinds the control does not send although scenarios for the fake of
 * the Web API exist: the administration page is not part of this milestone.
 * The contract is about to move these scenarios to the organization service;
 * then this list is empty.
 */
const NOT_SENT_FOR_NOW: readonly string[] = ["settings.save"];

function isSent(kind: string): kind is RequestKind {
    return (SENT_REQUEST_KINDS as readonly string[]).includes(kind);
}

const mine = webApiScenarios.filter((scenario) => isSent(scenario.request.kind));
const notMine = webApiScenarios.filter((scenario) => !isSent(scenario.request.kind));
const table = mine.map((scenario) => [scenario.id, scenario] as const);

function isRetryCode(code: string | null): boolean {
    return code !== null && (RETRY_CODES as readonly string[]).includes(code);
}

/** Tells the fake how the one request of the scenario ends. */
function arrange(on: Bench, scenario: Scenario): void {
    const kind = scenario.request.kind;
    on.api.caller = scenario.caller.userId;
    switch (scenario.transport) {
        case undefined:
            on.api.answer(kind, answerOf(scenario));
            return;
        case "answerLost":
            on.api.answer(kind, answerOf(scenario)).fault("createRecord", ANSWER_LOST, 1, kind);
            return;
        case "unanswered":
            on.api.faultAlways(kind, UNANSWERED);
            return;
        case "pluginInactive":
            on.api.pluginActive = false;
            return;
        default:
            throw new Error(`the scenario ${scenario.id} names a transport the runner does not know`);
    }
}

/** What the transport must make of the request, in its own terms. */
function expectedOutcome(scenario: Scenario): RequestOutcome {
    const { outcome, code, result, outputColumns } = scenario.expect;
    switch (outcome) {
        case "done":
            return { kind: "done", result: result ?? {}, outputColumns };
        case "rejected":
            return { kind: "rejected", code: code ?? "", result: result ?? {}, from: "row" };
        case "exception":
            // After a code that is retried the second create fails the same way: no result.
            return isRetryCode(code)
                ? { kind: "failed", cause: "transport" }
                : { kind: "rejected", code: code ?? "", result: {}, from: "create" };
        case "failed":
            return scenario.transport === "pluginInactive" ? { kind: "pluginInactive" } : { kind: "failed", cause: "transport" };
    }
}

describe("the file of the shared scenarios", () => {
    it("belongs to this table and this version of the contract", () => {
        expect(scenarioFile.contract).toBe(TEXT_TABLE);
        expect(scenarioFile.schemaVersion).toBe(TEXT_SCHEMA_VERSION);
    });

    it("names every scenario once, and enough of them for the fake of the Web API", () => {
        const ids = scenarios.map((scenario) => scenario.id);

        expect(new Set(ids).size).toBe(ids.length);
        expect(mine.length).toBeGreaterThanOrEqual(60);
    });

    it("has a scenario for every request kind the control sends", () => {
        const kinds = new Set(mine.map((scenario) => scenario.request.kind));

        expect([...kinds].sort()).toEqual([...SENT_REQUEST_KINDS].sort());
    });

    it("states an outcome the runner knows, with a code exactly where the plug-in answered with one", () => {
        for (const scenario of webApiScenarios) {
            const { outcome, code, reaction } = scenario.expect;
            const withCode = outcome === "rejected" || outcome === "exception";

            expect({ id: scenario.id, known: ["done", "rejected", "exception", "failed"].includes(outcome) }).toEqual({
                id: scenario.id,
                known: true,
            });
            expect({ id: scenario.id, hasCode: code !== null }).toEqual({ id: scenario.id, hasCode: withCode });
            expect({ id: scenario.id, hasReaction: reaction !== null }).toEqual({ id: scenario.id, hasReaction: outcome !== "done" });
        }
    });
});

describe("every shared scenario, through the transport", () => {
    const ran = new Set<string>();

    it.each(table)("%s ends as the file says, and the reaction is the one it names", async (_id, scenario) => {
        const kind = scenario.request.kind as RequestKind;
        const on = bench(scenario.now);
        const rejections = watchUnhandledRejections();
        const transport = new RequestTransport({ api: on.api, scheduler: on.clock, newId: on.newId });
        if (scenario.expect.outcome === "exception" && isRetryCode(scenario.expect.code)) {
            on.api.answer(kind, answerOf(scenario));
        }
        arrange(on, scenario);

        let outcome: RequestOutcome | null = null;
        void transport.send(kind, requestColumns(scenario)).then((result) => {
            outcome = result;
            return result;
        });
        await on.clock.advance(LONGEST_REQUEST + 1000);
        const ended = outcome as RequestOutcome | null;
        rejections.stop();

        expect(ended).toEqual(expectedOutcome(scenario));
        expect(rejections.seen).toEqual([]);
        expect(on.api.unanswered).toEqual([]);
        // The row went out with the columns of the scenario, nothing added and nothing left out.
        expect(on.api.sent(kind)[0]).toMatchObject(requestColumns(scenario));
        if (ended === null) {
            throw new Error("the request did not end");
        }
        if (scenario.expect.outcome === "exception" && isRetryCode(scenario.expect.code)) {
            // The reaction to such a code is the retry itself, which the transport made.
            expect(reactionToCode(kind, scenario.expect.code ?? "")).toBe(scenario.expect.reaction);
            expect(on.api.callsOf("createRecord", kind)).toHaveLength(LIMITS.createAttempts);
        } else {
            expect(reactionTo(kind, ended)).toBe(scenario.expect.reaction);
        }
        if (scenario.expect.code !== null) {
            expect(reactionToCode(kind, scenario.expect.code)).toBe(scenario.expect.reaction);
        }
        // Whatever the outcome: no row of the request is left behind.
        expect(on.api.rowIds).toEqual([]);
        ran.add(scenario.id);
    });

    it("left out none", () => {
        expect([...ran].sort()).toEqual(mine.map((scenario) => scenario.id).sort());
    });
});

describe("every shared scenario, through the control", () => {
    const bench = useBench();
    const ran = new Set<string>();

    it.each(table)("%s is followed by what its reaction says", async (_id, scenario) => {
        const kind = scenario.request.kind as RequestKind;
        const { code, result, reaction, outcome } = scenario.expect;
        const wait = scenario.transport === "unanswered" ? LONGEST_REQUEST + 1000 : 0;
        const retried = outcome === "exception" && isRetryCode(code);

        const staged = await stage(bench(), kind, (on) => arrange(on, scenario), wait);

        if (retried) {
            // The one retry: the same request once more, and then the answer counts.
            const creates = staged.on.api.calls.slice(staged.mark).filter((call) => call.call === "createRecord" && call.kind === kind);
            expect(creates.length).toBeGreaterThanOrEqual(LIMITS.createAttempts);
            expect(creates[0]?.id).toBe(creates[1]?.id);
        } else {
            expect(kindsSince(staged.on, staged.mark)).toContain(kind);
            await expectReaction(staged, reaction, {
                code,
                pluginInactive: scenario.transport === "pluginInactive",
                reportedSequence: typeof result?.sequence === "number" ? result.sequence : null,
            });
        }
        ran.add(scenario.id);
    });

    it("left out none", () => {
        expect([...ran].sort()).toEqual(mine.map((scenario) => scenario.id).sort());
    });
});

describe("scenarios of request kinds the control does not send", () => {
    it("exist only for the kinds named here, which belong to the administration page", () => {
        const kinds = [...new Set(notMine.map((scenario) => scenario.request.kind))];

        expect(kinds).toEqual(NOT_SENT_FOR_NOW);
    });

    it("are the only scenarios for the fake of the Web API that do not run here", () => {
        expect(mine.length + notMine.length).toBe(webApiScenarios.length);
        expect(webApiScenarios.length).toBe(scenarios.filter((scenario) => scenario.runs.includes("webApi")).length);
    });
});
