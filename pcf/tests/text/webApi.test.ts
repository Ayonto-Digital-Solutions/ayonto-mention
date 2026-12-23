import { createRequestId, systemScheduler } from "../../src/services/text/webApi";

describe("what the connection takes from the platform", () => {
    describe("a new id", () => {
        const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");

        afterEach(() => {
            if (original === undefined) {
                Reflect.deleteProperty(globalThis, "crypto");
            } else {
                Object.defineProperty(globalThis, "crypto", original);
            }
        });

        function usePlatformGenerator(randomUUID: () => string): void {
            Object.defineProperty(globalThis, "crypto", { configurable: true, value: { randomUUID } });
        }

        it("comes from the platform's own generator, in lower case", () => {
            usePlatformGenerator(() => "0F8FAD5B-D9CB-469F-A165-70867728950E");

            expect(createRequestId()).toBe("0f8fad5b-d9cb-469f-a165-70867728950e");
        });

        it("is asked for anew every time", () => {
            let count = 0;
            usePlatformGenerator(() => {
                count += 1;
                return `00000000-0000-4000-8000-${String(count).padStart(12, "0")}`;
            });

            expect(createRequestId()).not.toBe(createRequestId());
            expect(count).toBe(2);
        });
    });

    describe("the scheduler of the browser", () => {
        beforeEach(() => {
            jest.useFakeTimers();
        });

        afterEach(() => {
            jest.useRealTimers();
        });

        it("runs what was set after its time, once", () => {
            const ran: string[] = [];

            systemScheduler.setTimeout(() => ran.push("late"), 300);
            jest.advanceTimersByTime(299);
            expect(ran).toEqual([]);
            jest.advanceTimersByTime(1);
            jest.advanceTimersByTime(1000);

            expect(ran).toEqual(["late"]);
        });

        it("does not run what was stopped", () => {
            const ran: string[] = [];
            const handle = systemScheduler.setTimeout(() => ran.push("stopped"), 300);

            systemScheduler.clearTimeout(handle);
            jest.advanceTimersByTime(1000);

            expect(ran).toEqual([]);
            expect(jest.getTimerCount()).toBe(0);
        });

        it("tells the time in milliseconds, and it goes forward with the clock", () => {
            const before = systemScheduler.now();

            jest.advanceTimersByTime(1500);

            expect(systemScheduler.now() - before).toBe(1500);
        });
    });
});
