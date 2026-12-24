/**
 * The keys only a Mac has, in a field that is plain text on purpose. The editor
 * asks once which system it is on, before anything else is loaded.
 */
import type * as Support from "./support";

jest.spyOn(window.navigator, "platform", "get").mockReturnValue("MacIntel");

// eslint-disable-next-line @typescript-eslint/no-require-imports -- it has to come after the line above
const { docOf, mount, press, unmountAll } = require("./support") as typeof Support;

afterEach(() => {
    unmountAll();
});

it("deletes one character with Ctrl-h, and not a whole indent", () => {
    const view = mount("eins\n        zwei", { formatting: false });
    view.dispatch({ selection: { anchor: 13 } });

    expect(press(view, "h", { ctrlKey: true })).toBe(true);

    expect(docOf(view)).toBe("eins\n       zwei");
});
