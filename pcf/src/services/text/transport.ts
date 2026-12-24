/**
 * One request to the tool table, from the first call to its outcome.
 *
 * A request is a row: the control creates it, reads it once the plug-in has
 * worked on it, and deletes it. This module runs that sequence exactly as the
 * contract lays it down (docs/v2-data-contract.de.md, section 6.1): how long a
 * call may take, after what a call is made once more, and what a row that came
 * back means. It knows no field and no editor, and it decides nothing about
 * what follows an outcome — that is `reactions.ts`.
 *
 * The ids of the requests that are under way live in this object and nowhere
 * else: not in `sessionStorage`, not in `localStorage`.
 */
import {
    ANSWER_COLUMNS,
    CLIENT_COLUMNS,
    COLUMN,
    ERROR_CODE_PATTERN,
    LIMITS,
    NEVER_RETRIED,
    REQUEST_KEY_FORMAT,
    REQUEST_KEY_PLACEHOLDER,
    REQUEST_KINDS_M2,
    REQUEST_STATUS,
    RETRY_CODES,
    ROW_KIND_REQUEST,
    TEXT_SCHEMA_VERSION,
    TEXT_TABLE,
    UNKNOWN_FIELD_STATE_COUNTS_AS,
} from "./contract";
import type { RequestKindM2, ResultCase } from "./contract";
import { createRequestId, systemScheduler } from "./webApi";
import type { Scheduler, TextRow, TextWebApi } from "./webApi";

/** A JSON object as it stands in `ayonto_result`. */
export type JsonObject = Readonly<Record<string, unknown>>;

/**
 * Why a request has no result.
 *
 * `transport`:  no call got an answer the control can use, within the attempts
 *               the contract allows.
 * `incomplete`: the row says `done`, but its result is not there, is not a
 *               JSON object, or lacks a field its case must have.
 * `status`:     the row carries a status the control does not know, or says
 *               `rejected` without a code.
 */
export type FailureCause = "transport" | "incomplete" | "status";

/**
 * What a request ended as.
 *
 * `done`:           the plug-in did it; `result` has every field of its case.
 * `rejected`:       the plug-in refused it, with a code. `from` says whether
 *                   the code stood in the row or in the error of the create.
 * `failed`:         there is no result. Whether the request took effect on the
 *                   server is not known.
 * `pluginInactive`: the row came back as it was sent, without a status.
 * `cancelled`:      the transport was disposed of while the request was under
 *                   way. Nobody is waiting for the answer any more.
 */
export type RequestOutcome =
    | {
          readonly kind: "done";
          readonly result: JsonObject;
          /** The output columns of the case, each as text; an empty column is "". */
          readonly outputColumns: Readonly<Record<string, string>>;
      }
    | {
          readonly kind: "rejected";
          readonly code: string;
          /** What `ayonto_result` carried; empty for every code but `DRAFT_OUTDATED`. */
          readonly result: JsonObject;
          readonly from: "row" | "create";
      }
    | { readonly kind: "failed"; readonly cause: FailureCause }
    | { readonly kind: "pluginInactive" }
    | { readonly kind: "cancelled" };

const FAILED_TRANSPORT: RequestOutcome = { kind: "failed", cause: "transport" };
const FAILED_INCOMPLETE: RequestOutcome = { kind: "failed", cause: "incomplete" };
const FAILED_STATUS: RequestOutcome = { kind: "failed", cause: "status" };
const PLUGIN_INACTIVE: RequestOutcome = { kind: "pluginInactive" };
const CANCELLED: RequestOutcome = { kind: "cancelled" };

const CODE_IN_TEXT = new RegExp(ERROR_CODE_PATTERN);
const CODE_ALONE = /^[A-Z][A-Z0-9_]*$/;

/**
 * The code of the plug-in an error carries, or null when it carries none.
 *
 * The code stands in the text of the error, between `AYONTO_TEXT|` and `|`, and
 * the platform may put text of its own in front and behind. Which property the
 * host hands the text over in is not known for every kind of app, so it is
 * looked for in each of `ERROR_TEXTS`; an error that is itself a text is read
 * as it is. Nothing else about an error is looked at: an error without this
 * pattern is an error the control knows nothing about.
 */
export function pluginCodeOf(error: unknown): string | null {
    for (const path of ERROR_TEXTS) {
        const text = propertyAt(error, path);
        const code = typeof text === "string" ? CODE_IN_TEXT.exec(text)?.[1] : undefined;
        if (code !== undefined) {
            return code;
        }
    }
    return null;
}

/** Where the text of an error can stand, in the order it is looked for; the first is the error itself. */
const ERROR_TEXTS: readonly (readonly string[])[] = [
    [],
    ["message"],
    ["raw"],
    ["innerror", "message"],
    ["error", "message"],
];

/** What an object from outside holds under these names; undefined when it does not, or throws when it is asked. */
function propertyAt(source: unknown, path: readonly string[]): unknown {
    let value = source;
    try {
        for (const name of path) {
            if (typeof value !== "object" || value === null) {
                return undefined;
            }
            value = (value as Readonly<Record<string, unknown>>)[name];
        }
    } catch {
        return undefined;
    }
    return value;
}

function isRetryCode(code: string): boolean {
    return (RETRY_CODES as readonly string[]).includes(code);
}

/** The value of `ayonto_key` and `ayonto_name` of a request row. */
export function requestKey(requestId: string): string {
    return REQUEST_KEY_FORMAT.replace(REQUEST_KEY_PLACEHOLDER, requestId);
}

/**
 * The row the control creates for a request: the six columns every request row
 * has, and the columns of the request. What is passed as `columns` goes out as
 * it is; the callers in `requests.ts` build nothing but the input columns of
 * their kind.
 */
export function requestRow(kind: RequestKindM2, requestId: string, columns: TextRow): TextRow {
    const key = requestKey(requestId);
    return {
        ...columns,
        [COLUMN.id]: requestId,
        [COLUMN.key]: key,
        [COLUMN.name]: key,
        [COLUMN.kind]: ROW_KIND_REQUEST,
        [COLUMN.schemaVersion]: TEXT_SCHEMA_VERSION,
        [COLUMN.requestKind]: REQUEST_KINDS_M2[kind].value,
    };
}

/** The `$select` of the retrieve of a request row of this kind. */
export function retrieveOptions(kind: RequestKindM2): string {
    return `?$select=${[...ANSWER_COLUMNS, ...REQUEST_KINDS_M2[kind].outputColumns].join(",")}`;
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The JSON object in a column, or null when the column holds none. */
function objectIn(column: unknown): JsonObject | null {
    if (typeof column !== "string" || column.length === 0) {
        return null;
    }
    try {
        const parsed: unknown = JSON.parse(column);
        return isObject(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

/**
 * The case of a kind a result belongs to, or null when it belongs to none.
 *
 * The cases are told apart by the fields the contract names for that. A state
 * of `field.read` the control does not know counts as `none`, as the contract
 * says; a known state whose other telling field is missing fits no case.
 */
function caseOf(kind: RequestKindM2, result: JsonObject): ResultCase | null {
    const cases = REQUEST_KINDS_M2[kind].cases;
    const exact = cases.find((candidate) =>
        Object.entries(candidate.when).every(([field, value]) => result[field] === value)
    );
    if (exact !== undefined) {
        return exact;
    }
    const state = result.state;
    if (kind === "field.read" && typeof state === "string" && !cases.some((candidate) => candidate.when.state === state)) {
        return cases.find((candidate) => candidate.when.state === UNKNOWN_FIELD_STATE_COUNTS_AS) ?? null;
    }
    return null;
}

/**
 * What a row that was read means (section 6.1, step 3).
 *
 * A result with `done` must carry every field of its case. One that does not,
 * or that fits no case at all, is no result: "not available", never "not
 * enabled".
 */
export function evaluateRow(kind: RequestKindM2, row: unknown): RequestOutcome {
    if (!isObject(row)) {
        return FAILED_TRANSPORT;
    }
    const status = row[COLUMN.requestStatus];
    if (status === undefined || status === null) {
        return PLUGIN_INACTIVE;
    }
    if (status === REQUEST_STATUS.rejected) {
        const code = row[COLUMN.errorCode];
        if (typeof code !== "string" || !CODE_ALONE.test(code)) {
            return FAILED_STATUS;
        }
        return { kind: "rejected", code, result: objectIn(row[COLUMN.result]) ?? {}, from: "row" };
    }
    if (status !== REQUEST_STATUS.done) {
        return FAILED_STATUS;
    }
    const result = objectIn(row[COLUMN.result]);
    if (result === null) {
        return FAILED_INCOMPLETE;
    }
    const found = caseOf(kind, result);
    if (found === null || found.fields.some((field) => result[field] === undefined)) {
        return FAILED_INCOMPLETE;
    }
    const outputColumns: Record<string, string> = {};
    for (const column of found.outputColumns) {
        const value = row[column];
        outputColumns[column] = typeof value === "string" ? value : "";
    }
    return { kind: "done", result, outputColumns };
}

/** How one call ended, as far as the transport is concerned. */
type CallResult<T> =
    | { readonly state: "ok"; readonly value: T }
    | { readonly state: "error"; readonly code: string | null }
    | { readonly state: "cancelled" };

/** A request that is under way. */
interface OpenRequest {
    readonly id: string;
    /**
     * What is known of the row on the server: nothing says that there is one,
     * there can be one, or an answer said that there is.
     */
    row: "none" | "possible" | "known";
    /** How many creates were answered with success. A second one wrote the row anew, after the first was deleted. */
    created: number;
}

export interface RequestTransportOptions {
    readonly api: TextWebApi;
    readonly scheduler?: Scheduler;
    /** Where request ids come from. The default asks the platform for a UUID. */
    readonly newId?: () => string;
}

/**
 * Sends requests for one instance of the control and keeps what is under way.
 *
 * It puts requests in no order: who needs one after the other waits for the
 * first (the queue of the field in `pageMemory.ts`). Disposing of it stops
 * every wait at once.
 */
export class RequestTransport {
    private readonly api: TextWebApi;
    private readonly scheduler: Scheduler;
    private readonly newId: () => string;
    private readonly open = new Set<OpenRequest>();
    private readonly cancels = new Set<() => void>();
    private disposed = false;

    constructor(options: RequestTransportOptions) {
        this.api = options.api;
        this.scheduler = options.scheduler ?? systemScheduler;
        this.newId = options.newId ?? createRequestId;
    }

    /** The ids of the requests that are under way, for those who want to look. */
    get openRequestIds(): readonly string[] {
        return [...this.open].map((request) => request.id);
    }

    /**
     * Sends one request and answers with its outcome. It never throws and never
     * rejects: whatever goes wrong is an outcome.
     *
     * @param columns The input columns of the request, as they go into the row.
     */
    async send(kind: RequestKindM2, columns: TextRow): Promise<RequestOutcome> {
        if (this.disposed) {
            return CANCELLED;
        }
        let request: OpenRequest | null = null;
        try {
            // The id is asked for in here too: a platform without a generator must not end in a rejection.
            request = { id: this.newId(), row: "none", created: 0 };
            this.open.add(request);
            return await this.run(kind, request, requestRow(kind, request.id, columns));
        } catch {
            // Nothing in `run` is meant to throw. Should it, the request has no result.
            return FAILED_TRANSPORT;
        } finally {
            if (request !== null) {
                this.open.delete(request);
                if (request.row !== "none") {
                    this.deleteRow(request.id);
                }
            }
        }
    }

    /**
     * Stops every wait: timers are cleared, requests under way end as
     * `cancelled`, and an answer that still arrives is discarded. The rows of
     * those requests are deleted where they can exist, and the row of a create
     * that is under way as soon as it has answered. What cannot be reached any
     * more is dead after ten minutes and falls to the clean-up.
     */
    dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        for (const cancel of [...this.cancels]) {
            cancel();
        }
    }

    private async run(kind: RequestKindM2, request: OpenRequest, row: TextRow): Promise<RequestOutcome> {
        const create = async (): Promise<unknown> => {
            const answer = await this.api.createRecord(TEXT_TABLE, row);
            const isMissed = !this.open.has(request) && (request.row !== "known" || request.created > 0);
            request.row = "known";
            request.created += 1;
            if (isMissed) {
                // Nobody waited for this answer any more, but it says that there is a row. Left where it is,
                // it would count against the requests a user may have open until it is dead.
                this.deleteRow(request.id);
            }
            return answer;
        };
        const retrieve = (): Promise<TextRow> => this.api.retrieveRecord(TEXT_TABLE, request.id, retrieveOptions(kind));

        // 1. Create.
        const first = await this.call(create);
        if (first.state === "cancelled") {
            return CANCELLED;
        }
        if (first.state === "ok") {
            return this.readAndEvaluate(kind, retrieve);
        }
        // Without a code of the plug-in nobody knows whether the row was written.
        request.row = first.code === null ? "possible" : "none";

        if ((NEVER_RETRIED as readonly string[]).includes(kind)) {
            // No read and no second create, whatever the reason.
            return first.code !== null && !isRetryCode(first.code)
                ? { kind: "rejected", code: first.code, result: {}, from: "create" }
                : FAILED_TRANSPORT;
        }
        if (first.code !== null && !isRetryCode(first.code)) {
            return { kind: "rejected", code: first.code, result: {}, from: "create" };
        }
        if (first.code === null) {
            // Transport error or unknown error: look once whether the row is there.
            const look = await this.call(retrieve);
            if (look.state === "cancelled") {
                return CANCELLED;
            }
            if (look.state === "ok") {
                request.row = "known";
                return evaluateRow(kind, look.value);
            }
        }

        // Create once more, under the same id. There is no third time.
        const second = await this.call(create);
        if (second.state === "cancelled") {
            return CANCELLED;
        }
        if (second.state === "ok") {
            return this.readAndEvaluate(kind, retrieve);
        }
        if (second.code === null && request.row === "none") {
            request.row = "possible";
        }
        // Whatever the second create failed with: the row can be the first one's.
        const last = await this.call(retrieve);
        if (last.state === "cancelled") {
            return CANCELLED;
        }
        if (last.state === "ok") {
            request.row = "known";
            return evaluateRow(kind, last.value);
        }
        return second.code !== null && !isRetryCode(second.code)
            ? { kind: "rejected", code: second.code, result: {}, from: "create" }
            : FAILED_TRANSPORT;
    }

    /** 2. Read, at most as often as the contract allows, and 3. evaluate. */
    private async readAndEvaluate(kind: RequestKindM2, retrieve: () => Promise<TextRow>): Promise<RequestOutcome> {
        for (let attempt = 0; attempt < LIMITS.retrieveAttempts; attempt += 1) {
            const read = await this.call(retrieve);
            if (read.state === "cancelled") {
                return CANCELLED;
            }
            if (read.state === "ok") {
                return evaluateRow(kind, read.value);
            }
        }
        return FAILED_TRANSPORT;
    }

    /**
     * Makes one call and waits for it no longer than the contract allows. An
     * answer that comes later is discarded, and so is one that comes after the
     * transport was disposed of; neither can turn into an unhandled error.
     */
    private call<T>(start: () => Promise<T>): Promise<CallResult<T>> {
        return new Promise((resolve) => {
            if (this.disposed) {
                resolve({ state: "cancelled" });
                return;
            }
            let settled = false;
            const finish = (result: CallResult<T>): void => {
                if (settled) {
                    return;
                }
                settled = true;
                this.scheduler.clearTimeout(timer);
                this.cancels.delete(cancel);
                resolve(result);
            };
            const cancel = (): void => finish({ state: "cancelled" });
            const timer = this.scheduler.setTimeout(
                () => finish({ state: "error", code: null }),
                LIMITS.callTimeoutSeconds * 1000
            );
            this.cancels.add(cancel);

            const wait = async (): Promise<void> => {
                try {
                    finish({ state: "ok", value: await start() });
                } catch (error) {
                    finish({ state: "error", code: pluginCodeOf(error) });
                }
            };
            void wait();
        });
    }

    /** 4. Delete, without waiting for the answer. */
    private deleteRow(requestId: string): void {
        const remove = async (): Promise<void> => {
            try {
                await this.api.deleteRecord(TEXT_TABLE, requestId);
            } catch {
                // Nobody waits for this. A row that stays is dead after ten minutes.
            }
        };
        void remove();
    }
}
