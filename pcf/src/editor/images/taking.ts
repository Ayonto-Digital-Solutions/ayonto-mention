/**
 * Images that are pasted or dropped.
 *
 * Only a clipboard that carries nothing but files is taken. A piece of a
 * document from Word, Outlook or Excel comes with a picture of itself beside
 * its text, and there the text is what is wanted; it is pasted as before.
 */
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { canAddImages, imageConfig } from "./config";
import { insertImages } from "./uploads";

/** What every browser calls an image that was copied and is no file. */
const NAME_IN_CLIPBOARD = "image.png";

/**
 * Whether there is text beside the files. The names of the files themselves are
 * none: that is what a Mac puts beside files that were copied in the Finder.
 */
function hasText(data: DataTransfer, files: readonly File[]): boolean {
    const names = new Set(files.map(({ name }) => name.normalize()));
    return data
        .getData("text/plain")
        .split(/[\r\n]+/)
        .map((line) => line.trim())
        .some((line) => line !== "" && !names.has(line.normalize()));
}

/** The files a clipboard or a drag is there for, or none. */
function filesOf(data: DataTransfer | null): readonly File[] {
    const files = Array.from(data?.files ?? []);
    return data === null || hasText(data, files) ? [] : files;
}

function paste(event: ClipboardEvent, view: EditorView): boolean {
    const strings = view.state.facet(imageConfig)?.setup.strings;
    const files = filesOf(event.clipboardData);
    // Copied files of another kind were never taken, and nobody expects them in a text.
    if (strings === undefined || !files.some(({ type }) => type.startsWith("image/"))) {
        return false;
    }
    return insertImages(
        view,
        files.map((file) => (file.name === NAME_IN_CLIPBOARD ? new File([file], `${strings.pastedName}.png`, { type: file.type }) : file)),
    );
}

/** Whoever drops a file here means it, so one that is no image gets an answer. */
function drop(event: DragEvent, view: EditorView): boolean {
    const files = filesOf(event.dataTransfer);
    if (files.length === 0 || !canAddImages(view.state)) {
        return false;
    }
    event.preventDefault();
    view.focus();
    return insertImages(view, files, view.posAtCoords({ x: event.clientX, y: event.clientY }, false));
}

/** Shows that files can be let go here. What they are, a browser says only once they are. */
function dragover(event: DragEvent, view: EditorView): boolean {
    const { dataTransfer } = event;
    if (dataTransfer?.types.includes("Files") !== true || !canAddImages(view.state)) {
        return false;
    }
    event.preventDefault();
    dataTransfer.dropEffect = "copy";
    return true;
}

export const taking: Extension = EditorView.domEventHandlers({ paste, drop, dragover });
