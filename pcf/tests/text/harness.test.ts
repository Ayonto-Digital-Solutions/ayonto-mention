import { watchBrowserStorage } from "./support/harness";

/**
 * The watcher every test of the connection ends with.
 *
 * There is none for rejections nobody handled: Jest fails the running test
 * itself when Node reports one, and nothing a test file registers on its copy
 * of `process` is ever called. That this holds shows whenever a guard against
 * one is taken out on purpose — the delete nobody waits for in the transport,
 * the tail of a field's queue: the tests named there fail.
 */
describe("the watcher of the browser's stores", () => {
    it("sees a store being named, read or written", () => {
        const storage = watchBrowserStorage();

        const local = globalThis.localStorage;
        local.setItem("key", "value");
        globalThis.sessionStorage.getItem("key");
        storage.stop();

        expect(storage.touched).toEqual(["localStorage", "setItem(key,value)", "sessionStorage", "getItem(key)"]);
    });

    it("leaves the stores as they were once it was stopped", () => {
        const storage = watchBrowserStorage();
        storage.stop();

        globalThis.localStorage.setItem("p6-harness", "kept");

        expect(globalThis.localStorage.getItem("p6-harness")).toBe("kept");
        expect(storage.touched).toEqual([]);
        globalThis.localStorage.removeItem("p6-harness");
    });
});
