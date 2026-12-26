/**
 * Whether a clipboard with files in it is there for its text or for the files.
 */
import { showsText } from "../src/domain/clipboardText";
import { MAX_PASTE_HTML_LENGTH } from "../src/domain/pasteToMarkdown";

const FILES = [new File(["x"], "Besuch.png", { type: "image/png" })];
const shows = (parts: Record<string, string>, files = FILES): boolean =>
    showsText({ getData: (type) => parts[type] ?? "" }, files);

it.each<[string, Record<string, string>, boolean]>([
    ["nothing beside the file", {}, false],
    ["text", { "text/plain": "aus Word" }, true],
    ["blanks", { "text/plain": " \r\n\t" }, false],
    ["the name of the file", { "text/plain": "Besuch.png\n" }, false],
    ["the name of another file", { "text/plain": "Haus.png" }, true],
    ["an image alone in HTML", { "text/html": '<meta charset="utf-8"><img alt="a > b" src="https://example.com/x.png">' }, false],
    ["an image in quotes of the other kind", { "text/html": "<IMG alt='a > \"b\"'>" }, false],
    ["an image in a link", { "text/html": '<a href="https://example.com/"><img alt="Logo" src="cid:a"></a>' }, false],
    ["text and an image in HTML", { "text/html": '<p>aus <b>Word</b></p><img src="cid:a">' }, true],
    ["what only starts like an image", { "text/html": "<imgx>Text</imgx>" }, true],
])("%s", (_what, parts, expected) => {
    expect(shows(parts)).toBe(expected);
});

it("looks for text beside an image that brings its data along", () => {
    const image = `<img src="data:image/png;base64,${"A".repeat(MAX_PASTE_HTML_LENGTH)}">`;
    expect(shows({ "text/html": image })).toBe(false);
    expect(shows({ "text/html": `<p>aus Word</p>${image}` })).toBe(true);
});

it("takes HTML for text that is too long to be read", () => {
    expect(shows({ "text/html": "<p></p>".padEnd(MAX_PASTE_HTML_LENGTH) })).toBe(false);
    expect(shows({ "text/html": "<p></p>".padEnd(MAX_PASTE_HTML_LENGTH + 1) })).toBe(true);
});

// Read to the end once for each tag, this takes half a minute. The limit leaves room for a busy machine.
it.each([
    ["never end", "<img "],
    ["never end in quotes", '<img "'],
    ["never end in two kinds of quotes", "<img \" ' "],
])("is not held up by a page full of images that %s", (_what, part) => {
    const html = part.repeat(Math.floor(MAX_PASTE_HTML_LENGTH / part.length));
    const start = performance.now();
    shows({ "text/html": html });
    expect(performance.now() - start).toBeLessThan(10_000);
}, 60_000);
