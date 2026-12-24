/**
 * A fake of the Web API for the tool table, for tests.
 *
 * It stands in for the platform, not for the plug-in. What the plug-in would
 * answer to a request a test tells it — from the shared scenarios or in its
 * own words. What the fake does on its own is what the contract's matrix
 * assigns to the fake of the Web API (docs/v2-data-contract.de.md, section
 * 6.13): a clock that is set, the mode "plug-in not active", a result that is
 * worked out at every retrieve and only for the one who created the row, a
 * second create of the same id that fails, the limit of open requests, the
 * form of an error and the field that carries it, `$select`, and the guards
 * against changing and deleting rows.
 *
 * It has no model of rights, no searches and no clean-up. It is not part of
 * the shipped bundle: nothing outside this folder and the tests imports it.
 */
import {
    COLUMN,
    REQUEST_KINDS_M2,
    REQUEST_STATUS,
    ROW_KIND_REQUEST,
    SENT_REQUEST_KINDS_M2,
    TEXT_TABLE,
} from "../contract";
import type { RequestKindM2 } from "../contract";
import { requestKey } from "../transport";
import type { JsonObject } from "../transport";
import type { TextRow, TextWebApi } from "../webApi";
import type { FakeClock } from "./fakeClock";

/** Most request rows that are not expired one user may have (`openRequestsPerUser`). */
export const OPEN_REQUESTS_PER_USER = 50;

/** Lifetime of a request row in minutes (`requestTtlMinutes`). */
export const REQUEST_TTL_MINUTES = 10;

/** The columns the plug-in empties before a request row is written. */
export const CONTENT_COLUMNS = ["ayonto_markdown", "ayonto_plainhash", "ayonto_data", "ayonto_content"] as const;

/** The column that says when a row is dead. */
export const EXPIRES_ON_COLUMN = "ayonto_expireson";

/** The codes of the two guards the fake has. */
export const CODE_PROTOCOL_WRITE = "PROTOCOL_WRITE";
export const CODE_PROTOCOL_DELETE = "PROTOCOL_DELETE";
export const CODE_LIMIT_REQUESTS = "LIMIT_REQUESTS";

/**
 * What the plug-in makes of a request.
 *
 * `done`:      the row gets the status `done`. `result` goes into
 *              `ayonto_result`, `outputColumns` into their columns; one that
 *              is null stays empty.
 * `rejected`:  the row gets the status `rejected` and the code. `result` is
 *              stored only where the contract has one for a rejection.
 * `exception`: the call fails with the code, and there is no row.
 */
export interface FakeAnswer {
    readonly outcome: "done" | "rejected" | "exception";
    readonly code?: string;
    readonly result?: JsonObject;
    readonly outputColumns?: Readonly<Record<string, string | null>>;
}

/** What a request looks like to the one who answers it. */
export interface FakeRequest {
    /** Name of the request kind; `kind:<value>` for a value the control does not send. */
    readonly kind: string;
    readonly id: string;
    /** The row as it was sent. */
    readonly row: TextRow;
}

/** An answer, or what gives one at the moment it is needed. */
export type FakeAnswerSource = FakeAnswer | ((request: FakeRequest) => FakeAnswer);

/**
 * Something that goes wrong with one call on its way.
 *
 * `takesEffect`: whether the call still reaches the server and does its work.
 * `answer`:      `never`: the caller hears nothing. `transportError`: the call
 *                fails without a code of the plug-in. `late`: the true answer
 *                comes after `delayMilliseconds` on the fake's clock.
 */
export interface FakeFault {
    readonly takesEffect: boolean;
    readonly answer: "never" | "transportError" | "late";
    readonly delayMilliseconds?: number;
}

export type FakeCallName = "createRecord" | "retrieveRecord" | "deleteRecord" | "updateRecord";

/** One call the fake received, as it came in. */
export interface FakeCall {
    readonly call: FakeCallName;
    readonly id: string;
    /** Name of the request kind of the row, when the fake knows it. */
    readonly kind: string | null;
    /** The row of a create or an update. */
    readonly row: TextRow | null;
    /** The options of a retrieve. */
    readonly options: string | null;
    /** The fake's time when the call came in. */
    readonly at: number;
    readonly caller: string;
}

/** A row as the fake holds it. */
export interface FakeRow {
    readonly id: string;
    readonly createdBy: string;
    /** The stored columns. An empty column is not in here. */
    readonly columns: TextRow;
    /** When the row is dead, on the fake's clock; null for a row without an expiry. */
    readonly expiresOn: number | null;
    /** Name of the request kind, for a request row. */
    readonly kind: string | null;
    /** For a request whose result is worked out at the retrieve: what answers it. */
    readonly computedBy: FakeAnswerSource | null;
    readonly request: FakeRequest | null;
}

const KIND_BY_VALUE = new Map<unknown, string>(
    SENT_REQUEST_KINDS_M2.map((kind) => [REQUEST_KINDS_M2[kind].value, kind])
);

function isComputed(kind: string): boolean {
    return (SENT_REQUEST_KINDS_M2 as readonly string[]).includes(kind) && REQUEST_KINDS_M2[kind as RequestKindM2].computed;
}

/** An error as the platform hands one over: a plain object, not an `Error`. */
export interface FakeError {
    readonly errorCode?: number;
    readonly message: string;
}

/** How the work behind a call ended: with a value, or with an error for the caller. */
type Reply<T> = { readonly value: T } | { readonly error: FakeError };

/**
 * The error of a plug-in step: its `message` carries the plug-in's text
 * somewhere in the middle of the platform's own.
 */
export function pluginError(code: string, detail = "refused"): FakeError {
    return {
        errorCode: -2147220891,
        message: `An error occurred in the plug-in. Exception Message: AYONTO_TEXT|${code}|${detail} (ErrorCode: -2147220891, HexErrorCode: 0x80040265)`,
    };
}

/** An error that says nothing of the plug-in: the call did not get through. */
export function transportError(): FakeError {
    return { message: "Failed to fetch" };
}

function duplicateError(id: string): FakeError {
    return { errorCode: -2147220937, message: `A record with matching key values already exists: ${id}` };
}

function notFoundError(id: string): FakeError {
    return { errorCode: -2147220969, message: `${TEXT_TABLE} With Id = ${id} Does Not Exist` };
}

/** The promise a call of the platform answers with: fulfilled, or rejected with a plain object. */
function settled<T>(reply: Reply<T>): Promise<T> {
    if ("error" in reply) {
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the platform rejects with plain objects
        return Promise.reject(reply.error);
    }
    return Promise.resolve(reply.value);
}

/** The columns a `$select` names, or null when the options have none. */
function selectedColumns(options: string | undefined): readonly string[] | null {
    const match = /[?&]\$select=([^&]*)/.exec(options ?? "");
    if (match?.[1] === undefined) {
        return null;
    }
    return match[1]
        .split(",")
        .map((column) => column.trim())
        .filter((column) => column.length > 0);
}

export interface FakeTextWebApiOptions {
    /** Id of the user who makes the calls. */
    readonly caller?: string;
}

export class FakeTextWebApi implements TextWebApi {
    /** The user who makes the calls from now on. */
    caller: string;
    /** True when the caller acts for somebody else: `UserId` and `InitiatingUserId` differ. */
    actingForAnother = false;
    /** False for the mode "plug-in not active": rows are stored as they were sent. */
    pluginActive = true;

    /** Every call that came in, in order. */
    readonly calls: FakeCall[] = [];
    /** Requests nobody told the fake an answer for. A test wants this empty. */
    readonly unanswered: FakeRequest[] = [];

    private readonly rows = new Map<string, FakeRow>();
    private readonly queued = new Map<string, FakeAnswerSource[]>();
    private readonly standing = new Map<string, FakeAnswerSource>();
    private readonly faults: { readonly call: FakeCallName; readonly kind: string | null; readonly fault: FakeFault }[] = [];
    private readonly standingFaults = new Map<string, FakeFault>();
    private readonly kindById = new Map<string, string>();

    constructor(
        private readonly clock: FakeClock,
        options: FakeTextWebApiOptions = {}
    ) {
        this.caller = options.caller ?? "11111111-1111-4111-8111-111111111111";
    }

    // --- what a test tells the fake --------------------------------------------

    /** Answers the next request of this kind that has no earlier answer waiting. */
    answer(kind: string, source: FakeAnswerSource): this {
        this.queued.set(kind, [...(this.queued.get(kind) ?? []), source]);
        return this;
    }

    /** Answers every request of this kind for which no single answer is waiting. */
    answerAlways(kind: string, source: FakeAnswerSource): this {
        this.standing.set(kind, source);
        return this;
    }

    /**
     * Lets the next calls of this name go wrong, one fault per call.
     *
     * @param kind Only calls that belong to a request of this kind; every call when left out.
     */
    fault(call: FakeCallName, fault: FakeFault, times = 1, kind: string | null = null): this {
        for (let count = 0; count < times; count += 1) {
            this.faults.push({ call, kind, fault });
        }
        return this;
    }

    /** Lets every call that belongs to a request of this kind go wrong. */
    faultAlways(kind: string, fault: FakeFault): this {
        this.standingFaults.set(kind, fault);
        return this;
    }

    /** Ends what `faultAlways` began for this kind: its calls go through again. */
    stopFaulting(kind: string): this {
        this.standingFaults.delete(kind);
        return this;
    }

    /** Puts a row into the table as it is: one of another user, or one that is no request. */
    putRow(row: FakeRow): this {
        this.rows.set(row.id, row);
        return this;
    }

    /** Puts processed request rows of the caller into the table, to come near the limit. */
    putOpenRequests(count: number): this {
        for (let index = 0; index < count; index += 1) {
            const id = `00000000-0000-4000-8000-${String(this.rows.size + 1).padStart(12, "0")}`;
            this.rows.set(id, {
                id,
                createdBy: this.caller,
                columns: {
                    [COLUMN.id]: id,
                    [COLUMN.key]: requestKey(id),
                    [COLUMN.name]: requestKey(id),
                    [COLUMN.kind]: ROW_KIND_REQUEST,
                    [COLUMN.requestStatus]: REQUEST_STATUS.done,
                },
                expiresOn: this.expiry(),
                kind: null,
                computedBy: null,
                request: null,
            });
        }
        return this;
    }

    // --- what a test asks the fake ---------------------------------------------

    /** The row with this id, or undefined when there is none. */
    rowOf(id: string): FakeRow | undefined {
        return this.rows.get(id);
    }

    /** The ids of all rows in the table. */
    get rowIds(): readonly string[] {
        return [...this.rows.keys()];
    }

    /** The calls of one name, optionally of one request kind. */
    callsOf(call: FakeCallName, kind?: string): readonly FakeCall[] {
        return this.calls.filter((entry) => entry.call === call && (kind === undefined || entry.kind === kind));
    }

    /** The rows that were sent with `createRecord` for one request kind, in order. */
    sent(kind: string): readonly TextRow[] {
        return this.callsOf("createRecord", kind).map((entry) => entry.row ?? {});
    }

    /** The request kinds of all creates, in the order they came in. */
    get sentKinds(): readonly string[] {
        return this.callsOf("createRecord").map((entry) => entry.kind ?? "");
    }

    // --- the Web API -------------------------------------------------------------

    createRecord(entityType: string, data: TextRow): Promise<unknown> {
        const given = data[COLUMN.id];
        const id = typeof given === "string" ? given : "";
        const kind = this.kindOf(data);
        this.kindById.set(id, kind);
        this.log("createRecord", id, kind, { ...data }, null);
        return this.deliver("createRecord", id, () => this.create(entityType, id, kind, { ...data }));
    }

    retrieveRecord(entityType: string, id: string, options?: string): Promise<TextRow> {
        this.log("retrieveRecord", id, this.kindById.get(id) ?? null, null, options ?? null);
        return this.deliver("retrieveRecord", id, () => this.retrieve(entityType, id, options));
    }

    deleteRecord(entityType: string, id: string): Promise<unknown> {
        this.log("deleteRecord", id, this.kindById.get(id) ?? null, null, null);
        return this.deliver("deleteRecord", id, () => this.remove(entityType, id));
    }

    /** Not a call of the control. It is here so that a test can show the guard against it. */
    updateRecord(entityType: string, id: string, data: TextRow): Promise<unknown> {
        this.log("updateRecord", id, this.kindById.get(id) ?? null, { ...data }, null);
        return this.deliver("updateRecord", id, (): Reply<unknown> => {
            const row = this.rows.get(id);
            if (entityType !== TEXT_TABLE || row === undefined) {
                return { error: notFoundError(id) };
            }
            if (this.pluginActive) {
                return { error: pluginError(CODE_PROTOCOL_WRITE, "A client tried to change a row.") };
            }
            this.rows.set(id, { ...row, columns: { ...row.columns, ...data } });
            return { value: { id, entityType } };
        });
    }

    // --- the work behind the calls ---------------------------------------------

    private create(entityType: string, id: string, kind: string, data: TextRow): Reply<unknown> {
        if (entityType !== TEXT_TABLE) {
            return { error: notFoundError(id) };
        }
        const request: FakeRequest = { kind, id, row: data };
        if (!this.pluginActive) {
            if (this.rows.has(id)) {
                return { error: duplicateError(id) };
            }
            // Nobody worked on the row: no status, the inputs as they came.
            this.rows.set(id, {
                id,
                createdBy: this.caller,
                columns: data,
                expiresOn: null,
                kind,
                computedBy: null,
                request,
            });
            return { value: { id, entityType } };
        }
        // The guard runs before the platform writes: the limit is checked first.
        if (this.openRequestsOf(this.caller) >= OPEN_REQUESTS_PER_USER) {
            return { error: pluginError(CODE_LIMIT_REQUESTS, "Too many open requests.") };
        }
        // A second row under the same id is refused by the platform, not by the plug-in.
        if (this.rows.has(id)) {
            return { error: duplicateError(id) };
        }
        const source = this.sourceFor(kind);
        if (source === null) {
            this.unanswered.push(request);
            return { error: { message: `FakeTextWebApi: no answer was given for a request of the kind ${kind}.` } };
        }
        const answer = typeof source === "function" ? source(request) : source;
        if (answer.outcome === "exception") {
            return { error: pluginError(answer.code ?? "INTERNAL") };
        }
        const columns: TextRow = { ...data };
        for (const column of CONTENT_COLUMNS) {
            delete columns[column];
        }
        const computed = isComputed(kind);
        if (answer.outcome === "rejected") {
            columns[COLUMN.requestStatus] = REQUEST_STATUS.rejected;
            columns[COLUMN.errorCode] = answer.code ?? "";
            if (answer.result !== undefined && Object.keys(answer.result).length > 0) {
                columns[COLUMN.result] = JSON.stringify(answer.result);
            }
        } else {
            columns[COLUMN.requestStatus] = REQUEST_STATUS.done;
            if (!computed) {
                columns[COLUMN.result] = JSON.stringify(answer.result ?? {});
                for (const [column, value] of Object.entries(answer.outputColumns ?? {})) {
                    if (value !== null) {
                        columns[column] = value;
                    }
                }
            }
        }
        this.rows.set(id, {
            id,
            createdBy: this.caller,
            columns,
            expiresOn: this.expiry(),
            kind,
            computedBy: computed && answer.outcome === "done" ? source : null,
            request,
        });
        return { value: { id, entityType } };
    }

    private retrieve(entityType: string, id: string, options: string | undefined): Reply<TextRow> {
        const row = this.rows.get(id);
        if (entityType !== TEXT_TABLE || row === undefined) {
            return { error: notFoundError(id) };
        }
        const columns: TextRow = { ...row.columns };
        const selected = selectedColumns(options);
        const wanted = (column: string): boolean => selected === null || selected.includes(column);

        // The result of a reading request is worked out now, and only for the one who created the row.
        const answers =
            this.pluginActive &&
            row.columns[COLUMN.kind] === ROW_KIND_REQUEST &&
            row.columns[COLUMN.requestStatus] === REQUEST_STATUS.done &&
            row.createdBy === this.caller &&
            !this.actingForAnother &&
            !this.isDead(row);
        if (answers && row.computedBy !== null && row.request !== null) {
            const answer = typeof row.computedBy === "function" ? row.computedBy(row.request) : row.computedBy;
            if (answer.outcome === "exception") {
                return { error: pluginError(answer.code ?? "INTERNAL") };
            }
            if (answer.outcome === "rejected") {
                columns[COLUMN.requestStatus] = REQUEST_STATUS.rejected;
                columns[COLUMN.errorCode] = answer.code ?? "";
            } else {
                // Only what the retrieve asks for is set.
                if (wanted(COLUMN.result)) {
                    columns[COLUMN.result] = JSON.stringify(answer.result ?? {});
                }
                for (const [column, value] of Object.entries(answer.outputColumns ?? {})) {
                    if (wanted(column) && value !== null) {
                        columns[column] = value;
                    }
                }
            }
        }
        if (selected === null) {
            return { value: columns };
        }
        // The platform names every column that was asked for; an empty one is null.
        const reply: TextRow = { [COLUMN.id]: id };
        for (const column of selected) {
            reply[column] = columns[column] ?? null;
        }
        return { value: reply };
    }

    private remove(entityType: string, id: string): Reply<unknown> {
        const row = this.rows.get(id);
        if (entityType !== TEXT_TABLE || row === undefined) {
            return { error: notFoundError(id) };
        }
        const ownRequest =
            row.columns[COLUMN.kind] === ROW_KIND_REQUEST && row.createdBy === this.caller && !this.actingForAnother;
        if (this.pluginActive && !ownRequest && !this.isDead(row)) {
            return { error: pluginError(CODE_PROTOCOL_DELETE, "The row is neither the caller's own request nor dead.") };
        }
        this.rows.delete(id);
        return { value: { id, entityType } };
    }

    /** Runs a call as its fault says, or plainly when none is waiting for it. */
    private deliver<T>(call: FakeCallName, id: string, work: () => Reply<T>): Promise<T> {
        const fault = this.faultFor(call, id);
        if (fault === undefined) {
            return settled(work());
        }
        // Whatever the work answers: the caller does not get it from here.
        const reply = fault.takesEffect ? work() : null;
        switch (fault.answer) {
            case "never":
                return new Promise<T>(() => undefined);
            case "transportError":
                return settled<T>({ error: transportError() });
            case "late":
                return new Promise<T>((resolve) => {
                    this.clock.setTimeout(() => {
                        // Resolving with a promise hands its outcome on, a rejection included.
                        resolve(settled<T>(reply ?? { error: transportError() }));
                    }, fault.delayMilliseconds ?? 0);
                });
        }
    }

    /** The fault that is waiting for this call, taken off the list; a standing one stays. */
    private faultFor(call: FakeCallName, id: string): FakeFault | undefined {
        const kind = this.kindById.get(id) ?? null;
        const index = this.faults.findIndex((entry) => entry.call === call && (entry.kind === null || entry.kind === kind));
        if (index >= 0) {
            return this.faults.splice(index, 1)[0]?.fault;
        }
        return kind === null ? undefined : this.standingFaults.get(kind);
    }

    private sourceFor(kind: string): FakeAnswerSource | null {
        const next = this.queued.get(kind)?.shift();
        return next ?? this.standing.get(kind) ?? null;
    }

    private kindOf(row: TextRow): string {
        const value = row[COLUMN.requestKind];
        return KIND_BY_VALUE.get(value) ?? `kind:${String(value)}`;
    }

    private expiry(): number {
        return this.clock.now() + REQUEST_TTL_MINUTES * 60_000;
    }

    private isDead(row: FakeRow): boolean {
        return row.expiresOn !== null && row.expiresOn <= this.clock.now();
    }

    private openRequestsOf(user: string): number {
        return [...this.rows.values()].filter(
            (row) => row.createdBy === user && row.columns[COLUMN.kind] === ROW_KIND_REQUEST && !this.isDead(row)
        ).length;
    }

    private log(call: FakeCallName, id: string, kind: string | null, row: TextRow | null, options: string | null): void {
        this.calls.push({ call, id, kind, row, options, at: this.clock.now(), caller: this.caller });
    }
}
