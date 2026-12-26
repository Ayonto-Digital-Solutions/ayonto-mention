/** Text that is pasted or dropped into formatted text, or over a part of it. */
import { undo } from "@codemirror/commands";

import { MAX_TEXT_LENGTH, toPlainText } from "../../../src/domain/plainText";
import { MARKDOWN_TYPE } from "../../../src/editor/clipboard";
import * as written from "../../../src/editor/formatting/written";
import { docOf, mount, paste, take, unmountAll } from "../support";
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

test.each(["", "!code"])("a copy that is too long for the field is not read at all %s", (key) => {
    const view = fieldAt("a ‖");
    if (key !== "") {
        act(view, key);
    }
    const read = jest.spyOn(written, "readAs");
    const markdown = `\`${"x".repeat(MAX_TEXT_LENGTH)}\``;
    paste(view, { "text/plain": markdown, [MARKDOWN_TYPE]: markdown });
    expect(read.mock.calls.filter(([text]) => text === markdown)).toEqual([]);
    read.mockRestore();
});

describe("where code was chosen for what comes next", () => {
    test.each([
        ["bold text", "**neu**", "a `neu‖`"],
        ["a link", "[neu](https://example.org/)", "a `neu (https://example.org/)‖`"],
        ["two lines of a list", "- x\n- **y**", "a • x\n• y‖"],
        ["code and more", "`neu` x", "a `neu x‖`"],
    ])("what is pasted is nothing but text: %s", (_what, markdown, expected) => {
        const view = fieldAt("a ‖");
        act(view, "!code");
        paste(view, { "text/plain": toPlainText(markdown), [MARKDOWN_TYPE]: markdown });
        expect(marked(view)).toBe(expected);
    });

    test.each(["`neu`", "[`neu`](https://example.org/)", "`neu` `x`"])("a copy that is code already is what it was: %s", (markdown) => {
        const view = fieldAt("a ‖");
        act(view, "!code");
        paste(view, { "text/plain": toPlainText(markdown), [MARKDOWN_TYPE]: markdown });
        expect(docOf(view)).toBe(`a ${markdown}`);
    });

    test("so it is when it comes from a page", () => {
        const view = fieldAt("a ‖");
        act(view, "!code");
        paste(view, { "text/plain": "neu x", "text/html": "<p><b>neu</b> x</p>" });
        expect(marked(view)).toBe("a `neu x‖`");
    });
});

describe("what is cut and pasted again at once", () => {
    test.each([
        "‖Bitte **sofort‖** melden",
        "‖ab*cd‖*",
        "‖ab~~cd‖~~ ef",
        "‖Siehe `x‖`",
        "`‖x` und `y‖`",
        "**‖x** und **y‖**",
        "**‖x** und *y‖*",
        "**‖Bitte‖** sofort",
        "a `b ‖c‖ d`",
        "- [ ] ‖Bitte ==sofort‖==",
        "a **‖ist Prei*s*‖** b",
        "a **‖2 * 3‖** b",
        "a **‖x_y‖** b_",
        "a **‖ist [Prei*s‖*](…)** b",
        "a **ist ~~[‖eins](…)~~[*zwei‖*](https://example.org/)** b",
        "a [`‖Preis‖`](…) b",
    ])("is what it was: %j", async (text) => {
        const view = fieldAt(text);
        paste(view, await take(view, "cut"));
        expect(docOf(view)).toBe(docOf(fieldAt(text)));
    });

    test("another copy with signs that would end the formatting is put into it as text", async () => {
        const view = fieldAt("a **‖b‖** c");
        await take(view, "cut");
        paste(view, { "text/plain": "x**y", [MARKDOWN_TYPE]: "x**y" });
        expect(marked(view)).toBe("a **x\\*\\*y‖** c");
    });

    test.each([
        ["goes on in the formatting all of it had", "a **b ‖c‖ d**", "a **b x‖ d**"],
        ["also at its end", "a **‖b‖** c", "a **x‖** c"],
        ["is plain where only a part of it had one", "a ‖b **c‖** d", "a x‖ d"],
        ["is plain where that was at the start", "a **‖b** c‖ d", "a x‖ d"],
    ])("what is typed in its place %s", async (_how, before, expected) => {
        const view = fieldAt(before);
        await take(view, "cut");
        act(view, "'x");
        expect(marked(view)).toBe(expected);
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
