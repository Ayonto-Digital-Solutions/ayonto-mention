import { createPageMemory, sharedPageMemory } from "../../src/services/text/pageMemory";
import type { PageOffCause } from "../../src/services/text/pageMemory";

const PLUGIN_INACTIVE: PageOffCause = { pluginInactive: true, code: null };
const KEY_INDEX: PageOffCause = { pluginInactive: false, code: "KEY_INDEX_INACTIVE" };

/** A task that ends when the test says so. */
function gate(): { readonly task: () => Promise<void>; open(): void; fail(): void; started: boolean } {
    let open: () => void = () => undefined;
    let fail: () => void = () => undefined;
    const done = new Promise<void>((resolve, reject) => {
        open = resolve;
        fail = () => reject(new Error("the task failed"));
    });
    const result = {
        started: false,
        task: () => {
            result.started = true;
            return done;
        },
        open: () => open(),
        fail: () => fail(),
    };
    return result;
}

async function turn(): Promise<void> {
    for (let index = 0; index < 5; index += 1) {
        await Promise.resolve();
    }
}

describe("the memory the controls of one page share", () => {
    describe("page off", () => {
        it("is on until it is turned off, and keeps the first cause", () => {
            const page = createPageMemory();
            expect(page.off).toBeNull();

            page.turnOff(KEY_INDEX);
            page.turnOff(PLUGIN_INACTIVE);

            expect(page.off).toEqual(KEY_INDEX);
        });

        it("tells everybody who listens, once", () => {
            const page = createPageMemory();
            const heard: PageOffCause[] = [];
            page.onOff((cause) => heard.push(cause));
            page.onOff((cause) => heard.push(cause));

            page.turnOff(PLUGIN_INACTIVE);
            page.turnOff(KEY_INDEX);

            expect(heard).toEqual([PLUGIN_INACTIVE, PLUGIN_INACTIVE]);
        });

        it("tells nobody who stopped listening", () => {
            const page = createPageMemory();
            const heard: PageOffCause[] = [];
            const stop = page.onOff((cause) => heard.push(cause));

            stop();
            stop();
            page.turnOff(PLUGIN_INACTIVE);

            expect(heard).toEqual([]);
        });

        it("tells at once who begins to listen on a page that is off", () => {
            const page = createPageMemory();
            page.turnOff(KEY_INDEX);
            const heard: PageOffCause[] = [];

            const stop = page.onOff((cause) => heard.push(cause));

            expect(heard).toEqual([KEY_INDEX]);
            expect(() => stop()).not.toThrow();
        });
    });

    describe("the queue of a field", () => {
        it("runs the tasks of one field one after the other, in the order they came", async () => {
            const page = createPageMemory();
            const first = gate();
            const second = gate();
            const order: string[] = [];

            const one = page.queueOf("account|a|description").enqueue(first.task).then(() => order.push("first"));
            const two = page.queueOf("account|a|description").enqueue(second.task).then(() => order.push("second"));
            await turn();
            expect([first.started, second.started]).toEqual([true, false]);

            second.open();
            await turn();
            expect(second.started).toBe(false);
            first.open();
            await Promise.all([one, two]);

            expect(order).toEqual(["first", "second"]);
        });

        it("lets different fields run at the same time", async () => {
            const page = createPageMemory();
            const first = gate();
            const second = gate();

            const one = page.queueOf("account|a|description").enqueue(first.task);
            const two = page.queueOf("account|a|name").enqueue(second.task);
            await turn();

            expect([first.started, second.started]).toEqual([true, true]);
            first.open();
            second.open();
            await Promise.all([one, two]);
        });

        it("hands the outcome of a task to who gave it, and goes on after one that failed", async () => {
            const page = createPageMemory();
            const failing = gate();
            const queue = page.queueOf("account|a|description");

            const one = queue.enqueue(failing.task);
            const two = queue.enqueue(() => Promise.resolve("done"));
            failing.fail();

            await expect(one).rejects.toThrow("the task failed");
            await expect(two).resolves.toBe("done");
        });

        it("leaves no error unhandled when the last task of a queue failed", async () => {
            const page = createPageMemory();
            const failing = gate();

            const only = page.queueOf("account|a|description").enqueue(failing.task);
            failing.fail();
            await expect(only).rejects.toThrow("the task failed");

            // Jest fails this test when Node reports a rejection nobody handled in these turns.
            await new Promise((resolve) => setTimeout(resolve, 0));
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(page.queueOf("account|a|description")).toBeDefined();
        });

        it("goes on after a task that throws before it returns a promise", async () => {
            const page = createPageMemory();
            const queue = page.queueOf("account|a|description");

            const one = queue.enqueue(() => {
                throw new Error("thrown at once");
            });
            const two = queue.enqueue(() => Promise.resolve("done"));

            await expect(one).rejects.toThrow("thrown at once");
            await expect(two).resolves.toBe("done");
        });

        it("keeps no queue nobody waits in, so the memory does not grow with every record", async () => {
            const page = createPageMemory();
            const waiting = gate();
            const queue = page.queueOf("account|a|description");
            const pending = queue.enqueue(waiting.task);

            expect(page.queueOf("account|a|description")).toBe(queue);
            waiting.open();
            await pending;

            expect(page.queueOf("account|a|description")).not.toBe(queue);
        });
    });

    describe("the changes of the user", () => {
        const FIELD = "account|a|description";

        it("count up over the page, whichever field and control they are made in", () => {
            const page = createPageMemory();
            expect(page.changes).toBe(0);

            expect([page.countChange(), page.countChange()]).toEqual([1, 2]);

            expect(page.changes).toBe(2);
        });

        it("are overtaken once something was sent for the field that holds a later one", () => {
            const page = createPageMemory();
            const older = page.countChange();
            const newer = page.countChange();
            // Nothing was sent yet: what is sent first is not older than anything.
            expect(page.isOvertaken(FIELD, older)).toBe(false);

            page.noteSent(FIELD, newer);

            expect(page.isOvertaken(FIELD, older)).toBe(true);
            expect(page.isOvertaken(FIELD, newer)).toBe(false);
            expect(page.isOvertaken("account|a|name", older)).toBe(false);
        });

        it("stay overtaken when an older one is sent all the same", () => {
            const page = createPageMemory();
            page.noteSent(FIELD, 2);

            page.noteSent(FIELD, 1);

            expect(page.isOvertaken(FIELD, 1)).toBe(true);
        });
    });

    describe("who was picked in a field", () => {
        const FIELD = "account|1|description";
        const dana = { name: "Dana Winter", userId: "55555555-5555-4555-8555-555555555555" };
        const kim = { name: "Kim Sommer", userId: "66666666-6666-4666-8666-666666666666" };

        it("is known for that field alone, the last one first, until it is left", () => {
            const page = createPageMemory();
            expect(page.pickedIn(FIELD)).toEqual([]);

            page.notePicked(FIELD, dana);
            page.notePicked(FIELD, kim);

            expect(page.pickedIn(FIELD)).toEqual([kim, dana]);
            expect(page.pickedIn(`${FIELD}2`)).toEqual([]);

            page.forgetPicked(FIELD);

            expect(page.pickedIn(FIELD)).toEqual([]);
        });

        it("is the one picked last, where two have the same name", () => {
            const page = createPageMemory();
            page.notePicked(FIELD, dana);

            page.notePicked(FIELD, { ...dana, userId: kim.userId });

            expect(page.pickedIn(FIELD)).toEqual([{ ...dana, userId: kim.userId }]);
        });
    });

    describe("the clean-up", () => {
        it("has not begun on a new page, and remembers when it did", () => {
            const page = createPageMemory();
            expect(page.cleanupStartedAt).toBeNull();

            page.cleanupStartedAt = 42;

            expect(page.cleanupStartedAt).toBe(42);
        });
    });

    it("is one for the module and separate for whoever makes their own", () => {
        const own = createPageMemory();

        own.cleanupStartedAt = 1;

        expect(sharedPageMemory).not.toBe(own);
        expect(createPageMemory().cleanupStartedAt).toBeNull();
    });
});
