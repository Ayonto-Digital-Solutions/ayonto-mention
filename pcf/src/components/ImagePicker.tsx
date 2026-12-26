import * as React from "react";

import { IMAGE_MEDIA_TYPES } from "../domain/imageFile";

export interface ImagePicker {
    /** Goes anywhere in the field. Nothing of it is seen, and no key gets to it. */
    readonly input: React.ReactElement;
    /** Shows the window in which files are chosen. For a click or a key alone: a browser shows it for nothing else. */
    readonly choose: () => void;
}

/**
 * Lets somebody choose images from the device; on a phone, also take one.
 *
 * What the window offers is a wish: somebody can choose any file there, so
 * whoever takes them looks at what they are.
 */
export function useImagePicker(onPick: (files: readonly File[]) => void): ImagePicker {
    const element = React.useRef<HTMLInputElement | null>(null);
    const choose = React.useCallback(() => {
        element.current?.click();
    }, []);

    const change = (event: React.ChangeEvent<HTMLInputElement>): void => {
        const input = event.currentTarget;
        const files = Array.from(input.files ?? []);
        // The same file can be chosen again, after it was removed from the text for instance.
        input.value = "";
        if (files.length > 0) {
            onPick(files);
        }
    };
    return {
        input: <input ref={element} type="file" accept={IMAGE_MEDIA_TYPES.join(",")} multiple hidden onChange={change} />,
        choose,
    };
}
