/** The buttons above the text, in the field as a form has it. */
import * as React from "react";
import * as ReactDOM from "react-dom";
import { act } from "react-dom/test-utils";
import { EditorView } from "@codemirror/view";

import { MarkdownField } from "../../src/components/MarkdownField";
import type { MarkdownFieldProps } from "../../src/components/MarkdownField";
import type { EditorChange } from "../../src/editor/content";
import { openLinkFields } from "../../src/editor/formatting/tools";
import { DEFAULT_MARKDOWN_FIELD_STRINGS } from "../../src/editor/strings";
import { withoutKeyborgNoise } from "./support";

withoutKeyborgNoise();

const { toolbar } = DEFAULT_MARKDOWN_FIELD_STRINGS;

let container: HTMLDivElement;
let changes: EditorChange[];
let blurs: number;
let props: MarkdownFieldProps;

beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    changes = [];
    blurs = 0;
    props = {
        content: { kind: "markdown", markdown: "" },
        revision: 1,
        formatting: true,
        readOnly: false,
        masked: false,
        label: "Comment",
        onChange: (change) => {
            changes.push(change);
        },
        onBlur: () => {
            blurs += 1;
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

function render(markdown: string, next: Partial<MarkdownFieldProps> = {}): void {
    props = { ...props, content: { kind: "markdown", markdown }, ...next };
    act(() => {
        ReactDOM.render(<MarkdownField {...props} />, container);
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

const text = (): string => editor().state.doc.toString();
const bar = (): HTMLElement | null => container.querySelector<HTMLElement>('[role="toolbar"]');
const buttons = (): HTMLButtonElement[] => [...(bar()?.querySelectorAll("button") ?? [])];
const fields = (): HTMLInputElement[] => [...container.querySelectorAll<HTMLInputElement>('[role="group"] input')];

function button(name: string): HTMLButtonElement {
    const found = [...container.querySelectorAll("button")].find(
        (candidate) => (candidate.getAttribute("aria-label") ?? candidate.textContent)?.replace(/ \(.*\)$/, "") === name,
    );
    if (found === undefined) {
        throw new Error(`there is no button ${name}`);
    }
    return found;
}

function click(name: string): void {
    act(() => {
        const target = button(name);
        // As the mouse does it: a press that is not prevented takes the focus.
        if (target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }))) {
            target.focus();
        }
        target.click();
    });
}

function select(from: number, to = from): void {
    act(() => {
        editor().focus();
        editor().dispatch({ selection: { anchor: from, head: to } });
    });
}

function enter(field: HTMLInputElement | undefined, value: string): void {
    if (field === undefined) {
        throw new Error("the field is not there");
    }
    act(() => {
        // Past the setter React watches, as a browser does it.
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
    });
}

function key(target: Element | undefined, name: string): KeyboardEvent {
    const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
    act(() => {
        target?.dispatchEvent(event);
    });
    return event;
}

describe("the buttons", () => {
    it("are all there, each with a name and a hint", () => {
        render("Text");

        expect(bar()?.getAttribute("aria-label")).toBe(toolbar.label);
        expect(buttons().map((one) => one.getAttribute("aria-label"))).toEqual([
            "Heading 1",
            "Heading 2",
            "Heading 3",
            "Bold (Ctrl+B)",
            "Italic (Ctrl+I)",
            "Strikethrough",
            "Highlight",
            "Code",
            "Bulleted list",
            "Numbered list",
            "Task list",
            "Quote",
            "Link (Ctrl+K)",
            "Horizontal line",
            "Undo",
            "Redo",
        ]);
        for (const one of buttons()) {
            expect(one.title).toBe(one.getAttribute("aria-label"));
            expect(one.type).toBe("button");
        }
    });

    it.each<[string, string]>([
        ["Heading 2", "## Text"],
        ["Bold", "**Text**"],
        ["Italic", "*Text*"],
        ["Strikethrough", "~~Text~~"],
        ["Highlight", "==Text=="],
        ["Code", "`Text`"],
        ["Bulleted list", "- Text"],
        ["Numbered list", "1. Text"],
        ["Task list", "- [ ] Text"],
        ["Quote", "> Text"],
    ])("%s writes %s, shows it, and takes it off again", (name, expected) => {
        render("Text");
        select(0, 4);
        expect(button(name).getAttribute("aria-pressed")).toBe("false");

        click(name);
        expect(text()).toBe(expected);
        expect(button(name).getAttribute("aria-pressed")).toBe("true");
        expect(changes[changes.length - 1]).toMatchObject({ markdown: expected });

        click(name);
        expect(text()).toBe("Text");
        expect(button(name).getAttribute("aria-pressed")).toBe("false");
    });

    it("leave the focus in the text, and the field is not left", () => {
        render("Text");
        select(0, 4);

        click("Bold");

        expect(editor().contentDOM.ownerDocument.activeElement).toBe(editor().contentDOM);
        expect(blurs).toBe(0);
    });

    it("take a step back and do it again, and rest while there is none", () => {
        render("Text");
        select(0, 4);
        expect([button("Undo").disabled, button("Redo").disabled]).toEqual([true, true]);

        click("Bold");
        expect([button("Undo").disabled, button("Redo").disabled]).toEqual([false, true]);
        click("Undo");
        expect(text()).toBe("Text");
        expect([button("Undo").disabled, button("Redo").disabled]).toEqual([true, false]);
        click("Redo");
        expect(text()).toBe("**Text**");
    });

    it("say so when something is not possible", () => {
        render("```\nText\n```");
        select(6);

        click("Bold");

        expect(text()).toBe("```\nText\n```");
        expect(container.textContent).toContain(DEFAULT_MARKDOWN_FIELD_STRINGS.notices["format-not-possible"]);
    });

    it("are there for editing and for the source, and not for reading", () => {
        render("Text");
        const tab = (name: string): void => {
            act(() => {
                [...container.querySelectorAll<HTMLElement>('[role="tab"]')].find((one) => one.textContent?.startsWith(name))?.click();
            });
        };
        tab(DEFAULT_MARKDOWN_FIELD_STRINGS.modeNames.source);
        expect(bar()).not.toBeNull();
        tab(DEFAULT_MARKDOWN_FIELD_STRINGS.modeNames.read);
        expect(bar()).toBeNull();
        tab(DEFAULT_MARKDOWN_FIELD_STRINGS.modeNames.edit);
        expect(bar()).not.toBeNull();
    });

    it.each<[string, Partial<MarkdownFieldProps>]>([
        ["is locked", { readOnly: true }],
        ["is masked", { masked: true }],
        ["works without formatting", { formatting: false, content: { kind: "plain", text: "Text", reason: "unformatted" } }],
    ])("are not there in a field that %s", (_what, next) => {
        render("Text", next);
        expect(bar()).toBeNull();
    });

    it("are there and rest while the field is still read", () => {
        render("Text", { content: { kind: "plain", text: "Text", reason: "loading" } });
        expect(buttons().length).toBeGreaterThan(0);
        expect(buttons().every((one) => one.disabled)).toBe(true);
    });
});

describe("the fields for a link", () => {
    it("open with what is selected, and the caret in the address", () => {
        render("ein Text hier");
        select(4, 8);
        expect(fields()).toHaveLength(0);

        click("Link");

        expect(fields().map((field) => field.value)).toEqual(["Text", ""]);
        expect(document.activeElement).toBe(fields()[1]);
        expect(button("Link").getAttribute("aria-expanded")).toBe("true");
        expect(blurs).toBe(0);
        expect(container.querySelector("form")).toBeNull();
    });

    it("write the link on Enter, and give the focus back", () => {
        render("ein Text hier");
        select(4, 8);
        click("Link");
        enter(fields()[1], "example.com/x");

        const event = key(fields()[1], "Enter");

        expect(event.defaultPrevented).toBe(true);
        expect(text()).toBe("ein [Text](https://example.com/x) hier");
        expect(fields()).toHaveLength(0);
        expect(document.activeElement).toBe(editor().contentDOM);
        expect(blurs).toBe(0);
    });

    it("write a link where there was no text, too", () => {
        render("");
        select(0);
        click("Link");
        expect(document.activeElement).toBe(fields()[0]);
        enter(fields()[0], "Seite");
        enter(fields()[1], "https://example.com");

        click("Apply");

        expect(text()).toBe("[Seite](https://example.com/)");
    });

    it("say so when an address is not allowed, and write nothing", () => {
        render("Text");
        select(0, 4);
        click("Link");
        enter(fields()[1], "javascript:alert(1)");

        click("Apply");

        expect(text()).toBe("Text");
        expect(container.textContent).toContain(toolbar.linkRefused);
        expect(fields()).toHaveLength(2);
        enter(fields()[1], "https://example.com");
        expect(container.textContent).not.toContain(toolbar.linkRefused);
    });

    it("close on Escape, which goes no further", () => {
        render("Text");
        select(0, 4);
        click("Link");
        let heard = 0;
        // As a dialog around the form does it: on the way to the document, where React 16 listens.
        container.addEventListener("keydown", () => {
            heard++;
        });

        key(fields()[1], "a");
        expect(heard).toBe(1);
        key(fields()[1], "Escape");

        expect(heard).toBe(1);
        expect(fields()).toHaveLength(0);
        expect(text()).toBe("Text");
        expect(document.activeElement).toBe(editor().contentDOM);
        expect(blurs).toBe(0);
    });

    it("leave Enter and Escape to an input method that is composing", () => {
        render("Text");
        select(0, 4);
        click("Link");
        enter(fields()[1], "example.com");

        for (const name of ["Enter", "Escape"]) {
            const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, isComposing: true });
            act(() => {
                fields()[1]?.dispatchEvent(event);
            });
            expect(event.defaultPrevented).toBe(false);
        }

        expect(fields()).toHaveLength(2);
        expect(text()).toBe("Text");
    });

    it("take the focus once more when they are asked for once more", () => {
        render("Text");
        select(0, 4);
        click("Link");
        enter(fields()[1], "example.com");
        select(0, 4);
        act(() => {
            openLinkFields(editor());
        });
        expect(document.activeElement).toBe(fields()[1]);
        expect(fields()[1]?.value).toBe("example.com");
    });

    it("say what the button does where a link is", () => {
        render("[Text](https://example.com) und");
        select(2);
        expect(button("Edit link").getAttribute("aria-expanded")).toBe("false");
        select(30);
        expect(button("Link").getAttribute("aria-expanded")).toBe("false");
    });

    it.each<[string, Partial<MarkdownFieldProps>, Partial<MarkdownFieldProps>]>([
        ["is locked for a while", { readOnly: true }, { readOnly: false }],
        ["is masked for a while", { masked: true }, { masked: false }],
    ])("do not come back in a field that %s", (_what, before, after) => {
        render("Text");
        select(0, 4);
        click("Link");
        const outside = document.createElement("button");
        document.body.appendChild(outside);
        act(() => {
            outside.focus();
        });

        render("Text", before);
        render("Text", after);

        expect(bar()).not.toBeNull();
        expect(fields()).toHaveLength(0);
        expect(document.activeElement).toBe(outside);
        outside.remove();
    });

    it("put whoever was in them back into the text when a lock takes them away", () => {
        render("Text");
        select(0, 4);
        click("Link");
        render("Text", { readOnly: true });
        expect(fields()).toHaveLength(0);
        expect(document.activeElement).toBe(editor().contentDOM);
    });

    it("keep new content waiting while somebody writes in them, until the field is left", () => {
        render("Text");
        select(0, 4);
        click("Link");
        enter(fields()[1], "example.com");

        render("Anderer", { revision: 2 });
        expect(text()).toBe("Text");
        expect(fields()[1]?.value).toBe("example.com");

        const outside = document.createElement("button");
        document.body.appendChild(outside);
        act(() => {
            outside.focus();
        });
        outside.remove();
        expect(text()).toBe("Anderer");
        expect(fields()).toHaveLength(0);
        expect(blurs).toBe(1);
    });

    it("open over content that is waiting", () => {
        render("Text");
        select(0, 4);
        render("Anderer", { revision: 2 });
        expect(text()).toBe("Text");

        click("Link");
        enter(fields()[1], "example.com");
        key(fields()[1], "Enter");

        expect(text()).toBe("[Text](https://example.com/)");
    });

    it("do not open in code, and say so", () => {
        render("`npm run` hier");
        select(4);
        click("Link");
        expect(fields()).toHaveLength(0);
        expect(container.textContent).toContain(DEFAULT_MARKDOWN_FIELD_STRINGS.notices["format-not-possible"]);
    });

    it("stay open with what was typed when the column has no room for the link", () => {
        render("Text", { columnLimit: 12 });
        select(0, 4);
        click("Link");
        enter(fields()[1], "https://example.com/a/long/address");
        click("Apply");
        expect(text()).toBe("Text");
        expect(fields()[1]?.value).toBe("https://example.com/a/long/address");
        expect(container.textContent).not.toContain(toolbar.linkRefused);
    });

    it("change a link that is there, and take it off", () => {
        render("[Text](https://example.com/a)");
        select(3);
        expect(() => button("Remove link")).toThrow();
        click("Edit link");
        expect(fields().map((field) => field.value)).toEqual(["Text", "https://example.com/a"]);
        enter(fields()[1], "https://example.com/b");
        click("Apply");
        expect(text()).toBe("[Text](https://example.com/b)");

        select(3);
        click("Edit link");
        click("Remove link");
        expect(text()).toBe("Text");
    });

    it("close when the text changes under them, and when another one is taken up", () => {
        render("Text");
        select(0, 4);
        click("Link");
        act(() => {
            editor().dispatch({ changes: { from: 4, insert: "x" } });
        });
        expect(fields()).toHaveLength(0);

        click("Link");
        expect(fields()).toHaveLength(2);
        render("Anderer", { revision: 2 });
        act(() => {
            fields()[1]?.blur();
        });
        expect(fields()).toHaveLength(0);
    });

    it("leave the field when the focus goes elsewhere from them", () => {
        render("Text");
        select(0, 4);
        click("Link");
        const outside = document.createElement("button");
        document.body.appendChild(outside);

        act(() => {
            outside.focus();
        });

        outside.remove();
        expect(blurs).toBe(1);
    });
});
