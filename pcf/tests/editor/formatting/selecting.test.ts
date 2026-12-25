/** Selecting with the keyboard: a key adds something that is shown, never a sign alone. */
import { press, unmountAll } from "../support";
import { act, after, afterOne, fieldAt, marked } from "./keys";

afterEach(unmountAll);

test.each([
    ["at the start of an item the line break in front of it", "a\n- ‖b", "Shift+ArrowLeft", "a‖\n- ‖b"],
    ["at the start of a task as well", "a\n- [ ] ‖b", "Shift+ArrowLeft", "a‖\n- [ ] ‖b"],
    ["at the end of a line the line break and no sign of the next", "- a‖\n- [ ] b", "Shift+ArrowRight", "- a‖\n‖- [ ] b"],
    ["the first letter of italic text", "‖*gh* x", "Shift+ArrowRight", "‖*g‖h* x"],
    ["the first letter of code", "‖`gh` x", "Shift+ArrowRight", "‖`g‖h` x"],
    ["the last letter of italic text", "x *gh*‖ x", "Shift+ArrowLeft", "x *g‖h*‖ x"],
    ["the last letter of a link", "x [ab](…)‖ c", "Shift+ArrowLeft", "x [a‖b](…)‖ c"],
])("adds %s", (_what, before, key, expected) => {
    const view = fieldAt(before);
    act(view, key);
    expect(marked(view)).toBe(expected);
});

test.each([
    ["- a\n- ‖b", "Backspace", "- a‖b"],
    ["a\n- [ ] ‖b", "Backspace", "a‖b"],
    ["‖*gh* x", "'a", "a‖*h* x"],
    ["‖*gh* x", "Enter", "\n*‖h* x"],
])("what was selected from %j is replaced as it is shown by %s", (before, key, expected) => {
    expect(after(before, before.startsWith("‖") ? "Shift+ArrowRight" : "Shift+ArrowLeft", key)).toBe(expected);
});

test.each([
    ["- a‖\n- ‖[ ] b", "'x", "- ax‖b"],
    ["-‖ ‖b", "Backspace", "- ‖b"],
    ["- [ ]‖ ‖b", "Backspace", "- [ ] ‖b"],
    ["-‖ ‖[ ] b", "'x", "- [ ] x‖b"],
])("a selection that ends between signs, as a mouse can make it, breaks none of them: %j", (before, key, expected) => {
    expect(afterOne(before, key)).toBe(expected);
});

test("Ctrl and Backspace behind a blank a task starts with take the blank and not the box", () => {
    expect(after("- [ ] ‖ab", "' ", "Ctrl+Backspace")).toBe("- [ ] ‖ab");
});

test.each([
    ["a\n- [‖c](…)", "a‖\n- [c](…)"],
    ["a\n- `‖c`", "a‖\n- `c`"],
    ["a\n# *‖h*", "a‖\n# *h*"],
])("one arrow leads out of a line that starts with formatted text or a link: %j", (before, expected) => {
    expect(after(before, "ArrowLeft")).toBe(expected);
});

test.each([
    ["- eins\n- zwei‖", "- eins\n- N‖"],
    ["- [x] eins‖", "- [x] N‖"],
    ["1. eins\n2. zw‖ei", "1. eins\n2. N‖ei"],
    ["# Titel‖", "# N‖"],
    ["> eins‖", "> N‖"],
    ["Text‖", "N‖"],
])("Shift and Home select to the start of the text, not of the line: %j", (before, expected) => {
    expect(after(before, "Shift+Home", "'N")).toBe(expected);
    expect(after(before, "Shift+Home", "Shift+Home", "'N")).toBe(expected);
});

test.each([
    ["# ‖Titel", "Shift+ArrowLeft"],
    ["**‖ab**", "Shift+ArrowLeft"],
    ["- [ ] ‖ab", "Shift+ArrowLeft"],
    ["**ab‖**", "Shift+ArrowRight"],
    ["[ab‖](…)", "Shift+ArrowRight"],
])("at either end of the text there is nothing left to select: %j and %s", (before, key) => {
    expect(after(before, key)).toBe(before);
});

test("with the signs shown Shift and Home select the whole line", () => {
    const view = fieldAt("- eins‖", { mode: "source" });
    act(view, "Shift+Home");
    expect(marked(view)).toBe("‖- eins‖");
});

test("Ctrl and T is left to the browser where it opens a tab", () => {
    // Only a Mac changes places of two characters with it, see `macKeys.test.ts`.
    const view = fieldAt("a **bc‖** d");
    expect(press(view, "t", { ctrlKey: true })).toBe(false);
});
