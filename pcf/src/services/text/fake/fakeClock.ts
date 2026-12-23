/**
 * A clock that only moves when it is told to.
 *
 * It is the scheduler of the control and the time of the fake Web API in one,
 * so a test can let 30 seconds pass without waiting for them, and no test
 * reads the system's clock. Not part of the shipped bundle.
 */
import type { Scheduler, TimerHandle } from "../webApi";

interface Timer {
    readonly id: number;
    readonly at: number;
    readonly callback: () => void;
}

/** Node's way to wait for one turn of the event loop. A browser has none, and jsdom neither. */
const { setImmediate: nextTurn } = globalThis as { readonly setImmediate?: (callback: () => void) => unknown };

/** Lets everything that is ready to run do so: promises first, then one turn of the event loop. */
function settle(): Promise<void> {
    return new Promise((resolve) => {
        if (nextTurn === undefined) {
            globalThis.setTimeout(resolve, 0);
        } else {
            nextTurn(resolve);
        }
    });
}

export class FakeClock implements Scheduler {
    private time: number;
    private nextId = 1;
    private timers: Timer[] = [];

    /** @param start The time the clock begins at: milliseconds, or an ISO 8601 text. */
    constructor(start: number | string = 0) {
        this.time = typeof start === "string" ? Date.parse(start) : start;
    }

    now(): number {
        return this.time;
    }

    setTimeout(callback: () => void, milliseconds: number): TimerHandle {
        const timer: Timer = { id: this.nextId, at: this.time + Math.max(0, milliseconds), callback };
        this.nextId += 1;
        this.timers.push(timer);
        return timer.id;
    }

    clearTimeout(handle: TimerHandle): void {
        this.timers = this.timers.filter((timer) => timer.id !== handle);
    }

    /** How many timers are waiting. */
    get waiting(): number {
        return this.timers.length;
    }

    /** Lets everything run that can run without the clock moving. */
    async settle(): Promise<void> {
        await settle();
    }

    /**
     * Puts the clock forward. Every timer that falls due on the way is run at
     * its own time and in order, and after each one everything it set off is
     * left to settle — so a timer that starts another one inside the stretch
     * sees that one run too.
     */
    async advance(milliseconds: number): Promise<void> {
        const target = this.time + milliseconds;
        await settle();
        for (;;) {
            const due = this.timers
                .filter((timer) => timer.at <= target)
                .sort((left, right) => left.at - right.at || left.id - right.id)[0];
            if (due === undefined) {
                break;
            }
            this.timers = this.timers.filter((timer) => timer !== due);
            this.time = Math.max(this.time, due.at);
            due.callback();
            await settle();
        }
        this.time = target;
        await settle();
    }
}
