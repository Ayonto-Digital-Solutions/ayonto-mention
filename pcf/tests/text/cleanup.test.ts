import { LIMITS } from "../../src/services/text/contract";
import { FakeClock } from "../../src/services/text/fake/fakeClock";
import { FakeTextWebApi } from "../../src/services/text/fake/fakeTextWebApi";
import { CleanupSequence } from "../../src/services/text/cleanup";
import { sharedPageMemory } from "../../src/services/text/pageMemory";
import { RequestTransport } from "../../src/services/text/transport";
import { TextFieldController } from "../../src/textfield/textFieldController";
import { withResult } from "./support/contractFiles";
import {
    CLEANUP_FINISHED,
    CLEANUP_RUNNING,
    CLEANUP_SKIPPED,
    SETTINGS_CLEANUP_DUE,
    SETTINGS_NOT_ENABLED,
    START,
    UNANSWERED,
    USER,
    answerAsUsual,
    exception,
    input,
    loadedField,
    makeField,
    useBench,
} from "./support/harness";
import type { Bench } from "./support/harness";

const GAP = LIMITS.cleanupCallGapSeconds * 1000;
const INTERVAL = LIMITS.cleanupIntervalMinutes * 60_000;

/** A transport whose answer to a clean-up call is followed at once by what the test wants, before anybody else hears of it. */
function transportThatThen(on: Bench, then: () => void): RequestTransport {
    const transport = new RequestTransport({ api: on.api, scheduler: on.clock, newId: on.newId });
    const wrapped: Pick<RequestTransport, "send"> = {
        send: (kind, columns) => {
            const sent = transport.send(kind, columns);
            void sent.then(then);
            return sent;
        },
    };
    return wrapped as RequestTransport;
}

function cleanups(on: Bench): number {
    return new Set(on.api.callsOf("createRecord", "cleanup.run").map((call) => call.id)).size;
}

describe("the sequence of clean-up calls of a page (contract, section 8.1)", () => {
    const bench = useBench();

    beforeEach(() => {
        answerAsUsual(bench());
    });

    it("sends no call when the settings say that none is due", async () => {
        const on = bench();

        await loadedField(on);
        await on.clock.advance(INTERVAL * 2);

        expect(cleanups(on)).toBe(0);
        expect(on.page.cleanupStartedAt).toBeNull();
    });

    it("sends one call when one is due, without input, and remembers the start in the memory of the page", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", SETTINGS_CLEANUP_DUE).answerAlways("cleanup.run", CLEANUP_FINISHED);

        const field = await loadedField(on);
        await on.clock.settle();

        expect(cleanups(on)).toBe(1);
        expect(Object.keys(on.api.sent("cleanup.run")[0] ?? {}).filter((column) => !column.startsWith("ayonto_request"))).toHaveLength(5);
        expect(on.page.cleanupStartedAt).toBe(Date.parse(START));
        // It runs beside the field and changes nothing in it.
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", hints: [] });
        await on.clock.advance(INTERVAL - 1);
        expect(cleanups(on)).toBe(1);
    });

    it.each([
        ["finished", CLEANUP_FINISHED],
        ["skipped", CLEANUP_SKIPPED],
    ] as const)("sends nothing more after a call that says %s", async (_state, answer) => {
        const on = bench();
        on.api.answerAlways("settings.read", SETTINGS_CLEANUP_DUE).answerAlways("cleanup.run", answer);

        await loadedField(on);
        await on.clock.advance(GAP * LIMITS.cleanupCallsInARow * 2);

        expect(cleanups(on)).toBe(1);
        expect(on.clock.waiting).toBe(0);
    });

    it("follows a call that is not finished with the next after ten seconds, and stops at five in a row", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", SETTINGS_CLEANUP_DUE).answerAlways("cleanup.run", CLEANUP_RUNNING);

        await loadedField(on);
        await on.clock.settle();
        expect(cleanups(on)).toBe(1);
        await on.clock.advance(GAP - 1);
        expect(cleanups(on)).toBe(1);
        await on.clock.advance(1);
        expect(cleanups(on)).toBe(2);
        await on.clock.advance(GAP * (LIMITS.cleanupCallsInARow - 2));

        // The fifth call is the last one: nothing waits for a sixth.
        expect(cleanups(on)).toBe(LIMITS.cleanupCallsInARow);
        expect(on.clock.waiting).toBe(0);
        await on.clock.advance(GAP * 10);
        expect(cleanups(on)).toBe(LIMITS.cleanupCallsInARow);
        expect(on.api.callsOf("createRecord", "cleanup.run").map((call) => call.at - Date.parse(START))).toEqual([
            0,
            GAP,
            GAP * 2,
            GAP * 3,
            GAP * 4,
        ]);
        expect(on.clock.waiting).toBe(0);
    });

    it("ends the sequence with the call that says finished", async () => {
        const on = bench();
        on.api
            .answerAlways("settings.read", SETTINGS_CLEANUP_DUE)
            .answer("cleanup.run", CLEANUP_RUNNING)
            .answer("cleanup.run", CLEANUP_RUNNING)
            .answerAlways("cleanup.run", CLEANUP_FINISHED);

        await loadedField(on);
        await on.clock.advance(GAP * 10);

        expect(cleanups(on)).toBe(3);
    });

    it("begins at most one sequence in sixty minutes on a page, whichever control asks", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", SETTINGS_CLEANUP_DUE);

        await loadedField(on);
        await loadedField(on, { sourceField: "name" });
        await on.clock.advance(INTERVAL - 1);
        const third = await loadedField(on, { sourceField: "telephone1" });
        await on.clock.settle();
        expect(cleanups(on)).toBe(1);

        await on.clock.advance(1);
        await on.clock.settle();
        // Time alone starts nothing: a control has to hear that a run is due.
        expect(cleanups(on)).toBe(1);
        await third.controller.load(input({ sourceField: "telephone1" }));
        await on.clock.settle();

        expect(cleanups(on)).toBe(2);
        expect(on.page.cleanupStartedAt).toBe(Date.parse(START) + INTERVAL);
    });

    it("does not begin a second sequence while the first one is pausing", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", SETTINGS_CLEANUP_DUE).answerAlways("cleanup.run", CLEANUP_RUNNING);

        const field = await loadedField(on);
        await on.clock.advance(GAP / 2);
        await field.controller.load(input());
        await loadedField(on, { sourceField: "name" });
        await on.clock.advance(GAP * 10);

        expect(cleanups(on)).toBe(LIMITS.cleanupCallsInARow);
    });

    it("sends the call for a column that does not use the tool as well", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", withResult(SETTINGS_NOT_ENABLED, { cleanup: { lastRunOn: null, due: true } }));

        const field = await loadedField(on);
        await on.clock.settle();

        expect(field.controller.snapshot.state).toBe("notEnabled");
        expect(cleanups(on)).toBe(1);
    });

    it("sends a call once only, whatever happens to it", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", SETTINGS_CLEANUP_DUE).faultAlways("cleanup.run", UNANSWERED);

        const field = await loadedField(on);
        await on.clock.advance(INTERVAL - 1);

        expect(on.api.callsOf("createRecord", "cleanup.run")).toHaveLength(1);
        expect(on.api.callsOf("retrieveRecord", "cleanup.run")).toHaveLength(0);
        expect(field.controller.snapshot).toMatchObject({ state: "formatted", hints: [] });
    });

    it("does not hold up the field: the field is loaded while the call is still unanswered", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", SETTINGS_CLEANUP_DUE).faultAlways("cleanup.run", UNANSWERED);

        const field = await loadedField(on);

        expect(field.controller.snapshot.state).toBe("formatted");
        expect(on.api.sentKinds).toEqual(["settings.read", "cleanup.run", "field.read"]);
    });

    it("turns the page off, and stops, when a call ends with a code that says so", async () => {
        const on = bench();
        on.api
            .answerAlways("settings.read", SETTINGS_CLEANUP_DUE)
            .answer("cleanup.run", CLEANUP_RUNNING)
            .answer("cleanup.run", exception("KEY_INDEX_INACTIVE"));

        const field = await loadedField(on);
        await on.clock.advance(GAP * 10);

        expect(cleanups(on)).toBe(2);
        expect(on.page.off).toEqual({ pluginInactive: false, code: "KEY_INDEX_INACTIVE" });
        expect(field.controller.snapshot.state).toBe("unavailable");
    });

    it("sends no further call once the page was turned off during the pause", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", SETTINGS_CLEANUP_DUE).answerAlways("cleanup.run", CLEANUP_RUNNING);

        await loadedField(on);
        await on.clock.advance(GAP / 2);
        on.page.turnOff({ pluginInactive: true, code: null });
        await on.clock.advance(GAP * 10);

        expect(cleanups(on)).toBe(1);
    });

    it("sends no call on a page that is off", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", SETTINGS_CLEANUP_DUE);
        on.page.turnOff({ pluginInactive: true, code: null });

        const field = await loadedField(on);
        await on.clock.advance(INTERVAL * 2);

        expect(on.api.calls).toEqual([]);
        expect(field.controller.snapshot.state).toBe("pluginInactive");
    });

    it("stops with the control that began it: the pause is cut short and nothing more is sent", async () => {
        const on = bench();
        on.api.answerAlways("settings.read", SETTINGS_CLEANUP_DUE).answerAlways("cleanup.run", CLEANUP_RUNNING);
        const field = makeField(on);
        await field.controller.load(input());
        await on.clock.advance(GAP / 2);

        expect(on.clock.waiting).toBe(1);
        field.controller.dispose();
        expect(on.clock.waiting).toBe(0);
        await on.clock.advance(GAP * 10);

        expect(cleanups(on)).toBe(1);
    });
});

describe("a sequence that is ended while the answer to a call is on its way to it", () => {
    const bench = useBench();

    it("sets no pause nobody would cut short, and sends nothing more", async () => {
        const on = bench();
        on.api.answerAlways("cleanup.run", CLEANUP_RUNNING);
        let sequence: CleanupSequence | null = null;
        // The sequence is ended in the very turn its call is answered, before it goes on.
        sequence = new CleanupSequence(
            transportThatThen(on, () => sequence?.dispose()),
            on.clock,
            on.page
        );

        sequence.startIfDue();
        await on.clock.settle();

        expect(cleanups(on)).toBe(1);
        expect(on.clock.waiting).toBe(0);
        await on.clock.advance(GAP * LIMITS.cleanupCallsInARow);
        expect(cleanups(on)).toBe(1);
    });
});

describe("a sequence on a page that is turned off while it pauses", () => {
    const bench = useBench();

    it("sends nothing more, also when no control is there to end it", async () => {
        const on = bench();
        on.api.answerAlways("cleanup.run", CLEANUP_RUNNING);
        const transport = new RequestTransport({ api: on.api, scheduler: on.clock, newId: on.newId });
        const sequence = new CleanupSequence(transport, on.clock, on.page);

        sequence.startIfDue();
        await on.clock.advance(GAP / 2);
        expect(cleanups(on)).toBe(1);
        on.page.turnOff({ pluginInactive: true, code: null });
        await on.clock.advance(GAP * LIMITS.cleanupCallsInARow);

        expect(cleanups(on)).toBe(1);
        expect(on.clock.waiting).toBe(0);
    });
});

describe("the memory the controls of a page share by default", () => {
    it("is the one of the module: a page that is off is off for every control that names no other", async () => {
        const clock = new FakeClock(START);
        const api = new FakeTextWebApi(clock, { caller: USER });
        const first = new TextFieldController({ api, scheduler: clock });
        const second = new TextFieldController({ api, scheduler: clock });

        expect(sharedPageMemory.off).toBeNull();
        sharedPageMemory.turnOff({ pluginInactive: true, code: null });
        await first.load(input());
        await second.load(input({ sourceField: "name" }));

        expect(first.snapshot.state).toBe("pluginInactive");
        expect(second.snapshot.state).toBe("pluginInactive");
        expect(api.calls).toEqual([]);
        first.dispose();
        second.dispose();
    });
});
