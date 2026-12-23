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

export interface ContractReactions {
    readonly failedMeans: string;
    readonly effectAfterFailed: string;
    readonly markdownOfSession: string;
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
    readonly columns: readonly { readonly logicalName: string }[];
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
            readonly needsEnabledColumn: string;
        };
        readonly overdue: string;
        readonly reactions: ContractReactions;
    };
    readonly fakes: {
        readonly scenarios: string;
        readonly points: readonly {
            readonly point: number;
            readonly name: string;
            readonly webApi: string;
        }[];
    };
    readonly resultStep: { readonly answersIf: readonly string[] };
    readonly plainText: { readonly rulesVersion: number; readonly maxLength: string };
}

export const contract = readJson("powerplatform", "contract", "ayonto_text.contract.json") as Contract;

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

export type ScenarioTransport = "answerLost" | "unanswered" | "pluginInactive";

export interface Scenario {
    readonly id: string;
    readonly note?: string;
    readonly runs: readonly string[];
    readonly now: string;
    readonly transport?: ScenarioTransport;
    readonly caller: { readonly userId: string };
    readonly request: { readonly kind: string; readonly columns: Readonly<Record<string, unknown>> };
    readonly expect: {
        readonly outcome: "done" | "rejected" | "exception" | "failed";
        readonly code: string | null;
        readonly result: Readonly<Record<string, unknown>> | null;
        readonly outputColumns: Readonly<Record<string, string>>;
        readonly reaction: string | null;
    };
}

interface ScenarioFile {
    readonly contract: string;
    readonly schemaVersion: number;
    readonly scenarios: readonly Scenario[];
}

export const scenarioFile = readJson(...contract.fakes.scenarios.split("/")) as ScenarioFile;

/** Every shared scenario, as the file has them. */
export const scenarios: readonly Scenario[] = scenarioFile.scenarios;

/** The name under which a scenario says that the fake of the Web API runs it. */
export const RUNS_WEB_API = "webApi";

/** The scenarios the fake of the Web API runs. */
export const webApiScenarios: readonly Scenario[] = scenarios.filter((scenario) =>
    scenario.runs.includes(RUNS_WEB_API)
);

/**
 * The columns of a scenario's request as they go into the row: `ayonto_data`
 * stands in the file as an object and is written without white space.
 */
export function requestColumns(scenario: Scenario): Record<string, unknown> {
    const columns: Record<string, unknown> = { ...scenario.request.columns };
    const data = columns.ayonto_data;
    if (typeof data === "object" && data !== null) {
        columns.ayonto_data = JSON.stringify(data);
    }
    return columns;
}

/** What the plug-in answers in a scenario, in the fake's terms. */
export function answerOf(scenario: Scenario): FakeAnswer {
    const { outcome, code, result, outputColumns } = scenario.expect;
    if (outcome === "failed") {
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
 * that finds none fails instead of passing on nothing.
 */
export function scenarioWhere(kind: string, fits: (scenario: Scenario) => boolean): Scenario {
    const found = webApiScenarios.find(
        (scenario) => scenario.request.kind === kind && scenario.transport === undefined && fits(scenario)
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
