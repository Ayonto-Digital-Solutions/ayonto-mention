import * as fs from "node:fs";
import * as path from "node:path";

import type { EditorMode } from "../../src/editor/content";
import { mount, paste, unmountAll } from "./support";

afterEach(() => {
    unmountAll();
    jest.restoreAllMocks();
});

const ROOT = path.join(__dirname, "..", "..");

/** The source files in a folder and in every folder below it. */
function all(...folder: string[]): readonly string[] {
    return fs
        .readdirSync(path.join(ROOT, ...folder), { encoding: "utf8", recursive: true })
        .filter((name) => /\.tsx?$/.test(name))
        .sort()
        .map((name) => path.join(ROOT, ...folder, name));
}

/** Every source file of the editor: its own modules, its components, and the control that shows them. */
function editorSources(): readonly string[] {
    return [
        ...all("src", "editor"),
        path.join(ROOT, "src", "components", "MarkdownEditor.tsx"),
        path.join(ROOT, "src", "components", "MarkdownField.tsx"),
        path.join(ROOT, "src", "components", "ConnectedField.tsx"),
        path.join(ROOT, "src", "components", "ImagePicker.tsx"),
        path.join(ROOT, "src", "hooks", "useFieldView.ts"),
        ...all("MentionControl"),
    ];
}

/**
 * What the editor's own code must not contain, comments included: each of
 * these is a way to turn text into markup, to run text, to fetch something, to
 * go somewhere, or to keep something in the browser beyond the form.
 *
 * One spelling to a line, each with an example of it. The self-test below holds
 * every pattern against its own example, so none can stand here and find
 * nothing.
 */
const FORBIDDEN: readonly (readonly [what: string, pattern: RegExp, example: string])[] = [
    ["markup from a string", /innerHTML/, "el.innerHTML = text"],
    ["markup from a string", /outerHTML/, "el.outerHTML = text"],
    ["markup from a string", /insertAdjacentHTML/, 'el.insertAdjacentHTML("beforeend", text)'],
    ["markup from a string", /dangerouslySetInnerHTML/i, "<div dangerouslySetInnerHTML={{ __html: text }} />"],
    ["markup from a string", /DOMParser/, 'new DOMParser().parseFromString(text, "text/html")'],
    ["markup from a string", /createContextualFragment/, "range.createContextualFragment(text)"],
    ["markup from a string", /document\.write/, "document.write(text)"],
    ["markup from a string", /srcdoc/i, "<iframe srcDoc={text} />"],
    ["markup from a string", /\bsetHTML(?:Unsafe)?\(/, "el.setHTMLUnsafe(text)"],
    ["markup from a string", /\bparseHTML(?:Unsafe)?\(/, "Document.parseHTMLUnsafe(text)"],
    ["markup from a string", /createHTMLDocument/, 'document.implementation.createHTMLDocument("")'],
    ["markup from a string", /\bcreateDocument\(/, "document.implementation.createDocument(null, null)"],
    ["markup from a string", /\bXSLTProcessor\b/, "new XSLTProcessor()"],
    ["markup from a string", /execCommand/, 'document.execCommand("insertHTML", false, text)'],

    ["running text as code", /\beval\b/, "eval(text)"],
    ["running text as code", /\bFunction\(/, "new Function(text)"],
    ["running text as code", /setTimeout\(\s*["'`]/, 'setTimeout("run()", 1)'],
    ["running text as code", /setInterval\(\s*["'`]/, 'setInterval("run()", 1)'],
    ["running text as code", /\bimport\(/, "await import(url)"],
    ["running text as code", /importScripts/, "importScripts(url)"],
    ["running text as code", /\bnew (?:Shared)?Worker\b/, "new Worker(url)"],
    ["running text as code", /serviceWorker/, "navigator.serviceWorker.register(url)"],
    ["running text as code", /setAttribute(?:NS)?\([^)]*["'`]on\w+["'`]/, 'el.setAttribute("onclick", text)'],

    ["an element that loads or runs", /\bnew (?:Image|Audio)\b/, "new Image()"],
    [
        "an element that loads or runs",
        /createElement(?:NS)?\([^)]*["'`](?:img|script|iframe|frame|object|embed|link|style|video|audio|source|track|base|meta|form|svg|a)["'`]/i,
        'view.dom.ownerDocument.createElement("img")',
    ],
    ["an element that loads or runs", /\btagName:\s*["'`](?!a["'`])/, 'Decoration.mark({ tagName: "img" })'],
    ["an element that loads or runs", /<(?:img|picture|script|iframe|frame|object|embed)\b/, "<img src={url} />"],
    ["an element that loads or runs", /<(?:video|audio|source|track|svg|image)\b/, "<source srcSet={url} />"],
    ["an element that loads or runs", /<(?:style|link|base|meta|form)\b/, '<link rel="stylesheet" />'],
    ["an element that loads or runs", /<a\s+[a-zA-Z]+[=>]/, "<a href={url}>"],

    ["an address put on an element", /setAttribute(?:NS)?\([^)]*["'`](?:xlink:)?href["'`]/, 'el.setAttribute("href", url)'],
    ["an address put on an element", /setAttribute(?:NS)?\([^)]*["'`](?:src|srcset|data|poster|background|action|formaction)["'`]/, 'el.setAttribute("src", url)'],
    ["an address put on an element", /setAttribute(?:NS)?\([^)]*["'`]style["'`]/, 'el.setAttribute("style", text)'],
    ["an address put on an element", /\.(?:src|srcset|poster)\s*=(?!=)/, "image.src = url"],
    ["an address put on an element", /\.href\s*=(?!=)/, "anchor.href = url"],
    ["an address put on an element", /\.cssText\b/, "el.style.cssText = text"],
    ["an address put on an element", /\burl\(\s*["'`$)a-z]/, "background: `url(${address})`"],
    ["an address put on an element", /@import\b/, '"@import \'other.css\'"'],

    ["fetching", /\bfetch\(/, "fetch(url)"],
    ["fetching", /XMLHttpRequest/, "new XMLHttpRequest()"],
    ["fetching", /sendBeacon/, "navigator.sendBeacon(url, text)"],
    ["fetching", /WebSocket/, "new WebSocket(url)"],
    ["fetching", /EventSource/, "new EventSource(url)"],

    ["going somewhere", /\blocation\s*=(?!=)/, "window.location = url"],
    ["going somewhere", /\blocation\.(?:href|assign|replace)/, "location.assign(url)"],
    ["going somewhere", /(?<![\w.$])open\(/, "open(url)"],
    ["going somewhere", /(?<!window)\.open\(/, "globalThis.open(url)"],
    ["going somewhere", /\b(?:window|globalThis|self)\s*\[/, 'window["open"](url)'],
    ["going somewhere", /\.click\(\s*\)/, "anchor.click()"],
    ["going somewhere", /\.submit\(|requestSubmit/, "form.submit()"],

    ["browser storage", /sessionStorage/, "window.sessionStorage.setItem(key, value)"],
    ["browser storage", /localStorage/, "localStorage.getItem(key)"],
    ["browser storage", /indexedDB/, "indexedDB.open(name)"],
    ["browser storage", /document\.cookie/, "document.cookie = text"],
    ["browser storage", /\bcaches\./, "caches.open(name)"],
];

/** The one click nobody makes by hand: it shows the window for choosing files, and goes nowhere. */
const FILE_WINDOW = { file: "ImagePicker.tsx", click: "element.current?.click()" } as const;

/** The text of a source file, but for that click. */
function readSource(file: string): string {
    const text = fs.readFileSync(file, "utf8");
    return path.basename(file) === FILE_WINDOW.file ? text.replace(FILE_WINDOW.click, "") : text;
}

describe("the editor's own source", () => {
    const sources = editorSources();

    it("clicks on nothing itself but the input for files", () => {
        const [picker = ""] = sources.filter((file) => path.basename(file) === FILE_WINDOW.file);
        const text = fs.readFileSync(picker, "utf8");

        expect(text.split(FILE_WINDOW.click)).toHaveLength(2);
        expect(text).toContain('<input ref={element} type="file"');
        expect(text.match(/ref=/g)).toHaveLength(1);
    });

    it("reads a field's content in one place", () => {
        const callers = sources
            .filter((file) => /\breadMarkdown\(/.test(fs.readFileSync(file, "utf8")))
            .map((file) => path.basename(file));

        // The commands that write signs, and what brings images back into a text from outside, compare the text before
        // and after with it. The connection hands it on to the controller as it is. None shows anything of what it reads.
        expect(callers).toEqual(["content.ts", "inline.ts", "written.ts", "knownImages.ts", "fieldConnection.ts"]);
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

    it("leaves pasted HTML to the one module that reads it, and asks no node of it", () => {
        const holding = (pattern: RegExp): string[] =>
            sources.filter((file) => pattern.test(fs.readFileSync(file, "utf8"))).map((file) => path.basename(file));
        const pasting = fs.readFileSync(path.join(ROOT, "src", "editor", "paste.ts"), "utf8");

        expect(holding(/["'`]text\/html/)).toEqual(["paste.ts"]);
        // By `readPaste`, which says why there is no Markdown. `pasteToMarkdown` does not.
        expect(holding(/\breadPaste\(/)).toEqual(["paste.ts"]);
        expect(holding(/\bpasteToMarkdown\(/)).toEqual([]);
        // Escaping reads nothing.
        expect(holding(/domain\/paste\/(?!escape")/)).toEqual([]);
        // The HTML goes from the clipboard into that call and nowhere else.
        expect(pasting.match(/getData\("text\/html"\)/g)).toHaveLength(1);
        expect([...pasting.matchAll(/\breadPaste\(([^)]*)\)/g)].map((match) => match[1])).toEqual(["html"]);
    });

    it("leaves it to the same module where only the text of it is wanted", () => {
        const using = sources.filter((file) => /\bpasteToText\(/.test(fs.readFileSync(file, "utf8")));
        const calls = using.flatMap((file) => [...fs.readFileSync(file, "utf8").matchAll(/\bpasteToText\(([^)]*)\)/g)]);

        expect(using.map((file) => path.basename(file))).toEqual(["paste.ts"]);
        expect(calls.map((match) => match[1])).toEqual(["html"]);
    });

    it("is looked at in every folder, not only in the outermost one", () => {
        const names = all("src", "domain").map((file) => path.relative(path.join(ROOT, "src", "domain"), file));

        expect(names).toEqual(expect.arrayContaining(["plainText.ts", path.join("paste", "collect.ts")]));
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
                "ConnectedField.tsx",
                "useFieldView.ts",
                "fieldConnection.ts",
                "saveWatch.ts",
                "index.ts",
            ]),
        );
        for (const file of sources) {
            expect(fs.readFileSync(file, "utf8").length).toBeGreaterThan(200);
        }
    });

    it.each(sources.map((file) => [path.relative(ROOT, file), file] as const))("%s holds nothing that runs or loads", (_name, file) => {
        const text = readSource(file);

        const found = FORBIDDEN.filter(([, pattern]) => pattern.test(text)).map(
            ([what, pattern]) => `${what}: ${pattern.exec(text)?.[0] ?? ""}`,
        );

        expect(found).toEqual([]);
    });

    it("creates no element but a span, a checkbox and a button", () => {
        // Whatever document it is asked of. React's own is told a component, not a name.
        const created = sources.flatMap((file) =>
            [...fs.readFileSync(file, "utf8").matchAll(/(?<!\bReact)\.createElement(?:NS)?\(([^)]*)\)/g)].map((match) => match[1]),
        );
        const named = sources.filter((file) => /React\.createElement\(\s*["'`]/.test(fs.readFileSync(file, "utf8")));

        expect([...new Set(created)].sort()).toEqual(['"input"', '"span"']);
        // What an input is, its type says, and that is one of these two wherever one is made.
        const types = sources.flatMap((file) => [...fs.readFileSync(file, "utf8").matchAll(/\.type = ([^;]*);/g)].map((match) => match[1]));
        expect([...new Set(types)].sort()).toEqual(['"button"', '"checkbox"']);
        expect(named).toEqual([]);
    });

    it("opens a window in one place, cut off from the page that opens it", () => {
        const opening = sources.flatMap((file) =>
            [...fs.readFileSync(file, "utf8").matchAll(/window\.open\(([^)]*)\)/g)].map(
                (match) => `${path.basename(file)}: ${match[1] ?? ""}`,
            ),
        );

        // Every other way to open one is among the forbidden spellings above.
        expect(opening).toEqual(['fieldState.ts: url, "_blank", "noopener,noreferrer"']);
    });

    it.each(FORBIDDEN)("would be found with %s in it: %s", (_what, pattern, example) => {
        expect(pattern.test(example)).toBe(true);
    });

    it("is found by a pattern that keeps no place between two files", () => {
        expect(FORBIDDEN.filter(([, pattern]) => pattern.global || pattern.sticky)).toEqual([]);
    });

    it.each([
        ["an element, whatever document it is asked of", 'doc.createElementNS("http://www.w3.org/2000/svg", "image")'],
        ["a script by its attribute", 'el.setAttribute("onerror", text)'],
        ["an address in a style", 'EditorView.theme({ "&": { background: "url(https://example.com/x.png)" } })'],
        ["a window opened by another name", 'window["open"](url)'],
        ["a window opened by no name", "if (allowed) open(url);"],
        ["a link that clicks itself", "anchor.click();"],
        ["a frame", "<iframe title={name} />"],
        ["a form", "<form action={url}>"],
    ])("would not get past with %s", (_what, example) => {
        const caught = FORBIDDEN.some(([, pattern]) => pattern.test(example)) || /(?<!\bReact)\.createElement/.test(example);

        expect(caught).toBe(true);
    });

    it.each([
        ["the address of a link the check allowed", 'attributes: { href: decision.url, rel: "noopener noreferrer" }'],
        ["a comparison", "if (link.href === decision.url) {"],
        ["a variable", "const open = marks[0]; markup(open.to, url.from);"],
        ["the anchor of a decoration", 'Decoration.mark({ tagName: "a" })'],
        ["a label", 'box.setAttribute("aria-label", this.label)'],
        ["a type", "new Map<a, b>()"],
    ])("may hold %s", (_what, example) => {
        expect(FORBIDDEN.filter(([, pattern]) => pattern.test(example)).map(([what]) => what)).toEqual([]);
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

/**
 * A pattern that looks behind stops a browser that does not know it from
 * loading the whole control, as Safari did up to 16.3. No build step replaces it.
 */
test("no pattern looks behind", () => {
    const LOOKS_BEHIND = /\(\?<[=!]/;
    expect(LOOKS_BEHIND.test("/(?<=a)b/")).toBe(true);
    const found = [...all("src"), ...all("MentionControl")].filter((file) => LOOKS_BEHIND.test(fs.readFileSync(file, "utf8")));
    expect(found).toEqual([]);
});
