/**
 * A process of the environment may put another image into a row soon after it
 * was made: a smaller one, or a JPG where there was a PNG. The row stays, and
 * the text must not notice.
 */
import type { EditorView } from "@codemirror/view";

import { fieldReading } from "../../src/editor/fieldState";
import { images, insertImages } from "../../src/editor/images/images";
import { FakeRichTextFiles } from "../../src/services/images/fake/fakeRichTextFiles";
import { pictureElement } from "../../src/services/images/pictureElement";
import { RichTextFiles } from "../../src/services/images/richTextFiles";
import { imageAddress } from "../../src/services/images/table";
import { docOf, mount, settle, unmountAll } from "../editor/support";
import { HEADS, STRINGS, fileOf } from "./support";

afterEach(() => {
    unmountAll();
});

function open(api: FakeRichTextFiles, markdown: string): EditorView {
    const service = new RichTextFiles({ api, place: () => null });
    const view = mount(markdown, {
        additions: [images({ service, picture: pictureElement, enabled: () => true, strings: STRINGS })],
    });
    settle(view);
    return view;
}

const pictureIn = (view: EditorView): HTMLImageElement | null => view.dom.querySelector(".cm-ay-picture img");
const columnOf = (view: EditorView): string => view.state.field(fieldReading).plainText;

/** Adds one file to an empty text, and gives what is stored of it. */
async function added(file: File): Promise<{ readonly api: FakeRichTextFiles; readonly markdown: string; readonly column: string; readonly id: string }> {
    const api = new FakeRichTextFiles();
    const view = open(api, "");
    insertImages(view, [file]);
    while (view.dom.querySelector(".cm-ay-upload") !== null) {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return { api, markdown: docOf(view), column: columnOf(view), id: [...api.rows.keys()][0] ?? "" };
}

it("keeps its reference and what the column says when another image is put into its row", async () => {
    const { api, markdown, column, id } = await added(fileOf(HEADS.png, "Besuch.png", 5000, "image/png"));
    const before = { ...api.rows.get(id) };
    api.replaceImage(id, [...HEADS.jpeg, 1, 2, 3]);
    // The same row, and only the image in it is another one.
    expect([...api.rows.keys()]).toEqual([id]);
    expect(api.rows.get(id)).toEqual({ ...before, msdyn_imageblob: expect.not.stringMatching(`^${String(before.msdyn_imageblob)}$`) as string });

    const view = open(api, markdown);

    expect(docOf(view)).toBe(`![Besuch.png](ayonto-image:${id})`);
    expect(columnOf(view)).toBe(column);
    expect(column).toBe(`[Bild: Besuch.png (${id})]`);
});

// What the browser gets from that address after a replacement, only an environment can show.
it("asks for the row and for nothing the first image was known by", async () => {
    const { api, markdown, id } = await added(fileOf(HEADS.png, "Besuch.png", 5000, "image/png"));
    const view = open(api, markdown);
    const picture = pictureIn(view);

    expect(picture?.getAttribute("src")).toBe(imageAddress(id));
    // Nothing the image before was known by: no size, no kind, no copy of it.
    expect(picture?.getAttributeNames().sort()).toEqual(["alt", "decoding", "draggable", "loading", "src"]);
    expect(view.dom.outerHTML).not.toMatch(/data:|blob:/);

    // Whatever size it has by now, it shows.
    Object.defineProperties(picture ?? {}, { naturalWidth: { value: 3 }, naturalHeight: { value: 900 } });
    picture?.dispatchEvent(new Event("load"));
    expect(view.dom.querySelector<HTMLElement>(".cm-ay-picture")?.dataset.state).toBe("shown");
});

it("refers to an image by its row alone, whatever the file is", async () => {
    const files = [
        fileOf(HEADS.png, "Besuch", 20, "image/png"),
        fileOf(HEADS.jpeg, "Besuch", 9000, "image/jpeg"),
        new File([new Uint8Array(HEADS.gif)], "Besuch", { type: "image/gif", lastModified: 1 }),
    ];
    const stored = await Promise.all(files.map(added));

    // Each environment of its own gave its first row the same identifier.
    expect(new Set(stored.map(({ markdown }) => markdown)).size).toBe(1);
    expect(new Set(stored.map(({ column }) => column)).size).toBe(1);
});
