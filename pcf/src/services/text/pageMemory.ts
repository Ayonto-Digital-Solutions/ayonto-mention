/**
 * What the instances of the control on one page share: the mark that the page
 * is off, the start of the last sequence of clean-up calls, and one queue per
 * field.
 *
 * It lives in the memory of this module and nowhere else — not in
 * `sessionStorage`, not in `localStorage`. It is gone with the page, which is
 * what "until the page is loaded again" means. That the instances of a form do
 * share this module, and that it outlives a change of form, is an assumption
 * about the platform no test here can prove (check list).
 */

/**
 * Why nothing is sent on this page any more: the plug-in is not active, or a
 * request ended with a code that says the whole tool cannot answer.
 */
export interface PageOffCause {
    readonly pluginInactive: boolean;
    /** The code that turned the page off; null when the plug-in is not active. */
    readonly code: string | null;
}

/** Runs tasks one after the other, in the order they were given. */
export interface FieldQueue {
    /**
     * Adds a task. The promise settles with the task's own outcome; a task
     * that fails does not hold up the ones behind it.
     */
    enqueue<T>(task: () => Promise<T>): Promise<T>;
}

export interface PageMemory {
    /** Why the page is off, or null while it is on. */
    readonly off: PageOffCause | null;
    /** Turns the page off. The first cause stays; it cannot be turned on again. */
    turnOff(cause: PageOffCause): void;
    /** Calls `listener` once when the page is turned off. Returns how to stop listening. */
    onOff(listener: (cause: PageOffCause) => void): () => void;
    /** The queue of one field: requests of one field run one after the other. */
    queueOf(fieldKey: string): FieldQueue;
    /** When the last sequence of clean-up calls began, by the scheduler's clock; null: never. */
    cleanupStartedAt: number | null;
}

function createQueue(onIdle: () => void): FieldQueue {
    let tail: Promise<unknown> = Promise.resolve();
    let waiting = 0;
    return {
        enqueue<T>(task: () => Promise<T>): Promise<T> {
            waiting += 1;
            const run = async (): Promise<T> => {
                try {
                    return await task();
                } finally {
                    waiting -= 1;
                    if (waiting === 0) {
                        onIdle();
                    }
                }
            };
            // The task starts when everything before it has ended, however it ended.
            const result = tail.then(run, run);
            tail = result.then(
                () => undefined,
                () => undefined
            );
            return result;
        },
    };
}

/** A page memory of its own. The control uses the shared one; tests make theirs. */
export function createPageMemory(): PageMemory {
    let off: PageOffCause | null = null;
    const listeners = new Set<(cause: PageOffCause) => void>();
    const queues = new Map<string, FieldQueue>();

    return {
        get off(): PageOffCause | null {
            return off;
        },
        turnOff(cause: PageOffCause): void {
            if (off !== null) {
                return;
            }
            off = cause;
            for (const listener of [...listeners]) {
                listener(cause);
            }
            listeners.clear();
        },
        onOff(listener: (cause: PageOffCause) => void): () => void {
            if (off !== null) {
                listener(off);
                return () => undefined;
            }
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
        queueOf(fieldKey: string): FieldQueue {
            const existing = queues.get(fieldKey);
            if (existing !== undefined) {
                return existing;
            }
            // A queue nobody waits in is dropped, so the map does not grow with every record.
            const created = createQueue(() => {
                if (queues.get(fieldKey) === created) {
                    queues.delete(fieldKey);
                }
            });
            queues.set(fieldKey, created);
            return created;
        },
        cleanupStartedAt: null,
    };
}

/**
 * The memory of this page: every instance of the control that names no other
 * one shares it.
 */
export const sharedPageMemory: PageMemory = createPageMemory();
