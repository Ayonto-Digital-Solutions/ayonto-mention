/**
 * What somebody else adds to the editor: it is there in every kind of field,
 * it is asked before the editor's own keys, and it is no way past the lock or
 * the limit of the column.
 */
import * as React from "react";
import * as ReactDOM from "react-dom";
import { act } from "react-dom/test-utils";
import { invertedEffects, isolateHistory, redo, undo, undoDepth } from "@codemirror/commands";
import { EditorState, Prec, StateField } from "@codemirror/state";
import type { Extension, Transaction } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";

import { MarkdownEditor } from "../../src/components/MarkdownEditor";
import type { MarkdownEditorProps } from "../../src/components/MarkdownEditor";
import { plainContent } from "../../src/editor/content";
import type { EditorChange, EditorContent } from "../../src/editor/content";
import { columnLimit, fieldReading, focused, setFocused } from "../../src/editor/fieldState";
import { contentTakenUp } from "../../src/editor/takeOver";
import { focus, press } from "./support";

let container: HTMLDivElement;
let changes: EditorChange[];
let props: MarkdownEditorProps;

const markdown = (text: string): EditorContent => ({ kind: "markdown", markdown: text });
const plain = (text: string): EditorContent => plainContent(text, "unformatted");

beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    changes = [];
    props = {
        content: markdown(""),
        revision: 1,
        mode: "edit",
        readOnly: false,
        masked: false,
        label: "Comment",
        onChange: (change) => {
            changes.push(change);
        },
    };
});

afterEach(() => {
    act(() => {
        ReactDOM.unmountComponentAtNode(container);
    });
    container.remove();
    jest.restoreAllMocks();
});

function render(next: Partial<MarkdownEditorProps> = {}): void {
    props = { ...props, ...next };
    act(() => {
        ReactDOM.render(<MarkdownEditor {...props} />, container);
    });
}

function editor(): EditorView {
    const dom = container.querySelector<HTMLElement>(".cm-editor");
    const view = dom === null ? null : EditorView.findFromDOM(dom);
    if (view === null) {
        throw new Error("no editor is mounted");
    }
    return view;
}

function text(): string {
    return editor().state.doc.toString();
}

function type(insert: string): void {
    act(() => {
        editor().dispatch({ changes: { from: editor().state.doc.length, insert }, userEvent: "input.type" });
    });
}

/** An addition that can be recognised on the page. */
function named(name: string): Extension {
    return EditorView.editorAttributes.of({ "data-addition": name });
}

function additionShown(): string | null {
    return editor().dom.getAttribute("data-addition");
}

/** An addition that puts something of its own behind every change, at the precedence it asks for. */
function eager(insert: string, precedence: (extension: Extension) => Extension): Extension {
    return precedence(
        EditorState.transactionFilter.of((transaction) =>
            transaction.docChanged
                ? [transaction, { changes: { from: transaction.newDoc.length, insert }, sequential: true }]
                : transaction,
        ),
    );
}

const FIELDS: readonly (readonly [string, Partial<MarkdownEditorProps>, (text: string) => EditorContent])[] = [
    ["with formatting", { formatting: true }, markdown],
    ["without formatting", { formatting: false }, plain],
];

describe.each(FIELDS)("an addition to a field %s", (_name, kind, content) => {
    it("is part of the editor", () => {
        render({ ...kind, content: content("a"), additions: [named("eins")] });

        expect(additionShown()).toBe("eins");
    });

    it("is read when the editor is built, and not again", () => {
        render({ ...kind, content: content("a"), additions: [named("eins")] });

        render({ additions: [named("zwei")] });
        expect(additionShown()).toBe("eins");

        render({ additions: undefined, readOnly: true });
        expect(additionShown()).toBe("eins");
    });

    it("stays when the content is replaced, and starts anew with it", () => {
        const starts: string[] = [];
        const counting = StateField.define<number>({
            create: (state) => starts.push(state.doc.toString()),
            update: (value) => value,
        });
        render({ ...kind, content: content("eins"), additions: [named("eins"), counting] });

        render({ content: content("zwei"), revision: 2, additions: [named("zwei")] });

        expect(text()).toBe("zwei");
        expect(additionShown()).toBe("eins");
        expect(starts).toEqual(["eins", "zwei"]);
    });

    it("is read again for an editor that is built anew", () => {
        render({ ...kind, content: content("a"), additions: [named("eins")] });

        render({ masked: true, additions: [named("zwei")] });
        expect(container.querySelector("[data-addition]")).toBeNull();
        render({ masked: false });

        expect(additionShown()).toBe("zwei");
    });

    describe("that asks for something about the text from outside", () => {
        /** What is there to be asked for, and what the addition got, state by state. */
        let outside: string;
        let asked: string[];

        const asking = StateField.define<string>({
            create: () => outside,
            update: (value, transaction) => (transaction.effects.some((effect) => effect.is(contentTakenUp)) ? outside : value),
            provide: (field) =>
                EditorView.updateListener.of((update) => {
                    asked.push(update.state.field(field));
                }),
        });
        const held = (): string => editor().state.field(asking);

        beforeEach(() => {
            outside = "eins";
            asked = [];
        });

        it("hears of a new revision with the text that is there, which leaves everything else as it was", () => {
            render({ ...kind, content: content("a"), additions: [asking] });
            type("b");
            act(() => {
                editor().dispatch({ selection: { anchor: 1 } });
            });
            const before = editor().state;
            const onStatus = jest.fn();
            render({ onStatus });
            changes = [];

            outside = "zwei";
            render({ content: content("ab"), revision: 2 });

            expect(held()).toBe("zwei");
            expect(editor().state.doc).toBe(before.doc);
            expect(editor().state.selection.main.head).toBe(1);
            expect(undoDepth(editor().state)).toBe(undoDepth(before));
            expect(changes).toEqual([]);
            expect(onStatus).not.toHaveBeenCalled();
        });

        it("makes no step to undo of it, even when it can undo what it learned", () => {
            const learned = invertedEffects.of((transaction) => transaction.effects.filter((effect) => effect.is(contentTakenUp)));
            render({ ...kind, content: content("a"), additions: [asking, learned] });
            type("b");
            const steps = undoDepth(editor().state);

            render({ content: content("ab"), revision: 2 });
            expect(undoDepth(editor().state)).toBe(steps);

            act(() => {
                undo(editor());
            });
            expect(text()).toBe("a");
        });

        it("hears of it once, and not of what is no new revision", () => {
            render({ ...kind, content: content("a"), additions: [asking] });

            outside = "zwei";
            render({ content: content("a") });
            render({ content: content("b"), label: "Other" });
            expect(held()).toBe("eins");

            asked = [];
            render({ content: content("a"), revision: 2 });
            outside = "drei";
            render({ content: content("a") });

            expect(held()).toBe("zwei");
            expect(asked).toEqual(["zwei"]);
        });

        it("hears of it while the field is edited, and while it is locked", () => {
            render({ ...kind, content: content("a"), additions: [asking] });
            act(() => {
                editor().focus();
            });

            outside = "zwei";
            render({ content: content("a"), revision: 2 });
            expect(held()).toBe("zwei");

            outside = "drei";
            jest.spyOn(editor(), "composing", "get").mockReturnValue(true);
            render({ content: content("a"), revision: 3 });
            expect(held()).toBe("drei");

            outside = "vier";
            render({ content: content("a"), revision: 4, readOnly: true });
            expect(held()).toBe("vier");
        });

        it("hears of it when the lock that comes with it is in place", () => {
            const writing = EditorView.updateListener.of((update) => {
                if (update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(contentTakenUp)))) {
                    update.view.dispatch({ changes: { from: 0, insert: "x" } });
                }
            });
            render({ ...kind, content: content("a"), additions: [writing] });

            render({ content: content("a"), revision: 2, readOnly: true });
            expect(text()).toBe("a");
            expect(changes).toEqual([]);

            render({ readOnly: false });
            render({ content: content("a"), revision: 3 });
            expect(text()).toBe("xa");
        });

        it("does not keep the field from noticing that it was left, when that and a lock come together", async () => {
            render({ ...kind, content: content("a"), additions: [asking] });
            await act(() => focus(editor()));
            expect(editor().state.field(focused)).toBe(true);

            await act(async () => {
                editor().contentDOM.blur();
                render({ content: content("a"), revision: 2, readOnly: true });
                await Promise.resolve();
            });

            expect(editor().state.field(focused)).toBe(false);
        });

        it("hears of a text that waited for the caret to leave when that is taken up, and is what is there", () => {
            render({ ...kind, content: content("a"), additions: [asking] });
            act(() => {
                editor().focus();
            });
            outside = "zwei";
            render({ content: content("b"), revision: 2 });
            expect(held()).toBe("eins");

            // The one that is newer again is the text in the field.
            render({ content: content("a"), revision: 3 });

            expect(held()).toBe("zwei");
        });
    });

    describe("that fails", () => {
        /** An addition with a value of its own that cannot always be had. */
        function failing(when: { readonly built?: boolean | undefined; readonly updated?: (transaction: Transaction) => boolean }): Extension {
            return StateField.define<null>({
                create: () => {
                    if (when.built === true) {
                        throw new Error("not to be had");
                    }
                    return null;
                },
                update: (value, transaction) => {
                    if (when.updated?.(transaction) === true) {
                        throw new Error("not to be had");
                    }
                    return value;
                },
            });
        }

        const atAnAt = failing({ updated: (transaction) => transaction.docChanged && transaction.newDoc.toString().includes("@") });

        it("takes no character with it: it is gone, and the field goes on", () => {
            render({ ...kind, content: content("a"), additions: [named("eins"), atAnAt] });
            type("b");
            expect(additionShown()).toBe("eins");

            act(() => {
                editor().dispatch({ changes: { from: 0, insert: "@" }, selection: { anchor: 1 }, userEvent: "input.type" });
            });

            expect(text()).toBe("@ab");
            expect(editor().state.selection.main.head).toBe(1);
            expect(changes.map(({ plainText }) => plainText)).toEqual(["ab", "@ab"]);
            expect(additionShown()).toBeNull();

            type("c");
            expect(text()).toBe("@abc");
            expect(changes[2]?.plainText).toBe("@abc");
            while (undo(editor())) {
                // Everything that was typed, before it and after it.
            }
            expect(text()).toBe("a");
        });

        it("does so with several changes at once", () => {
            render({ ...kind, content: content("a"), additions: [atAnAt] });

            act(() => {
                const first = editor().state.update({ changes: { from: 1, insert: "b" } });
                const second = first.state.update({ changes: { from: 2, insert: "@" } });
                editor().dispatch([first, second]);
            });

            expect(text()).toBe("ab@");
            expect(changes.map(({ plainText }) => plainText)).toEqual(["ab@"]);
        });

        it("stays away from what the editor is given later", () => {
            render({ ...kind, content: content("a"), additions: [named("eins"), atAnAt] });
            type("@");

            render({ content: content("zwei"), revision: 2 });

            expect(text()).toBe("zwei");
            expect(additionShown()).toBeNull();
        });

        it("is left out where the editor cannot be built with it", () => {
            render({ ...kind, content: content("a"), additions: [named("eins"), failing({ built: true })] });
            expect(text()).toBe("a");
            expect(additionShown()).toBeNull();

            type("b");
            expect(changes.map(({ plainText }) => plainText)).toEqual(["ab"]);
        });

        it("does not keep new content from being taken up", () => {
            const isTold = (transaction: Transaction): boolean =>
                transaction.effects.some((effect) => effect.is(contentTakenUp) || effect.is(setFocused));
            render({ ...kind, content: content("a"), additions: [named("eins"), failing({ updated: isTold })] });

            render({ content: content("a"), revision: 2 });
            expect(text()).toBe("a");
            expect(additionShown()).toBeNull();

            render({ masked: true });
            render({ masked: false });
            expect(additionShown()).toBe("eins");
            render({ content: content("zwei"), revision: 3 });
            expect(text()).toBe("zwei");
            expect(additionShown()).toBeNull();
        });

        describe("only after the editor was built with it", () => {
            let isBroken: boolean;
            let breaking: Extension;

            beforeEach(() => {
                isBroken = false;
                breaking = failing({
                    get built() {
                        return isBroken;
                    },
                    updated: () => isBroken,
                });
            });

            it("goes when the text it has is taken up once more, and the field stays", () => {
                render({ ...kind, content: content("a"), additions: [named("eins"), breaking] });
                isBroken = true;

                render({ content: content("a"), revision: 2 });
                expect(text()).toBe("a");
                expect(additionShown()).toBeNull();

                type("b");
                expect(changes.map(({ plainText }) => plainText)).toEqual(["ab"]);
            });

            it("takes no character with it while another text waits for the caret to leave", () => {
                render({ ...kind, content: content("a"), additions: [named("eins"), breaking] });
                act(() => {
                    editor().focus();
                });
                isBroken = true;

                render({ content: content("anders"), revision: 2 });
                expect(text()).toBe("a");
                type("b");

                expect(text()).toBe("ab");
                expect(changes.map(({ plainText }) => plainText)).toEqual(["ab"]);
                expect(additionShown()).toBeNull();
            });
        });

        it("leaves a step back a step back, which can be taken again", () => {
            const atUndo = failing({ updated: (transaction) => transaction.isUserEvent("undo") });
            render({ ...kind, content: content("a"), additions: [named("eins"), atUndo] });
            type("b");

            act(() => {
                undo(editor());
            });
            expect(text()).toBe("a");
            expect(additionShown()).toBeNull();
            expect(undoDepth(editor().state)).toBe(0);

            act(() => {
                redo(editor());
            });
            expect(text()).toBe("ab");
            expect(changes.map(({ plainText }) => plainText)).toEqual(["ab", "a", "ab"]);
        });

        it("leaves a step that is taken again one of several", () => {
            const atRedo = failing({ updated: (transaction) => transaction.isUserEvent("redo") });
            render({ ...kind, content: content("a"), additions: [named("eins"), atRedo] });
            for (const insert of ["b", "c"]) {
                act(() => {
                    const changes = { from: editor().state.doc.length, insert };
                    editor().dispatch({ changes, annotations: isolateHistory.of("full") });
                });
            }
            act(() => {
                undo(editor());
                undo(editor());
            });
            expect(text()).toBe("a");

            act(() => {
                redo(editor());
            });
            expect(text()).toBe("ab");
            expect(additionShown()).toBeNull();

            act(() => {
                redo(editor());
            });
            expect(text()).toBe("abc");
        });

        it("does not open a field that is locked", () => {
            render({ ...kind, content: content("a"), readOnly: true, additions: [atAnAt] });

            type("@");

            expect(text()).toBe("a");
            expect(changes).toEqual([]);
        });
    });

    it("can read the text of the field", () => {
        const seen: string[] = [];
        const reading = EditorView.updateListener.of((update) => {
            seen.push(update.state.field(fieldReading).plainText);
        });
        render({ ...kind, content: content("a"), additions: [reading] });

        type("b");

        expect(seen[seen.length - 1]).toBe("ab");
    });

    it("is asked for a key before the editor's own", () => {
        const pressed: string[] = [];
        const keys = keymap.of(
            ["Enter", "Mod-Enter", "Backspace", "ArrowDown", "Escape"].map((key) => ({
                key,
                run: () => {
                    pressed.push(key);
                    return true;
                },
            })),
        );
        render({ ...kind, content: content("eins\nzwei"), additions: [keys] });

        act(() => {
            press(editor(), "Enter");
            press(editor(), "Enter", { ctrlKey: true });
            ["Backspace", "ArrowDown", "Escape"].forEach((key) => press(editor(), key));
        });

        expect(pressed).toEqual(["Enter", "Mod-Enter", "Backspace", "ArrowDown", "Escape"]);
        expect(text()).toBe("eins\nzwei");
    });

    it.each([
        ["no precedence", (extension: Extension) => extension],
        ["a high precedence", Prec.high],
        ["the highest precedence", Prec.highest],
    ])("is held to the limit of the column with %s", (_precedence, precedence) => {
        render({ ...kind, content: content("abc"), columnLimit: 6, additions: [eager("++", precedence)] });

        type("d");
        expect(text()).toBe("abcd++");

        // There is room for the letter, and none for what the addition makes of it.
        render({ columnLimit: 8 });
        type("e");
        expect(text()).toBe("abcd++");
        expect(changes.map((change) => change.plainText)).toEqual(["abcd++"]);
    });

    it("does not say what the column takes, whatever precedence it asks for", () => {
        const wider = Prec.highest(columnLimit.of(null));
        render({ ...kind, content: content("abc"), columnLimit: 3, additions: [wider] });
        type("d");
        expect(text()).toBe("abc");

        render({ columnLimit: 4 });
        type("de");
        expect(text()).toBe("abc");
        type("d");
        expect(text()).toBe("abcd");
    });

    it.each([
        ["no precedence", (extension: Extension) => extension],
        ["the highest precedence", Prec.highest],
    ])("does not open a locked field with %s", (_precedence, precedence) => {
        const unlocking = precedence([EditorState.readOnly.of(false), EditorView.editable.of(true)]);
        render({ ...kind, content: content("abc"), readOnly: true, additions: [unlocking, eager("++", precedence)] });

        type("d");
        act(() => {
            editor().dispatch({ changes: { from: 0, insert: "x" }, filter: false });
        });

        expect(text()).toBe("abc");
        expect(editor().state.readOnly).toBe(true);
        expect(editor().contentDOM.getAttribute("contenteditable")).toBe("false");
        expect(changes).toEqual([]);
    });
});
