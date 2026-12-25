/**
 * Shows the images of a text in place of their Markdown.
 *
 * An image has buttons and keys of its own, and nobody has to know how it is
 * written: its signs show in the source view alone, also on the line somebody
 * writes in. The caret goes over it in one step, and one key takes it away.
 * Any other image in the text is left to the preview, which loads none.
 */
import { syntaxTree } from "@codemirror/language";
import { Prec, StateField } from "@codemirror/state";
import type { EditorState, Extension, Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import type { DecorationSet } from "@codemirror/view";

import { IMAGE_SCHEME } from "../../domain/imageTarget";
import { editorMode, fieldReading } from "../fieldState";
import { imageConfig } from "./config";
import type { ImageSetup } from "./config";
import { ownImage } from "./ownImage";

function part(className: string, text: string): HTMLElement {
    const element = document.createElement("span");
    element.className = className;
    element.textContent = text;
    return element;
}

class PictureWidget extends WidgetType {
    constructor(
        private readonly imageId: string,
        private readonly name: string,
        private readonly setup: ImageSetup,
    ) {
        super();
    }

    /** The same image is not drawn again while somebody writes next to it, and so is not loaded again. */
    override eq(other: PictureWidget): boolean {
        return other.imageId === this.imageId && other.name === this.name && other.setup === this.setup;
    }

    override toDOM(view: EditorView): HTMLElement {
        const { imageId, name } = this;
        const { service, picture, strings } = this.setup;
        const box = part("cm-ay-picture", "");
        const label = part("cm-ay-picture-label", strings.loading(name));
        box.dataset.state = "loading";
        box.append(label);

        const missing = (): void => {
            box.dataset.state = "missing";
            box.replaceChildren(label);
            label.textContent = name;
            view.requestMeasure();
            void service.whyMissing(imageId).then((reason) => {
                box.append(" ", part("cm-ay-picture-reason", strings.missing(reason)));
                view.requestMeasure();
                return reason;
            });
        };
        const element = picture(imageId, name, {
            onShown: () => {
                box.dataset.state = "shown";
                label.remove();
                // It takes the room it needs only now.
                view.requestMeasure();
            },
            onMissing: missing,
        });
        if (element === null) {
            missing();
        } else {
            box.append(element);
        }
        return box;
    }

    /** What happens on an image is the editor's to handle, as on the characters it stands for. */
    override ignoreEvent(): boolean {
        return false;
    }
}

function draw(state: EditorState): DecorationSet {
    const setup = state.facet(imageConfig)?.setup;
    if (setup === undefined || state.facet(editorMode) === "source" || state.field(fieldReading).kind !== "formatted") {
        return Decoration.none;
    }
    const text = state.doc.toString();
    if (!text.includes(`(${IMAGE_SCHEME}:`)) {
        return Decoration.none;
    }
    const ranges: Range<Decoration>[] = [];
    syntaxTree(state).iterate({
        enter: (node) => {
            const image = node.name === "Image" ? ownImage(node.node, (from, to) => text.slice(from, to)) : null;
            if (image !== null) {
                const widget = new PictureWidget(image.imageId, image.name, setup);
                ranges.push(Decoration.replace({ widget }).range(node.from, node.to));
            }
            return image === null;
        },
    });
    return Decoration.set(ranges, true);
}

const drawing = StateField.define<DecorationSet>({
    create: draw,
    update(value, transaction) {
        const { startState, state } = transaction;
        const isStale = transaction.docChanged || transaction.reconfigured || syntaxTree(startState) !== syntaxTree(state);
        return isStale ? draw(state) : value;
    },
    provide: (field) => [
        EditorView.decorations.from(field),
        EditorView.atomicRanges.from(field, (drawn) => () => drawn),
    ],
});

/** In front of the preview, which would draw the name of the image in the same place. */
export const pictures: Extension = Prec.high(drawing);
