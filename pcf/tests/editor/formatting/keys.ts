/**
 * Fields driven the way a person drives them, one key after the other, and
 * written down with a bar where the caret is. Two bars are around a selection.
 */
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";

import { setFocused } from "../../../src/editor/fieldState";
import { setTextStyle, toggleBlock, toggleInline } from "../../../src/editor/formatting/tools";
import { carrier, mount, paste, press, settle } from "../support";
import type { SetupOverrides } from "../support";

/** The address in "[text](…)", so that a line of a table stays readable. It has what could be signs in it, as many do. */
export const ADDRESS = "https://example.com/a_b?id=5&x=*y*";

function withAddress(text: string): string {
    return text.replace(/\(…\)/g, `(${ADDRESS})`);
}

/** An editor with the focus, and with the caret or the selection where the bars are. */
export function fieldAt(marked: string, setup: SetupOverrides = {}): EditorView {
    const text = withAddress(marked);
    const from = text.indexOf("‖");
    const second = text.indexOf("‖", from + 1);
    const view = mount(text.replace(/‖/g, ""), setup);
    view.dispatch({ effects: setFocused.of(true) });
    view.dispatch({ selection: { anchor: from, head: second === -1 ? from : second - 1 } });
    settle(view);
    return view;
}

/** What the editor holds, with bars at the caret or around the selection. */
export function marked(view: EditorView): string {
    const text = view.state.doc.toString();
    const { from, to, empty } = view.state.selection.main;
    const behind = empty ? text.slice(to) : `${text.slice(from, to)}‖${text.slice(to)}`;
    return `${text.slice(0, from)}‖${behind}`.split(`(${ADDRESS})`).join("(…)");
}

/** The lines a person sees. */
export function seen(view: EditorView): readonly string[] {
    return Array.from(view.contentDOM.querySelectorAll(".cm-line"), (line) => line.textContent ?? "");
}

const BUTTONS: Readonly<Record<string, (view: EditorView) => unknown>> = {
    bold: toggleInline("strong"),
    italic: toggleInline("emphasis"),
    code: toggleInline("code"),
    list: toggleBlock({ block: "list", kind: "bullet" }),
    numbers: toggleBlock({ block: "list", kind: "ordered" }),
    tasks: toggleBlock({ block: "list", kind: "task" }),
    quote: toggleBlock({ block: "quote" }),
    heading: setTextStyle(1),
    text: setTextStyle(0),
    undo,
};

/** "Ctrl+Backspace" presses keys, "'ab" types, "§ab" pastes, "!bold" clicks a button. */
export function act(view: EditorView, step: string): void {
    const rest = step.slice(1);
    if (step.startsWith("'")) {
        for (const character of rest) {
            view.dispatch(view.state.replaceSelection(character), { userEvent: "input.type" });
        }
    } else if (step.startsWith("§")) {
        paste(view, { "text/plain": withAddress(rest) });
    } else if (step.startsWith("!")) {
        BUTTONS[rest]?.(view);
    } else {
        const key = step.replace(/^(?:Ctrl|Shift)\+/, "");
        press(view, key, { ctrlKey: step.startsWith("Ctrl+"), shiftKey: step.startsWith("Shift+") });
    }
    settle(view);
}

/** Drags what is selected to a place. */
export function dragTo(view: EditorView, at: number, held: MouseEventInit = {}): void {
    const { transfer } = carrier();
    jest.spyOn(view, "posAtCoords").mockReturnValue(at);
    for (const type of ["dragstart", "drop"]) {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 0, clientY: 0, ...held });
        Object.defineProperty(event, "dataTransfer", { value: transfer });
        view.contentDOM.dispatchEvent(event);
        settle(view);
    }
}

/** Where some keys lead from a text. */
export function after(start: string, ...steps: readonly string[]): string {
    const view = fieldAt(start);
    steps.forEach((step) => {
        act(view, step);
    });
    return marked(view);
}

/** Where one key leads from a text. Taken back in one step, or the test fails. */
export function afterOne(start: string, step: string): string {
    const view = fieldAt(start);
    act(view, step);
    const result = marked(view);
    const text = view.state.doc.toString();
    undo(view);
    if (text !== withAddress(start).replace(/‖/g, "")) {
        expect(view.state.doc.toString()).toBe(withAddress(start).replace(/‖/g, ""));
    }
    return result;
}
