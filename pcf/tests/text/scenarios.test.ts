import {
    AFTER_REREAD,
    COLUMN,
    LIMITS,
    NEVER_RETRIED,
    RETRY_CODES,
    SENT_REQUEST_KINDS,
    SENT_REQUEST_KINDS_M2,
    TEXT_SCHEMA_VERSION,
    TEXT_TABLE,
} from "../../src/services/text/contract";
import type { RequestKindM2, RereadKind, RereadRow } from "../../src/services/text/contract";
import { reactionAfterReread, reactionTo, reactionToCode, rereadRowFor } from "../../src/services/text/reactions";
import { readField, readOutcome } from "../../src/services/text/requests";
import { RequestTransport } from "../../src/services/text/transport";
import type { RequestOutcome } from "../../src/services/text/transport";
import {
    answerOf,
    contract,
    contractM2,
    faultCode,
    requestColumns,
    scenarioBefore,
    scenarioFile,
    scenarioFileM2,
    scenarios,
    scenariosM2,
    webApiScenarios,
    webApiScenariosM2,
} from "./support/contractFiles";
import type { Scenario, ScenarioSession } from "./support/contractFiles";
import {
    ANSWER_LOST,
    DANA,
    RECORD,
    UNANSWERED,
    bench,
    exception,
    input,
    makeField,
    rejected,
    useBench,
} from "./support/harness";
import type { Bench, FieldUnderTest } from "./support/harness";
import { DENIED, expectRow, stageReread, whatFollows } from "./support/reread";
import type { SessionFacts } from "./support/reread";
import { EDITED, EDITED_TEXT, LONGEST_REQUEST, expectReaction, kindsSince, stage } from "./support/stage";
import type { Staged } from "./support/stage";

/**
 * The runner for the scenarios the plug-in's tests and the control's tests
 * share. It takes every scenario of the files that names the fake of the Web
 * API and knows none of them by name: what it does with one follows from the
 * request kind and from what the scenario states — its transport, its fault,
 * the scenario it follows, the session it reads for, and its outcome.
 *
 * Both files count. The second milestone's says which scenarios of the first
 * end differently since then; those are what a plug-in of 2.0 still answers,
 * and the control has to get along with that one too.
 */

function isSent(kind: string): kind is RequestKindM2 {
    return (SENT_REQUEST_KINDS_M2 as readonly string[]).includes(kind);
}

const both = [...webApiScenarios, ...webApiScenariosM2];
const mine = both.filter((scenario) => isSent(scenario.request.kind));
const notMine = both.filter((scenario) => !isSent(scenario.request.kind));
/**
 * A scenario that follows another one is about what a page remembers. The
 * transport knows nothing of that, so such a scenario runs through the
 * control alone.
 */
const alone = mine.filter((scenario) => scenario.follows === undefined);

/** The two files may have the same id: one is what 2.0 answers, the other what 2.1 does. */
function nameOf(scenario: Scenario): string {
    return scenariosM2.includes(scenario) ? `${scenario.id} (M2)` : scenario.id;
}

function tableOf(list: readonly Scenario[]): (readonly [string, Scenario])[] {
    return list.map((scenario) => [nameOf(scenario), scenario] as const);
}

function isRetryCode(code: string | null): boolean {
    return code !== null && (RETRY_CODES as readonly string[]).includes(code);
}

/** True when the plug-in answers with a code after which the transport creates the request once more. */
function isRetried(scenario: Scenario): boolean {
    return (
        scenario.expect.outcome === "exception" &&
        isRetryCode(scenario.expect.code) &&
        !(NEVER_RETRIED as readonly string[]).includes(scenario.request.kind)
    );
}

/** How long the clock has to run for the request of a scenario to end. */
function waitOf(scenario: Scenario): number {
    return scenario.transport === "unanswered" ? LONGEST_REQUEST + 1000 : 0;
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
        case "retryFails":
            // The create ends with the code of the fault, and so does the one that is made once more.
            for (let attempt = 0; attempt < LIMITS.createAttempts; attempt += 1) {
                on.api.answer(kind, exception(faultCode(scenario)));
            }
            return;
        default:
            throw new Error(`the scenario ${scenario.id} names a transport the runner does not know`);
    }
}

/** What the transport must make of the request, in its own terms. */
function expectedOutcome(scenario: Scenario): RequestOutcome {
    const { outcome, code, result } = scenario.expect;
    switch (outcome) {
        case "done": {
            // A column that is empty arrives as null. The control reads it as the empty text.
            const outputColumns = Object.fromEntries(
                Object.entries(scenario.expect.outputColumns).map(([column, value]) => [column, value ?? ""])
            );
            return { kind: "done", result: result ?? {}, outputColumns };
        }
        case "rejected":
            return { kind: "rejected", code: code ?? "", result: result ?? {}, from: "row" };
        case "exception":
            // Such a code says that nothing happened. Whether the transport creates the request once
            // more or, for a kind that is never sent twice, leaves it at that: it has no result.
            return isRetryCode(code)
                ? { kind: "failed", cause: "transport" }
                : { kind: "rejected", code: code ?? "", result: {}, from: "create" };
        case "failed":
            return scenario.transport === "pluginInactive" ? { kind: "pluginInactive" } : { kind: "failed", cause: "transport" };
        case "notSent":
            throw new Error(`the scenario ${scenario.id} sends nothing: there is no outcome of a request`);
    }
}

function factsOf(session: ScenarioSession): SessionFacts {
    if (!(session.after in AFTER_REREAD)) {
        throw new Error(`no field is read again after a request of the kind ${session.after}`);
    }
    return { ...session, after: session.after as RereadKind };
}

/** How the first request ended, in the terms of the helpers. */
function endedUnanswered(session: ScenarioSession): boolean {
    return session.first === "failed";
}

function rowOf(scenario: Scenario, facts: SessionFacts): RereadRow | null {
    const named = scenario.expect.afterReread ?? null;
    if (named === null) {
        return null;
    }
    const row = AFTER_REREAD[facts.after].find((candidate) => candidate.name === named);
    if (row === undefined) {
        throw new Error(`the scenario ${scenario.id} names a row the control does not know: ${named}`);
    }
    return row;
}

describe("the file of the shared scenarios", () => {
    const format = contract.fakes.scenarioFormat;

    it("belongs to this table and this version of the contract", () => {
        expect(scenarioFile.contract).toBe(TEXT_TABLE);
        expect(scenarioFile.schemaVersion).toBe(TEXT_SCHEMA_VERSION);
    });

    it("names every scenario once, and enough of them for the fake of the Web API", () => {
        const ids = scenarios.map((scenario) => scenario.id);

        expect(new Set(ids).size).toBe(ids.length);
        expect(webApiScenarios.length).toBeGreaterThanOrEqual(100);
    });

    it("goes on in the file of the second milestone, which replaces some and adds the others", () => {
        const ids = scenariosM2.map((scenario) => scenario.id);
        const replaced = scenarioFileM2.replaces.map((entry) => entry.id);
        const before = scenarios.map((scenario) => scenario.id);

        expect(scenarioFileM2.contract).toBe(TEXT_TABLE);
        expect(scenarioFileM2.schemaVersion).toBe(TEXT_SCHEMA_VERSION);
        expect(new Set(ids).size).toBe(ids.length);
        expect(replaced.length).toBeGreaterThan(0);
        expect(ids.filter((id) => before.includes(id)).sort()).toEqual([...replaced].sort());
        expect(webApiScenariosM2.length).toBeGreaterThanOrEqual(50);
    });

    it("has a scenario for every request kind the control sends", () => {
        const kinds = new Set(mine.map((scenario) => scenario.request.kind));

        expect([...kinds].sort()).toEqual([...SENT_REQUEST_KINDS_M2].sort());
        // Those of the first milestone have theirs in its own file.
        expect([...new Set(webApiScenarios.map((scenario) => scenario.request.kind))].sort()).toEqual(
            [...SENT_REQUEST_KINDS].sort()
        );
    });

    it("knows no outcome and no transport the runner does not carry out", () => {
        // `expectedOutcome` and `arrange` have a branch for each of these, and fail for any other.
        expect(format.outcomes).toEqual(["done", "rejected", "exception", "failed", "notSent"]);
        expect(format.transports).toEqual(["answerLost", "unanswered", "pluginInactive", "retryFails"]);
        // The first request of a session: `endedUnanswered` knows these two.
        expect(format.sessionFirst).toEqual(["failed", "rejected"]);
    });

    it("states an outcome the format knows, with a code exactly where the plug-in answered with one", () => {
        for (const scenario of both) {
            const { outcome, code, reaction } = scenario.expect;
            const withCode = outcome === "rejected" || outcome === "exception";

            expect({ id: scenario.id, known: format.outcomes.includes(outcome) }).toEqual({ id: scenario.id, known: true });
            expect({ id: scenario.id, hasCode: code !== null }).toEqual({ id: scenario.id, hasCode: withCode });
            expect({ id: scenario.id, hasReaction: reaction !== null }).toEqual({ id: scenario.id, hasReaction: outcome !== "done" });
        }
    });

    it("sends nothing exactly where a scenario follows one that turned something off", () => {
        for (const scenario of mine.filter((candidate) => candidate.expect.outcome === "notSent")) {
            expect({ id: scenario.id, follows: scenario.follows !== undefined }).toEqual({ id: scenario.id, follows: true });
        }
        for (const scenario of mine.filter((candidate) => candidate.follows !== undefined)) {
            const before = scenarioBefore(scenario);

            expect({ id: scenario.id, before: mine.includes(before) && before.follows === undefined }).toEqual({
                id: scenario.id,
                before: true,
            });
        }
    });

    it("names the row of a reading exactly where a session reads its field again and gets an answer", () => {
        for (const scenario of mine) {
            const { afterReread, then, hint } = scenario.expect;
            const read = scenario.session !== undefined && scenario.expect.outcome === "done";

            // The row, what the control does then, and what it says: all three, or none of them.
            expect({ id: scenario.id, named: [afterReread, then, hint].map((each) => (each ?? null) !== null) }).toEqual({
                id: scenario.id,
                named: [read, read, read],
            });
            if (scenario.session !== undefined) {
                expect({ id: scenario.id, kind: scenario.request.kind }).toEqual({ id: scenario.id, kind: "field.read" });
            }
        }
    });

    it("has scenarios of each of these kinds, so that none of the branches of the runner stays unused", () => {
        expect(mine.filter((scenario) => scenario.session !== undefined).length).toBeGreaterThan(0);
        expect(mine.filter((scenario) => scenario.follows !== undefined).length).toBeGreaterThan(0);
        expect(mine.filter((scenario) => scenario.fault !== undefined).length).toBeGreaterThan(0);
        expect(mine.filter((scenario) => (scenario.session?.remembered ?? []).length > 0).length).toBeGreaterThan(0);
        for (const first of format.sessionFirst) {
            expect({ first, used: mine.some((scenario) => scenario.session?.first === first) }).toEqual({ first, used: true });
        }
        for (const transport of format.transports) {
            expect({ transport, used: mine.some((scenario) => scenario.transport === transport) }).toEqual({ transport, used: true });
        }
    });
});

describe("every shared scenario that is one request, through the transport", () => {
    const ran = new Set<string>();

    it.each(tableOf(alone))("%s ends as the file says, and the reaction is the one it names", async (_id, scenario) => {
        const kind = scenario.request.kind as RequestKindM2;
        const on = bench(scenario.now);
        const transport = new RequestTransport({ api: on.api, scheduler: on.clock, newId: on.newId });
        if (isRetried(scenario)) {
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

        expect(ended).toEqual(expectedOutcome(scenario));
        expect(on.api.unanswered).toEqual([]);
        // The row went out with the columns of the scenario, nothing added and nothing left out.
        expect(on.api.sent(kind)[0]).toMatchObject(requestColumns(scenario));
        if (ended === null) {
            throw new Error("the request did not end");
        }
        if (scenario.session !== undefined) {
            // The request is the reading after a commit or a bind that was not done.
            const facts = factsOf(scenario.session);
            const reading = readOutcome(ended, readField).value;

            expect(reactionAfterReread(ended)).toBe(scenario.expect.reaction);
            const row = reading === null ? null : rereadRowFor({ ...facts, remembered: scenario.session.remembered }, reading);
            expect(row?.name ?? null).toBe(scenario.expect.afterReread);
            if (row !== null) {
                const { then, hint } = scenario.expect;
                expect(whatFollows(row, endedUnanswered(scenario.session))).toEqual({ then, hint });
            }
        } else if (isRetried(scenario)) {
            // The reaction to such a code is the retry itself, which the transport made.
            expect(reactionToCode(kind, scenario.expect.code ?? "")).toBe(scenario.expect.reaction);
            expect(on.api.callsOf("createRecord", kind)).toHaveLength(LIMITS.createAttempts);
        } else {
            expect(reactionTo(kind, ended)).toBe(scenario.expect.reaction);
            if (scenario.expect.code !== null) {
                expect(reactionToCode(kind, scenario.expect.code)).toBe(scenario.expect.reaction);
            }
        }
        if (scenario.transport === "retryFails") {
            expect(on.api.callsOf("createRecord", kind)).toHaveLength(LIMITS.createAttempts);
        }
        if ((NEVER_RETRIED as readonly string[]).includes(kind)) {
            expect(on.api.callsOf("createRecord", kind)).toHaveLength(1);
        }
        // Whatever the outcome: no row of the request is left behind.
        expect(on.api.rowIds).toEqual([]);
        ran.add(nameOf(scenario));
    });

    it("left out none", () => {
        expect([...ran].sort()).toEqual(alone.map(nameOf).sort());
    });
});

/** A control that has just sent the one request of a scenario, on a page with a second field. */
async function stageScenario(on: Bench, scenario: Scenario): Promise<Staged> {
    return stage(on, scenario.request.kind as RequestKindM2, (page) => arrange(page, scenario), waitOf(scenario));
}

/** What a scenario that stands alone says, by what the control shows and sends after its request. */
async function expectOutcome(staged: Staged, scenario: Scenario): Promise<void> {
    const kind = scenario.request.kind as RequestKindM2;
    const { code, result, reaction } = scenario.expect;

    if (isRetried(scenario)) {
        // The one retry: the same request once more, and then the answer counts.
        const creates = staged.on.api.calls.slice(staged.mark).filter((call) => call.call === "createRecord" && call.kind === kind);
        expect(creates.length).toBeGreaterThanOrEqual(LIMITS.createAttempts);
        expect(creates[0]?.id).toBe(creates[1]?.id);
        return;
    }
    expect(kindsSince(staged.on, staged.mark)).toContain(kind);
    if (scenario.transport === "retryFails") {
        const creates = staged.on.api.calls.slice(staged.mark).filter((call) => call.call === "createRecord" && call.kind === kind);
        expect(creates.slice(0, LIMITS.createAttempts).map((call) => call.id)).toEqual([creates[0]?.id, creates[0]?.id]);
    }
    await expectReaction(staged, reaction, {
        code,
        pluginInactive: scenario.transport === "pluginInactive",
        reportedSequence: typeof result?.sequence === "number" ? result.sequence : null,
    });
}

/**
 * Lets the form do everything that would make a control send the request of
 * a scenario, on the page as the scenario before left it, and says which
 * requests went out. The field of the scenario before goes on in the same
 * form; another field is a control of its own that is loaded.
 */
async function attempt(staged: Staged, scenario: Scenario): Promise<{ readonly field: FieldUnderTest; readonly mark: number }> {
    const { on } = staged;
    const sourceField = scenario.request.columns[COLUMN.sourceField];
    const same = typeof sourceField !== "string" || sourceField === input().sourceField;
    const mark = on.api.calls.length;
    const field = same ? staged.field : makeField(on);

    if (same) {
        await field.controller.opened(input());
    } else {
        void field.controller.load(input({ sourceField }));
        await on.clock.settle();
    }
    field.controller.change({ markdown: `${EDITED} @${DANA.name}` });
    field.controller.mentioned({ directory: [DANA], picked: DANA });
    field.controller.leave();
    await field.controller.saved({ recordId: RECORD, columnText: EDITED_TEXT });
    await on.clock.advance(LIMITS.cleanupIntervalMinutes * 60_000);
    return { field, mark };
}

/** A scenario that follows another one: what the page remembers decides whether its request is sent at all. */
async function expectFollowing(staged: Staged, scenario: Scenario): Promise<void> {
    const { on } = staged;
    const kind = scenario.request.kind;
    const sourceField = scenario.request.columns[COLUMN.sourceField];
    if (scenario.expect.outcome !== "notSent") {
        arrange(on, scenario);
    }
    const { field, mark } = await attempt(staged, scenario);
    const creates = on.api.calls.slice(mark).filter((call) => call.call === "createRecord");

    if (scenario.expect.outcome !== "notSent") {
        // Sent as ever: what was turned off does not reach this request.
        expect(on.page.off).toBeNull();
        expect(creates.find((call) => call.kind === kind)?.row).toMatchObject(requestColumns(scenario));
        expect(field.controller.snapshot.state).not.toBe("unavailable");
        expect(field.controller.snapshot.hints.filter((hint) => hint.kind === "unavailable")).toEqual([]);
        return;
    }
    expect(creates.filter((call) => call.kind === kind)).toEqual([]);
    switch (scenario.expect.reaction) {
        case "pageOff":
            // Nothing at all, by no field.
            expect(on.page.off).not.toBeNull();
            expect(creates).toEqual([]);
            expect(["unavailable", "pluginInactive"]).toContain(field.controller.snapshot.state);
            expect(field.controller.snapshot.hints).toContainEqual(expect.objectContaining({ kind: "unavailable", scope: "page" }));
            return;
        case "fieldOff":
            // Nothing for this field; the page is not off.
            expect(on.page.off).toBeNull();
            expect(creates.filter((call) => call.row?.[COLUMN.sourceField] === sourceField)).toEqual([]);
            expect(field.controller.snapshot.state).toBe("unavailable");
            expect(field.controller.snapshot.hints).toContainEqual(expect.objectContaining({ kind: "unavailable", scope: "field" }));
            return;
        default:
            throw new Error(`the scenario ${scenario.id} sends nothing for a reason the runner does not know`);
    }
}

/**
 * A scenario with a session: the control is brought to where the session
 * stands, its commit or bind ends as the session says, and the reading that
 * follows finds what the scenario says.
 */
async function expectReread(on: Bench, scenario: Scenario, session: ScenarioSession): Promise<void> {
    const facts = factsOf(session);
    const row = rowOf(scenario, facts);
    const unanswered = endedUnanswered(session);
    // The file says that the request was refused, not with which code: any that has the field read again will do.
    const code = unanswered ? null : DENIED[facts.after];
    const staged = await stageReread(on, facts, {
        first: code === null ? "unanswered" : rejected(code),
        arrange: (page) => arrange(page, scenario),
        wait: waitOf(scenario),
    });
    const { field, mark } = staged;
    const readings = on.api.calls.slice(mark).filter((call) => call.call === "createRecord" && call.kind === "field.read");

    expect(readings[0]?.row).toMatchObject(requestColumns(scenario));
    if (row !== null) {
        await expectRow(staged, row, { reading: answerOf(scenario), unanswered, firstCode: code });
        return;
    }
    // The reading itself was not done. Nothing is read or sent again by itself.
    const { reaction } = scenario.expect;
    expect(kindsSince(on, mark)).toEqual([staged.kind, "field.read"]);
    switch (reaction) {
        case "keepAndHint":
            expect(on.page.off).toBeNull();
            expect(field.controller.snapshot).toMatchObject({ state: "formatted", markdown: facts.markdown });
            expect(field.controller.snapshot.hints).toContainEqual({ kind: "notStored", reaction, code: scenario.expect.code });
            return;
        case "fieldOff":
            expect(on.page.off).toBeNull();
            expect(field.controller.snapshot).toMatchObject({ state: "unavailable", markdown: null });
            expect(field.controller.snapshot.hints).toContainEqual({ kind: "unavailable", scope: "field", code: scenario.expect.code });
            return;
        case "pageOff":
            expect(on.page.off).not.toBeNull();
            expect(field.controller.snapshot.markdown).toBeNull();
            return;
        default:
            throw new Error(`the scenario ${scenario.id} names a reaction no reading is followed by: ${String(reaction)}`);
    }
}

describe("every shared scenario, through the control", () => {
    const page = useBench();
    const ran = new Set<string>();

    it.each(tableOf(mine))("%s is followed by what it says", async (_id, scenario) => {
        const on = page();
        if (scenario.session !== undefined) {
            await expectReread(on, scenario, scenario.session);
        } else if (scenario.follows !== undefined) {
            const before = scenarioBefore(scenario);
            const staged = await stageScenario(on, before);
            // What went wrong on the way was that one request's. What it turned off stays.
            on.api.stopFaulting(before.request.kind);

            await expectFollowing(staged, scenario);
        } else {
            await expectOutcome(await stageScenario(on, scenario), scenario);
        }
        ran.add(nameOf(scenario));
    });

    it("left out none", () => {
        expect([...ran].sort()).toEqual(mine.map(nameOf).sort());
    });
});

describe("scenarios of request kinds the control does not send", () => {
    it("do not exist for the fake of the Web API: every one of its scenarios runs here", () => {
        expect(notMine.map((scenario) => scenario.id)).toEqual([]);
        expect(mine.length).toBe(
            [...scenarios, ...scenariosM2].filter((scenario) => scenario.runs.includes("webApi")).length
        );
    });

    it("are left out by the file itself, which says so", () => {
        const kinds = [...new Set(scenarios.map((scenario) => scenario.request.kind))].filter((kind) => !isSent(kind));

        expect(kinds).toEqual(contract.client.reactions.notSentInM1);
        for (const kind of kinds) {
            expect(scenarioFile.leftOut.map((entry) => entry.item)).toContain(`afterFailed ${kind}`);
        }
        // The second file adds one the control does not send either.
        const added = [...new Set(scenariosM2.map((scenario) => scenario.request.kind))].filter(
            (kind) => !isSent(kind) && !kinds.includes(kind)
        );
        expect(contractM2.requestKinds.map((kind) => kind.name)).toEqual(expect.arrayContaining(added));
        for (const kind of added) {
            expect(scenarioFileM2.leftOut.map((entry) => entry.item)).toContain(`afterFailed ${kind}`);
        }
    });
});
