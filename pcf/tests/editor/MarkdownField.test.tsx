import * as React from "react";
import * as ReactDOM from "react-dom";
import { Simulate, act } from "react-dom/test-utils";
import { webDarkTheme, webLightTheme } from "@fluentui/react-components";
import type { Theme } from "@fluentui/react-components";
import { EditorView } from "@codemirror/view";

import { MarkdownField } from "../../src/components/MarkdownField";
import type { MarkdownFieldProps } from "../../src/components/MarkdownField";
import { MAX_TEXT_LENGTH } from "../../src/domain/plainText";
import type { EditorChange, EditorContent } from "../../src/editor/content";
import { editorMode } from "../../src/editor/fieldState";
import { DEFAULT_MARKDOWN_FIELD_STRINGS } from "../../src/editor/strings";
import { withoutKeyborgNoise } from "./support";

withoutKeyborgNoise();

let container: HTMLDivElement;
let changes: EditorChange[];
let blurs: number;
let props: MarkdownFieldProps;

const markdown = (text: string): EditorContent => ({ kind: "markdown", markdown: text });

beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    changes = [];
    blurs = 0;
    props = {
        content: markdown("# Titel\n\nEin **fetter** Satz."),
        revision: 1,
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

function render(next: Partial<MarkdownFieldProps> = {}): void {
    props = { ...props, ...next };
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

function tabs(): HTMLElement[] {
    return [...container.querySelectorAll<HTMLElement>('[role="tab"]')];
}

/**
 * What a tab is called. Fluent keeps a second copy of the text in a tab that
 * is not selected, to hold the width the bold text will need; that copy is not
 * visible, and no part of the name.
 */
function nameOf(element: Element): string {
    return [...element.children]
        .filter((child) => window.getComputedStyle(child).visibility !== "hidden")
        .map((child) => child.textContent ?? "")
        .join("");
}

function tabNames(): string[] {
    return tabs().map(nameOf);
}

function tab(name: string): HTMLElement {
    const found = tabs().find((element) => nameOf(element) === name);
    if (found === undefined) {
        throw new Error(`there is no tab named ${name}`);
    }
    return found;
}

function selectedTab(): string | null {
    const selected = tabs().find((element) => element.getAttribute("aria-selected") === "true");
    return selected === undefined ? null : nameOf(selected);
}

function choose(name: string): void {
    act(() => {
        Simulate.click(tab(name));
    });
}

describe("the switch between the modes", () => {
    it("is a list of tabs with a name of its own", () => {
        render();

        const list = container.querySelector('[role="tablist"]');

        expect(list?.getAttribute("aria-label")).toBe(DEFAULT_MARKDOWN_FIELD_STRINGS.modes);
        expect(tabNames()).toEqual(["Edit", "Source", "Read"]);
    });

    it("starts with editing", () => {
        render();

        expect(selectedTab()).toBe("Edit");
        expect(editor().state.facet(editorMode)).toBe("edit");
    });

    it.each([
        ["Source", "source", "true"],
        ["Read", "read", "false"],
        ["Edit", "edit", "true"],
    ] as const)("changes the editor to %s", (name, mode, editable) => {
        render();
        choose("Source");

        choose(name);

        expect(selectedTab()).toBe(name);
        expect(editor().state.facet(editorMode)).toBe(mode);
        expect(editor().contentDOM.getAttribute("contenteditable")).toBe(editable);
    });

    it("keeps the text, and the editor, through every mode", () => {
        render();
        const view = editor();
        act(() => {
            view.dispatch({ changes: { from: view.state.doc.length, insert: " Mehr." }, userEvent: "input.type" });
        });

        choose("Source");
        choose("Read");
        choose("Edit");

        expect(editor()).toBe(view);
        expect(view.state.doc.toString()).toBe("# Titel\n\nEin **fetter** Satz. Mehr.");
        expect(changes).toHaveLength(1);
    });

    it("can be worked with the keyboard: its tabs are buttons in one group the arrow keys move through", () => {
        render();
        choose("Source");

        // Fluent hands the arrow keys to tabster, which reads what it is to do from this attribute:
        // the list is one stop for the Tab key, entered at the selected tab, and the arrows move in it.
        const group = container.querySelector('[role="tablist"]')?.getAttribute("data-tabster") ?? "";
        const entered = tabs().filter((element) => element.getAttribute("data-tabster")?.includes('"isDefault":true'));

        expect(tabs().every((element) => element.tagName === "BUTTON" && !element.hasAttribute("disabled"))).toBe(true);
        expect(group).toContain('"mover"');
        expect(entered.map(nameOf)).toEqual(["Source"]);
    });

    it("uses the names it was given", () => {
        render({
            strings: {
                ...DEFAULT_MARKDOWN_FIELD_STRINGS,
                modes: "Ansicht",
                modeNames: { edit: "Bearbeiten", source: "Quelltext", read: "Lesen" },
            },
        });

        expect(container.querySelector('[role="tablist"]')?.getAttribute("aria-label")).toBe("Ansicht");
        expect(tabNames()).toEqual(["Bearbeiten", "Quelltext", "Lesen"]);
    });

    it("starts where it is told to, and goes where it is told to later", () => {
        render({ mode: "source" });
        expect(selectedTab()).toBe("Source");

        choose("Read");
        expect(selectedTab()).toBe("Read");

        render({ mode: "edit" });
        expect(selectedTab()).toBe("Edit");

        render({ mode: "source" });
        expect(selectedTab()).toBe("Source");
        expect(editor().state.facet(editorMode)).toBe("source");
    });

    it("stays where the person put it when the field is drawn again", () => {
        render();
        choose("Source");

        render({ label: "Other" });
        render({ revision: 2, content: markdown("neu") });

        expect(selectedTab()).toBe("Source");
        expect(editor().state.facet(editorMode)).toBe("source");
    });
});

describe("a field that must not change", () => {
    it("offers no editing, and is shown for reading", () => {
        render({ readOnly: true });

        expect(tabNames()).toEqual(["Source", "Read"]);
        expect(selectedTab()).toBe("Read");
        expect(editor().state.readOnly).toBe(true);
        expect(editor().state.facet(editorMode)).toBe("read");
    });

    it("can still be looked at as source, and stays locked there", () => {
        render({ readOnly: true });

        choose("Source");

        expect(editor().state.facet(editorMode)).toBe("source");
        expect(editor().state.readOnly).toBe(true);
        expect(editor().contentDOM.getAttribute("contenteditable")).toBe("false");
    });

    it("is edited again, where it was left, once it may change", () => {
        render();
        render({ readOnly: true });
        expect(selectedTab()).toBe("Read");

        render({ readOnly: false });

        expect(selectedTab()).toBe("Edit");
        expect(editor().state.readOnly).toBe(false);
    });
});

describe("a field without formatting", () => {
    it("has no switch: there is one way to show plain text", () => {
        render({ content: { kind: "plain", text: "reiner Text", reason: "too-long" } });

        expect(container.querySelector('[role="tablist"]')).toBeNull();
        expect(editor().state.facet(editorMode)).toBe("edit");
        expect(container.textContent).toContain(DEFAULT_MARKDOWN_FIELD_STRINGS.plainNotices["too-long"]);
    });

    it("loses the switch when it loses its formatting, and is edited whatever was chosen", () => {
        render({ content: markdown("a".repeat(MAX_TEXT_LENGTH)) });
        choose("Read");

        render({ content: markdown("a".repeat(MAX_TEXT_LENGTH + 1)), revision: 2 });

        expect(container.querySelector('[role="tablist"]')).toBeNull();
        expect(editor().state.facet(editorMode)).toBe("edit");
        expect(editor().state.readOnly).toBe(false);
    });

    it("stays locked when it must not change", () => {
        render({ content: { kind: "plain", text: "reiner Text", reason: "too-long" }, readOnly: true });

        expect(editor().state.readOnly).toBe(true);
    });
});

describe("a field whose value may not be read", () => {
    it("has no switch and no editor", () => {
        render({ masked: true });

        expect(container.querySelector('[role="tablist"]')).toBeNull();
        expect(container.querySelector(".cm-editor")).toBeNull();
        expect(container.innerHTML).not.toContain("Titel");
        expect(container.textContent).toContain(DEFAULT_MARKDOWN_FIELD_STRINGS.maskedValue);
    });
});

describe("a field that is still being read", () => {
    const loading: EditorContent = { kind: "plain", text: "**reiner** Text", reason: "loading" };

    it("shows its text without formatting, and says nothing about that", () => {
        render({ content: loading });

        expect(editor().state.doc.toString()).toBe("**reiner** Text");
        expect(container.querySelector(".cm-ay-strong")).toBeNull();
        expect([...container.querySelectorAll('[role="status"]')].map((place) => place.textContent)).toEqual(["", ""]);
    });

    it("keeps the switch in its place, out of use", () => {
        render({ content: loading });

        expect(tabNames()).toEqual(["Edit", "Source", "Read"]);
        expect(tabs().every((element) => element.hasAttribute("disabled"))).toBe(true);
        choose("Read");
        expect(editor().state.facet(editorMode)).toBe("edit");

        render({ content: markdown("**fett**"), revision: 2 });

        expect(tabs().some((element) => element.hasAttribute("disabled"))).toBe(false);
        expect(selectedTab()).toBe("Edit");
    });

    it("has no switch any more once it turns out to have no formatting, and says nothing of its own about it", () => {
        render({ content: loading });

        render({ content: { kind: "plain", text: "**reiner** Text", reason: "unformatted" }, revision: 2 });

        expect(container.querySelector('[role="tablist"]')).toBeNull();
        expect([...container.querySelectorAll('[role="status"]')].map((place) => place.textContent)).toEqual(["", ""]);
    });
});

describe("what the caller has to say", () => {
    function notices(): string[] {
        return [...(container.querySelector('[role="status"]')?.children ?? [])].map((notice) => notice.textContent ?? "");
    }

    it("stands with the field", () => {
        render({ notices: ["offline"] });

        expect(notices()).toEqual([DEFAULT_MARKDOWN_FIELD_STRINGS.fieldNotices.offline]);
    });

    it("is each kind once, in an order of its own, in the words that were given", () => {
        const fieldNotices = {
            offline: "Eins.",
            incomplete: "Zwei.",
            unavailable: "Drei.",
            "mentions-unavailable": "Drei und halb.",
            "other-version": "Vier.",
            "outside-partly": "Fünf.",
            "outside-replaced": "Sechs.",
            "not-stored": "Sieben.",
            "not-stored-any-more": "Acht.",
            "not-stored-locked": "Neun.",
            "offline-locked": "Zehn.",
        };

        render({
            notices: ["not-stored", "unavailable", "mentions-unavailable", "offline", "outside-partly", "unavailable", "other-version"],
            strings: { ...DEFAULT_MARKDOWN_FIELD_STRINGS, fieldNotices },
        });

        expect(notices()).toEqual(["Eins.", "Drei.", "Drei und halb.", "Vier.", "Fünf.", "Sieben."]);
    });

    it("names who will not hear of being mentioned below that, for each reason once, and a name is nothing but text", () => {
        const name = '<img src="x" onerror="alert(1)"> {0} $&';
        render({
            notices: ["not-stored"],
            notTold: [
                { reason: "recently", names: ["Dana Winter", name] },
                { reason: "other", names: ["Kim Berg"] },
            ],
        });

        const { fieldNotices, notTold } = DEFAULT_MARKDOWN_FIELD_STRINGS;
        expect(notices()).toEqual([fieldNotices["not-stored"], notTold.recently(`Dana Winter, ${name}`), notTold.other("Kim Berg")]);
        expect(container.querySelector("img[src]")).toBeNull();
    });

    it("is read out as it comes: the place for it is there before, and what stood in it is not read again", () => {
        render();
        const place = container.querySelector('[role="status"]');
        expect(place?.childElementCount).toBe(0);
        expect(place?.getAttribute("aria-live")).toBe("polite");
        expect(place?.getAttribute("aria-atomic")).toBe("false");

        render({ notices: ["unavailable"] });
        const stood = place?.firstElementChild;
        render({ notices: ["offline", "unavailable"] });

        expect(container.querySelector('[role="status"]')).toBe(place);
        expect(place?.lastElementChild).toBe(stood);
        expect(place?.childElementCount).toBe(2);
    });
});

describe("leaving the field", () => {
    /** The focus leaves `from` for `to`, as the browser reports it. */
    function leave(from: Element, to: Element | null): void {
        act(() => {
            from.dispatchEvent(new FocusEvent("blur", { relatedTarget: to }));
        });
    }

    it("is reported when the focus goes somewhere else", () => {
        render();
        const outside = document.createElement("button");
        document.body.appendChild(outside);

        leave(editor().contentDOM, outside);

        expect(blurs).toBe(1);
        outside.remove();
    });

    it("is reported when the focus goes nowhere", () => {
        render();

        leave(editor().contentDOM, null);

        expect(blurs).toBe(1);
    });

    it("is reported when the content that waited for it is in place", async () => {
        const seen: string[] = [];
        render({
            content: markdown("eins"),
            onBlur: () => {
                seen.push(editor().state.doc.toString());
            },
        });
        await act(async () => {
            editor().focus();
            await Promise.resolve();
        });
        render({ content: markdown("von aussen"), revision: 2 });
        expect(editor().state.doc.toString()).toBe("eins");

        await act(async () => {
            editor().contentDOM.blur();
            await Promise.resolve();
        });

        expect(seen).toEqual(["von aussen"]);
        expect(changes).toEqual([]);
    });

    it("is not reported when the focus moves between the text and the switch", () => {
        render();

        leave(editor().contentDOM, tab("Source"));
        leave(tab("Source"), editor().contentDOM);

        expect(blurs).toBe(0);
    });
});

describe("the theme", () => {
    /** The rules on the page; the custom properties the field's provider defines are among them. */
    function tokens(): string {
        return [...document.querySelectorAll("style")]
            .flatMap((style) => [...(style.sheet?.cssRules ?? [])].map((rule) => rule.cssText))
            .join("\n");
    }

    it("is the host's when the host has one", () => {
        const theme: Theme = { ...webLightTheme, colorNeutralBackground1: "rgb(1, 2, 3)" };

        render({ theme });

        expect(tokens()).toContain("--colorNeutralBackground1: rgb(1, 2, 3)");
    });

    it("is Fluent's light theme when the host says nothing", () => {
        render();

        expect(tokens()).toContain(`--colorNeutralForeground1: ${webLightTheme.colorNeutralForeground1}`);
    });

    it("is Fluent's dark theme when the host only says that it is dark", () => {
        render({ isDarkTheme: true });

        expect(tokens()).toContain(`--colorNeutralForeground1: ${webDarkTheme.colorNeutralForeground1}`);
    });

    it("follows a theme that changes under the field", () => {
        render();

        render({ theme: { ...webLightTheme, colorNeutralBackground1: "rgb(9, 8, 7)" } });

        expect(tokens()).toContain("--colorNeutralBackground1: rgb(9, 8, 7)");
    });

    it("puts no box of its own around the field", () => {
        render();

        const provider = container.firstElementChild;

        expect(provider === null ? "" : window.getComputedStyle(provider).display).toBe("contents");
    });
});
