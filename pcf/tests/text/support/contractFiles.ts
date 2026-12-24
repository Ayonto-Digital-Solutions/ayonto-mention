import * as fs from "node:fs";
import * as path from "node:path";

import type { FakeAnswer } from "../../../src/services/text/fake/fakeTextWebApi";

/**
 * The contract and the shared scenarios, read from the files every side of the
 * protocol is checked against. They live at the top of the repository, outside
 * this project, so that the plug-in's tests read the very same files.
 */
const ROOT = path.join(__dirname, "..", "..", "..", "..");

function readJson(...parts: string[]): unknown {
    return JSON.parse(fs.readFileSync(path.join(ROOT, ...parts), "utf8"));
}

export interface ContractRequestKind {
    readonly name: string;
    readonly value: number;
    readonly delivery: "computed" | "stored";
    readonly input: readonly { readonly column: string; readonly need: "required" | "oneOf" | "optional" }[];
    readonly outputColumns: readonly string[];
    readonly result: readonly string[];
    readonly rejections: readonly string[];
    readonly resultCases?: readonly {
        readonly when: Readonly<Record<string, string | boolean>>;
        readonly fields: readonly string[];
        readonly outputColumns: readonly string[];
    }[];
}

/** A row of the table that says what holds after the field was read again. */
export interface ContractColumn {
    readonly logicalName: string;
    readonly type: string;
    readonly maxLength?: number;
    readonly minValue?: number;
    readonly maxValue?: number;
    /** The name of the choice a column of the type `picklist` takes its values from. */
    readonly choice?: string;
}

export interface ContractRereadRow {
    readonly name: string;
    readonly when: readonly string[];
    readonly markdown: string;
    readonly then: string;
    readonly hint: string;
}

export interface ContractReactions {
    readonly failedMeans: string;
    readonly effectAfterFailed: string;
    readonly markdownOfSession: { readonly rule: string; readonly replacedOnlyBy: string; readonly asPlainTextBy: readonly string[] };
    readonly kinds: readonly string[];
    readonly notSentInM1: readonly string[];
    readonly lasts: Readonly<Record<string, string>>;
    readonly afterReread: {
        readonly "draft.commit": readonly ContractRereadRow[];
        readonly "draft.bind": readonly ContractRereadRow[];
        readonly decides: string;
        readonly sessionMarkdown: string;
        readonly remembered: { readonly what: readonly string[]; readonly since: string; readonly until: readonly string[] };
        readonly userText: Readonly<Record<string, unknown>>;
        readonly base: Readonly<Record<string, string>>;
        readonly sequence: string;
        readonly onceMore: {
            readonly times: number;
            readonly onlyAfter: string;
            readonly afterRejection: { readonly then: string; readonly hint: string };
            readonly thenReread: boolean;
            readonly ifItFails: string;
        };
        readonly afterDraftSave: { readonly lines: string; readonly onceMore: boolean };
        readonly rereadFailed: string;
        readonly pluginInactive: string;
        readonly classesThatApply: readonly string[];
        readonly automaticMerge: string;
    };
    readonly pageOff: readonly string[];
    readonly afterFailed: readonly { readonly request: string; readonly reaction: string }[];
    readonly classes: readonly { readonly name: string; readonly codes: readonly string[] }[];
    readonly overrides: readonly {
        readonly request: string;
        readonly classes: readonly string[];
        readonly reaction: string;
    }[];
    readonly laterAfter: string;
    readonly default: string;
}

export interface Contract {
    readonly contract: string;
    readonly schemaVersion: number;
    readonly table: { readonly logicalName: string };
    readonly columns: readonly ContractColumn[];
    readonly choices: Readonly<Record<string, readonly { readonly value: number; readonly name: string }[]>>;
    readonly rowKinds: readonly { readonly name: string; readonly keyFormats: readonly string[] }[];
    readonly requestRow: {
        readonly clientColumns: readonly string[];
        readonly pluginColumns: readonly string[];
        readonly contentColumns: readonly string[];
    };
    readonly requestKinds: readonly ContractRequestKind[];
    readonly errors: {
        readonly exceptionFormat: string;
        readonly codePattern: string;
        readonly guard: readonly { readonly code: string }[];
        readonly rejection: readonly { readonly code: string }[];
    };
    readonly limits: readonly { readonly name: string; readonly value: number; readonly unit: string }[];
    readonly client: {
        readonly storage: string;
        readonly retryAfter: readonly string[];
        readonly neverRetried: readonly string[];
        readonly incompleteResult: string;
        readonly cleanupSequence: {
            readonly remembered: string;
            readonly keptIn: string;
            readonly startsWhen: readonly string[];
            readonly interval: string;
            readonly needsEnabledColumn: boolean;
        };
        readonly overdue: string;
        /** Compared as a whole (`contract.test.ts`): nothing in it is read one by one. */
        readonly storeOnLoad: Readonly<Record<string, unknown>>;
        readonly reactions: ContractReactions;
    };
    readonly fakes: {
        readonly scenarios: string;
        readonly points: readonly {
            readonly point: number;
            readonly name: string;
            readonly webApi: string;
        }[];
        readonly scenarioFormat: {
            /** Columns of the request row a scenario may set itself, to show a row that breaks the protocol. */
            readonly requestMayOverride: readonly string[];
            readonly outcomes: readonly string[];
            readonly transports: readonly string[];
            /** How the request a session reads its field again for can have ended. */
            readonly sessionFirst: readonly string[];
            /** The code each fault of the plug-in ends a request with. */
            readonly faults: Readonly<Record<string, string>>;
        };
    };
    readonly resultStep: { readonly answersIf: readonly string[] };
    readonly plainText: { readonly rulesVersion: number; readonly maxLength: string };
}

export const contract = readJson("powerplatform", "contract", "ayonto_text.contract.json") as Contract;

/** One entry of `additions`: what a later milestone adds to a list or an object of the file (contract, section 15). */
interface Addition {
    readonly from: string;
    /** The way to a list or an object; an entry of a list by its name or its position. */
    readonly path: string;
    /** The position in a list. */
    readonly at?: number;
    /** The name in an object. */
    readonly name?: string;
    readonly entry: unknown;
}

/** What an entry of a list can be named by, in this order. */
const IDENTITIES = ["name", "path", "request"];

function step(node: unknown, part: string): unknown {
    if (!Array.isArray(node)) {
        return (node as Readonly<Record<string, unknown>> | undefined)?.[part];
    }
    const named = (node as readonly Readonly<Record<string, unknown>>[]).find((entry) => {
        const identity = typeof entry === "object" ? IDENTITIES.find((key) => key in entry) : undefined;
        return identity !== undefined && entry[identity] === part;
    });
    return named ?? (node as readonly unknown[])[Number(part)];
}

/** The contract with what a milestone adds to it. Whether every addition has a place is `contract.test.ts`'s to check. */
function withAdditionsOf(milestone: string): Contract {
    const whole = JSON.parse(JSON.stringify(contract)) as Contract & { readonly additions: readonly Addition[] };
    for (const { from, path: way, at, name, entry } of whole.additions.filter((addition) => addition.from === milestone)) {
        const target = way.split("/").reduce(step, whole as unknown);
        if (Array.isArray(target) && at !== undefined) {
            target.splice(at, 0, entry);
        } else if (typeof target === "object" && target !== null && name !== undefined) {
            (target as Record<string, unknown>)[name] = entry;
        } else {
            throw new Error(`the contract has no place for what ${from} adds to ${way}`);
        }
    }
    return whole;
}

/** The contract as the second milestone has it. */
export const contractM2 = withAdditionsOf("M2");

/** What the contract of the second milestone says about a request kind. Fails when it knows none of that name. */
export function contractKindM2(name: string): ContractRequestKind {
    const found = contractM2.requestKinds.find((candidate) => candidate.name === name);
    if (found === undefined) {
        throw new Error(`the contract has no request kind named ${name}`);
    }
    return found;
}

/** The value of a limit of the contract, by its name. Fails when there is none. */
export function limit(name: string): number {
    const found = contract.limits.find((candidate) => candidate.name === name);
    if (found === undefined) {
        throw new Error(`the contract has no limit named ${name}`);
    }
    return found.value;
}

/** What the contract says about a request kind. Fails when it knows none of that name. */
export function contractKind(name: string): ContractRequestKind {
    const found = contract.requestKinds.find((candidate) => candidate.name === name);
    if (found === undefined) {
        throw new Error(`the contract has no request kind named ${name}`);
    }
    return found;
}

/** The choice value of a name in one of the contract's choices. */
export function choiceValue(choice: string, name: string): number {
    const found = contract.choices[choice]?.find((candidate) => candidate.name === name);
    if (found === undefined) {
        throw new Error(`the choice ${choice} has no value named ${name}`);
    }
    return found.value;
}

export type ScenarioTransport = "answerLost" | "unanswered" | "pluginInactive" | "retryFails";

/** What a session knows when it reads the field again: the request that was not done, and its draft. */
export interface ScenarioSession {
    readonly after: string;
    /** Whether the request that was not done had no result, or was refused with a code. */
    readonly first: "failed" | "rejected";
    readonly baseVersion: number;
    readonly sequence: number;
    readonly markdown: string;
    /** The Markdown of the earlier drafts whose commit or bind had no result, in their order. */
    readonly remembered: readonly string[];
}

/** A row of the tool table in a scenario; without columns where there is none. */
export interface ScenarioRow {
    readonly kind: string;
    readonly key: string;
    /** False for a row somebody else put into the table. */
    readonly genuine?: boolean;
    readonly columns: Readonly<Record<string, unknown>> | null;
}

export interface Scenario {
    readonly id: string;
    readonly note?: string;
    readonly runs: readonly string[];
    readonly now: string;
    readonly transport?: ScenarioTransport;
    /** Something that goes wrong inside the plug-in; `fakes.scenarioFormat.faults` names the code it ends with. */
    readonly fault?: string;
    /** The id of a scenario that ran before this one on the same page. */
    readonly follows?: string;
    /** With it the request is the reading after a commit or a bind that was not done. */
    readonly session?: ScenarioSession;
    readonly caller: { readonly userId: string; readonly hostWrite: boolean };
    /** What there is before the request, and what of it is another afterwards. */
    readonly before: {
        readonly hostRecord: {
            readonly plainText: string;
            readonly createdBy: string;
            readonly createdOn: string;
            readonly modifiedBy: string;
        } | null;
        readonly rows: readonly ScenarioRow[];
    };
    readonly after?: readonly ScenarioRow[];
    readonly request: { readonly kind: string; readonly columns: Readonly<Record<string, unknown>> };
    readonly expect: {
        readonly outcome: "done" | "rejected" | "exception" | "failed" | "notSent";
        readonly code: string | null;
        readonly result: Readonly<Record<string, unknown>> | null;
        /** The columns of the answer; null for one that is empty. */
        readonly outputColumns: Readonly<Record<string, string | null>>;
        readonly reaction: string | null;
        /** The row of the table the reading falls under; null when there is no reading. Only with `session`. */
        readonly afterReread?: string | null;
        /** What the control does then, and what it says: the row's, seen together with how the first request ended. */
        readonly then?: string | null;
        readonly hint?: string | null;
    };
}

interface ScenarioFile {
    readonly contract: string;
    readonly schemaVersion: number;
    /** What the scenarios do not show, and why. */
    readonly leftOut: readonly { readonly item: string; readonly reason: string }[];
    readonly scenarios: readonly Scenario[];
}

/** The file of the second milestone also says which scenarios of the first one end differently since then. */
interface ScenarioFileM2 extends ScenarioFile {
    readonly replaces: readonly { readonly id: string; readonly reason: string }[];
}

export const scenarioFile = readJson(...contract.fakes.scenarios.split("/")) as ScenarioFile;
export const scenarioFileM2 = readJson(
    ...(contractM2.fakes as Contract["fakes"] & { readonly scenariosOfM2: string }).scenariosOfM2.split("/")
) as ScenarioFileM2;

/** Every shared scenario of the first milestone, as the file has them: what a plug-in of 2.0 answers. */
export const scenarios: readonly Scenario[] = scenarioFile.scenarios;

/** Every shared scenario that came with the second milestone, or ends differently since then. */
export const scenariosM2: readonly Scenario[] = scenarioFileM2.scenarios;

/** The name under which a scenario says that the fake of the Web API runs it. */
export const RUNS_WEB_API = "webApi";

/** The scenarios the fake of the Web API runs. */
export const webApiScenarios: readonly Scenario[] = scenarios.filter((scenario) =>
    scenario.runs.includes(RUNS_WEB_API)
);

/** The same for the second milestone. */
export const webApiScenariosM2: readonly Scenario[] = scenariosM2.filter((scenario) =>
    scenario.runs.includes(RUNS_WEB_API)
);

/**
 * The columns of a scenario's request as the control sends them: `ayonto_data`
 * stands in the file as an object and is written without white space.
 *
 * A scenario may set a column of the request row itself, to show what the
 * plug-in makes of a row that breaks the protocol. The control sets these
 * columns alone and never sends such a row; what the scenario still tells it
 * is what follows the answer. So they are left out here.
 */
export function requestColumns(scenario: Scenario): Record<string, unknown> {
    const columns: Record<string, unknown> = { ...scenario.request.columns };
    for (const column of contract.fakes.scenarioFormat.requestMayOverride) {
        delete columns[column];
    }
    const data = columns.ayonto_data;
    if (typeof data === "object" && data !== null) {
        columns.ayonto_data = JSON.stringify(data);
    }
    return columns;
}

/**
 * The scenario another one follows. One of the second milestone may follow one
 * of the first; its own file goes first.
 */
export function scenarioBefore(scenario: Scenario): Scenario {
    const files = scenariosM2.includes(scenario) ? [scenariosM2, scenarios] : [scenarios];
    const found = files.flat().find((candidate) => candidate.id === scenario.follows);
    if (found === undefined) {
        throw new Error(`there is no scenario with the id ${String(scenario.follows)}`);
    }
    return found;
}

/** The code the fault of a scenario ends its request with, as the contract names it. */
export function faultCode(scenario: Scenario): string {
    const code = scenario.fault === undefined ? undefined : contract.fakes.scenarioFormat.faults[scenario.fault];
    if (code === undefined) {
        throw new Error(`the scenario ${scenario.id} names no fault the contract knows`);
    }
    return code;
}

/** What the plug-in answers in a scenario, in the fake's terms. */
export function answerOf(scenario: Scenario): FakeAnswer {
    const { outcome, code, result, outputColumns } = scenario.expect;
    if (outcome === "failed" || outcome === "notSent") {
        throw new Error(`the scenario ${scenario.id} has no answer of the plug-in: nothing arrives`);
    }
    return {
        outcome,
        ...(code === null ? {} : { code }),
        ...(result === null ? {} : { result }),
        outputColumns,
    };
}

/**
 * The first scenario of a kind that fits, for tests that need an answer the
 * plug-in really gives. Chosen by what it says, never by its name, and a test
 * that finds none fails instead of passing on nothing. Only a scenario that
 * stands alone is taken: one request, sent as it is and answered. Where both
 * milestones have one, it is the one of the first: a plug-in of 2.0.
 */
export function scenarioWhere(kind: string, fits: (scenario: Scenario) => boolean): Scenario {
    const found = [...webApiScenarios, ...webApiScenariosM2].find(
        (scenario) =>
            scenario.request.kind === kind &&
            scenario.transport === undefined &&
            scenario.fault === undefined &&
            scenario.follows === undefined &&
            scenario.session === undefined &&
            fits(scenario)
    );
    if (found === undefined) {
        throw new Error(`no shared scenario of the kind ${kind} fits`);
    }
    return found;
}

/** The answer of the first scenario of a kind that was done and whose result fits. */
export function doneAnswer(kind: string, fits: (result: Readonly<Record<string, unknown>>) => boolean = () => true): FakeAnswer {
    return answerOf(
        scenarioWhere(kind, (scenario) => scenario.expect.outcome === "done" && fits(scenario.expect.result ?? {}))
    );
}

/** An answer that was done, with some fields of its result replaced. */
export function withResult(answer: FakeAnswer, change: Readonly<Record<string, unknown>>): FakeAnswer {
    return { ...answer, result: { ...answer.result, ...change } };
}
