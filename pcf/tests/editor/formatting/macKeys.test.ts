/**
 * The keys only a Mac has, in a field with formatting. The editor asks once
 * which system it is on, before anything else is loaded.
 */
import type * as State from "@codemirror/state";

import type * as Support from "../support";
import type * as Keys from "./keys";

jest.spyOn(window.navigator, "platform", "get").mockReturnValue("MacIntel");

/* eslint-disable @typescript-eslint/no-require-imports -- they have to come after the line above */
const { press, unmountAll } = require("../support") as typeof Support;
const { act, fieldAt, marked } = require("./keys") as typeof Keys;
const { EditorSelection } = require("@codemirror/state") as typeof State;
/* eslint-enable @typescript-eslint/no-require-imports */

afterEach(() => {
    unmountAll();
});

it.each(["- ‖eins", "a **bc‖** d", "a b ‖**cd** e", "# ‖Titel", "a [tag‖](…) b", "Te‖xt"])(
    "Ctrl and T, which changes places of two characters, leaves the text alone where a sign could be one of them: %j",
    (text) => {
        const view = fieldAt(text);
        // Taken, so that the browser does not do it either.
        expect(press(view, "t", { ctrlKey: true })).toBe(true);
        expect(marked(view)).toBe(text);
    },
);

it("Ctrl and T works where every sign is a character", () => {
    const view = fieldAt("a *‖b* c", { mode: "source" });
    press(view, "t", { ctrlKey: true });
    expect(marked(view)).toBe("a b*‖* c");
});

it.each([
    ["Home", {}],
    ["ArrowLeft", { metaKey: true }],
    ["A", { ctrlKey: true, keyCode: 65 }],
])("selects no further than to the start of the text: %s", (key, held) => {
    const view = fieldAt("- eins\n- zwei‖");
    press(view, key, { shiftKey: true, ...held });
    expect(marked(view)).toBe("- eins\n- ‖zwei‖");
});

it.each([
    ["# Titel‖", "# ‖Titel‖", "# N‖"],
    ["> Zitat‖", "> ‖Zitat‖", "> N‖"],
    ["- eins ‖zwei", "- ‖eins ‖zwei", "- N‖zwei"],
    ["# ‖Titel", "# ‖Titel", "# N‖Titel"],
])("Ctrl, Shift and A leave out the sign a line starts with, where the browser takes the text for the whole line: %j", (text, selected, typed) => {
    const view = fieldAt(text);
    const start = text.indexOf(" ") + 1;
    jest.spyOn(view, "moveToLineBoundary").mockReturnValue(EditorSelection.cursor(start));
    press(view, "A", { ctrlKey: true, shiftKey: true, keyCode: 65 });
    expect(marked(view)).toBe(selected);
    act(view, "'N");
    expect(marked(view)).toBe(typed);
});

it.each([
    ["Home", {}],
    ["ArrowLeft", { metaKey: true }],
])("a line that is wrapped is selected to where it goes on: %s", (key, held) => {
    const view = fieldAt("- eins zwei‖");
    jest.spyOn(view, "moveToLineBoundary").mockReturnValue(EditorSelection.cursor("- eins ".length));
    press(view, key, { shiftKey: true, ...held });
    expect(marked(view)).toBe("- eins ‖zwei‖");
});
