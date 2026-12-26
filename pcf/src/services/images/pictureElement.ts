/**
 * The one place that makes an element which loads a picture. A test looks for
 * others in the whole source.
 */
import { imageAddress } from "./table";

export interface PictureEvents {
    readonly onShown: () => void;
    readonly onMissing: () => void;
}

/**
 * An element that shows an image of this environment, or null for what is no
 * identifier. The browser loads it with the session of the person, and only
 * when it comes into view.
 */
export function pictureElement(imageId: string, name: string, { onShown, onMissing }: PictureEvents): HTMLElement | null {
    const address = imageAddress(imageId);
    if (address === null) {
        return null;
    }
    const picture = document.createElement("img");
    picture.alt = name;
    // Dragged, it would carry its address into the text.
    picture.draggable = false;
    picture.addEventListener("load", onShown);
    picture.addEventListener("error", onMissing);
    // Before the address: with it the browser begins to load.
    picture.setAttribute("loading", "lazy");
    picture.setAttribute("decoding", "async");
    picture.src = address;
    return picture;
}
