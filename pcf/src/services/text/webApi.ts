/**
 * What the connection to the tool table needs from the outside: three calls of
 * the Web API, a clock with timers, and a source of ids.
 *
 * `context.webAPI` of the component framework fits `TextWebApi` as it is. The
 * interface is spelled out here so that nothing below it depends on the
 * framework's types, and so that the tests can put a fake in its place.
 */

/** A row as the Web API takes and returns it. */
export type TextRow = Record<string, unknown>;

/**
 * The three calls the control uses. It never changes a row and never queries
 * several: the plug-in refuses the first, and the second never carries a
 * computed result.
 */
export interface TextWebApi {
    createRecord(entityType: string, data: TextRow): Promise<unknown>;
    retrieveRecord(entityType: string, id: string, options?: string): Promise<TextRow>;
    deleteRecord(entityType: string, id: string): Promise<unknown>;
}

/** What a timer was started as; only good for stopping it. */
export type TimerHandle = unknown;

/**
 * Time, as the control sees it. Every wait goes through this, so a test can
 * put the clock forward instead of waiting, and no test reads the system's.
 */
export interface Scheduler {
    setTimeout(callback: () => void, milliseconds: number): TimerHandle;
    clearTimeout(handle: TimerHandle): void;
    /** Milliseconds since some fixed point. Only differences are used. */
    now(): number;
}

/** The scheduler of the browser. */
export const systemScheduler: Scheduler = {
    setTimeout: (callback, milliseconds) => globalThis.setTimeout(callback, milliseconds),
    clearTimeout: (handle) => {
        globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>);
    },
    now: () => Date.now(),
};

/**
 * A new request id or draft id: a version 4 UUID from the platform's own
 * generator, lower case. It carries no content and is not a secret.
 */
export function createRequestId(): string {
    return globalThis.crypto.randomUUID().toLowerCase();
}
