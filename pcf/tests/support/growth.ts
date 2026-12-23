/**
 * How the time a piece of work takes grows with its input — measured against
 * itself, not against a clock.
 *
 * A limit in seconds says something about the machine and about what else it
 * is doing: it fails on a busy machine and passes on a fast one, whatever the
 * code does. Comparing the work with itself on eight times the input says
 * something about the code. Work that grows with its input takes eight times
 * as long, work that grows with the square of it sixty-four times.
 *
 * And a run is charged the time the processor spent on this process or the
 * time that passed, whichever is less. On a busy machine the process waits for
 * its turn, and the waiting passes without being spent. Where the processor
 * time says more than the work took — other threads of the process tidy up
 * memory meanwhile — or is counted in steps too coarse to say anything, as on
 * Windows, the time that passed is the better measure.
 *
 * Where the work can be counted in steps, count the steps instead: a count is
 * the same on every machine.
 */

/** How many times larger the large input is than the small one. */
export const TIMES_LARGER = 8;

/**
 * The most that eight times the input may cost. Three times what growing with
 * the input costs, which leaves room for a machine that is busy with something
 * else, and still far below what growing with its square costs.
 */
export const NEARLY_LINEAR = 24;

/** The shortest of several runs, in milliseconds: what the work takes when nothing gets in its way. */
export function shortest(work: () => void, attempts: number): number {
    let best = Infinity;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
        const started = performance.now();
        const spentBefore = process.cpuUsage();
        work();
        const spent = process.cpuUsage(spentBefore);
        const passed = performance.now() - started;
        const processor = (spent.user + spent.system) / 1000;
        best = Math.min(best, processor > 0 ? Math.min(passed, processor) : passed);
    }
    return best;
}

/**
 * How many times longer the work takes on eight times the input.
 *
 * Both sides are measured several times and the shortest run counts, so that
 * an interruption does not decide the answer. The small input is measured
 * before and after the large one, so that a machine that gets busier or
 * quieter on the way does not decide it either.
 */
export function growth(work: (size: number) => void, size: number): number {
    // Once without the clock: the first run pays for getting the code ready.
    work(size);
    const before = shortest(() => work(size), 3);
    const large = shortest(() => work(size * TIMES_LARGER), 3);
    const after = shortest(() => work(size), 3);
    const small = Math.min(before, after);
    if (small <= 0 || large <= 0) {
        // A size too small to be measured must not pass for work that does not grow.
        throw new Error("The work takes no time that can be measured. Compare larger inputs.");
    }
    return large / small;
}
