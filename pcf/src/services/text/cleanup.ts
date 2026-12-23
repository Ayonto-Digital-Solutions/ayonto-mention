/**
 * The sequence of clean-up calls one page sends.
 *
 * `settings.read` tells every field whether a clean-up run is due. The control
 * then sends `cleanup.run` in the background, outside the queues of the fields
 * and without any effect on a field. At most one sequence begins in an hour on
 * one page, whichever instance begins it; the start is kept in the memory of
 * the page. A call that says the run is not finished is followed by the next
 * after a pause, up to a fixed number of calls. A call is never sent twice.
 */
import { LIMITS } from "./contract";
import type { PageMemory } from "./pageMemory";
import { pageOffCauseOf, reactionTo } from "./reactions";
import { cleanupWantsAnotherCall } from "./requests";
import type { RequestTransport } from "./transport";
import type { Scheduler, TimerHandle } from "./webApi";

export class CleanupSequence {
    private running = false;
    private disposed = false;
    private pause: { readonly timer: TimerHandle; readonly stop: () => void } | null = null;

    constructor(
        private readonly transport: RequestTransport,
        private readonly scheduler: Scheduler,
        private readonly page: PageMemory
    ) {}

    /**
     * To be called when `settings.read` reports a run as due. Begins a
     * sequence unless the page is off or the last one began less than the
     * interval ago; whether the column is enabled plays no part.
     */
    startIfDue(): void {
        if (this.disposed || this.running || this.page.off !== null) {
            return;
        }
        const now = this.scheduler.now();
        const last = this.page.cleanupStartedAt;
        if (last !== null && now - last < LIMITS.cleanupIntervalMinutes * 60_000) {
            return;
        }
        this.page.cleanupStartedAt = now;
        this.running = true;
        void this.run();
    }

    /** Ends the sequence: no further call is sent and the pause is cut short. */
    dispose(): void {
        this.disposed = true;
        this.pause?.stop();
    }

    private async run(): Promise<void> {
        try {
            for (let call = 1; call <= LIMITS.cleanupCallsInARow; call += 1) {
                if (this.disposed || this.page.off !== null) {
                    return;
                }
                const outcome = await this.transport.send("cleanup.run", {});
                if (reactionTo("cleanup.run", outcome) === "pageOff") {
                    this.page.turnOff(pageOffCauseOf(outcome));
                    return;
                }
                // Anything but a run that is not finished ends the sequence.
                if (outcome.kind !== "done" || !cleanupWantsAnotherCall(outcome)) {
                    return;
                }
                if (call < LIMITS.cleanupCallsInARow) {
                    await this.wait(LIMITS.cleanupCallGapSeconds * 1000);
                }
            }
        } finally {
            this.running = false;
        }
    }

    private wait(milliseconds: number): Promise<void> {
        return new Promise((resolve) => {
            // Ended while the answer was on its way: no timer is set that nobody would stop.
            if (this.disposed) {
                resolve();
                return;
            }
            const stop = (): void => {
                if (this.pause?.stop === stop) {
                    this.scheduler.clearTimeout(this.pause.timer);
                    this.pause = null;
                }
                resolve();
            };
            this.pause = { timer: this.scheduler.setTimeout(stop, milliseconds), stop };
        });
    }
}
