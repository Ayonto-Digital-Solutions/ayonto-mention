import { undo } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";

import { caretAt, docOf, mount, press, unmountAll } from "../support";
import type { SetupOverrides } from "../support";

afterEach(unmountAll);

/** An editor with the caret, or the selection, where the bars stand. */
function at(marked: string, setup: SetupOverrides = {}): EditorView {
    const view = mount(marked.replace(/‖/g, ""), setup);
    const from = marked.indexOf("‖");
    const second = marked.indexOf("‖", from + 1);
    if (second === -1) {
        caretAt(view, from);
    } else {
        view.dispatch({ selection: { anchor: from, head: second - 1 } });
    }
    return view;
}

function marked(view: EditorView): string {
    const { head } = view.state.selection.main;
    return `${docOf(view).slice(0, head)}‖${docOf(view).slice(head)}`;
}

describe("Enter", () => {
    test.each([
        ["goes on with a list", "- eins‖", "- eins\n- ‖"],
        ["splits an item", "- eins ‖zwei", "- eins\n- ‖zwei"],
        ["counts on", "1. eins‖", "1. eins\n2. ‖"],
        ["counts what follows anew", "1. eins‖\n2. zwei", "1. eins\n2. ‖\n3. zwei"],
        ["keeps the sign somebody chose", "* eins‖", "* eins\n* ‖"],
        ["starts a task that is not done", "- [x] eins‖", "- [x] eins\n- [ ] ‖"],
        ["goes on in a list within a list", "- eins\n  - zwei‖", "- eins\n  - zwei\n  - ‖"],
        ["goes on with a quote", "> eins‖", "> eins\n> ‖"],
        ["goes on with a list in a quote", "> - eins‖", "> - eins\n> - ‖"],
        ["ends the list on an empty item", "- eins\n- ‖", "- eins\n\n‖"],
        ["goes one list further out on an empty item", "- eins\n  - zwei\n  - ‖", "- eins\n  - zwei\n- ‖"],
        ["ends an empty task", "- [ ] eins\n- [ ] ‖", "- [ ] eins\n\n‖"],
        ["ends the quote on an empty line", "> eins\n> ‖", "> eins\n\n‖"],
        ["replaces what is selected", "- eins‖ und zwei‖", "- eins\n- ‖"],
    ])("%s", (_name, before, after) => {
        const view = at(before);
        press(view, "Enter");
        expect(marked(view)).toBe(after);
        undo(view);
        expect(docOf(view)).toBe(before.replace(/‖/g, ""));
    });

    test.each(["Text‖", "# Titel‖", "```\n- a‖\n```"])("does what it always did in %j", (before) => {
        const view = at(before);
        press(view, "Enter");
        expect(marked(view)).toBe(before.replace("‖", "\n‖"));
    });

    test.each([
        // Nobody sees that there is a sign in front of the caret.
        ["‖- eins", "- \n- ‖eins"],
        ["‖# Titel", "\n# ‖Titel"],
        ["## ‖Titel", "\n## ‖Titel"],
        ["## **‖Titel**", "\n## **‖Titel**"],
        ["> # ‖Titel", ">\n> # ‖Titel"],
        ["## Ti‖tel", "## Ti\n‖tel"],
    ])("in front of the text puts an empty line above it: %j becomes %j", (before, after) => {
        const view = at(before);
        press(view, "Enter");
        expect(marked(view)).toBe(after);
    });

    test("is a line break in front of a sign that is shown", () => {
        const view = at("‖- eins", { mode: "source" });
        press(view, "Enter");
        expect(marked(view)).toBe("\n‖- eins");
    });

    test("does nothing in a field for reading", () => {
        const view = at("- eins‖", { readOnly: true });
        press(view, "Enter");
        expect(docOf(view)).toBe("- eins");
    });

    test("does nothing of its own without formatting", () => {
        const view = at("- eins‖", { formatting: false, content: { kind: "plain", text: "- eins", reason: "unformatted" } });
        press(view, "Enter");
        expect(docOf(view)).toBe("- eins\n");
    });
});

describe("Backspace right behind a sign", () => {
    test.each([
        ["takes a heading off", "## ‖Titel", "‖Titel"],
        ["takes an item out of its list", "- ‖eins", "‖eins"],
        ["takes a task off", "- [ ] ‖eins", "‖eins"],
        ["takes a number off", "1. ‖eins", "‖eins"],
        ["leaves a number in the text of a task text", "- [ ] ‖2. eins", "‖2\\. eins"],
        ["leaves a sign in the text of a task text", "- [ ] ‖# eins", "‖\\# eins"],
        ["and below another item", "- a\n- [ ] ‖- eins", "- a\n\n‖\\- eins"],
        ["and asterisks that would be a rule", "- [ ] ‖***", "‖\\***"],
    ])("%s", (_name, before, after) => {
        const view = at(before);
        press(view, "Backspace");
        expect(marked(view)).toBe(after);
        undo(view);
        expect(docOf(view)).toBe(before.replace("‖", ""));
    });

    test.each([
        ["a list", "> - a\n> - b‖", "> - a\n> - b\n>\n‖"],
        ["the middle of a list", "> - a‖\n> - b", "> - a\n>\n‖\n>\n> - b"],
        ["tasks", "> - [ ] a‖", "> - [ ] a\n>\n‖"],
        ["text", "> a\n>\n> ‖", "> a\n>\n‖"],
    ])("takes only the empty line out of a quote, behind %s", (_what, start, left) => {
        const view = at(start);
        if (!start.endsWith(" ‖")) {
            // The first makes an item, the second ends the list and stays in the quote.
            press(view, "Enter");
            press(view, "Enter");
        }
        press(view, "Backspace");
        expect(marked(view)).toBe(left);
        view.dispatch(view.state.replaceSelection("x"), { userEvent: "input.type" });
        expect(marked(view)).toBe(left.replace("‖", "x‖"));
    });

    test("puts the caret where the text goes on, with no backslash to be seen", () => {
        const view = at("- [ ] ‖# eins");
        press(view, "Backspace");
        view.dispatch(view.state.replaceSelection("x"), { userEvent: "input.type" });
        expect(marked(view)).toBe("x‖\\# eins");
        expect(view.contentDOM.textContent).toBe("x# eins");
    });

    test("deletes one character in the source", () => {
        const view = at("# ‖Titel", { mode: "source" });
        press(view, "Backspace");
        expect(marked(view)).toBe("#‖Titel");
    });

    test("deletes a letter behind a letter", () => {
        const view = at("- ei‖ns");
        press(view, "Backspace");
        expect(marked(view)).toBe("- e‖ns");
    });
});
