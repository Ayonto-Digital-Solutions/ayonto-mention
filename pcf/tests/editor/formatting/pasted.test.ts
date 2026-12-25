/** Text that is pasted or dropped into formatted text, or over a part of it. */
import { undo } from "@codemirror/commands";

import { toPlainText } from "../../../src/domain/plainText";
import { MARKDOWN_TYPE } from "../../../src/editor/clipboard";
import { docOf, mount, paste, unmountAll } from "../support";
import { act, afterOne, fieldAt, marked } from "./keys";

afterEach(unmountAll);

describe("pasting plain text", () => {
    test.each([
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
    ])("%s", (_where, before, step, expected) => {
        expect(afterOne(before, step)).toBe(expected);
    });

    test("over a sign alone, which nobody sees, takes nothing away", () => {
        expect(afterOne("‖*‖gh* x", "§neu")).toBe("neu‖*gh* x");
        expect(afterOne("‖[‖st](…) x", "§neu")).toBe("neu‖[st](…) x");
    });
});

describe("pasting what was copied with its formatting", () => {
    const pasted = (before: string, markdown: string): string => {
        const view = fieldAt(before);
        paste(view, { "text/plain": toPlainText(markdown), [MARKDOWN_TYPE]: markdown });
        const result = marked(view);
        undo(view);
        expect(docOf(view)).toBe(docOf(fieldAt(before)));
        return result;
    };

    test.each([
        ["the text of a link", "Siehe [‖Preis‖](…) dazu", "**Neu**", "Siehe [**Neu**‖](…) dazu"],
        ["all of a link", "Siehe ‖[Preis](…)‖ dazu", "**Neu**", "Siehe [**Neu**‖](…) dazu"],
        ["all of a link in an item", "- ‖[Preis](…)‖", "Neu", "- [Neu‖](…)"],
        ["all of a link, with another one", "Siehe ‖[Preis](…)‖ dazu", "[Neu](https://example.org/)", "Siehe [Neu](https://example.org/)‖ dazu"],
        ["the text of a link, with an address", "Siehe [‖Preis‖](…) dazu", "https://example.org/", "Siehe https://example.org/‖ dazu"],
        ["a heading and its line break", "‖# Titel\n‖Text", "**Neu**", "# **Neu**‖\nText"],
        ["the text of a link, italic in the middle of a word", "Siehe [‖Preis‖](…) dazu", "Vor*ab*preis", "Siehe [Vor*ab*preis‖](…) dazu"],
        ["all of a link, italic in the middle of a word", "Siehe ‖[Preis](…)‖ dazu", "Vor*ab*preis", "Siehe [Vor*ab*preis‖](…) dazu"],
        ["all of a link, with two paragraphs", "- ‖[Preis](…)‖\n- b", "**x**\n\ny", "- **x**\n\n  y‖\n- b"],
        ["the start of a heading, with another one", "‖# Ti‖tel\nText", "# Neu", "# Neu‖tel\nText"],
    ])("over %s", (_what, before, markdown, expected) => {
        expect(pasted(before, markdown)).toBe(expected);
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
