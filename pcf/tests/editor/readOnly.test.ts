import { defaultKeymap, historyKeymap, isolateHistory, redo, undo } from "@codemirror/commands";
import type { Command, EditorView, KeyBinding } from "@codemirror/view";

import { editorKeymap, toggleTaskAt } from "../../src/editor/commands";
import { isLocked } from "../../src/editor/lock";
import { reconfigure } from "../../src/editor/setup";
import { docOf, focus, mount, paste, press, settle, setupFor, transfer, unmountAll } from "./support";
import type { SetupOverrides } from "./support";

afterEach(unmountAll);

const TEXT = "Hallo **Welt**\n\n- [ ] offen\n- [x] fertig\n\nEnde";

/** The ways a field is kept from changing. */
const LOCKS: readonly (readonly [string, SetupOverrides])[] = [
    ["a field that is read-only", { readOnly: true }],
    ["a field that is read-only, shown as source", { readOnly: true, mode: "source" }],
    ["a field shown for reading", { mode: "read" }],
];

function firstText(view: EditorView): Text {
    const node = document.createTreeWalker(view.contentDOM, NodeFilter.SHOW_TEXT).nextNode();
    if (!(node instanceof Text)) {
        throw new Error("the editor shows no text");
    }
    return node;
}

/** Lets the editor read what was done to its page, as it does after every keystroke. */
async function observed(view: EditorView): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    settle(view);
}

/**
 * The ways text gets into a field, each as a browser brings it about. Every one
 * of them changes a field that may be changed — the first test of each says so
 * — or the tests below would prove nothing.
 */
const INPUTS: readonly (readonly [string, (view: EditorView) => Promise<void> | void])[] = [
    [
        "typing",
        async (view) => {
            // A browser types by changing the page; the editor reads the change back.
            const text = firstText(view);
            text.data = `X${text.data}`;
            await observed(view);
        },
    ],
    [
        "typing a line break",
        (view) => {
            press(view, "Enter");
        },
    ],
    [
        "deleting with the keyboard",
        (view) => {
            view.dispatch({ selection: { anchor: 5 } });
            press(view, "Backspace");
        },
    ],
    [
        "an input method",
        async (view) => {
            view.contentDOM.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
            const text = firstText(view);
            text.data = `${text.data}に`;
            view.contentDOM.dispatchEvent(new CompositionEvent("compositionupdate", { bubbles: true, data: "に" }));
            await observed(view);
            view.contentDOM.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "に" }));
            await observed(view);
        },
    ],
    [
        "pasting text",
        (view) => {
            paste(view, { "text/plain": "eingefügt" });
        },
    ],
    [
        "pasting formatted content",
        (view) => {
            paste(view, { "text/plain": "eingefügt", "text/html": "<b>eingefügt</b>" });
        },
    ],
    [
        "cutting",
        (view) => {
            view.dispatch({ selection: { anchor: 0, head: 5 } });
            const event = new Event("cut", { bubbles: true, cancelable: true });
            Object.defineProperty(event, "clipboardData", {
                value: { setData: () => undefined, clearData: () => undefined, getData: () => "" },
            });
            view.contentDOM.dispatchEvent(event);
        },
    ],
    [
        "dropping text",
        (view) => {
            const event = new MouseEvent("drop", { bubbles: true, cancelable: true, clientX: 0, clientY: 0 });
            Object.defineProperty(event, "dataTransfer", { value: transfer({ "text/plain": "gezogen" }) });
            view.contentDOM.dispatchEvent(event);
        },
    ],
    [
        "a change sent to the editor as input",
        (view) => {
            view.dispatch({ changes: { from: 0, insert: "X" }, userEvent: "input.type" });
        },
    ],
    [
        "a change that asks to go around the filters",
        (view) => {
            view.dispatch({ changes: { from: 0, insert: "X" }, filter: false });
        },
    ],
    [
        "the key that ticks a task",
        (view) => {
            view.dispatch({ selection: { anchor: TEXT.indexOf("offen") } });
            press(view, "Enter", { ctrlKey: true });
        },
    ],
    [
        "the command that ticks a task",
        (view) => {
            toggleTaskAt(view, TEXT.indexOf("[ ]"));
        },
    ],
];

describe("a field that may be changed", () => {
    it.each(INPUTS)("changes by %s", async (_name, act) => {
        const view = mount(TEXT);
        await focus(view);

        await act(view);

        expect(docOf(view)).not.toBe(TEXT);
    });

    it("changes by a click on the box of a task", () => {
        const view = mount(TEXT);
        const box = view.contentDOM.querySelector<HTMLInputElement>("input.cm-ay-task");

        box?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

        expect(box?.disabled).toBe(false);
        expect(docOf(view)).toBe(TEXT.replace("[ ]", "[x]"));
    });

    it("has a box that unticks a task that is done", () => {
        const view = mount(TEXT);
        const boxes = view.contentDOM.querySelectorAll<HTMLInputElement>("input.cm-ay-task");

        boxes[1]?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

        expect(docOf(view)).toBe(TEXT.replace("[x]", "[ ]"));
    });
});

describe.each(LOCKS)("%s", (_name, overrides) => {
    it.each(INPUTS)("does not change by %s", async (_input, act) => {
        const view = mount(TEXT, overrides);
        await focus(view);

        await act(view);

        expect(docOf(view)).toBe(TEXT);
    });

    it("does not change by a click on the box of a task", () => {
        const view = mount(TEXT, overrides);
        const box = view.contentDOM.querySelector<HTMLInputElement>("input.cm-ay-task");

        box?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

        expect(docOf(view)).toBe(TEXT);
        // In the source mode there is no box; where there is one, it cannot be ticked.
        expect(box?.disabled ?? true).toBe(true);
    });

    it("does not change by any key the editor knows", async () => {
        const view = mount(TEXT, overrides);
        await focus(view);
        const bindings: readonly KeyBinding[] = [...editorKeymap, ...defaultKeymap, ...historyKeymap];
        const commands = bindings.flatMap((binding) => [binding.run, binding.shift]).filter(
            (command): command is Command => command !== undefined,
        );

        for (const position of [0, 8, TEXT.indexOf("offen"), TEXT.length]) {
            for (const command of commands) {
                view.dispatch({ selection: { anchor: position } });
                command(view);
                view.dispatch({ selection: { anchor: 0, head: TEXT.length } });
                command(view);
            }
        }

        expect(commands.length).toBeGreaterThan(40);
        expect(docOf(view)).toBe(TEXT);
    });

    it("keeps what the page shows in step with the document", async () => {
        const view = mount(TEXT, overrides);
        const before = view.contentDOM.textContent;
        const text = firstText(view);

        text.data = `X${text.data}`;
        await observed(view);

        expect(view.contentDOM.textContent).toBe(before);
    });
});

describe("a field that may be changed, the other way round", () => {
    it("changes by most of the keys the editor knows", async () => {
        // The check above means something only if these commands do change a document.
        const bindings: readonly KeyBinding[] = [...editorKeymap, ...defaultKeymap, ...historyKeymap];
        const commands = bindings.flatMap((binding) => [binding.run, binding.shift]).filter(
            (command): command is Command => command !== undefined,
        );
        let changing = 0;

        for (const command of commands) {
            const view = mount(TEXT);
            await focus(view);
            view.dispatch({ selection: { anchor: TEXT.indexOf("offen"), head: TEXT.indexOf("offen") + 3 } });
            command(view);
            if (docOf(view) !== TEXT) {
                changing++;
            }
            unmountAll();
        }

        expect(changing).toBeGreaterThan(15);
    });
});

describe("undo and redo in a field that was locked after it was edited", () => {
    /** An editor with something to undo and something to redo, locked afterwards. */
    function editedThenLocked(overrides: SetupOverrides): { view: EditorView; text: string } {
        const view = mount(TEXT);
        view.dispatch({ changes: { from: 0, insert: "Eins " }, userEvent: "input.type" });
        // A step of its own in the history, whatever time passed since the first.
        view.dispatch({
            changes: { from: 0, insert: "Zwei " },
            userEvent: "input.type",
            annotations: isolateHistory.of("full"),
        });
        expect(undo(view)).toBe(true);
        const text = docOf(view);
        expect(text).not.toBe(TEXT);

        view.dispatch({ effects: reconfigure(setupFor(TEXT), setupFor(TEXT, overrides)) });
        return { view, text };
    }

    it.each(LOCKS)("changes nothing in %s", async (_name, overrides) => {
        const { view, text } = editedThenLocked(overrides);
        await focus(view);

        undo(view);
        redo(view);
        press(view, "z", { ctrlKey: true });
        press(view, "y", { ctrlKey: true });
        press(view, "z", { ctrlKey: true, shiftKey: true });
        press(view, "u", { ctrlKey: true });

        expect(isLocked(view.state)).toBe(true);
        expect(docOf(view)).toBe(text);
    });

    it("works again once the lock is taken away, with the history it had", () => {
        const { view, text } = editedThenLocked({ readOnly: true });

        view.dispatch({ effects: reconfigure(setupFor(TEXT, { readOnly: true }), setupFor(TEXT)) });

        expect(isLocked(view.state)).toBe(false);
        expect(undo(view)).toBe(true);
        expect(docOf(view)).toBe(TEXT);
        expect(redo(view)).toBe(true);
        expect(docOf(view)).toBe(text);
    });
});

describe("each layer of the lock, on its own", () => {
    it.each(LOCKS)("%s is read-only in the editor's own state", (_name, overrides) => {
        const view = mount(TEXT, overrides);

        expect(view.state.readOnly).toBe(true);
        expect(isLocked(view.state)).toBe(true);
    });

    it.each(LOCKS)("%s offers the browser nothing to edit, and can still be reached", (_name, overrides) => {
        const view = mount(TEXT, overrides);

        expect(view.contentDOM.getAttribute("contenteditable")).toBe("false");
        expect(view.contentDOM.getAttribute("aria-readonly")).toBe("true");
        expect(view.contentDOM.getAttribute("tabindex")).toBe("0");
    });

    it.each(LOCKS)("%s drops the changes of a transaction before it reaches the state", (_name, overrides) => {
        const { state } = mount(TEXT, overrides);

        const transaction = state.update({ changes: { from: 0, to: 5, insert: "X" }, userEvent: "input.type" });

        expect(transaction.docChanged).toBe(false);
        expect(transaction.newDoc.toString()).toBe(TEXT);
    });

    it.each(LOCKS)("%s applies no transaction that changes the document, whatever it says of itself", (_name, overrides) => {
        const view = mount(TEXT, overrides);
        // What a history step looks like: built to go around every filter.
        const around = view.state.update({ changes: { from: 0, to: 5, insert: "X" }, filter: false });
        expect(around.docChanged).toBe(true);

        view.dispatch(around);

        expect(docOf(view)).toBe(TEXT);
    });

    it.each(LOCKS)("%s is not asked to tick a task: the command itself says no", (_name, overrides) => {
        const view = mount("- [ ] offen", overrides);

        expect(toggleTaskAt(view, 2)).toBe(false);
        expect(docOf(view)).toBe("- [ ] offen");
    });

    it("ticks no task in the source mode, where a box is three characters", () => {
        const view = mount("- [ ] offen", { mode: "source" });

        expect(toggleTaskAt(view, 2)).toBe(false);
        expect(docOf(view)).toBe("- [ ] offen");
        // While editing the same command does tick it.
        const editing = mount("- [ ] offen");
        expect(toggleTaskAt(editing, 2)).toBe(true);
        expect(docOf(editing)).toBe("- [x] offen");
    });

    it("drops a whole batch when one of its transactions would change the document", () => {
        const view = mount(TEXT, { readOnly: true });
        const first = view.state.update({ selection: { anchor: 3 } });
        const second = first.state.update({ changes: { from: 0, insert: "X" }, filter: false });

        view.dispatch([first, second]);

        expect(docOf(view)).toBe(TEXT);
        expect(view.state.selection.main.head).toBe(0);
    });

    it("still lets the caret move and the text be selected", async () => {
        const view = mount(TEXT, { readOnly: true });
        await focus(view);

        view.dispatch({ selection: { anchor: 2, head: 9 } });

        expect(view.state.selection.main.from).toBe(2);
        expect(view.state.selection.main.to).toBe(9);
    });

    it("is not there in a field that may be changed", () => {
        const view = mount(TEXT);

        expect(view.state.readOnly).toBe(false);
        expect(isLocked(view.state)).toBe(false);
        expect(view.contentDOM.getAttribute("contenteditable")).toBe("true");
        expect(view.contentDOM.hasAttribute("aria-readonly")).toBe(false);
    });
});

describe("a file dropped on the editor", () => {
    function dropFile(view: EditorView): boolean {
        const event = new MouseEvent("drop", { bubbles: true, cancelable: true, clientX: 0, clientY: 0 });
        const file = new File(["Inhalt der Datei"], "notiz.txt", { type: "text/plain" });
        Object.defineProperty(event, "dataTransfer", { value: transfer({}, [file]) });
        view.contentDOM.dispatchEvent(event);
        return event.defaultPrevented;
    }

    it("is not read into the field", async () => {
        const view = mount(TEXT);
        await focus(view);

        const prevented = dropFile(view);
        await observed(view);

        expect(prevented).toBe(true);
        expect(docOf(view)).toBe(TEXT);
    });

    it("is not read into a locked field either", () => {
        const view = mount(TEXT, { readOnly: true });

        dropFile(view);

        expect(docOf(view)).toBe(TEXT);
    });
});

describe("content without text dropped on the editor", () => {
    const html = '<p>Bild <img src="https://example.com/x.png" onerror="window.pwned = 1"></p>';

    function dropOn(view: EditorView, dropped: DataTransfer | null): boolean {
        const event = new MouseEvent("drop", { bubbles: true, cancelable: true, clientX: 0, clientY: 0 });
        Object.defineProperty(event, "dataTransfer", { value: dropped });
        view.contentDOM.dispatchEvent(event);
        return event.defaultPrevented;
    }

    it.each([
        ["HTML alone", transfer({ "text/html": html })],
        ["HTML with an empty text", transfer({ "text/html": html, "text/plain": "" })],
        ["something of a kind the editor does not know", transfer({ "application/x-anything": "x" })],
        ["nothing at all", null],
    ])("is not left to the browser, which would put it into the page: %s", async (_what, dropped) => {
        const view = mount(TEXT);
        await focus(view);

        const prevented = dropOn(view, dropped);
        await observed(view);

        expect(prevented).toBe(true);
        expect(docOf(view)).toBe(TEXT);
        expect(view.contentDOM.querySelector("[src], [onerror]")).toBeNull();
    });

    it("does not go into a field without formatting or a locked one either", () => {
        const plain = mount("", { content: { kind: "plain", text: "reiner Text", reason: "limit" } });
        const locked = mount(TEXT, { readOnly: true });

        expect(dropOn(plain, transfer({ "text/html": html }))).toBe(true);
        expect(dropOn(locked, transfer({ "text/html": html }))).toBe(true);

        expect(docOf(plain)).toBe("reiner Text");
        expect(docOf(locked)).toBe(TEXT);
    });

    it("is told from content with text, whose text is taken and nothing else of it", async () => {
        const view = mount("");
        await focus(view);

        const prevented = dropOn(view, transfer({ "text/html": html, "text/plain": "nur *Text*" }));

        expect(prevented).toBe(true);
        expect(docOf(view)).toBe("nur *Text*");
        expect(view.contentDOM.querySelector("[src], [onerror]")).toBeNull();
    });
});
