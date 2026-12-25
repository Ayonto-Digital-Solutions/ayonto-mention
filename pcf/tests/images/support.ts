/** What the tests about images share: files, words, and a service that is told what to answer. */
import type { ImageAvailability, ImageService, ImageUpload, MissingReason, StoreResult } from "../../src/domain/imageTypes";
import type { ImageStrings } from "../../src/editor/images/config";

/** The start of a file of each kind that is taken. */
export const HEADS = {
    png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    jpeg: [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46],
    gif: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00],
} as const;

/** A file with these bytes, filled up to a size. */
export function fileOf(head: readonly number[], name = "Besuch.jpg", size = head.length + 4, type = "image/jpeg"): File {
    const bytes = new Uint8Array(size);
    bytes.set(head.slice(0, size));
    return new File([bytes], name, { type });
}

/** A file that says it has a size, without holding anything that large. */
export function fileOfSize(size: number, name = "Film.png"): File {
    const file = fileOf(HEADS.png, name);
    Object.defineProperty(file, "size", { value: size });
    return file;
}

/** The words of the tests: short, and each says which one it is. */
export const STRINGS: ImageStrings = {
    pastedName: "Clipboard",
    waiting: (name) => `waiting ${name}`,
    uploading: (name) => `uploading ${name}`,
    inserted: (name) => `inserted ${name}`,
    cancel: "Cancel",
    cancelUpload: (name) => `cancel ${name}`,
    cancelled: (name) => `cancelled ${name}`,
    dismiss: "Close",
    dismissFailure: (name) => `Close ${name}`,
    failed: (name, reason) => `${name}: ${reason}`,
    loading: (name) => `loading ${name}`,
    missing: (reason) => reason,
};

interface Stored {
    readonly name: string;
    readonly settle: (result: StoreResult) => void;
    isCancelled: boolean;
}

/** A service that answers when the test says so. */
export class ServiceByHand implements ImageService {
    available: ImageAvailability = "ready";
    reason: MissingReason = "gone";
    readonly stored: Stored[] = [];
    readonly discarded: string[] = [];
    readonly asked: string[] = [];

    /** While true, the question whether images can be kept gets no answer. */
    isSilent = false;

    availability(): Promise<ImageAvailability> {
        return this.isSilent ? new Promise(() => undefined) : Promise.resolve(this.available);
    }

    store(_file: Blob, name: string): ImageUpload {
        let settle: (result: StoreResult) => void = () => undefined;
        const done = new Promise<StoreResult>((resolve) => {
            settle = resolve;
        });
        const entry: Stored = { name, settle, isCancelled: false };
        this.stored.push(entry);
        return {
            done,
            cancel: () => {
                entry.isCancelled = true;
                settle({ kind: "cancelled" });
            },
        };
    }

    discard(imageId: string): void {
        this.discarded.push(imageId);
    }

    whyMissing(imageId: string): Promise<MissingReason> {
        this.asked.push(imageId);
        return Promise.resolve(this.reason);
    }
}

/** The identifier of the first, the second, … image of a test. */
export const imageId = (number: number): string => `00000000-0000-4000-8000-${number.toString(16).padStart(12, "0")}`;

/** How the text refers to it. */
export const reference = (name: string, number: number): string => `![${name}](ayonto-image:${imageId(number)})`;

/** Lets promises that are settled run what waits for them. */
export async function turns(): Promise<void> {
    for (let turn = 0; turn < 10; turn++) {
        await Promise.resolve();
    }
}
