/**
 * What the parts that deal with images in a text say to each other: the editor,
 * the service that keeps the files, and the control that connects the two.
 *
 * An image is a row of `msdyn_richtextfile`, the table the rich text editor of
 * the platform keeps its images in. The text holds a reference to that row and
 * nothing else; see `imageReference.ts` for how it is written.
 */

/** Whether images can be added in this environment, as far as is known. */
export type ImageAvailability =
    | "ready"
    /** The environment has no such table. It comes with an app of the platform and not with this product. */
    | "no-table"
    /** The table is there, and the person has no right to read it. */
    | "no-rights"
    /** Not asked yet, or no answer. An image can be tried; what is wrong shows then. */
    | "unknown";

/** Why a file was not stored. */
export type StoreFailure =
    /** No PNG, JPG or GIF by its content, whatever its name says. */
    | "wrong-type"
    | "too-large"
    | "empty"
    /** The browser could not read the file. */
    | "unreadable"
    | "no-table"
    | "no-rights"
    /** The platform did not take the file as an image. */
    | "refused"
    /** No connection. */
    | "unreachable"
    | "timeout"
    | "failed";

/** Why a stored image does not show. */
export type MissingReason =
    | "no-rights"
    | "no-table"
    /** The row was deleted, or belongs to another environment. */
    | "gone"
    | "unreachable"
    /** The row is there and can be read, and what it holds is no image a browser shows. */
    | "no-image";

export type StoreResult =
    | { readonly kind: "stored"; readonly imageId: string }
    | { readonly kind: "failed"; readonly reason: StoreFailure }
    | { readonly kind: "cancelled" };

/** One file on its way into the table. */
export interface ImageUpload {
    /** Never rejects. Settles at once when the upload is cancelled. */
    readonly done: Promise<StoreResult>;
    /** Gives the upload up. A row that is made all the same is taken away again. */
    cancel(): void;
}

/** The record and the column an image is added in. The row names both, so that it can be found from there. */
export interface ImagePlace {
    readonly entityName: string;
    /** Null for a record that was not saved yet. */
    readonly recordId: string | null;
    readonly columnName: string;
}

/** Keeps images, and says about them what the editor has to know. */
export interface ImageService {
    /** Asks once and remembers the answer. Never rejects. */
    availability(): Promise<ImageAvailability>;
    /** Stores a file under a name, with nothing changed about it. */
    store(file: Blob, name: string): ImageUpload;
    /** Takes a row away that no text ever referred to. Nobody waits for it, and it may fail. */
    discard(imageId: string): void;
    /** Why an image that was asked for did not come. Never rejects. */
    whyMissing(imageId: string): Promise<MissingReason>;
}
