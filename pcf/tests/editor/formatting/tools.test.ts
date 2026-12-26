import { undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import type { Command, EditorView } from "@codemirror/view";

import { editorNotice } from "../../../src/editor/fieldState";
import type { EditorNotice } from "../../../src/editor/fieldState";
import { addressOf, linkDraft } from "../../../src/editor/formatting/link";
import type { LinkDraft } from "../../../src/editor/formatting/link";
import {
    NO_TOOLS,
    finishLink,
    insertRule,
    linkAsked,
    openLinkFields,
    removeLink,
    setTextStyle,
    toggleBlock,
    toggleInline,
    toolsOf,
} from "../../../src/editor/formatting/tools";
import { writtenIn } from "../../../src/editor/formatting/written";
import { caretAt, docOf, mount, press, unmountAll } from "../support";
import type { SetupOverrides } from "../support";

let notices: EditorNotice[] = [];
let drafts: LinkDraft[] = [];

beforeEach(() => {
    notices = [];
    drafts = [];
});

afterEach(unmountAll);

const listening = EditorState.transactionExtender.of((transaction) => {
    for (const effect of transaction.effects) {
        if (effect.is(editorNotice)) {
            notices.push(effect.value);
        } else if (effect.is(linkAsked)) {
            drafts.push(effect.value);
        }
    }
    return null;
});

function at(marked: string, setup: SetupOverrides = {}): EditorView {
    const view = mount(marked.replace(/‖/g, ""), setup, listening);
    const from = marked.indexOf("‖");
    const second = marked.indexOf("‖", from + 1);
    if (second === -1) {
        caretAt(view, from);
    } else {
        view.dispatch({ selection: { anchor: from, head: second - 1 } });
    }
    return view;
}

/** The document, with bars around what is selected or one at the caret. */
function marked(view: EditorView): string {
    const { from, to } = view.state.selection.main;
    const text = docOf(view);
    return from === to ? `${text.slice(0, from)}‖${text.slice(from)}` : `${text.slice(0, from)}‖${text.slice(from, to)}‖${text.slice(to)}`;
}

function draftAt(view: EditorView): LinkDraft {
    openLinkFields(view);
    const draft = drafts[drafts.length - 1];
    if (draft === undefined) {
        throw new Error("no link was asked for");
    }
    return draft;
}

const bold = toggleInline("strong");

describe("a button pressed twice", () => {
    test.each<[string, Command, string]>([
        ["code on two lines", toggleInline("code"), "‖eins\nzwei‖"],
        ["code on part of a line", toggleInline("code"), "a ‖b‖ c"],
        ["bold on two lines", bold, "‖eins\nzwei‖"],
        ["a quote on a list, from one of its items", toggleBlock({ block: "quote" }), "- eins\n- zw‖ei\n- drei"],
        ["a quote on a list with a quote in it", toggleBlock({ block: "quote" }), "> a\n\n- b‖\n- c"],
        ["code in a heading", toggleInline("code"), "# Gro‖ße Straße"],
        ["code in a heading with a line below it", toggleInline("code"), "Gro‖ße Straße\n==="],
    ])("takes back what it did: %s", (_name, command, source) => {
        const view = at(source);
        command(view);
        expect(docOf(view)).not.toBe(source.replace(/‖/g, ""));
        command(view);
        expect(docOf(view)).toBe(source.replace(/‖/g, ""));
    });

    test("code that is selected with its signs is taken off", () => {
        const view = at("eins ‖`zwei`‖ drei");
        expect([...toolsOf(view.state).inline]).toEqual(["code"]);
        toggleInline("code")(view);
        expect(docOf(view)).toBe("eins zwei drei");
    });

    test("a quote in an item is taken off that item alone", () => {
        const view = at("- > a‖\n- b");
        toggleBlock({ block: "quote" })(view);
        expect(docOf(view)).toBe("- a\n- b");
    });
});

describe("a text style", () => {
    test.each<[string, 0 | 1 | 2 | 3, string, string]>([
        ["a heading of a line", 1, "Te‖xt", "# Text"],
        ["another level", 3, "# Te‖xt", "### Text"],
        ["text of a heading", 0, "## Te‖xt", "Text"],
        ["one level of several", 2, "‖# a\n\n### b‖", "## a\n\n## b"],
    ])("makes %s", (_name, level, source, after) => {
        const view = at(source);
        setTextStyle(level)(view);
        expect(docOf(view)).toBe(after);
        expect(notices).toEqual([]);
        undo(view);
        expect(docOf(view)).toBe(source.replace(/‖/g, ""));
    });

    test.each<[string, 0 | 1 | 2 | 3, string]>([
        ["a heading that is one", 2, "## Te‖xt"],
        ["text that is text", 0, "Te‖xt"],
        ["an item, which is no heading", 0, "- Te‖xt"],
        ["nothing", 0, "‖"],
    ])("leaves %s alone, and there is nothing to undo", (_name, level, source) => {
        const view = at(source);
        expect(setTextStyle(level)(view)).toBe(true);
        expect(docOf(view)).toBe(source.replace(/‖/g, ""));
        expect(undo(view)).toBe(false);
        expect(notices).toEqual([]);
    });

    test("is not set in a field that must not change", () => {
        const view = at("## Te‖xt", { readOnly: true });
        expect(setTextStyle(0)(view)).toBe(false);
        expect(docOf(view)).toBe("## Text");
    });
});

test("code in a heading keeps its small letters", () => {
    const view = at("# Gro‖ße Straße");
    toggleInline("code")(view);
    expect(docOf(view)).toBe("# `Große` Straße");
});

test("a word with an accent of its own is formatted as a whole", () => {
    const view = at("Am‖e\u0301lie");
    bold(view);
    expect(docOf(view)).toBe("**Ame\u0301lie**");
});

describe("a rule", () => {
    test("leaves no backslash behind in the line above it", () => {
        const view = at("Mil‖ch\\\nBrot");
        insertRule(view);
        expect(docOf(view)).not.toContain("\\");
    });

    test.each<[string, Command]>([
        ["a rule", insertRule],
        ["bold", bold],
        ["a heading", toggleBlock({ block: "heading", level: 3 })],
        ["a list", toggleBlock({ block: "list", kind: "task" })],
        ["a quote", toggleBlock({ block: "quote" })],
        [
            "a link",
            (view) => {
                const draft = linkDraft(writtenIn(view.state), view.state.selection.main);
                return draft !== null && finishLink(view, draft, draft.text, "https://example.com");
            },
        ],
    ])("%s is not put into a field it would make plain text of", (_name, command) => {
        const view = at(`==a== ${"b".repeat(9_992)}‖b`);
        command(view);
        expect(docOf(view)).toHaveLength(9_999);
        expect(notices).toEqual(["format-not-possible"]);
        expect(toolsOf(view.state).enabled).toBe(true);
    });
});

describe("a button on text", () => {
    test.each<[string, Command, string, string]>([
        ["formats what is selected and keeps it selected", bold, "a ‖b c‖ d", "a **‖b c‖** d"],
        ["formats the word the caret stands in", bold, "a wo‖rt b", "a **wo‖rt** b"],
        ["takes the formatting off that word", bold, "a **wo‖rt** b", "a wo‖rt b"],
        ["writes nothing at the end of a word", bold, "a wort‖ b", "a wort‖ b"],
        ["makes a heading", toggleBlock({ block: "heading", level: 1 }), "Ti‖tel", "# Ti‖tel"],
        ["makes a list of the lines selected", toggleBlock({ block: "list", kind: "bullet" }), "‖a\nb‖", "- ‖a\n- b‖"],
        ["puts a rule below the line", insertRule, "a‖", "a\n\n---\n‖"],
        ["puts a rule on an empty line", insertRule, "a\n\n‖", "a\n\n---\n‖"],
        ["puts a rule below the list, not into it", insertRule, "- a‖\n- b\n\nc", "- a\n- b\n\n---\n‖\nc"],
    ])("%s", (_name, command, before, after) => {
        const view = at(before);
        expect(command(view)).toBe(true);
        expect(marked(view)).toBe(after);
        expect(notices).toEqual([]);
        if (docOf(view) !== before.replace(/‖/g, "")) {
            undo(view);
            expect(docOf(view)).toBe(before.replace(/‖/g, ""));
        }
    });

    test.each<[string, Command, string, EditorNotice]>([
        ["bold in a block of code", bold, "```\na‖b\n```", "format-in-code"],
        ["a list in a block of code", toggleBlock({ block: "list", kind: "bullet" }), "```\na‖b\n```", "format-in-code"],
        ["a heading in an indented block of code", setTextStyle(1), "    a‖b", "format-in-code"],
        ["a link in a block of code", openLinkFields, "```\na‖b\n```", "format-in-code"],
        ["a link in code in a line", openLinkFields, "`npm‖ run` a", "format-in-code"],
        ["a list in a table", toggleBlock({ block: "list", kind: "bullet" }), "| a‖ |\n| --- |\n| b |", "format-in-table"],
        ["a heading in a table", setTextStyle(1), "| a‖ |\n| --- |\n| b |", "format-in-table"],
        ["a link over two paragraphs", openLinkFields, "‖a\n\nb‖", "format-not-possible"],
    ])("says so when it is not possible, and why where that is known: %s", (_name, command, before, notice) => {
        const view = at(before);
        expect(command(view)).toBe(true);
        expect(docOf(view)).toBe(before.replace(/‖/g, ""));
        expect(notices).toEqual([notice]);
    });

    test.each<[string, SetupOverrides]>([
        ["for reading", { mode: "read" }],
        ["that must not change", { readOnly: true }],
        ["without formatting", { formatting: false, content: { kind: "plain", text: "ab", reason: "unformatted" } }],
    ])("does nothing in a field %s", (_name, setup) => {
        const view = at("a‖b", setup);
        for (const command of [bold, insertRule, openLinkFields, toggleBlock({ block: "quote" })]) {
            expect(command(view)).toBe(false);
        }
        expect(docOf(view)).toBe("ab");
        expect(toolsOf(view.state)).toBe(NO_TOOLS);
    });

    test("the keys do what the buttons do", () => {
        const view = at("a wo‖rt b");
        press(view, "b", { ctrlKey: true });
        expect(docOf(view)).toBe("a **wort** b");
        press(view, "i", { ctrlKey: true });
        expect(docOf(view)).toBe("a ***wort*** b");
        press(view, "k", { ctrlKey: true });
        expect(drafts).toHaveLength(1);
    });
});

describe("what the buttons show", () => {
    test.each<[string, Partial<ReturnType<typeof toolsOf>>]>([
        ["Text‖", { heading: 0, list: null, quote: false, link: false }],
        ["## Ti‖tel", { heading: 2 }],
        ["‖# a\n## b‖", { heading: 0 }],
        ["- a\n  1. b‖", { list: "ordered" }],
        ["- [ ] a‖", { list: "task" }],
        ["‖- a\n- b‖", { list: "bullet" }],
        ["‖- a\n\nb‖", { list: null }],
        ["> a‖", { quote: true }],
        ["[a‖](https://example.com)", { link: true }],
        ["https://exam‖ple.com", { link: false }],
    ])("in %j", (before, expected) => {
        expect(toolsOf(at(before).state)).toMatchObject({ enabled: true, ...expected });
    });

    test("is every formatting of the text at the caret, and of all that is selected", () => {
        expect([...toolsOf(at("***a‖b***").state).inline].sort()).toEqual(["emphasis", "strong"]);
        expect([...toolsOf(at("‖**a** b‖").state).inline]).toEqual([]);
        expect([...toolsOf(at("**‖a b‖**").state).inline]).toEqual(["strong"]);
    });

    test("is what was chosen for the next letter", () => {
        const view = at("a ‖");
        bold(view);
        expect([...toolsOf(view.state).inline]).toEqual(["strong"]);
        expect(docOf(view)).toBe("a ");
    });

    test("is whether there is a step to take back", () => {
        const view = at("wo‖rt");
        expect(toolsOf(view.state)).toMatchObject({ canUndo: false, canRedo: false });
        bold(view);
        expect(toolsOf(view.state)).toMatchObject({ canUndo: true, canRedo: false });
        undo(view);
        expect(toolsOf(view.state)).toMatchObject({ canUndo: false, canRedo: true });
    });
});

describe("a link", () => {
    test.each([
        ["of the text that is selected", "a ‖b c‖ d", "b c", "example.com", "a [b c](https://example.com/)‖ d"],
        ["of the word at the caret", "a wo‖rt d", "wort", "https://example.com/x", "a [wort](https://example.com/x)‖ d"],
        ["with the formatting the text has", "a ‖**b** c‖", "b c", "example.com", "a [**b** c](https://example.com/)‖"],
        ["in bold text", "a **‖b‖**", "b", "example.com", "a **[b](https://example.com/)‖**"],
        ["to an address for mail", "‖Dana‖", "Dana", "dana@example.com", "[Dana](mailto:dana@example.com)‖"],
        ["with another text", "‖a‖", "[x] *y*", "example.com", "[\\[x\\] \\*y\\*](https://example.com/)‖"],
        ["with the address for a text", "‖", "", "https://example.com/a", "[https://example.com/a](https://example.com/a)‖"],
    ])("is made %s", (_name, before, text, address, after) => {
        const view = at(before);
        const draft = draftAt(view);
        expect(draft.isLink).toBe(false);
        expect(finishLink(view, draft, text, address)).toBe(true);
        expect(marked(view)).toBe(after);
        undo(view);
        expect(docOf(view)).toBe(before.replace(/‖/g, ""));
    });

    test("is changed where it stands", () => {
        const view = at("a [**b** c‖](https://example.com/x) d");
        const draft = draftAt(view);
        expect(draft).toMatchObject({ text: "b c", address: "https://example.com/x", isLink: true });
        expect(finishLink(view, draft, "b c", "https://example.com/y")).toBe(true);
        expect(docOf(view)).toBe("a [**b** c](https://example.com/y) d");
    });

    test("is taken off its text", () => {
        const view = at("a [**b** c‖](https://example.com/x) d");
        expect(removeLink(view, draftAt(view))).toBe(true);
        expect(docOf(view)).toBe("a **b** c d");
    });

    test("is not written once the text is another one", () => {
        const view = at("a wo‖rt d");
        const draft = draftAt(view);
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "x" } });
        expect(finishLink(view, draft, "wort", "https://example.com")).toBe(false);
        expect(removeLink(view, draft)).toBe(false);
        expect(docOf(view)).toBe("x");
    });

    test.each([
        "javascript:alert(1)",
        "JaVaScRiPt:alert(1)",
        " javascript:alert(1)",
        "data:text/html,<b>",
        "vbscript:x",
        "file:///etc/passwd",
        "",
        " ",
        "Wort",
        "zwei Wörter.de",
        "//example.com",
    ])("is not made to %j", (address) => {
        const view = at("a wo‖rt d");
        expect(addressOf(address)).toBeNull();
        expect(finishLink(view, draftAt(view), "wort", address)).toBe(false);
        expect(docOf(view)).toBe("a wort d");
    });

    test.each(["https://example.com/a_(b)", "https://example.com/a b".replace(" ", "%20"), "https://example.com/?a=1&b=*x*"])(
        "keeps the address %s",
        (address) => {
            const view = at("wo‖rt");
            expect(finishLink(view, draftAt(view), "wort", address)).toBe(true);
            caretAt(view, 2);
            expect(draftAt(view)).toMatchObject({ isLink: true, address: addressOf(address) });
        },
    );
});
