/** Text that is pasted or dropped into formatted text, or over a part of it. */
import { undo } from "@codemirror/commands";
import { StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { MAX_TEXT_LENGTH, toPlainText } from "../../../src/domain/plainText";
import { MARKDOWN_TYPE } from "../../../src/editor/clipboard";
import { editorNotice } from "../../../src/editor/fieldState";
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

describe("a link from a page over a line that is selected together with its line break", () => {
    test.each([
        ["a quote", "> ‖[Preis](…)\n‖> zwei", "> [Neu](https://example.org/)‖\n> zwei"],
        ["a quote, up to the text of the next line", "> ‖[Preis](…)\n> ‖zwei", "> [Neu](https://example.org/)‖\n> zwei"],
        ["a quote, from the very start of the line", "‖> [Preis](…)\n‖> zwei", "> [Neu](https://example.org/)‖\n> zwei"],
        ["a quote with more in the line", "> ‖Siehe [Preis](…) da\n‖> zwei", "> [Neu](https://example.org/)‖\n> zwei"],
        ["a quote where the link is bold", "> ‖**[Preis](…)**\n‖> zwei", "> [Neu](https://example.org/)‖\n> zwei"],
        ["two lines of a quote", "> ‖[Preis](…)\n> zwei\n‖> drei", "> [Neu](https://example.org/)‖\n> drei"],
        ["a box", "> [!note]\n> ‖[Preis](…)\n‖> zwei", "> [!note]\n> [Neu](https://example.org/)‖\n> zwei"],
        ["a quote in a quote", "> > ‖[Preis](…)\n‖> > zwei", "> > [Neu](https://example.org/)‖\n> > zwei"],
        ["a text", "‖[Preis](…)\n‖zwei", "[Neu](https://example.org/)‖\nzwei"],
    ])("in %s", (_where, before, expected) => {
        const notices: unknown[] = [];
        const view = fieldAt(before);
        const listener = EditorView.updateListener.of(({ transactions }) => {
            notices.push(...transactions.flatMap(({ effects }) => effects.filter((effect) => effect.is(editorNotice))));
        });
        view.dispatch({ effects: StateEffect.appendConfig.of(listener) });
        paste(view, { "text/plain": "Neu", "text/html": '<a href="https://example.org/">Neu</a>' });
        expect(marked(view)).toBe(expected);
        expect(notices).toEqual([]);
        undo(view);
        expect(docOf(view)).toBe(docOf(fieldAt(before)));
    });
});

test("a link there is no room for goes in without its address, and the field keeps its formatting", () => {
    const link = "[Preis](https://example.org/)";
    for (const [free, expected] of [
        [link.length, link],
        [link.length - 1, "Preis (https://example.org/)"],
        ["Preis (https://example.org/)".length - 1, "Preis"],
        ["Preis".length, "Preis"],
    ] as const) {
        const start = `**a** ${"x ".repeat(MAX_TEXT_LENGTH)}`.slice(0, MAX_TEXT_LENGTH - free);
        const view = mount(start);
        view.dispatch({ selection: { anchor: start.length } });
        paste(view, { "text/plain": "Preis", [MARKDOWN_TYPE]: link });
        expect(docOf(view).slice(start.length)).toBe(expected);
        unmountAll();
    }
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
