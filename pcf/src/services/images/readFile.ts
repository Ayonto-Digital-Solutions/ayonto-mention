/**
 * Reads a file the way the image column takes it.
 */
import { MAX_IMAGE_BYTES, SIGNATURE_LENGTH, imageKindOf } from "../../domain/imageFile";
import type { StoreFailure } from "../../domain/imageTypes";

/** The file as Base64, or why it is not taken. */
export type FileReading = { readonly base64: string } | { readonly failure: StoreFailure };

/** The whole file as Base64. The browser does the work, and nothing of the file is changed. */
function base64Of(file: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const { result } = reader;
            // "data:image/png;base64,iVBOR…"
            resolve(typeof result === "string" ? result.slice(result.indexOf(",") + 1) : "");
        };
        reader.onerror = () => {
            reject(reader.error ?? new Error("not read"));
        };
        reader.readAsDataURL(file);
    });
}

/** The first bytes of what was read. Four characters stand for three bytes. */
function headOf(base64: string): number[] {
    const characters = Math.ceil(SIGNATURE_LENGTH / 3) * 4;
    return Array.from(globalThis.atob(base64.slice(0, characters)), (character) => character.charCodeAt(0));
}

export async function readImageFile(file: Blob): Promise<FileReading> {
    // The size first: a film somebody drops here is not read at all.
    if (file.size === 0) {
        return { failure: "empty" };
    }
    if (file.size > MAX_IMAGE_BYTES) {
        return { failure: "too-large" };
    }
    try {
        const base64 = await base64Of(file);
        return imageKindOf(headOf(base64)) === null ? { failure: "wrong-type" } : { base64 };
    } catch {
        // Deleted meanwhile, a folder, or kept in a cloud that cannot be reached.
        return { failure: "unreadable" };
    }
}
