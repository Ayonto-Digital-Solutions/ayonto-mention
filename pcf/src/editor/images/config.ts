/**
 * What the images of one editor are built from, where every part of them can ask.
 */
import { Facet } from "@codemirror/state";
import type { EditorState } from "@codemirror/state";

import type { ImageService, MissingReason, StoreFailure } from "../../domain/imageTypes";
import { fieldReading } from "../fieldState";
import { isLocked } from "../lock";
import type { HeldText } from "./heldText";

/** Why a file did not become an image in the text. */
export type ImageFailure =
    | StoreFailure
    /** More files at once than are taken. */
    | "too-many"
    /** In code or in an address, an image would be text; elsewhere it could break what stands next to it. */
    | "not-here"
    /** The column takes no more text. */
    | "column-full"
    /** With the image the text would be too long to have formatting. */
    | "too-long"
    /** The field is plain text now. */
    | "no-formatting"
    | "locked"
    /** The field was given another text while the file was on its way, or went on to another record. */
    | "interrupted";

/** Every word somebody reads or hears about an image. A name is the one the file has. */
export interface ImageStrings {
    /** Names an image from the clipboard, which has no name of its own. The ending of its type is put behind it. */
    readonly pastedName: string;
    readonly waiting: (name: string) => string;
    readonly uploading: (name: string) => string;
    readonly inserted: (name: string) => string;
    readonly cancel: string;
    /** The accessible name of the button that cancels. */
    readonly cancelUpload: (name: string) => string;
    readonly cancelled: (name: string) => string;
    /** Takes the sentence about a failure away. */
    readonly dismiss: string;
    /** The accessible name of the button that does. The name is empty where the sentence is about several files. */
    readonly dismissFailure: (name: string) => string;
    readonly failed: (name: string, reason: ImageFailure) => string;
    /** While the browser loads an image that stands in the text. */
    readonly loading: (name: string) => string;
    /** Behind the name of an image that does not show. */
    readonly missing: (reason: MissingReason) => string;
}

export interface PictureEvents {
    readonly onShown: () => void;
    readonly onMissing: () => void;
}

/** What the control hands over for one editor. */
export interface ImageSetup {
    readonly service: ImageService;
    /** Makes the element that loads and shows an image. The editor itself makes none that loads anything. */
    readonly picture: (imageId: string, name: string, events: PictureEvents) => HTMLElement | null;
    /**
     * Whether images can be added in this field, by its settings. Images that
     * stand in the text already show either way.
     */
    readonly enabled: () => boolean;
    readonly strings: ImageStrings;
    /**
     * Knows when the field holds another text than the one files were taken for.
     * Left out, that is when an editor is given another one, and not before.
     */
    readonly text?: HeldText | undefined;
}

export interface ImageConfig {
    readonly setup: ImageSetup;
    readonly text: HeldText;
}

export const imageConfig = Facet.define<ImageConfig, ImageConfig | null>({
    combine: (values) => values[0] ?? null,
});

/** Whether somebody can add an image here now. Where that cannot be found out, nobody can. */
export function canAddImages(state: EditorState): boolean {
    try {
        return !isLocked(state) && state.facet(imageConfig)?.setup.enabled() === true;
    } catch {
        return false;
    }
}

/** The same, for a button: in a field that is plain text now it would do nothing. */
export function offersImages(state: EditorState): boolean {
    return canAddImages(state) && state.field(fieldReading).kind === "formatted";
}
