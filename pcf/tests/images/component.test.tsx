/** Images in the field as a form has it: the window for choosing files, and what the field hands on. */
import * as React from "react";
import * as ReactDOM from "react-dom";
import { act } from "react-dom/test-utils";
import { EditorView } from "@codemirror/view";

import { ConnectedField } from "../../src/components/ConnectedField";
import { useImagePicker } from "../../src/components/ImagePicker";
import { MarkdownField } from "../../src/components/MarkdownField";
import type { MarkdownFieldProps } from "../../src/components/MarkdownField";
import { plainContent } from "../../src/editor/content";
import type { EditorChange } from "../../src/editor/content";
import type { FieldSource } from "../../src/editor/fieldView";
import { images, insertImages } from "../../src/editor/images/images";
import { pictureElement } from "../../src/services/images/pictureElement";
import { transfer, withoutKeyborgNoise } from "../editor/support";
import { HEADS, STRINGS, ServiceByHand, fileOf, imageId, reference, turns } from "./support";

withoutKeyborgNoise();

let container: HTMLDivElement;

beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
});

afterEach(() => {
    act(() => {
        ReactDOM.unmountComponentAtNode(container);
    });
    container.remove();
    jest.restoreAllMocks();
});

const png = (name: string): File => fileOf(HEADS.png, name, 12, "image/png");

describe("choosing files", () => {
    const picked = jest.fn();

    function Host(): React.ReactElement {
        const { input, choose: show } = useImagePicker(picked);
        return (
            <div>
                {input}
                <button type="button" onClick={show} />
            </div>
        );
    }

    function input(): HTMLInputElement {
        act(() => {
            ReactDOM.render(<Host />, container);
        });
        const element = container.querySelector("input");
        if (element === null) {
            throw new Error("there is no input");
        }
        return element;
    }

    /** Hands the input files as the window for choosing them does. Returns what its value was set to since. */
    function choose(element: HTMLInputElement, files: readonly File[]): string[] {
        const values: string[] = [];
        Object.defineProperty(element, "files", { configurable: true, value: files });
        Object.defineProperty(element, "value", { configurable: true, get: () => "", set: (value: string) => values.push(value) });
        act(() => {
            element.dispatchEvent(new Event("change", { bubbles: true }));
        });
        return values;
    }

    beforeEach(() => {
        picked.mockReset();
    });

    it("offers the three kinds there are, and more than one file", () => {
        const element = input();

        expect(element.accept).toBe("image/png,image/jpeg,image/gif");
        expect(element.multiple).toBe(true);
        expect(element.hidden).toBe(true);
    });

    it("opens by the button", () => {
        const element = input();
        const click = jest.spyOn(element, "click").mockImplementation(() => undefined);
        act(() => {
            container.querySelector("button")?.click();
        });

        expect(click).toHaveBeenCalledTimes(1);
    });

    it("hands the files on, and can be given the same ones again", () => {
        const files = [png("a.png"), png("b.png")];

        expect(choose(input(), files)).toEqual([""]);
        expect(picked.mock.calls).toEqual([[files]]);
    });

    it("says nothing when none was chosen", () => {
        choose(input(), []);

        expect(picked).not.toHaveBeenCalled();
    });
});

describe("the field", () => {
    it.each([true, false])("takes files where it has formatting, and has nothing of images where it has none: %s", async (formatting) => {
        const service = new ServiceByHand();
        const source: FieldSource = {
            view: { content: formatting ? { kind: "markdown", markdown: "Text" } : plainContent("Text", "unformatted"), revision: 1, formatting, readOnly: false, notices: [], notTold: [] },
            subscribe: () => () => undefined,
        };
        const setup = { service, picture: pictureElement, enabled: () => true, strings: STRINGS };
        act(() => {
            ReactDOM.render(
                <ConnectedField
                    source={source}
                    masked={false}
                    readOnly={false}
                    label="Comment"
                    mentions={null}
                    images={setup}
                    onChange={() => undefined}
                />,
                container,
            );
        });
        const event = new Event("paste", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "clipboardData", { value: transfer({}, [png("Besuch.png")]) });
        await act(async () => {
            container.querySelector(".cm-content")?.dispatchEvent(event);
            await turns();
        });

        expect(container.querySelectorAll(".cm-ay-upload")).toHaveLength(formatting ? 1 : 0);
        expect(service.stored).toHaveLength(formatting ? 1 : 0);
    });

    it("hands on nothing while a file is on its way, and one change when it is there", async () => {
        const service = new ServiceByHand();
        const changes: EditorChange[] = [];
        const props: MarkdownFieldProps = {
            content: { kind: "markdown", markdown: "Text" },
            revision: 1,
            formatting: true,
            readOnly: false,
            masked: false,
            label: "Comment",
            additions: [images({ service, picture: pictureElement, enabled: () => true, strings: STRINGS })],
            onChange: (change) => {
                changes.push(change);
            },
        };
        act(() => {
            ReactDOM.render(<MarkdownField {...props} />, container);
        });
        const dom = container.querySelector<HTMLElement>(".cm-editor");
        const view = dom === null ? null : EditorView.findFromDOM(dom);
        if (view === null) {
            throw new Error("there is no editor");
        }

        await act(async () => {
            insertImages(view, [png("Besuch.png")]);
            await turns();
        });
        expect(changes).toEqual([]);
        expect(container.querySelector(".cm-ay-upload")?.textContent).toContain("uploading Besuch.png");

        await act(async () => {
            service.stored[0]?.settle({ kind: "stored", imageId: imageId(1) });
            await turns();
        });
        expect(changes).toEqual([
            expect.objectContaining({
                markdown: `Text ${reference("Besuch.png", 1)}`,
                plainText: `Text [Bild: Besuch.png (${imageId(1)})]`,
            }),
        ]);
        expect(container.querySelectorAll(".cm-ay-picture img")).toHaveLength(1);
    });
});
