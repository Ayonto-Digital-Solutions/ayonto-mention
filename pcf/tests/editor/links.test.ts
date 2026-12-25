import type { EditorView } from "@codemirror/view";

import { readMarkdown } from "../../src/domain/plainText";
import { checkUrl } from "../../src/domain/urlPolicy";
import { isPressToOpen, openLinkAt } from "../../src/editor/commands";
import type { EditorMode } from "../../src/editor/content";
import { bareTarget, decideLink, linkTarget } from "../../src/editor/links";
import {
    BulletWidget,
    CharacterWidget,
    HintLabelWidget,
    ImageWidget,
    PipeWidget,
    RuleWidget,
    TaskWidget,
} from "../../src/editor/widgets";
import { anchors, caretAt, focus, hidden, mount, press, stateFor, styled, treeOf, unmountAll } from "./support";

afterEach(() => {
    unmountAll();
    jest.restoreAllMocks();
});

/** An editor whose opened addresses are written down instead of opened. */
function mountRecording(markdown: string, mode: EditorMode = "edit"): { view: EditorView; opened: string[] } {
    const opened: string[] = [];
    const view = mount(markdown, {
        mode,
        openLink: (url) => {
            opened.push(url);
        },
    });
    return { view, opened };
}

function link(view: EditorView, index = 0): HTMLAnchorElement {
    const anchor = view.contentDOM.querySelectorAll<HTMLAnchorElement>("a.cm-ay-link")[index];
    if (anchor === undefined) {
        throw new Error("the editor drew no such link");
    }
    return anchor;
}

/** Clicks an element. Returns whether the browser was kept from acting on the click itself. */
function click(element: Element, modifiers: MouseEventInit = {}): boolean {
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...modifiers });
    element.dispatchEvent(event);
    return event.defaultPrevented;
}

describe("the address a destination stands for", () => {
    it.each([
        ["https://example.com/a", "https://example.com/a"],
        ["<https://example.com/a b>", "https://example.com/a b"],
        ["https://example.com/?a=1\\&b=2", "https://example.com/?a=1&b=2"],
        ["https://example.com/?a=1&amp;b=2", "https://example.com/?a=1&b=2"],
        ["https://example.com/a\\_b\\(c\\)", "https://example.com/a_b(c)"],
        // An escaped ampersand starts no reference: the two are read in one pass.
        ["https://example.com/?a\\&amp;b", "https://example.com/?a&amp;b"],
        // A backslash in front of a letter is a backslash.
        ["https://example.com/a\\b", "https://example.com/a\\b"],
        ["https://example.com/&unbekannt;", "https://example.com/&unbekannt;"],
        ["java&#115;cript:alert(1)", "javascript:alert(1)"],
        ["java\\script:alert(1)", "java\\script:alert(1)"],
        ["", ""],
    ])("reads %j as %j", (written, target) => {
        expect(linkTarget(written)).toBe(target);
    });

    it.each([
        ["https://example.com/", "https://example.com/"],
        ["www.example.com", "http://www.example.com"],
        ["WWW.example.com", "http://WWW.example.com"],
        ["name@example.com", "mailto:name@example.com"],
        ["mailto:name@example.com", "mailto:name@example.com"],
    ])("reads the bare address %j as %j", (written, target) => {
        expect(bareTarget(written)).toBe(target);
    });

    it("is decided by the one check for addresses, as a link", () => {
        for (const target of ["https://example.com/a", "javascript:alert(1)", "http://user:pw@example.com/", ""]) {
            expect(decideLink(target)).toEqual(checkUrl(target, "link"));
        }
    });
});

describe("an address that is allowed", () => {
    it.each([
        ["[Doku](https://example.com/a)", "Doku", "https://example.com/a"],
        ["[Doku](<https://example.com/a>)", "Doku", "https://example.com/a"],
        ['[Doku](https://example.com/a "Titel")', "Doku", "https://example.com/a"],
        ["[Doku](HTTPS://EXAMPLE.COM/a)", "Doku", "https://example.com/a"],
        ["[Doku](https://example.com/?a=1\\&b=2)", "Doku", "https://example.com/?a=1&b=2"],
        ["[Doku](https://example.com/?a=1&amp;b=2)", "Doku", "https://example.com/?a=1&b=2"],
        ["[Doku][ref]\n\n[ref]: https://example.com/r", "Doku", "https://example.com/r"],
        ["[Doku][REF]\n\n[ref]: <https://example.com/r>", "Doku", "https://example.com/r"],
        ["[ref][]\n\n[ref]: https://example.com/r", "ref", "https://example.com/r"],
        ["[ref]\n\n[ref]: https://example.com/r", "ref", "https://example.com/r"],
        ["<https://example.com/a>", "https://example.com/a", "https://example.com/a"],
        ["Siehe https://example.com/a dort", "https://example.com/a", "https://example.com/a"],
        ["Siehe www.example.com dort", "www.example.com", "http://www.example.com/"],
        ["Mail an name@example.com bitte", "name@example.com", "mailto:name@example.com"],
        ["[Mail](mailto:name@example.com)", "Mail", "mailto:name@example.com"],
    ])("written %j is a link on %j to %j", (markdown, text, href) => {
        const decision = checkUrl(href, "link");
        const [anchor, ...others] = anchors(stateFor(markdown));

        expect(decision).toMatchObject({ allowed: true, url: href });
        expect(others).toEqual([]);
        expect(anchor?.text).toBe(text);
        expect(anchor?.attributes).toMatchObject({ href, rel: "noopener noreferrer", target: "_blank" });
    });

    it("is put on the page in its canonical form and in no other", () => {
        const { view } = mountRecording("[Doku](HTTPS://EXAMPLE.COM:443/a/../b)");

        const anchor = link(view);

        expect(anchor.getAttribute("href")).toBe("https://example.com/b");
        expect(anchor.getAttribute("rel")).toBe("noopener noreferrer");
        expect(anchor.getAttribute("target")).toBe("_blank");
        expect(anchor.textContent).toBe("Doku");
        expect(view.dom.outerHTML).not.toContain("EXAMPLE.COM");
    });

    it("has every address drawn again by the check, with every drawing", () => {
        const view = mount("[Doku](https://example.com/a)");
        expect(anchors(view.state)).toHaveLength(1);

        // Somebody writes another address into the field.
        view.dispatch({ changes: { from: 7, to: 28, insert: "javascript:alert(1)" } });

        expect(view.state.doc.toString()).toBe("[Doku](javascript:alert(1))");
        expect(anchors(view.state)).toEqual([]);
        expect(view.contentDOM.querySelector("a")).toBeNull();
    });
});

describe("an address that is not allowed", () => {
    const refused = [
        "javascript:alert(1)",
        "JaVaScRiPt:alert(1)",
        "java&#115;cript:alert(1)",
        "data:text/html,x",
        "vbscript:x",
        "file:///etc/passwd",
        "http://user:pw@example.com/",
        "//example.com/x",
        "/relativ",
        "",
    ];

    it.each(refused)("%j is no link, and says so", (address) => {
        const markdown = `[Text](<${address}>)`;
        const state = stateFor(markdown);

        expect(checkUrl(linkTarget(`<${address}>`), "link").allowed).toBe(false);
        expect(anchors(state)).toEqual([]);
        expect(styled(state, "cm-ay-link-blocked")).toEqual(["Text"]);
    });

    it("leaves no trace of itself on the page", () => {
        const view = mount("[Text](javascript:alert(1)) und <javascript:alert(2)> und [x]\n\n[x]: javascript:alert(3)", {
            mode: "read",
        });

        expect(view.contentDOM.querySelector("a")).toBeNull();
        for (const element of view.dom.querySelectorAll("*")) {
            for (const attribute of element.getAttributeNames()) {
                expect(element.getAttribute(attribute)).not.toMatch(/javascript:/i);
            }
        }
    });

    it("is no link as an autolink either", () => {
        const state = stateFor("<javascript:alert(1)> und <https://user:pw@example.com/>");

        expect(anchors(state)).toEqual([]);
    });

    it.each(["http://0x7f.0.0.1/admin", "xmpp:a@example.com", "https://example.com:99999/"])(
        "stays ordinary text when it stands bare in the text: %s",
        (address) => {
            const text = `Siehe ${address} dort`;
            const state = stateFor(text);
            const read: string[] = [];
            treeOf(state)?.iterate({
                enter(node) {
                    if (node.name === "URL") {
                        read.push(text.slice(node.from, node.to));
                    }
                },
            });

            // The parser does take it for an address; the check does not let it be one.
            expect(read).toEqual([address]);
            expect(checkUrl(address, "link").allowed).toBe(false);
            expect(anchors(state)).toEqual([]);
            expect(styled(state, "cm-ay-link-blocked")).toEqual([]);
        },
    );
});

describe("links do not nest", () => {
    it("draws one link for an address that is its own text", () => {
        const state = stateFor("[https://example.com](https://example.com/)");

        expect(anchors(state).map((anchor) => [anchor.text, anchor.attributes.href])).toEqual([
            ["https://example.com", "https://example.com/"],
        ]);
    });

    it("draws one link for a mail address that is the text of another", () => {
        const state = stateFor("[name@example.com und www.example.org](https://example.com/)");

        expect(anchors(state).map((anchor) => anchor.attributes.href)).toEqual(["https://example.com/"]);
    });

    it("takes the address behind the text for the target, not one inside it", () => {
        const state = stateFor("[www.example.org](https://example.com/ziel)");

        expect(anchors(state).map((anchor) => [anchor.text, anchor.attributes.href])).toEqual([
            ["www.example.org", "https://example.com/ziel"],
        ]);
    });

    it("puts no anchor inside an anchor on the page", () => {
        const view = mount("[https://example.com **fett** www.example.org](https://example.com/)", { mode: "read" });

        expect(view.contentDOM.querySelectorAll("a")).toHaveLength(1);
        expect(view.contentDOM.querySelector("a a")).toBeNull();
    });

    it.each([
        ["an autolink", "[<https://a.example.com/>](https://b.example.com/)"],
        ["an autolink among words", "[a <https://a.example.com/> b](https://b.example.com/)"],
        ["a bare address in bold", "[**www.a.example.com**](https://b.example.com/)"],
    ])("draws one link around %s in the text of another", (_what, written) => {
        const state = stateFor(written);
        const view = mount(written, { mode: "read" });

        expect(anchors(state).map((anchor) => anchor.attributes.href)).toEqual(["https://b.example.com/"]);
        expect(view.contentDOM.querySelectorAll("a")).toHaveLength(1);
        expect(view.contentDOM.querySelector("a a")).toBeNull();
    });

    it.each([
        ["an autolink", "[<https://a.example.com/>](https://b.example.com/)", 3],
        ["a bare address in bold", "[**www.a.example.com**](https://b.example.com/)", 6],
    ])("opens the link that is drawn, not %s inside its text", (_what, written, inside) => {
        const { view, opened } = mountRecording(written, "read");

        click(link(view));
        openLinkAt(view, inside);

        expect(opened).toEqual(["https://b.example.com/", "https://b.example.com/"]);
    });

    it("opens nothing through an address inside the text of a link that is not allowed", () => {
        const written = "[<https://a.example.com/>](javascript:alert(1))";
        const { view, opened } = mountRecording(written, "read");

        expect(anchors(view.state)).toEqual([]);
        expect(openLinkAt(view, 3)).toBe(false);
        expect(opened).toEqual([]);
    });

    it("links a bare address again once the link around it has ended", () => {
        const state = stateFor("[a](https://example.com/a) und https://example.org/b");

        expect(anchors(state).map((anchor) => anchor.attributes.href)).toEqual([
            "https://example.com/a",
            "https://example.org/b",
        ]);
    });
});

describe("a link by reference", () => {
    const twice = "[a][r]\n\n[r]: https://one.example.com/\n[r]: https://two.example.com/";

    it("takes the first definition of a label, as CommonMark has it", () => {
        const { view, opened } = mountRecording(twice, "read");

        click(link(view));

        expect(anchors(view.state).map((anchor) => anchor.attributes.href)).toEqual(["https://one.example.com/"]);
        expect(opened).toEqual(["https://one.example.com/"]);
    });

    it("compares labels without regard to case and inner spaces", () => {
        const state = stateFor("[a][Ein   Label]\n\n[ein label]: https://example.com/a");

        expect(anchors(state).map((anchor) => anchor.attributes.href)).toEqual(["https://example.com/a"]);
    });
});

describe("a label that is blank", () => {
    const text = "[text][ ]\n\n[text]: https://example.com/";

    it("names nothing, as in the plain text: the brackets stay as they are written", () => {
        const { view, opened } = mountRecording(text, "read");

        expect(anchors(view.state)).toEqual([]);
        expect(hidden(view.state)).toEqual([]);
        expect(openLinkAt(view, 2)).toBe(false);
        expect(opened).toEqual([]);
        expect(readMarkdown(text).projection?.text).toContain("[text][ ]");
    });

    it("is not the empty label, which names the link by its text", () => {
        const state = stateFor("[text][]\n\n[text]: https://example.com/");

        expect(anchors(state).map((anchor) => anchor.attributes.href)).toEqual(["https://example.com/"]);
    });
});

describe("what is not drawn as a link is not opened as one", () => {
    it("the marker of a hint block, whatever a definition makes of its brackets", () => {
        const text = "> [!NOTE]\n> Text\n\n[!note]: https://example.com/";
        const { view, opened } = mountRecording(text, "read");

        expect(anchors(view.state)).toEqual([]);
        expect(openLinkAt(view, 4)).toBe(false);
        expect(opened).toEqual([]);
    });

    it("a link without text", () => {
        const { view, opened } = mountRecording("[](https://example.com/)", "read");

        expect(anchors(view.state)).toEqual([]);
        expect(openLinkAt(view, 1)).toBe(false);
        expect(opened).toEqual([]);
    });
});

describe("the key that opens a link", () => {
    const text = "Ein [Link](https://example.com/a), ein [böser](javascript:alert(1)) und Text.";

    it.each([
        ["in plain text", "edit", text.indexOf("Text")],
        ["in the address of a link", "edit", text.indexOf("example")],
        ["in a link that is not allowed", "edit", text.indexOf("böser") + 1],
        ["anywhere in the source mode", "source", text.indexOf("Link") + 1],
    ] as const)("is the editor's, and changes nothing, with the caret %s", async (_where, mode, caret) => {
        const { view, opened } = mountRecording(text, mode);
        await focus(view);
        caretAt(view, caret);

        const taken = press(view, "Enter", { ctrlKey: true });

        expect(taken).toBe(true);
        expect(view.state.doc.toString()).toBe(text);
        expect(opened).toEqual([]);
    });
});

/** Clicks an element with the middle button. Returns whether the browser was kept from acting on it itself. */
function middleClick(element: Element): boolean {
    const event = new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 });
    element.dispatchEvent(event);
    return event.defaultPrevented;
}

describe("the middle button on a link", () => {
    const text = "Ein [Link](https://example.com/a).";

    it("opens the link through the one place that opens, not through the browser", () => {
        const { view, opened } = mountRecording(text, "read");

        const taken = middleClick(link(view));

        expect(taken).toBe(true);
        expect(opened).toEqual(["https://example.com/a"]);
    });

    it("goes where the document says, whatever the page was made to say", () => {
        const { view, opened } = mountRecording(text, "read");
        link(view).setAttribute("href", "https://example.org/anderswo");

        middleClick(link(view));

        expect(opened).toEqual(["https://example.com/a"]);
    });

    it("opens nothing while editing, and is still not left to the browser", async () => {
        const { view, opened } = mountRecording(text);
        await focus(view);

        expect(middleClick(link(view))).toBe(true);
        expect(opened).toEqual([]);
    });

    it("leaves every other button of the mouse alone", () => {
        const { view, opened } = mountRecording(text, "read");
        const event = new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 2 });

        link(view).dispatchEvent(event);

        expect(event.defaultPrevented).toBe(false);
        expect(opened).toEqual([]);
    });
});

describe("a click on what is drawn in place of characters, inside a link", () => {
    const drawnInLinks = [
        ["a character reference", "[Müller &amp; Söhne](https://example.com/a)", ".cm-ay-entity"],
        ["a picture", "[Siehe ![Bild](https://example.org/b.png) dort](https://example.com/a)", ".cm-ay-image"],
        ["an escaped pipe in a table", "| x |\n|---|\n| [a \\| b](https://example.com/a) |", ".cm-ay-pipe"],
    ] as const;

    function drawnIn(view: EditorView, selector: string): Element {
        const element = view.contentDOM.querySelector(`a.cm-ay-link ${selector}`);
        if (element === null) {
            throw new Error(`the link holds no ${selector}`);
        }
        return element;
    }

    it.each(drawnInLinks)("is a click on the link, with either button: %s", (_what, markdown, selector) => {
        const { view, opened } = mountRecording(markdown, "read");

        expect(click(drawnIn(view, selector))).toBe(true);
        expect(opened).toEqual(["https://example.com/a"]);
        expect(middleClick(drawnIn(view, selector))).toBe(true);
        expect(opened).toEqual(["https://example.com/a", "https://example.com/a"]);
    });

    it.each(drawnInLinks)("goes where the document says, whatever the page was made to say: %s", (_what, markdown, selector) => {
        const { view, opened } = mountRecording(markdown, "read");
        link(view).setAttribute("href", "https://example.org/anderswo");

        expect(click(drawnIn(view, selector))).toBe(true);
        expect(middleClick(drawnIn(view, selector))).toBe(true);

        expect(opened).toEqual(["https://example.com/a", "https://example.com/a"]);
    });

    it.each(drawnInLinks)("opens nothing while editing, and is still not left to the browser: %s", async (_what, markdown, selector) => {
        const { view, opened } = mountRecording(`Zeile\n\n${markdown}`);
        await focus(view);

        expect(click(drawnIn(view, selector))).toBe(true);
        expect(middleClick(drawnIn(view, selector))).toBe(true);
        expect(opened).toEqual([]);
    });

    it("is left to the drawing itself only where that is there to be clicked: the box of a task", () => {
        const drawings = [
            new BulletWidget(false),
            new RuleWidget(),
            new CharacterWidget("&"),
            new PipeWidget(),
            new HintLabelWidget("Hinweis"),
            new ImageWidget("Bild"),
        ];

        expect(drawings.map((drawing) => drawing.ignoreEvent())).toEqual(drawings.map(() => false));
        expect(new TaskWidget(false, true, "Aufgabe", () => undefined).ignoreEvent()).toBe(true);
    });
});

describe("the address the editor opens", () => {
    /** Opens the first link of a document and says what the column gets for the document. */
    function openedAndShown(markdown: string): { readonly opened: string[]; readonly shown: string } {
        const { view, opened } = mountRecording(markdown, "read");
        click(link(view));
        return { opened, shown: readMarkdown(markdown).projection?.text ?? "" };
    }

    /**
     * Whether the column says where a link goes: the target stands in it, or
     * the words of the link are the target, but for how it starts and for a
     * slash at its end.
     */
    function saysTarget(words: string, target: string, shown: string): boolean {
        return shown.includes(target) || words === target.replace(/^(?:mailto:|https?:\/\/)/, "").replace(/\/$/, "");
    }

    it.each([
        ["[Link](https://example.com/a)", "https://example.com/a", "Link (https://example.com/a)"],
        ["[Link][a]\n\n[a]: https://example.com/a", "https://example.com/a", "Link (https://example.com/a)"],
        ["<https://example.com/a>", "https://example.com/a", "https://example.com/a"],
        ["https://example.com/a", "https://example.com/a", "https://example.com/a"],
        ["[https://example.com/a](https://example.com/a)", "https://example.com/a", "https://example.com/a"],
    ])("stands in the plain text: %s", (markdown, target, text) => {
        const { opened, shown } = openedAndShown(markdown);

        expect(opened).toEqual([target]);
        expect(shown.split("\n")[0]).toBe(text);
    });

    it.each([
        ["[Info auf www.example.org lesen](https://example.com/)", "https://example.com/", "Info auf www.example.org lesen (https://example.com/)"],
        ["[name@example.com und www.example.org](https://example.com/)", "https://example.com/", "name@example.com und www.example.org (https://example.com/)"],
        ["[www.example.org](https://example.com/ziel)", "https://example.com/ziel", "www.example.org (https://example.com/ziel)"],
        ["[www.example.com](https://www.example.com/)", "https://www.example.com/", "www.example.com"],
    ])("can be told from the plain text also when the text of the link holds an address: %s", (markdown, target, text) => {
        const { opened, shown } = openedAndShown(markdown);
        const words = /^\[(.*?)\]/.exec(markdown)?.[1] ?? "";

        expect(opened).toEqual([target]);
        expect(shown).toBe(text);
        expect(saysTarget(words, target, shown)).toBe(true);
    });
});

describe("text in brackets that is no link", () => {
    it("stays as it is written when nothing defines it", () => {
        const state = stateFor("Ein [Wort] und [noch eins][fehlt].");

        expect(anchors(state)).toEqual([]);
        expect(hidden(state)).toEqual([]);
    });
});

describe("opening a link", () => {
    const text = "Siehe [Doku](https://example.com/a) dort.";
    const inText = text.indexOf("Doku") + 1;

    it("happens on a click while reading", () => {
        const { view, opened } = mountRecording(text, "read");

        const prevented = click(link(view));

        expect(opened).toEqual(["https://example.com/a"]);
        expect(prevented).toBe(true);
    });

    it("happens on a click in a field nobody is in, and the click does not put anybody there", () => {
        const { view, opened } = mountRecording(text);
        expect(link(view).title).toBe("https://example.com/a");
        const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 });
        link(view).dispatchEvent(press);

        const prevented = click(link(view));

        expect([press.defaultPrevented, prevented]).toEqual([true, true]);
        expect(opened).toEqual(["https://example.com/a"]);
        expect(view.hasFocus).toBe(false);
        expect(view.state.selection.main.head).toBe(0);
    });

    it("keeps a press from the editor only where the click it begins opens something", async () => {
        const { view } = mountRecording(text);
        const isKept = (more: MouseEventInit = {}, state = view.state): boolean =>
            isPressToOpen(new MouseEvent("mousedown", { button: 0, ...more }), state);

        expect(isKept()).toBe(true);
        // One that selects, and the other buttons.
        expect([isKept({ shiftKey: true }), isKept({ button: 1 }), isKept({ button: 2 })]).toEqual([false, false, false]);
        expect(isKept({}, stateFor(text, { mode: "source" }))).toBe(false);
        expect(isKept({}, stateFor(text, { mode: "read" }))).toBe(true);
        await focus(view);
        expect(isKept()).toBe(false);
    });

    it("does not happen on a plain click while editing, and the browser does not follow it either", async () => {
        const { view, opened } = mountRecording(text);
        await focus(view);
        expect(link(view).title).toContain("https://example.com/a\n");

        const prevented = click(link(view));

        expect(opened).toEqual([]);
        expect(prevented).toBe(true);
    });

    it.each([["ctrlKey"], ["metaKey"]] as const)("happens on a click with %s while editing", async (modifier) => {
        const { view, opened } = mountRecording(text);
        await focus(view);

        const prevented = click(link(view), { [modifier]: true });

        expect(opened).toEqual(["https://example.com/a"]);
        expect(prevented).toBe(true);
    });

    it.each(["edit", "read"] as const)("happens from the keyboard in the %s mode, with the caret in its text", async (mode) => {
        const { view, opened } = mountRecording(text, mode);
        await focus(view);
        caretAt(view, inText);

        const taken = press(view, "Enter", { ctrlKey: true });

        expect(taken).toBe(true);
        expect(opened).toEqual(["https://example.com/a"]);
        expect(view.state.doc.toString()).toBe(text);
    });

    it("does not happen from the keyboard with the caret elsewhere", async () => {
        const { view, opened } = mountRecording(text);
        await focus(view);
        caretAt(view, 2);

        press(view, "Enter", { ctrlKey: true });

        expect(opened).toEqual([]);
    });

    it("does not happen with the caret in the address: that is text to edit", async () => {
        const { view, opened } = mountRecording(text);
        await focus(view);
        caretAt(view, text.indexOf("example"));

        press(view, "Enter", { ctrlKey: true });

        expect(opened).toEqual([]);
    });

    it("never happens in the source mode", async () => {
        const { view, opened } = mountRecording(text, "source");
        await focus(view);
        caretAt(view, inText);

        press(view, "Enter", { ctrlKey: true });

        expect(openLinkAt(view, inText)).toBe(false);
        expect(opened).toEqual([]);
    });

    it("never happens in a field without formatting", () => {
        const opened: string[] = [];
        const view = mount("", {
            content: { kind: "plain", text, reason: "too-long" },
            openLink: (url) => {
                opened.push(url);
            },
        });

        expect(openLinkAt(view, inText)).toBe(false);
        expect(opened).toEqual([]);
    });

    it("never happens for an address that is not allowed", async () => {
        const blocked = "Siehe [Doku](javascript:alert(1)) dort.";
        const { view, opened } = mountRecording(blocked, "read");
        await focus(view);
        caretAt(view, inText);

        press(view, "Enter", { ctrlKey: true });
        const target = view.contentDOM.querySelector(".cm-ay-link-blocked");

        expect(target).not.toBeNull();
        expect(target === null ? null : click(target)).toBe(false);
        expect(openLinkAt(view, inText)).toBe(false);
        expect(opened).toEqual([]);
    });

    it("goes where the document says, whatever the page was made to say", () => {
        const { view, opened } = mountRecording(text, "read");
        const anchor = link(view);

        // Something on the page rewrites the link after it was drawn.
        anchor.setAttribute("href", "https://evil.example/");
        click(anchor);

        expect(opened).toEqual(["https://example.com/a"]);
    });

    it("opens the address of a reference, an autolink and a bare address alike", () => {
        const { view, opened } = mountRecording(
            "[a][ref] <https://example.org/b> www.example.net\n\n[ref]: https://example.com/a",
            "read",
        );

        click(link(view, 0));
        click(link(view, 1));
        click(link(view, 2));

        expect(opened).toEqual(["https://example.com/a", "https://example.org/b", "http://www.example.net/"]);
    });

    it("opens in a tab of its own that knows nothing of this page", () => {
        const open = jest.spyOn(window, "open").mockImplementation(() => null);
        const view = mount(text, { mode: "read" });

        click(link(view));

        expect(open.mock.calls).toEqual([["https://example.com/a", "_blank", "noopener,noreferrer"]]);
    });

    it("opens nothing by itself: drawing a link calls nobody", () => {
        const open = jest.spyOn(window, "open").mockImplementation(() => null);
        const { opened } = mountRecording(text, "read");
        mount(text, { mode: "read" });

        expect(opened).toEqual([]);
        expect(open).not.toHaveBeenCalled();
    });
});
