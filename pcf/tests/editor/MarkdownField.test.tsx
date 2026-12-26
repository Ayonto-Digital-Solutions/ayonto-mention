import * as React from "react";
import * as ReactDOM from "react-dom";
import { act } from "react-dom/test-utils";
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

const bar = (): HTMLElement | null => container.querySelector('[role="toolbar"]');
const barButtons = (): HTMLButtonElement[] => [...(bar()?.querySelectorAll("button") ?? [])];

/** The switch that shows the signs the text is written with. */
function signs(): HTMLButtonElement {
    const found = barButtons().find((one) => one.getAttribute("aria-label") === DEFAULT_MARKDOWN_FIELD_STRINGS.toolbar.showSigns);
    if (found === undefined) {
        throw new Error("there is no switch for the signs");
    }
    return found;
}

function press(button: HTMLButtonElement): void {
    act(() => {
        button.click();
    });
}

async function enter(): Promise<void> {
    await act(async () => {
        editor().focus();
        // The editor tells itself of its focus a moment later.
        await new Promise((resolve) => setTimeout(resolve, 20));
    });
}

describe("reading and writing", () => {
    it("are one field, without a switch between them", () => {
        render();

        expect(container.querySelector('[role="tablist"]')).toBeNull();
        expect(editor().state.facet(editorMode)).toBe("edit");
        expect(editor().contentDOM.getAttribute("contenteditable")).toBe("true");
    });

    it("show the same text: nobody sees a sign appear when they click into it", async () => {
        render();
        const atRest = editor().contentDOM.textContent;
        expect(atRest).toBe("TitelEin fetter Satz.");

        await enter();

        expect(editor().contentDOM.textContent).toBe(atRest);
    });
});

it("keeps the room of the line below the text free without drawing it, and takes no more once somebody writes", () => {
    const look = (): { line: string; room: number } => {
        const footer = container.querySelector('[data-ayonto-editor] ~ div > [role="status"]')?.parentElement;
        if (footer == null) {
            throw new Error("there is nothing below the text");
        }
        const style = window.getComputedStyle(footer);
        return {
            line: style.borderTopStyle,
            room: (parseFloat(style.borderTopWidth) || 0) + parseFloat(style.getPropertyValue("padding-block-start")),
        };
    };
    render({ columnLimit: 4000 });
    const atRest = look();
    // A line without a colour would have one for whoever has the colours forced.
    expect(atRest.line).not.toBe("solid");
    act(() => {
        editor().focus();
    });
    const written = look();
    expect(written.line).toBe("solid");
    expect(written.room).toBe(atRest.room);
    expect(written.room).toBe(9);
});

describe("the switch for the signs of the text", () => {
    it("shows them all, and hides them again", () => {
        render();
        expect(signs().getAttribute("aria-pressed")).toBe("false");

        press(signs());
        expect(signs().getAttribute("aria-pressed")).toBe("true");
        expect(editor().state.facet(editorMode)).toBe("source");
        expect(editor().contentDOM.textContent).toBe("# TitelEin **fetter** Satz.");
        expect(container.textContent).toContain(DEFAULT_MARKDOWN_FIELD_STRINGS.signsHint);

        press(signs());
        expect(signs().getAttribute("aria-pressed")).toBe("false");
        expect(editor().state.facet(editorMode)).toBe("edit");
        expect(container.textContent).not.toContain(DEFAULT_MARKDOWN_FIELD_STRINGS.signsHint);
    });

    it("keeps the text, and the editor, and gives the focus to the text", () => {
        render();
        const view = editor();
        act(() => {
            view.dispatch({ changes: { from: view.state.doc.length, insert: " Mehr." }, userEvent: "input.type" });
        });

        press(signs());
        press(signs());

        expect(editor()).toBe(view);
        expect(view.state.doc.toString()).toBe("# Titel\n\nEin **fetter** Satz. Mehr.");
        expect(changes).toHaveLength(1);
        expect(document.activeElement).toBe(view.contentDOM);
        expect(blurs).toBe(0);
    });

    it("stays where the person put it when the field is drawn again", () => {
        render();
        press(signs());

        render({ label: "Other" });
        render({ revision: 2, content: markdown("neu") });

        expect(signs().getAttribute("aria-pressed")).toBe("true");
        expect(editor().state.facet(editorMode)).toBe("source");
    });
});

describe("a field that must not change", () => {
    it("has no buttons, is shown for reading, and says so", () => {
        render({ readOnly: true });

        expect(bar()).toBeNull();
        expect(editor().state.readOnly).toBe(true);
        expect(editor().state.facet(editorMode)).toBe("read");
        expect(container.textContent).toContain(DEFAULT_MARKDOWN_FIELD_STRINGS.readOnlyHint);
    });

    it("asks nobody to write", () => {
        const { placeholder } = DEFAULT_MARKDOWN_FIELD_STRINGS;
        render({ content: markdown("") });
        expect(editor().dom.textContent).toContain(placeholder);

        render({ readOnly: true });
        expect(editor().dom.textContent).not.toContain(placeholder);
        expect(editor().contentDOM.getAttribute("aria-placeholder")).toBeNull();

        render({ readOnly: false });
        expect(editor().dom.textContent).toContain(placeholder);
    });

    it("does not sound like a right that is missing where the connection is", () => {
        render({ readOnly: true, notices: ["offline-locked"] });
        expect(container.textContent).toContain(DEFAULT_MARKDOWN_FIELD_STRINGS.fieldNotices["offline-locked"]);
        expect(container.textContent).not.toContain(DEFAULT_MARKDOWN_FIELD_STRINGS.readOnlyHint);

        render({ readOnly: true, notices: ["not-stored-locked"] });
        expect(container.textContent).toContain(DEFAULT_MARKDOWN_FIELD_STRINGS.readOnlyHint);
    });

    it("is reached with Tab like one that is written in", () => {
        render();
        expect(editor().contentDOM.getAttribute("tabindex")).toBe("0");
        render({ readOnly: true });
        expect(editor().contentDOM.getAttribute("tabindex")).toBe("0");
    });

    it("does not show the signs either: there would be no way back", () => {
        render();
        press(signs());

        render({ readOnly: true });
        expect(editor().state.facet(editorMode)).toBe("read");
        expect(editor().contentDOM.getAttribute("contenteditable")).toBe("false");

        render({ readOnly: false });
        expect(editor().state.facet(editorMode)).toBe("source");
        expect(editor().state.readOnly).toBe(false);
        expect(container.textContent).not.toContain(DEFAULT_MARKDOWN_FIELD_STRINGS.readOnlyHint);
    });
});

describe("a field without formatting", () => {
    it("has no buttons for it", () => {
        render({ content: { kind: "plain", text: "reiner Text", reason: "too-long" } });

        expect(bar()).toBeNull();
        expect(editor().state.facet(editorMode)).toBe("edit");
        expect(container.textContent).toContain(DEFAULT_MARKDOWN_FIELD_STRINGS.plainNotices["too-long"]);
    });

    it("loses the buttons when it loses its formatting, and is edited whatever was chosen", () => {
        render({ content: markdown("a".repeat(MAX_TEXT_LENGTH)) });
        press(signs());
        act(() => {
            editor().contentDOM.blur();
        });

        render({ content: markdown("a".repeat(MAX_TEXT_LENGTH + 1)), revision: 2 });

        expect(bar()).toBeNull();
        expect(editor().state.facet(editorMode)).toBe("edit");
        expect(editor().state.readOnly).toBe(false);
    });

    it("stays locked when it must not change", () => {
        render({ content: { kind: "plain", text: "reiner Text", reason: "too-long" }, readOnly: true });

        expect(editor().state.readOnly).toBe(true);
    });
});

describe("a field whose value may not be read", () => {
    it("has no buttons and no editor", () => {
        render({ masked: true });

        expect(bar()).toBeNull();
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

    it("keeps the buttons in their place, out of use", () => {
        render({ content: loading });

        expect(barButtons().length).toBeGreaterThan(0);
        expect(barButtons().every((one) => one.disabled)).toBe(true);
        press(signs());
        expect(editor().state.facet(editorMode)).toBe("edit");

        render({ content: markdown("**fett**"), revision: 2 });

        expect(signs().disabled).toBe(false);
        expect(signs().getAttribute("aria-pressed")).toBe("false");
    });

    it("has no buttons any more once it turns out to have no formatting, and says nothing of its own about it", () => {
        render({ content: loading });

        render({ content: { kind: "plain", text: "**reiner** Text", reason: "unformatted" }, revision: 2 });

        expect(bar()).toBeNull();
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

    it("is not reported when the focus moves between the text and a button", () => {
        render();

        leave(editor().contentDOM, signs());
        leave(signs(), editor().contentDOM);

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
