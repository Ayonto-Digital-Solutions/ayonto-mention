/**
 * Images in the text: showing them, and taking files in by a button, by
 * pasting and by dropping. One addition to an editor, like the picker for
 * people.
 */
import type { Extension } from "@codemirror/state";

import { imageConfig } from "./config";
import type { ImageSetup } from "./config";
import { HeldText } from "./heldText";
import { pictures } from "./pictures";
import { taking } from "./taking";
import { imageTheme } from "./theme";
import { uploads } from "./uploads";

export type { ImageFailure, ImageSetup, ImageStrings } from "./config";
export { canAddImages, offersImages } from "./config";
export { HeldText } from "./heldText";
export { KnownImages } from "./knownImages";
export { insertImages, MAX_FILES_AT_ONCE, refuseImages } from "./uploads";

/** Builds the addition for one editor. */
export function images(setup: ImageSetup): Extension {
    return [imageConfig.of({ setup, text: setup.text ?? new HeldText() }), pictures, uploads, taking, imageTheme];
}
