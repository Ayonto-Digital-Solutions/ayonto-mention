/** The buttons above the text, in the field as a form has it. */
import * as React from "react";
import * as ReactDOM from "react-dom";
import { act } from "react-dom/test-utils";
import { EditorView } from "@codemirror/view";

import { MarkdownField } from "../../src/components/MarkdownField";
import type { MarkdownFieldProps } from "../../src/components/MarkdownField";
import type { EditorChange } from "../../src/editor/content";
import { openLinkFields } from "../../src/editor/formatting/tools";
import { images } from "../../src/editor/images/images";
import { DEFAULT_MARKDOWN_FIELD_STRINGS } from "../../src/editor/strings";
import { pictureElement } from "../../src/services/images/pictureElement";
import type { ImageFailure } from "../../src/editor/images/config";
import { HEADS, STRINGS, ServiceByHand, fileOf, imageId, reference, turns } from "../images/support";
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

/** Opens a menu, and says what is in it. */
function open(name: string): string[] {
    click(name);
    // Without the pictures: one of them is drawn with digits.
    return items().map((one) => [...one.childNodes].filter((node) => node.nodeName !== "svg").map((node) => node.textContent).join(""));
}

const menu = (): HTMLElement | null => container.querySelector('[aria-expanded="true"] + [role="group"]');
const items = (): HTMLButtonElement[] => [...(menu()?.querySelectorAll("button") ?? [])];

/** What is under "More" is reached through it. */
function clickAnywhere(name: string): void {
    if (["Strikethrough", "Quote", "Horizontal line", "Code"].includes(name)) {
        click("More");
    }
    click(name);
}

/** Whether a button shows that it is on. */
function isPressed(name: string): string | null {
    const isInMenu = ["Strikethrough", "Quote", "Code"].includes(name);
    if (isInMenu) {
        click("More");
    }
    const pressed = button(name).getAttribute("aria-pressed");
    if (isInMenu) {
        click("More");
    }
    return pressed;
}

describe("the buttons", () => {
    it("are all there, each with a name, and with words that say it to everybody", () => {
        render("Text");

        expect(bar()?.getAttribute("aria-label")).toBe(toolbar.label);
        expect(buttons().map((one) => one.getAttribute("aria-label"))).toEqual([
            "Text style: Normal text",
            "Bold (Ctrl+B)",
            "Italic (Ctrl+I)",
            "Highlight",
            "Bulleted list",
            "Numbered list",
            "Checklist",
            "Link (Ctrl+K)",
            "More",
            "Undo (Ctrl+Z)",
            "Redo (Ctrl+Y)",
            "Show formatting marks",
        ]);
        for (const one of buttons().slice(1)) {
            expect(one.dataset.tip).toBe(one.getAttribute("aria-label"));
            expect(one.type).toBe("button");
        }
    });

    it("stand in groups with a name", () => {
        render("Text");
        expect([...(bar()?.querySelectorAll('[role="group"]') ?? [])].map((one) => one.getAttribute("aria-label"))).toEqual([
            "Text style",
            "Font",
            "Lists",
            "Insert",
            "More",
            "History",
            "Show formatting marks",
        ]);
    });

    it.each<[string, string]>([
        ["Bold", "**Text**"],
        ["Italic", "*Text*"],
        ["Strikethrough", "~~Text~~"],
        ["Highlight", "==Text=="],
        ["Code", "`Text`"],
        ["Bulleted list", "- Text"],
        ["Numbered list", "1. Text"],
        ["Checklist", "- [ ] Text"],
        ["Quote", "> Text"],
    ])("%s writes %s, shows it, and takes it off again", (name, expected) => {
        render("Text");
        select(0, 4);
        expect(isPressed(name)).toBe("false");

        clickAnywhere(name);
        expect(text()).toBe(expected);
        expect(isPressed(name)).toBe("true");
        expect(changes[changes.length - 1]).toMatchObject({ markdown: expected });

        clickAnywhere(name);
        expect(text()).toBe("Text");
        expect(isPressed(name)).toBe("false");
    });

    it("show what is on at the caret only while somebody is in the field", () => {
        render("**Text**");
        expect(button("Bold").getAttribute("aria-pressed")).toBe("false");

        select(4);
        expect(button("Bold").getAttribute("aria-pressed")).toBe("true");

        act(() => {
            editor().contentDOM.blur();
        });
        expect(button("Bold").getAttribute("aria-pressed")).toBe("false");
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
        expect(container.textContent).toContain(DEFAULT_MARKDOWN_FIELD_STRINGS.notices["format-in-code"]);
    });

    it("are there with the signs shown, too", () => {
        render("Text");
        click("Show formatting marks");
        expect(button("Show formatting marks").getAttribute("aria-pressed")).toBe("true");
        select(0, 4);
        click("Bold");
        expect(text()).toBe("**Text**");
        expect(editor().contentDOM.textContent).toBe("**Text**");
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

describe("whoever is on a button when it goes away", () => {
    const onBar = (): boolean => bar()?.contains(document.activeElement) === true;

    it.each([
        ["on a button", (): HTMLElement => button(toolbar.inline.strong)],
        [
            "in a menu",
            (): HTMLElement => {
                click(toolbar.more);
                return button(toolbar.quote);
            },
        ],
    ])("is in the text again: %s", (_where, placed) => {
        render("eins **zwei**");
        select(7);
        const target = placed();
        act(() => {
            target.focus();
        });
        expect(onBar()).toBe(true);

        render("eins **zwei**", { readOnly: true });
        expect(bar()).toBeNull();
        expect(document.activeElement).toBe(editor().contentDOM);
        expect(blurs).toBe(0);

        act(() => {
            editor().contentDOM.blur();
        });
        expect(blurs).toBe(1);
        render("eins **zwei**", { readOnly: false });
        expect(button(toolbar.inline.strong).getAttribute("aria-pressed")).toBe("false");
    });

    it("is there, too, when the buttons only go out of use", () => {
        render("eins **zwei**");
        select(7);
        act(() => {
            button(toolbar.inline.strong).focus();
        });

        render("", { content: { kind: "plain", text: "eins zwei", reason: "loading" }, revision: 2 });

        expect(button(toolbar.inline.strong).disabled).toBe(true);
        expect(document.activeElement).toBe(editor().contentDOM);
    });

    it("stays where it is when nobody was on a button", () => {
        const other = document.createElement("input");
        document.body.appendChild(other);
        render("eins");
        other.focus();

        render("eins", { readOnly: true });

        expect(document.activeElement).toBe(other);
        other.remove();
    });
});

describe("the text style", () => {
    const current = (): string | null => button("Text style: Normal text").textContent;

    it("is chosen from a list that names it and shows which one it is", () => {
        render("Text");
        select(0, 4);
        expect(current()).toBe("Normal text");

        expect(open("Text style: Normal text")).toEqual(["Normal text", "Large heading", "Heading", "Small heading"]);
        expect(items().map((one) => one.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false"]);

        click("Heading");
        expect(text()).toBe("## Text");
        expect(menu()).toBeNull();
        expect(document.activeElement).toBe(editor().contentDOM);
        expect(blurs).toBe(0);
        expect(button("Text style: Heading").getAttribute("aria-expanded")).toBe("false");
    });

    it.each<[string, string, string]>([
        ["Text", "Large heading", "# Text"],
        ["Text", "Small heading", "### Text"],
        ["## Text", "Small heading", "### Text"],
        ["## Text", "Normal text", "Text"],
        ["#### Text", "Normal text", "Text"],
        ["Text\n====", "Normal text", "Text"],
        // Chosen once more, it stays: this is no switch.
        ["## Text", "Heading", "## Text"],
        ["Text", "Normal text", "Text"],
        ["- Text", "Normal text", "- Text"],
        ["> ## Text", "Normal text", "> Text"],
    ])("makes %j, as %s, %j", (before, name, after) => {
        render(before);
        select(before.indexOf("Text") + 1);
        act(() => {
            container.querySelector<HTMLElement>('[aria-label^="Text style:"]')?.click();
        });
        click(name);
        expect(text()).toBe(after);
        for (const notice of ["format-not-possible", "format-in-code", "format-in-table"] as const) {
            expect(container.textContent).not.toContain(DEFAULT_MARKDOWN_FIELD_STRINGS.notices[notice]);
        }
    });

    it("turns all lines that are selected into text, and leaves those alone that are", () => {
        render("# Eins\n\nZwei\n\n### Drei\n\n- Vier");
        select(0, text().length);
        open("Text style: Normal text");
        click("Normal text");
        expect(text()).toBe("Eins\n\nZwei\n\nDrei\n\n- Vier");
    });

    it("says of a deeper heading what it looks like", () => {
        render("##### Text");
        select(8);
        expect(button("Text style: Small heading").textContent).toBe("Small heading");
    });
});

describe("a menu", () => {
    it("holds what is used less, by name", () => {
        render("Text");
        select(0);
        expect(open("More")).toEqual(["Strikethrough", "Quote", "Horizontal line", "Code"]);
        expect(button("More").getAttribute("aria-expanded")).toBe("true");
    });

    it("is a part of the field: opening it leaves the focus in the text, or puts it there", () => {
        render("Text");
        open("More");
        expect(document.activeElement).toBe(editor().contentDOM);
        expect(menu()).not.toBeNull();
        expect(blurs).toBe(0);
        expect(container.contains(menu())).toBe(true);
    });

    it("closes on its button, and when the other one is opened", () => {
        render("Text");
        select(0);
        open("More");
        open("Text style: Normal text");
        expect(container.querySelectorAll('[aria-expanded="true"]')).toHaveLength(1);
        click("Text style: Normal text");
        expect(menu()).toBeNull();
    });

    it("closes on Escape in the text, and nothing else hears of it", () => {
        render("Text");
        select(0);
        open("More");
        let heard = 0;
        container.addEventListener("keydown", () => {
            heard++;
        });

        const event = key(editor().contentDOM, "Escape");

        expect([heard, event.defaultPrevented]).toEqual([0, true]);
        expect(menu()).toBeNull();
        expect(document.activeElement).toBe(editor().contentDOM);
        key(editor().contentDOM, "Escape");
        expect(heard).toBe(1);
    });

    it("gives the focus back to its button when the keyboard was in it", () => {
        render("Text");
        act(() => {
            button("More").focus();
        });
        open("More");
        act(() => {
            items()[1]?.focus();
        });
        expect(menu()).not.toBeNull();

        key(items()[1], "Escape");

        expect(menu()).toBeNull();
        expect(document.activeElement).toBe(button("More"));
        expect(blurs).toBe(0);
    });

    it("closes when somebody writes on, presses elsewhere, or leaves", () => {
        render("Text");
        select(0);

        open("More");
        key(editor().contentDOM, "x");
        expect(menu()).toBeNull();

        open("More");
        act(() => {
            editor().contentDOM.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        });
        expect(menu()).toBeNull();

        open("More");
        act(() => {
            editor().contentDOM.blur();
        });
        expect(menu()).toBeNull();
        expect(blurs).toBe(1);
    });

    it("leaves the keys to an input method that is composing", () => {
        render("Text");
        select(0);
        open("More");
        const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true });
        act(() => {
            editor().contentDOM.dispatchEvent(event);
        });
        expect(event.defaultPrevented).toBe(false);
        expect(menu()).not.toBeNull();
    });

    it("listens to the page no longer than it is open", () => {
        render("Text");
        select(0);
        const added = jest.spyOn(document, "addEventListener");
        const removed = jest.spyOn(document, "removeEventListener");
        const own = (spy: jest.SpyInstance): unknown[] =>
            spy.mock.calls.filter(([type]) => ["mousedown", "keydown", "focusin"].includes(type as string)).map(([, listener]) => listener as unknown);
        open("More");
        const listeners = own(added);
        expect(listeners.length).toBeGreaterThanOrEqual(3);
        click("More");
        expect(own(removed)).toEqual(expect.arrayContaining(listeners));
    });
});

describe("a field that is not wide", () => {
    const observers: (() => void)[] = [];
    let width: number;

    beforeEach(() => {
        observers.length = 0;
        jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
        jest.spyOn(window, "ResizeObserver").mockImplementation(
            (callback) =>
                ({
                    observe: () => {
                        observers.push(() => {
                            callback([], {} as ResizeObserver);
                        });
                    },
                    unobserve: () => undefined,
                    disconnect: () => undefined,
                }),
        );
    });

    const names = (): (string | null)[] => buttons().map((one) => one.getAttribute("aria-label"));

    it("has no words on its buttons, and what does not fit under More", () => {
        width = 500;
        render("Text");
        select(0);
        expect(button("Text style: Normal text").textContent).toBe("Aa");
        expect(names()).not.toContain("Undo (Ctrl+Z)");
        expect(names()).toContain("Show formatting marks");
        expect(open("More")).toEqual(["Strikethrough", "Quote", "Horizontal line", "Code", "Undo", "Redo"]);
    });

    it("has only the most needed ones on a phone, and every other one under More", () => {
        width = 340;
        render("Text");
        select(0, 4);
        expect(names()).toEqual(["Text style: Normal text", "Bold (Ctrl+B)", "Italic (Ctrl+I)", "Bulleted list", "More"]);
        expect(open("More")).toEqual([
            "Highlight",
            "Numbered list",
            "Checklist",
            "Link",
            "Strikethrough",
            "Quote",
            "Horizontal line",
            "Code",
            "Undo",
            "Redo",
            "Show formatting marks",
        ]);

        click("Link");
        expect(menu()).toBeNull();
        expect(fields()).toHaveLength(2);
        expect(document.activeElement).toBe(fields()[1]);
    });

    it("keeps the way back from the signs in sight on a phone", () => {
        width = 340;
        render("Text");
        select(0);
        open("More");
        click("Show formatting marks");
        expect(names()).toContain("Show formatting marks");
        expect(button("Show formatting marks").getAttribute("aria-pressed")).toBe("true");
    });

    it("changes with the width of the field", () => {
        width = 340;
        render("Text");
        expect(names()).toHaveLength(5);
        width = 900;
        act(() => {
            observers.forEach((tell) => {
                tell();
            });
        });
        expect(names()).toHaveLength(12);
    });
});

describe("the button for images", () => {
    const HINT = "Insert an image";
    let service: ServiceByHand;
    let isOn: boolean;

    beforeEach(() => {
        service = new ServiceByHand();
        isOn = true;
    });

    function renderWith(markdown: string, next: Partial<MarkdownFieldProps> = {}): void {
        const setup = { service, picture: pictureElement, enabled: () => isOn, strings: STRINGS };
        render(markdown, { additions: [images(setup)], ...next });
    }

    const input = (): HTMLInputElement | null => container.querySelector('input[type="file"]');
    const names = (): (string | null)[] => buttons().map((one) => one.getAttribute("aria-label"));

    /** Presses the button, and chooses a file in the window the browser would show. */
    async function choose(press: () => void, meanwhile: () => void = () => undefined): Promise<void> {
        const element = input();
        if (element === null) {
            throw new Error("there is no input");
        }
        const shown = jest.spyOn(element, "click").mockImplementation(() => undefined);
        press();
        expect(shown).toHaveBeenCalledTimes(1);
        meanwhile();
        Object.defineProperty(element, "files", { value: [fileOf(HEADS.png, "a.png")], configurable: true });
        await act(async () => {
            element.dispatchEvent(new Event("change", { bubbles: true }));
            await turns();
            service.stored[0]?.settle({ kind: "stored", imageId: imageId(1) });
            await turns();
        });
    }

    it("is behind the one for links, says what it takes, and looks like it", () => {
        renderWith("Text");
        const link = button("Link");
        const image = button(HINT);

        expect(names()).toEqual(expect.arrayContaining([toolbar.imageHint]));
        expect(names().indexOf(toolbar.imageHint)).toBe(names().indexOf("Link (Ctrl+K)") + 1);
        expect(image.dataset.tip).toBe(toolbar.imageHint);
        expect(image.className).toBe(link.className);
        expect(image.type).toBe("button");
        expect(image.querySelector("svg")?.getAttribute("aria-hidden")).toBe(link.querySelector("svg")?.getAttribute("aria-hidden"));
        expect(image.hasAttribute("aria-pressed")).toBe(false);
    });

    it("puts the image where the caret is, and the focus stays in the text", async () => {
        renderWith("Vor und nach");
        select(4);
        await choose(() => {
            click(HINT);
        });

        expect(text()).toBe(`Vor ${reference("a.png", 1)} und nach`);
        expect(document.activeElement).toBe(editor().contentDOM);
        expect(blurs).toBe(0);
    });

    it("can be reached and pressed with the keyboard, as every other one", () => {
        renderWith("Text");
        const image = button(HINT);
        const element = input();
        const shown = jest.spyOn(element ?? image, "click").mockImplementation(() => undefined);

        act(() => {
            image.focus();
        });
        expect(document.activeElement).toBe(image);
        expect(image.tabIndex).toBe(button("Link").tabIndex);
        // Enter and the space bar click a button; the browser does that by itself.
        act(() => {
            image.click();
        });
        expect(shown).toHaveBeenCalledTimes(1);
        // The input itself is no stop on the way through the form, and nobody hears of it.
        expect(element?.hidden).toBe(true);
    });

    it("is not there where no image can be added, and comes and goes with that", () => {
        isOn = false;
        renderWith("Text");
        expect(names()).toHaveLength(12);
        expect(input()).toBeNull();

        isOn = true;
        renderWith("Text");
        expect(names()).toHaveLength(13);
        expect(input()).not.toBeNull();

        isOn = false;
        renderWith("Text");
        expect(names()).toHaveLength(12);
        // A window that is still open stays, and what is chosen there gets its answer.
        expect(input()).not.toBeNull();
    });

    it.each<[string, Partial<MarkdownFieldProps>, boolean, string]>([
        ["was locked", { readOnly: true }, true, "locked"],
        ["takes no more images", {}, false, "failed"],
    ])("says about what is chosen that it was not taken in, where the field %s meanwhile", async (_what, next, stays, reason) => {
        renderWith("Text");
        await choose(
            () => {
                click(HINT);
            },
            () => {
                isOn = stays;
                renderWith("Text", next);
            },
        );

        expect(service.stored).toHaveLength(0);
        expect(text()).toBe("Text");
        expect(container.querySelector(".cm-ay-upload-text")?.textContent).toBe(STRINGS.failed("a.png", reason as ImageFailure));
    });

    it.each<[string, Partial<MarkdownFieldProps>]>([
        ["is locked", { readOnly: true }],
        ["has no formatting", { formatting: false }],
        ["may not be read", { masked: true }],
    ])("is not there in a field that %s", (_what, next) => {
        renderWith("Text", next);
        expect(names()).not.toContain(toolbar.imageHint);
    });

    describe("in a field that is not wide", () => {
        let width: number;

        beforeEach(() => {
            jest.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
        });

        it.each([
            [753, "narrow", 719],
            [489, "phone", 455],
        ])("needs room of its own: at %d pixels the bar is %s with it, and without it only at %d", (own, room, usual) => {
            const has = (): boolean => (room === "narrow" ? names().includes("Undo (Ctrl+Z)") : names().includes("Link (Ctrl+K)"));
            const at = (pixels: number, on: boolean): boolean => {
                act(() => {
                    ReactDOM.unmountComponentAtNode(container);
                });
                width = pixels;
                isOn = on;
                renderWith("Text");
                return has();
            };

            expect([at(own, true), at(own + 1, true)]).toEqual([false, true]);
            expect([at(usual, false), at(usual + 1, false), at(own, false)]).toEqual([false, true, true]);
        });

        it("is in the bar still where its words are gone", () => {
            width = 500;
            renderWith("Text");
            expect(names()).toContain(toolbar.imageHint);
            expect(open("More")).not.toContain(toolbar.image);
        });

        it("is under More by its name on a phone, behind the link, and works from there", async () => {
            width = 340;
            renderWith("Text");
            select(4);
            expect(names()).not.toContain(toolbar.imageHint);
            const inMenu = open("More");
            expect(inMenu.slice(inMenu.indexOf("Link"), inMenu.indexOf("Link") + 2)).toEqual(["Link", "Image"]);

            await choose(() => {
                click("Image");
            });
            expect(menu()).toBeNull();
            expect(text()).toBe(`Text ${reference("a.png", 1)}`);
        });

        it("is not under More where no image can be added", () => {
            width = 340;
            isOn = false;
            renderWith("Text");
            expect(open("More")).not.toContain("Image");
        });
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
        expect(container.textContent).toContain(DEFAULT_MARKDOWN_FIELD_STRINGS.notices["format-in-code"]);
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
