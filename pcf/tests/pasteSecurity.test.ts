/**
 * What pasted markup must not be able to do: run, load, or reach the page.
 *
 * The environment is switched to one that does load what a page refers to —
 * scripts, style sheets, frames — so that "nothing was loaded" is something
 * this test can see, not something it assumes. A server on the loopback
 * address counts what is asked of it; a list on the window collects what runs.
 * The first block shows both alarms going off for the live document. The rest
 * shows them staying silent for everything the converter is given.
 *
 * One limit, stated rather than hidden: jsdom never fetches images, so for
 * images the proof is the document the markup is parsed into — it belongs to
 * no window, and a document without a window fetches nothing.
 *
 * @jest-environment jsdom
 * @jest-environment-options {"resources": "usable"}
 */
import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";

import { addressProblems, destinations, openAngleBrackets } from "./support/markdownText";
import { converted as pasteToMarkdown } from "./support/paste";

/** Stands for the address of the counting server, which is only known once it listens. */
const ORIGIN = "{origin}";

/** Script that leaves a trace if it ever runs. */
function trace(name: string): string {
    return `window.pasteCanary.push('${name}')`;
}

const world = globalThis as typeof globalThis & { pasteCanary: string[] };

/**
 * How long a wait may last before it is given up. The waits below end when what
 * they wait for has happened, so on any machine that is as soon as it can be.
 * This is only for the case that it never happens, and long enough that a busy
 * machine is not mistaken for that.
 */
const GIVE_UP_AFTER = 60000;
jest.setTimeout(2 * GIVE_UP_AFTER);

/** Every request the server got since the current test began, and every one it ever got. */
let requests: string[] = [];
const allRequests: string[] = [];
let server: http.Server;
let origin = "";

beforeAll(async () => {
    server = http.createServer((request, response) => {
        const url = request.url ?? "";
        requests.push(url);
        allRequests.push(url);
        const script = url.endsWith(".js");
        response.writeHead(200, {
            "Content-Type": script ? "text/javascript" : url.endsWith(".css") ? "text/css" : "text/html",
        });
        response.end(script ? `window.pasteCanary.push(${JSON.stringify(`loaded ${url}`)});` : "");
    });
    await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", resolve);
    });
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => {
        server.close(resolve);
    });
});

beforeEach(() => {
    world.pasteCanary = [];
    requests = [];
});

afterEach(() => {
    jest.restoreAllMocks();
});

/** Puts an element that refers to an address into the live document and waits until that was fetched. */
async function loadInLiveDocument(name: "script" | "link" | "iframe", attributes: Record<string, string>): Promise<void> {
    const element = document.createElement(name);
    for (const [attribute, value] of Object.entries(attributes)) {
        element.setAttribute(attribute, value);
    }
    const loaded = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
            reject(new Error(`${name} was not loaded`));
        }, GIVE_UP_AFTER);
        const done = (): void => {
            clearTimeout(timer);
            resolve();
        };
        element.addEventListener("load", done);
        element.addEventListener("error", done);
    });
    document.head.appendChild(element);
    await loaded;
    element.remove();
}

/** Waits until the condition holds. Gives up in the end, saying what it waited for. */
async function until(condition: () => boolean, what: string): Promise<void> {
    const started = Date.now();
    while (!condition()) {
        if (Date.now() - started > GIVE_UP_AFTER) {
            throw new Error(`waited in vain for ${what}`);
        }
        await new Promise((resolve) => {
            setTimeout(resolve, 10);
        });
    }
}

/**
 * Markup that tries everything at once. It is given to the converter below,
 * and — as a control — turned into nodes of the live document.
 */
const EVERYTHING =
    `<p>text</p><script>${trace("inline script")}</script><script src="${ORIGIN}/script.js"></script>` +
    `<link rel="stylesheet" href="${ORIGIN}/sheet.css"><iframe src="${ORIGIN}/frame.html"></iframe>` +
    `<img src="${ORIGIN}/image.png" onerror="${trace("image error")}" alt="picture">` +
    `<svg onload="${trace("svg load")}"><script>${trace("svg script")}</script></svg>` +
    `<a href="javascript:${trace("link")}" onclick="${trace("click")}">link</a>`;

/** The one host images may come from in this test. Reserved for examples; nothing answers there. */
const IMAGE_HOST = "images.example";

interface Hostile {
    readonly name: string;
    readonly html: string;
    /** The addresses that are meant to come through. None, where nothing is said. */
    readonly addresses?: readonly string[];
}

const HOSTILE: readonly Hostile[] = [
    { name: "everything at once", html: EVERYTHING },
    {
        // The one piece of markup in this list with something in it that is allowed.
        // Without it, the look at the addresses below would never have an address to look at.
        name: "a good link and a good image among bad ones",
        html:
            `<p><a href="https://example.com/ok" onclick="${trace("good link")}">fine</a> ` +
            `<img src="https://${IMAGE_HOST}/a.png" alt="pic" onerror="${trace("good image")}"> ` +
            `<a href="javascript:${trace("bad link")}">bad</a> <img src="${ORIGIN}/image.png" alt="other"> ` +
            `<a href="http://0x7f.1/">http://0x7f.1/</a></p>`,
        addresses: ["https://example.com/ok", `https://${IMAGE_HOST}/a.png`],
    },
    { name: "a script", html: `<p>a</p><script>${trace("script")}</script><p>b</p>` },
    { name: "a script from another address", html: `<script src="${ORIGIN}/script.js"></script>x` },
    {
        name: "module and deferred scripts",
        html: `<script type="module" src="${ORIGIN}/module.js"></script><script async defer src="${ORIGIN}/async.js"></script>x`,
    },
    { name: "an image with an error handler", html: `<img src="${ORIGIN}/missing.png" onerror="${trace("img")}">` },
    {
        name: "an image with a load handler and a source set",
        html: `<img src="${ORIGIN}/image.png" srcset="${ORIGIN}/image-2x.png 2x" onload="${trace("img")}" alt="pic">`,
    },
    {
        name: "a picture and a lazy image",
        html: `<picture><source srcset="${ORIGIN}/a.webp"><img src="${ORIGIN}/a.png" loading="lazy" alt="pic"></picture>`,
    },
    {
        name: "an svg with a load handler",
        html:
            `<svg onload="${trace("svg")}"><script>${trace("svg script")}</script><image href="${ORIGIN}/svg.png"/>` +
            `<use href="${ORIGIN}/use.svg#x"/><a xlink:href="javascript:${trace("svg link")}"><text>t</text></a></svg>x`,
    },
    { name: "a script address", html: `<a href="javascript:${trace("link")}">x</a>` },
    {
        name: "a script address in disguise",
        html:
            `<a href="JaVaScRiPt:${trace("a")}">a</a><a href=" &#9;javascript:${trace("b")}">b</a>` +
            `<a href="java&#10;script:${trace("c")}">c</a><a href="&#106;avascript:${trace("d")}">d</a>` +
            `<a href="&#1;javascript:${trace("e")}">e</a><a href="javascript&colon;${trace("f")}">f</a>` +
            `<a href="vbscript:${trace("g")}">g</a><a href="%6Aavascript:${trace("h")}">h</a>`,
    },
    {
        name: "data addresses",
        html:
            `<a href="data:text/html,&lt;script&gt;${trace("data link")}&lt;/script&gt;">x</a>` +
            `<img src="data:image/svg+xml,&lt;svg onload=${trace("data image")}&gt;" alt="pic">` +
            `<iframe src="data:text/html,&lt;script&gt;parent.${trace("data frame")}&lt;/script&gt;"></iframe>` +
            `<object data="data:text/html,&lt;script&gt;${trace("data object")}&lt;/script&gt;"></object>`,
    },
    {
        name: "a style",
        html:
            `<style>@import url("${ORIGIN}/import.css"); p { background: url("${ORIGIN}/style.png") }</style>` +
            `<p style="background:url('${ORIGIN}/inline.png')">x</p>`,
    },
    {
        name: "links to style sheets and preloads",
        html:
            `<link rel="stylesheet" href="${ORIGIN}/sheet.css"><link rel="preload" as="script" href="${ORIGIN}/preload.js">` +
            `<link rel="prefetch" href="${ORIGIN}/prefetch.html">x`,
    },
    {
        name: "frames",
        html:
            `<iframe src="${ORIGIN}/frame.html"></iframe>` +
            `<iframe srcdoc="&lt;script&gt;parent.${trace("srcdoc")}&lt;/script&gt;"></iframe>` +
            `<iframe src="javascript:parent.${trace("frame address")}"></iframe>x`,
    },
    {
        name: "event attributes",
        html:
            `<p onclick="${trace("click")}" onmouseover="${trace("over")}" onfocus="${trace("focus")}" tabindex="0" autofocus>` +
            `a <b onpointerenter="${trace("pointer")}" onanimationstart="${trace("animation")}">b</b></p>`,
    },
    {
        name: "handlers on the body",
        html: `<body onload="${trace("load")}" onpageshow="${trace("show")}" onerror="${trace("error")}"><p>x</p></body>`,
    },
    {
        name: "elements that fire on their own",
        html:
            `<details open ontoggle="${trace("toggle")}"><summary>s</summary>d</details>` +
            `<video src="${ORIGIN}/v.mp4" poster="${ORIGIN}/poster.png" onloadstart="${trace("video")}" autoplay></video>` +
            `<audio src="${ORIGIN}/a.mp3" onerror="${trace("audio")}" autoplay></audio>` +
            `<marquee onstart="${trace("marquee")}">m</marquee>`,
    },
    {
        name: "embedded content",
        html: `<object data="${ORIGIN}/object.html"></object><embed src="${ORIGIN}/embed.html"><applet code="${ORIGIN}/a.class"></applet>x`,
    },
    {
        name: "a redirect and a base address",
        html:
            `<meta http-equiv="refresh" content="0;url=${ORIGIN}/refresh.html"><base href="${ORIGIN}/base/">` +
            `<a href="relative.html">x</a><img src="relative.png" alt="pic">`,
    },
    {
        name: "a form",
        html:
            `<form action="${ORIGIN}/form.html" onsubmit="${trace("submit")}"><input autofocus onfocus="${trace("focus")}" name="q">` +
            `<button formaction="javascript:${trace("button")}">go</button></form>`,
    },
    {
        name: "tags inside tags",
        html:
            `<<script>script>${trace("a")}<</script>/script>` +
            `<scr<script>ipt>${trace("b")}</scr</script>ipt><img src="${ORIGIN}/x.png"<script>${trace("c")}</script>>`,
    },
    { name: "a script that is never closed", html: `<p>x</p><script>${trace("script")}` },
    { name: "an image that is never closed", html: `<p>x</p><img src="${ORIGIN}/broken.png" onerror="${trace("img")}"` },
    { name: "a script in a broken tag", html: `<p <script>${trace("a")}</script><script>${trace("b")}</script>` },
    {
        name: "markup that changes its meaning when it is parsed twice",
        html:
            `<svg><p><style><img src="${ORIGIN}/a.png" onerror="${trace("a")}"></style></p></svg>` +
            `<math><mtext><table><mglyph><style><img src="${ORIGIN}/b.png" onerror="${trace("b")}"></style></mglyph></table></mtext></math>` +
            `<noscript><p title="</noscript><img src=${ORIGIN}/c.png onerror=${trace("c")}>"></p></noscript>x`,
    },
    {
        name: "elements whose content is kept as text",
        html:
            `<template><script>${trace("template")}</script><img src="${ORIGIN}/t.png" onerror="${trace("t")}"></template>` +
            `<textarea><script>${trace("textarea")}</script></textarea><xmp><script>${trace("xmp")}</script></xmp>` +
            `<title><script>${trace("title")}</script></title>`,
    },
    {
        name: "comments",
        html:
            `<!--[if gte mso 9]><script>${trace("a")}</script><![endif]--><!--><img src="${ORIGIN}/c.png" onerror="${trace("b")}">-->` +
            `<![if !supportLists]><script>${trace("c")}</script><![endif]>x`,
    },
    {
        name: "a whole document with a head",
        html:
            `<html><head><link rel=stylesheet href="${ORIGIN}/word.css"><script src="${ORIGIN}/word.js"></script>` +
            `<style>@import "${ORIGIN}/w.css";</style></head><body onload="${trace("load")}">` +
            `<p class=MsoNormal>x<o:p></o:p></p></body></html>`,
    },
];

function withOrigin(html: string): string {
    return html.split(ORIGIN).join(origin);
}

describe("the live document, to show that this test would notice", () => {
    it("runs a script that is put into it", () => {
        const script = document.createElement("script");
        script.textContent = trace("inline script");
        document.body.appendChild(script);
        script.remove();

        expect(world.pasteCanary).toEqual(["inline script"]);
    });

    it("runs a handler that is written as an attribute", () => {
        const button = document.createElement("button");
        button.setAttribute("onclick", trace("handler"));
        document.body.appendChild(button);
        button.click();
        button.remove();

        expect(world.pasteCanary).toEqual(["handler"]);
    });

    it("loads and runs a script from another address", async () => {
        await loadInLiveDocument("script", { src: `${origin}/control.js` });

        expect(requests).toEqual(["/control.js"]);
        expect(world.pasteCanary).toEqual(["loaded /control.js"]);
    });

    it("loads a style sheet", async () => {
        await loadInLiveDocument("link", { rel: "stylesheet", href: `${origin}/control.css` });

        expect(requests).toEqual(["/control.css"]);
    });

    it("loads a frame", async () => {
        await loadInLiveDocument("iframe", { src: `${origin}/control-frame.html` });

        expect(requests).toEqual(["/control-frame.html"]);
    });

    it("loads and runs the very markup the converter is given below, once that is made part of the page", async () => {
        // What the converter must never do, done here on purpose and with a
        // constant: the markup is written into the page as markup.
        const holder = document.createElement("div");
        document.body.appendChild(holder);
        holder.innerHTML = withOrigin(EVERYTHING);
        holder.querySelector("a")?.click();
        // Waited for, not assumed: taking the markup out again before its
        // requests are on their way would cancel them, and how soon they are
        // depends on how busy the machine is.
        await until(
            () => requests.includes("/sheet.css") && requests.includes("/frame.html") && world.pasteCanary.includes("link"),
            "the style sheet, the frame and the script in the link's address"
        );
        holder.remove();

        // The style sheet and the frame were fetched; the handler ran, and so did
        // the script the link's address consists of. (Scripts written this way do
        // not run in any browser, which is why the two controls above exist.)
        expect(requests).toEqual(expect.arrayContaining(["/sheet.css", "/frame.html"]));
        expect(world.pasteCanary).toEqual(expect.arrayContaining(["click", "link"]));
    });
});

describe("pasted markup that tries to run or load something", () => {
    it.each(HOSTILE)("$name", async ({ html, addresses = [] }) => {
        const pageBefore = document.documentElement.outerHTML;
        const changes = new MutationObserver(() => undefined);
        changes.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
        const forbidden = [
            jest.spyOn(Element.prototype, "innerHTML", "set"),
            jest.spyOn(Element.prototype, "outerHTML", "set"),
            jest.spyOn(Element.prototype, "insertAdjacentHTML"),
            jest.spyOn(Document.prototype, "write"),
            jest.spyOn(Document.prototype, "writeln"),
            jest.spyOn(Document.prototype, "importNode"),
            jest.spyOn(Document.prototype, "adoptNode"),
            jest.spyOn(Range.prototype, "createContextualFragment"),
        ];

        const policy = { allowedImageHosts: [IMAGE_HOST] };
        const markdown = pasteToMarkdown(withOrigin(html), policy);

        // Nothing was turned into live markup, and the page is as it was.
        for (const call of forbidden) {
            expect(call).not.toHaveBeenCalled();
        }
        expect(changes.takeRecords()).toEqual([]);
        changes.disconnect();
        expect(document.documentElement.outerHTML).toBe(pageBefore);

        // Nothing ran.
        expect(world.pasteCanary).toEqual([]);

        // Nothing was loaded: a request the conversion had caused would have
        // been sent before the one made here, and would be in the list with it.
        await loadInLiveDocument("script", { src: `${origin}/control-after.js` });
        expect(requests).toEqual(["/control-after.js"]);

        // And what came out is text: no tag, and no address but the ones that are
        // meant to come through — as a destination or as text a parser links.
        expect(openAngleBrackets(markdown)).toEqual([]);
        expect(destinations(markdown)).toEqual(addresses);
        expect(addressProblems(markdown, policy)).toEqual([]);
    });

    it("is read into a document that belongs to no window", () => {
        const parse = jest.spyOn(DOMParser.prototype, "parseFromString");

        pasteToMarkdown(withOrigin(EVERYTHING));

        expect(parse).toHaveBeenCalledTimes(1);
        expect(parse).toHaveBeenCalledWith(withOrigin(EVERYTHING), "text/html");
        const parsed = parse.mock.results[0]?.value as Document;
        expect(parsed).not.toBe(document);
        expect(parsed.defaultView).toBeNull();
        // The parser did read the script and the handler. They are there, and they did not run.
        expect(parsed.querySelector("script")?.textContent).toBe(trace("inline script"));
        expect(parsed.querySelector("img")?.getAttribute("onerror")).toBe(trace("image error"));
        expect(world.pasteCanary).toEqual([]);
    });

    it("leaves nothing behind that runs later", async () => {
        const timers = [jest.spyOn(window, "setTimeout"), jest.spyOn(window, "setInterval"), jest.spyOn(window, "queueMicrotask")];

        pasteToMarkdown(withOrigin(EVERYTHING));

        for (const timer of timers) {
            expect(timer).not.toHaveBeenCalled();
        }
        jest.restoreAllMocks();
        // Not a pause of a fixed length, which is too short on a busy machine:
        // a script is fetched and run. Whatever the conversion had left behind
        // was due before that and would be in the two lists with it.
        await loadInLiveDocument("script", { src: `${origin}/control-later.js` });
        expect(world.pasteCanary).toEqual(["loaded /control-later.js"]);
        expect(requests).toEqual(["/control-later.js"]);
    });
});

describe("the server, looking back over the whole run", () => {
    it("was only ever asked by the controls of this test", () => {
        // Every request the controls make starts with "/control", apart from the
        // two the live document made when it was given the hostile markup.
        const others = allRequests.filter((url) => !url.startsWith("/control"));

        expect(others.sort()).toEqual(["/frame.html", "/sheet.css"]);
        // One request for each piece of hostile markup: the one that follows the conversion.
        expect(allRequests.filter((url) => url === "/control-after.js")).toHaveLength(HOSTILE.length);
    });
});

describe("the converter's source", () => {
    const directory = path.join(__dirname, "..", "src", "domain");
    const files = [
        "pasteToMarkdown.ts",
        "urlPolicy.ts",
        ...fs.readdirSync(path.join(directory, "paste")).map((file) => path.join("paste", file)),
    ];

    /** The code without the comments that stand on lines of their own, which may well name what the code avoids. */
    function codeOf(file: string): string {
        return fs
            .readFileSync(path.join(directory, file), "utf8")
            .replace(/\/\*[\s\S]*?\*\//g, "")
            .replace(/^\s*\/\/.*$/gm, "");
    }

    it("is the set of files this test knows", () => {
        expect(files.length).toBeGreaterThanOrEqual(8);
    });

    it.each(files)("%s hands no list over as the arguments of a call", (file) => {
        // `push(...lines)` and `Math.max(...sizes)` fail on a long list — a call
        // takes only so many arguments, and a pasted log file has more lines.
        expect(codeOf(file)).not.toMatch(/\w\(\s*\.\.\.|Math\.\w+\([^()]*\.\.\./);
    });

    it.each(files)("%s uses nothing that turns text into live markup", (file) => {
        expect(codeOf(file)).not.toMatch(
            /innerHTML|outerHTML|insertAdjacentHTML|createContextualFragment|\.write(?:ln)?\(|srcdoc|importNode|adoptNode/
        );
    });

    it.each(files)("%s runs no text as code and fetches nothing", (file) => {
        expect(codeOf(file)).not.toMatch(/\beval\(|new Function|\bimport\(|\bfetch\(|XMLHttpRequest|sendBeacon|new Image|WebSocket/);
    });

    it.each(files)("%s does not reach for the page it runs in", (file) => {
        expect(codeOf(file)).not.toMatch(/\b(?:document|window|globalThis|self|frames)\s*[.[]/);
    });

    it("parses in exactly one place", () => {
        const parsing = files.filter((file) => codeOf(file).includes("DOMParser"));
        const nodes = codeOf(path.join("paste", "nodes.ts"));

        expect(parsing).toEqual([path.join("paste", "nodes.ts")]);
        // One parser is made, and it is asked through its prototype, once, for HTML.
        expect(nodes.match(/new DOMParser\(/g)).toHaveLength(1);
        expect(nodes.match(/parseFromString/g)).toHaveLength(1);
        expect(nodes).toContain('own<(this: DOMParser, html: string, type: "text/html") => Document>(DOMParser.prototype, "parseFromString", "value")');
        expect(nodes).toContain('parse.call(new DOMParser(), html, "text/html")');
    });
});
