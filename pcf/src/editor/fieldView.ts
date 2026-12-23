/**
 * What a field shows, handed over by whoever holds its Markdown.
 *
 * A code component is drawn again only when its host says so. What the tool
 * table answers comes at another time, so the field listens to a source of its
 * own instead of waiting for the host.
 */
import type { EditorContent } from "./content";

/**
 * What the user should be told about the field, beyond what the editor says
 * itself. At most one of each kind is shown, in this order.
 *
 * `offline`:     there is no connection.
 * `incomplete`:  the form does not say which record, table or column the field
 *                belongs to, so its formatting cannot be kept.
 * `unavailable`: formatting cannot be had for this field at the moment.
 */
export const FIELD_NOTICES = ["offline", "incomplete", "unavailable"] as const;

export type FieldNotice = (typeof FIELD_NOTICES)[number];

/** What the field shows. A new object whenever anything in it changed. */
export interface FieldView {
    readonly content: EditorContent;
    /** Counts the times `content` was replaced by anybody but the user. */
    readonly revision: number;
    /** True when the field must not change, whatever the form says. */
    readonly readOnly: boolean;
    readonly notices: readonly FieldNotice[];
}

/** Where a field gets what it shows. */
export interface FieldSource {
    readonly view: FieldView;
    /** Has the listener told whenever `view` changed by itself. Returns what ends that. */
    subscribe(listener: () => void): () => void;
}
