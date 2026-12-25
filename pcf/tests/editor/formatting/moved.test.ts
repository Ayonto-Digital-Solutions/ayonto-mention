/**
 * Formatted text and links on their way from one place to another, with the
 * mouse or by way of the clipboard. No sign comes to light, no letter gets
 * lost, a link keeps its address, and no words get that of another one.
 */
import { undo } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";

import { MARKDOWN_TYPE } from "../../../src/editor/clipboard";
import { wrappedIn } from "../../../src/editor/formatting/wrapped";
import { readAs } from "../../../src/editor/formatting/written";
import { carrier, docOf, paste, settle, take, unmountAll } from "../support";
import { fieldAt, marked, seen } from "./keys";

afterEach(() => {
    unmountAll();
    jest.restoreAllMocks();
});

/** Drags what is selected to a place. */
function drag(view: EditorView, at: number, held: MouseEventInit = {}): void {
    const { transfer } = carrier();
    jest.spyOn(view, "posAtCoords").mockReturnValue(at);
    for (const type of ["dragstart", "drop"]) {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 0, clientY: 0, ...held });
        Object.defineProperty(event, "dataTransfer", { value: transfer });
        view.contentDOM.dispatchEvent(event);
        settle(view);
    }
}

/** What becomes of a text when the stretch between the bars is dragged to the place with the "^". One step back, and it is as it was. */
function dragged(text: string, held: MouseEventInit = {}): string {
    const { head } = fieldAt(text.replace(/‖/g, "").replace("^", "‖")).state.selection.main;
    const view = fieldAt(text.replace("^", ""));
    const start = docOf(view);
    drag(view, head, held);
    const result = marked(view).replace(/‖/g, "");
    undo(view);
    expect(docOf(view)).toBe(start);
    return result;
}

describe("whatever is dragged to wherever it can be dropped", () => {
    const SIGNS = /[*~=`[\]()#]/;
    const letters = (text: string): string => [...text.replace(/\]\(u:.\)|[^\p{L}]/gu, "")].sort().join("");
    const addresses = (text: string): number => text.split("](u:").length - 1;

    /** The places a pointer finds: none between two characters nobody sees. */
    function placesIn(text: string): { readonly isPlace: (at: number) => boolean; readonly isShown: (at: number) => boolean } {
        const hidden = new Set<number>();
        for (const { from, to, inside } of wrappedIn(readAs(text), { from: 0, to: text.length })) {
            for (let at = from; at < to; at++) {
                if (at < inside.from || at >= inside.to) {
                    hidden.add(at);
                }
            }
        }
        return { isPlace: (at) => !hidden.has(at - 1) || !hidden.has(at), isShown: (at) => !hidden.has(at) };
    }

    it.each(["x **a *b*** c", "a **bc** e", "x **[ab](u:a)** c", "x [**ab**](u:a) c", "x *a***b** c", "a ~~b~~ [c](u:a)", "a [b c](u:a) [d](u:d) e"])(
        "shows no sign and loses nothing: %s",
        (text) => {
            const { isPlace, isShown } = placesIn(text);
            const wrong: string[] = [];
            let count = 0;
            for (let from = 0; from < text.length; from++) {
                for (let to = from + 1; to <= text.length; to++) {
                    for (let at = 0; at <= text.length; at++) {
                        const isApart = at < from || at > to;
                        if (!isApart || ![from, to, at].every(isPlace) || !isShown(from) || !isShown(to - 1)) {
                            continue;
                        }
                        const start = `${text.slice(0, from)}‖${text.slice(from, to)}‖${text.slice(to)}`;
                        const view = fieldAt(start);
                        drag(view, at);
                        const lines = seen(view).join("");
                        const result = docOf(view);
                        undo(view);
                        const isRight = !SIGNS.test(lines) && letters(result) === letters(text) && addresses(result) >= addresses(text);
                        if (!isRight || docOf(view) !== text) {
                            wrong.push(`${start} to ${at.toString()}: ${result}`);
                        }
                        count++;
                        unmountAll();
                    }
                }
            }
            expect(wrong).toEqual([]);
            expect(count).toBeGreaterThan(50);
        },
    );
});

describe("a drag", () => {
    it.each([
        ["within bold text", "**^eins ‖zwei‖** drei", "**zweieins**  drei"],
        ["across the end of bold text, to its start", "**^eins ‖zwei** drei‖ vier", "****zwei** dreieins**  vier"],
        ["of a word out of bold text, right behind it", "**eins ‖zwei‖**^ drei", "**eins** zwei drei"],
        ["of the text of a link", "a [‖tag‖](…) b ^c", "a  b [tag](…)c"],
        ["of the bold text of a link", "a [**‖tag‖**](…) b ^c", "a  b [**tag**](…)c"],
        ["of a part of a link, whose rest stays one", "a [t‖ag‖](…) b ^c", "a [t](…) b agc"],
        ["of the end of a link and more, into the rest of it", "a [^b‖c](…) d‖", "a [c](…) d[b](…)"],
        ["of a link into the middle of another one", "[ei^ns](https://example.com/a) [‖zwei‖](…)", "[ei](https://example.com/a)[zwei](…)[ns](https://example.com/a) "],
        ["of a link to the start of the text of another one", "[^eins](https://example.com/a) [‖zwei‖](…)", "[zwei](…)[eins](https://example.com/a) "],
        ["of a link to the end of the text of another one", "[eins^](https://example.com/a) [‖zwei‖](…)", "[eins](https://example.com/a)[zwei](…) "],
        ["of a link into bold text of another one", "[a **b^c** d](https://example.com/a) [‖zwei‖](…)", "[a **b**](https://example.com/a)[zwei](…)[**c** d](https://example.com/a) "],
        ["of a link in front of bold text in another one", "[a **^c** d](https://example.com/a) [‖zwei‖](…)", "[a](https://example.com/a) [zwei](…)[**c** d](https://example.com/a) "],
    ])("%s", (_what, text, expected) => {
        expect(dragged(text)).toBe(expected);
    });

    it("that copies leaves the link where it was, too", () => {
        expect(dragged("a [‖tag‖](…) b ^c", { ctrlKey: true, altKey: true })).toBe("a [tag](…) b [tag](…)c");
    });
});

/** What becomes of a text into which something is pasted, or what is between the bars of another. One step back, and it is as it was. */
async function pasted(from: string | Readonly<Record<string, string>>, into: string): Promise<string> {
    const data = typeof from === "string" ? await take(fieldAt(from)) : from;
    const view = fieldAt(into);
    const start = docOf(view);
    paste(view, data);
    const result = marked(view);
    undo(view);
    expect(docOf(view)).toBe(start);
    return result;
}

const [A, B] = ["(https://example.com/a)", "(https://example.org/b)"];

describe("a link that is copied", () => {
    it.each([
        ["with nothing but its text selected", "a [‖tag‖](…) b", "x ‖ y", "x [tag](…)‖ y"],
        ["with its text in bold", "a [**‖tag‖**](…) b", "x ‖ y", "x [**tag**](…)‖ y"],
        ["with the text in front of it", "‖a [tag‖](…) b", "x ‖ y", "x a [tag](…)‖ y"],
        ["into bold text", "a [‖tag‖](…) b", "**x‖y**", "**x[tag](…)‖y**"],
        ["over the whole text of another one", "a [‖tag‖](…) b", `x [‖eins‖]${A} y`, "x [tag](…)‖ y"],
        ["over a part of another one", "a [‖tag‖](…) b", `x [e‖in‖s]${A} y`, `x [e]${A}[tag](…)‖[s]${A} y`],
        ["over the end of one and the start of the next", "a [‖tag‖](…) b", `[ei‖ns]${A} und [zw‖ei]${B}`, `[ei]${A}[tag](…)‖[ei]${B}`],
        ["into the text of one with a bracket in it", "a [‖tag‖](…) b", `[a\\[b‖c\\]]${A}`, `[a\\[b]${A}[tag](…)‖[c\\]]${A}`],
        ["with a word of its text only, which is a word then", "a [ein ‖tag‖](…) b", "x ‖ y", "x tag‖ y"],
    ])("keeps its address and leaves others theirs: %s", async (_what, from, into, expected) => {
        expect(await pasted(from, into)).toBe(expected);
    });

    it("has its address where only text can go in, too", async () => {
        expect(await pasted(`- d\n- ‖x [ab]${A}\n- [ef‖]${B} g`, "**x‖ y**")).toBe(`**xx ab ${A}\n• ef ${B}‖ y**`);
    });

    it("is cut and put back as it was", async () => {
        const view = fieldAt("a [‖tag‖](…) b");
        const start = docOf(view);
        paste(view, await take(view, "cut"));

        expect(docOf(view)).toBe(start);
    });
});

describe("what comes with formatting in place of words of two links", () => {
    const NEW = { "text/plain": "neu", [MARKDOWN_TYPE]: "**neu**" };
    const HTML = { "text/plain": "neu", "text/html": "<p>neu</p>" };
    const LIST = { "text/plain": "neu", "text/html": "<ul><li>neu</li><li>alt</li></ul>" };

    it.each([
        ["bold words", NEW, `[Pr‖eis]${A} [O‖rt]${B}`, `[Pr**neu**‖]${A}[rt]${B}`],
        ["words of a page", HTML, `[Pr‖eis]${A} [O‖rt]${B}`, `[Prneu‖]${A}[rt]${B}`],
        ["over several lines", NEW, `- [Pr‖eis]${A}\n- [O‖rt]${B}`, `- [Pr**neu**‖]${A}[rt]${B}`],
        ["from the start of the first one", NEW, `[‖Preis]${A} [O‖rt]${B}`, `**neu**‖[rt]${B}`],
        ["to the end of the second one", NEW, `[Pr‖eis]${A} [Ort‖]${B}`, `[Pr**neu**‖]${A}`],
        ["from bold text in the first one", HTML, `[**Pr‖eis**]${A} [O‖rt]${B}`, `[**Prneu‖**]${A}[rt]${B}`],
        ["a list", LIST, `[Pr‖eis]${A} [O‖rt]${B}`, `[Pr]${A}\n\n- neu\n- alt‖\n\n[rt]${B}`],
        ["from in front of a link", NEW, `x ‖y [O‖rt]${B}`, `x **neu**‖[rt]${B}`],
    ])("gives neither the address of the other: %s", async (_what, data, into, expected) => {
        expect(await pasted(data, into)).toBe(expected);
    });
});
