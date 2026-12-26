/**
 * Whatever is pasted over whatever stretch that ends or begins in formatted
 * text and links: what is left around it is what it is when bare text is
 * pasted there. No sign comes to light, no link loses its address, and one step
 * back everything is as it was.
 */
import { undo } from "@codemirror/commands";

import { MARKDOWN_TYPE } from "../../../src/editor/clipboard";
import { wrappedIn } from "../../../src/editor/formatting/wrapped";
import { readAs } from "../../../src/editor/formatting/written";
import { LOOP_TIMEOUT_MS } from "../../support/randomText";
import { docOf, paste, unmountAll } from "../support";
import { fieldAt, marked, seen } from "./keys";

afterEach(() => {
    unmountAll();
});

const TEXTS = [
    "ab **[cd](u:a)** ef",
    "[ab cd](u:a) e [fg](u:b) h",
    "**ab [cd](u:a)** ~~[ef](u:b) g~~",
    "[ab **cd** e](u:a) *fg*",
    "[ab *c d*](u:a)[**e**](u:b)",
    "- ab [cd](u:a)\n- **[ef](u:b)** g",
    "> a [bc](u:a)\n\n# [de](u:b) f",
];

/** What comes with a clipboard, whether from a page or from a field, and whether it is more than words. */
const PASTES: readonly (readonly [string, Readonly<Record<string, string>>, boolean?])[] = [
    ["words of a page", { "text/html": "<span>XY</span>", "text/plain": "XY" }],
    ["bold words of a page", { "text/html": "<b>XY</b>", "text/plain": "XY" }],
    ["bold words of a field", { [MARKDOWN_TYPE]: "**XY**", "text/plain": "XY" }],
    ["a link of a page", { "text/html": '<a href="https://example.com">XY</a>', "text/plain": "XY" }],
    ["a link of a field", { [MARKDOWN_TYPE]: "[XY](u:z)", "text/plain": "XY" }],
    ["a bold link of a field", { [MARKDOWN_TYPE]: "**[XY](u:z)**", "text/plain": "XY" }],
    ["a list of a page", { "text/html": "<ul><li>X</li><li>Y</li></ul>", "text/plain": "X\nY" }, true],
    ["paragraphs of a page", { "text/html": "<p>X</p><p>Y</p>", "text/plain": "X\n\nY" }, true],
];

/** The signs around every small letter that is no part of an address: its formatting, and where it leads to. */
function lettersOf(text: string, isLinkOnly: boolean): readonly string[] {
    const written = readAs(text);
    return Array.from(text.replace(/u:.|https:[^)]*/g, (address) => "_".repeat(address.length)).matchAll(/[a-z]/g)).map(({ index, 0: letter }) => {
        const around = wrappedIn(written, { from: index, to: index + 1 }).filter(
            ({ kind, inside }) => (kind === "link" || !isLinkOnly) && inside.from <= index && index < inside.to,
        );
        return letter + around.map(({ from, to, inside }) => text.slice(from, inside.from) + text.slice(inside.to, to)).sort().join("");
    });
}

/** The places at either side of a letter that can be read. */
function placesIn(text: string): readonly number[] {
    const letters = Array.from(text.replace(/u:./g, "___").matchAll(/[a-z]/g), ({ index }) => index);
    return [...new Set(letters.flatMap((at) => [at, at + 1]))];
}

/** What a paste makes of a text, what is seen of it, and what one step back makes of that. */
function pasted(text: string, data: Readonly<Record<string, string>>): { readonly text: string; readonly lines: string; readonly back: string } {
    const view = fieldAt(text);
    paste(view, data);
    // Where a link cannot go, its address is written behind its words.
    const lines = seen(view).join("\n").replace(/ \((?:u:z|https:\/\/example\.com\/?)\)/g, "");
    const result = marked(view).replace(/‖/g, "");
    undo(view);
    const back = docOf(view);
    unmountAll();
    return { text: result, lines, back };
}

it.each(TEXTS)(
    "what is pasted over any part of it leaves the rest as bare text does: %s",
    (text) => {
        const places = placesIn(text);
        const wrong: string[] = [];
        for (const from of places) {
            for (const to of places.filter((place) => place > from)) {
                const start = `${text.slice(0, from)}‖${text.slice(from, to)}‖${text.slice(to)}`;
                for (const [name, data, isBlock = false] of PASTES) {
                    const bare = pasted(start, { "text/plain": data["text/plain"] ?? "" });
                    const result = pasted(start, data);
                    // Behind a bracket bold text may not end in front of a letter. Where what is pasted lets it, it stays bold.
                    const [asBare, asBefore] = [bare.text, text].map((one) => lettersOf(one, isBlock));
                    const left = lettersOf(result.text, isBlock);
                    const isRest = left.length === asBare?.length && left.every((letter, index) => letter === asBare[index] || asBefore?.includes(letter));
                    const isSeen = /[*~=`[\]()#]/.test(result.lines);
                    if (!isRest || isSeen || result.back !== text) {
                        wrong.push(`${name}, ${start}: ${result.text}, not ${bare.text}`);
                    }
                }
            }
        }
        expect(places.length).toBeGreaterThan(8);
        expect(wrong).toEqual([]);
    },
    LOOP_TIMEOUT_MS,
);
