import * as fs from "node:fs";
import * as path from "node:path";

import type { EditorMode } from "../../src/editor/content";
import { mount, paste, unmountAll } from "./support";

afterEach(() => {
    unmountAll();
    jest.restoreAllMocks();
});

const ROOT = path.join(__dirname, "..", "..");

/** Every source file of the editor: its own modules, its two components, and the control that shows them. */
function editorSources(): readonly string[] {
    const editor = path.join(ROOT, "src", "editor");
    return [
        ...fs
            .readdirSync(editor)
            .filter((name) => /\.tsx?$/.test(name))
            .map((name) => path.join(editor, name)),
        path.join(ROOT, "src", "components", "MarkdownEditor.tsx"),
        path.join(ROOT, "src", "components", "MarkdownField.tsx"),
        path.join(ROOT, "MentionControl", "index.ts"),
    ];
}

/**
 * What the editor's own code must not contain, comments included: each of
 * these is a way to turn text into markup, to run text, to fetch something, or
 * to keep something in the browser beyond the form.
 */
const FORBIDDEN: readonly (readonly [string, RegExp])[] = [
    ["markup from a string", /innerHTML|outerHTML|insertAdjacentHTML|dangerouslySetInnerHTML/],
    ["markup from a string", /DOMParser|createContextualFragment|document\.write|srcdoc/],
    ["running text as code", /\beval\b|new Function|Function\(|setTimeout\(\s*["'`]|setInterval\(\s*["'`]/],
    ["an image element", /<img|createElement\(\s*["'`]img|new Image\b/],
    ["an element that loads or runs", /createElement\(\s*["'`](script|iframe|object|embed|link|style|video|audio|source)\b/],
    ["an element that loads or runs", /<(script|iframe|object|embed|video|audio)\b/],
    ["fetching", /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|importScripts|\bimport\(/],
    ["browser storage", /sessionStorage|localStorage|indexedDB|document\.cookie/],
];

describe("the editor's own source", () => {
    const sources = editorSources();

    it("reads a field's content in one place", () => {
        const callers = sources
            .filter((file) => /\breadMarkdown\(/.test(fs.readFileSync(file, "utf8")))
            .map((file) => path.basename(file));

        expect(callers).toEqual(["content.ts"]);
    });

    it("parses with the one parser, in one place, and brings no Markdown language of another make", () => {
        const using = sources
            .filter((file) => /\bmarkdownParser\b/.test(fs.readFileSync(file, "utf8")))
            .map((file) => path.basename(file));
        const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
            dependencies?: Record<string, string>;
        };

        expect(using).toEqual(["language.ts"]);
        expect(sources.filter((file) => /from\s+["'][^"']*lang-markdown/.test(fs.readFileSync(file, "utf8")))).toEqual([]);
        expect(Object.keys(manifest.dependencies ?? {})).not.toContain("@codemirror/lang-markdown");
    });

    it("is all there to be looked at", () => {
        const names = sources.map((file) => path.basename(file));

        expect(names).toEqual(
            expect.arrayContaining([
                "commands.ts",
                "paste.ts",
                "preview.ts",
                "widgets.ts",
                "setup.ts",
                "MarkdownEditor.tsx",
                "MarkdownField.tsx",
                "index.ts",
            ]),
        );
        for (const file of sources) {
            expect(fs.readFileSync(file, "utf8").length).toBeGreaterThan(200);
        }
    });

    it.each(sources.map((file) => [path.relative(ROOT, file), file] as const))("%s holds nothing that runs or loads", (_name, file) => {
        const text = fs.readFileSync(file, "utf8");

        const found = FORBIDDEN.filter(([, pattern]) => pattern.test(text)).map(
            ([what, pattern]) => `${what}: ${pattern.exec(text)?.[0] ?? ""}`,
        );

        expect(found).toEqual([]);
    });

    it("creates no element but a span and a checkbox", () => {
        const created = sources.flatMap((file) =>
            [...fs.readFileSync(file, "utf8").matchAll(/document\.createElement(?:NS)?\(([^)]*)\)/g)].map((match) => match[1]),
        );

        expect([...new Set(created)].sort()).toEqual(['"input"', '"span"']);
    });

    it("opens a window in one place, cut off from the page that opens it", () => {
        const opening = sources.flatMap((file) =>
            [...fs.readFileSync(file, "utf8").matchAll(/window\.open\(([^)]*)\)/g)].map(
                (match) => `${path.basename(file)}: ${match[1] ?? ""}`,
            ),
        );
        const others = sources.filter((file) => /location\.(href|assign|replace)|\.open\(/.test(
            fs.readFileSync(file, "utf8").replace(/window\.open\(/g, ""),
        ));

        expect(opening).toEqual(['fieldState.ts: url, "_blank", "noopener,noreferrer"']);
        expect(others).toEqual([]);
    });

    it("is what the check is able to find", () => {
        // The patterns above find what they are there for.
        const samples = [
            "el.innerHTML = text",
            "<div dangerouslySetInnerHTML={{ __html: text }} />",
            "eval(text)",
            "new Function(text)",
            'document.createElement("img")',
            "<img src={url} />",
            'document.createElement("script")',
            "fetch(url)",
            "window.sessionStorage.setItem(key, value)",
            "localStorage.getItem(key)",
        ];

        for (const sample of samples) {
            expect(FORBIDDEN.some(([, pattern]) => pattern.test(sample))).toBe(true);
        }
    });
});

/** A document that tries everything a document could try. */
const HOSTILE = [
    "# Titel <script>window.pwned = 1</script>",
    "",
    '<img src="https://example.com/x.png" onerror="window.pwned = 2">',
    "",
    "![Bild](https://example.com/bild.png) ![x](javascript:window.pwned=3) ![d](data:image/svg+xml,<svg/onload=alert(1)>)",
    "",
    "[Link](javascript:window.pwned=4) <javascript:window.pwned=5> [d](data:text/html,<script>1</script>)",
    "",
    '<iframe src="https://example.com/"></iframe> <object data="https://example.com/x"></object>',
    "",
    '<a href="https://example.com/" onclick="window.pwned = 6">roh</a>',
    "",
    "<style>body { background: url(https://example.com/s.png) }</style>",
    "",
    "- [x] <svg onload=\"window.pwned = 7\"></svg>",
    "",
    "| a | b |",
    "|---|---|",
    '| <img src=x onerror=alert(1)> | `<script>` |',
    "",
    "[ref]: javascript:window.pwned=8",
    "",
    "Ein [ref] und ![ref].",
].join("\n");

describe.each(["edit", "source", "read"] as const)("a hostile document in the %s mode", (mode: EditorMode) => {
    it("becomes no element that runs or loads anything", () => {
        const view = mount(HOSTILE, { mode });

        expect(view.dom.querySelector("script, iframe, object, embed, style, svg, link, video, audio, form")).toBeNull();
    });

    it("loads no image: the only pictures on the page are the editor's own empty ones", () => {
        const view = mount(HOSTILE, { mode });

        for (const image of view.dom.querySelectorAll("img")) {
            expect(image.className).toBe("cm-widgetBuffer");
            expect(image.getAttributeNames().sort()).toEqual(["aria-hidden", "class"]);
        }
        expect(view.dom.querySelector("[src], [srcset], [data], [background], [poster]")).toBeNull();
    });

    it("puts no handler and no script address into any attribute", () => {
        const view = mount(HOSTILE, { mode });

        for (const element of view.dom.querySelectorAll("*")) {
            for (const name of element.getAttributeNames()) {
                expect(name.startsWith("on")).toBe(false);
                expect(element.getAttribute(name)).not.toMatch(/javascript:|data:/i);
            }
        }
    });

    it("links to nothing: none of its addresses is allowed", () => {
        const view = mount(HOSTILE, { mode });

        expect(view.dom.querySelector("a")).toBeNull();
    });

    it("runs nothing", () => {
        const pwned = (): unknown => (window as unknown as { pwned?: unknown }).pwned;
        const open = jest.spyOn(window, "open").mockImplementation(() => null);

        const view = mount(HOSTILE, { mode });
        view.dispatch({ selection: { anchor: 5 } });
        view.dispatch({ changes: { from: 0, insert: "<script>window.pwned = 9</script>\n" } });

        expect(pwned()).toBeUndefined();
        expect(open).not.toHaveBeenCalled();
    });

    it("keeps nothing in the browser", () => {
        const view = mount(HOSTILE, { mode });
        view.dispatch({ changes: { from: 0, insert: "x" } });

        expect(window.sessionStorage).toHaveLength(0);
        expect(window.localStorage).toHaveLength(0);
    });
});

describe("pasted content", () => {
    it("becomes no element that runs or loads anything either", () => {
        const view = mount("");

        paste(view, {
            "text/plain": "x",
            "text/html":
                '<img src="https://example.com/x.png" onerror="window.pwned = 1"><script>window.pwned = 2</script>' +
                '<a href="javascript:window.pwned=3">x</a><iframe src="https://example.com/"></iframe>',
        });

        expect(view.dom.querySelector("script, iframe, img[src], a, [onerror]")).toBeNull();
        expect((window as unknown as { pwned?: unknown }).pwned).toBeUndefined();
    });
});
