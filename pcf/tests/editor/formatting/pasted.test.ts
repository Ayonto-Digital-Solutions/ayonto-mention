/** Text that is pasted or dropped into formatted text, or over a part of it. */
import { undo } from "@codemirror/commands";

import { docOf, mount, unmountAll } from "../support";
import { act, afterOne, fieldAt, marked } from "./keys";

afterEach(unmountAll);

describe("pasting plain text", () => {
    test.each([
        ["into bold text", "**a‖b**", "§neu", "**aneu‖b**"],
        ["two paragraphs into bold text", "**a‖b**", "§x\n\ny", "**ax**\n\n**y‖b**"],
        ["two paragraphs into italic text", "*a‖b*", "§x\n\ny", "*ax*\n\n*y‖b*"],
        ["two paragraphs into code", "`a‖b`", "§x\n\ny", "`ax`\n\n`y‖b`"],
        ["two paragraphs into struck text", "~~a‖b~~", "§x\n\ny", "~~ax~~\n\n~~y‖b~~"],
        ["two paragraphs into marked text", "==a‖b==", "§x\n\ny", "==ax==\n\n==y‖b=="],
        ["two paragraphs into a link", "[a‖b](…)", "§x\n\ny", "[ax](…)\n\n[y‖b](…)"],
        ["over the start of it", "‖x **g‖h** x", "§neu", "neu‖**h** x"],
        ["over the start of italic text", "‖x *g‖h* x", "§neu", "neu‖*h* x"],
        ["over the end of it", "x **g‖h** x‖", "§neu", "x **gneu‖**"],
        ["over the start of a link", "‖x [g‖h](…) x", "§neu", "neu‖[h](…) x"],
        ["over all of it", "x **‖gh‖** x", "§neu", "x **neu‖** x"],
    ])("%s", (_where, before, step, expected) => {
        expect(afterOne(before, step)).toBe(expected);
    });

    test("over a sign alone, which nobody sees, takes nothing away", () => {
        expect(afterOne("‖*‖gh* x", "§neu")).toBe("neu‖*gh* x");
        expect(afterOne("‖[‖st](…) x", "§neu")).toBe("neu‖[st](…) x");
    });
});

test("dropping text into bold text is the same", () => {
    const view = mount("**ab** c");
    view.dispatch({ changes: { from: 3, insert: "x\n\ny" }, selection: { anchor: 7 }, userEvent: "input.drop" });
    expect(docOf(view)).toBe("**ax**\n\n**yb** c");
    undo(view);
    expect(docOf(view)).toBe("**ab** c");
});

test("in the source what is pasted changes nothing around it", () => {
    const view = fieldAt("**a‖b**", { mode: "source" });
    act(view, "§x\n\ny");
    expect(marked(view)).toBe("**ax\n\ny‖b**");
});
