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
 * `offline`:         there is no connection.
 * `incomplete`:      the form does not say which record, table or column the
 *                    field belongs to, so its formatting cannot be kept.
 * `unavailable`:     formatting cannot be had for this field at the moment.
 * `other-version`:   a newer version was saved meanwhile, by somebody else or
 *                    in another window of the same user, and the formatting
 *                    shown is that one's. The text can be, too.
 * `outside-partly`:  the text was changed outside the field, and some of its
 *                    formatting did not outlast that.
 * `outside-replaced`: the same, and none of it did.
 * `not-stored`:      the formatting shown is not stored yet.
 */
export const FIELD_NOTICES = [
    "offline",
    "incomplete",
    "unavailable",
    "other-version",
    "outside-partly",
    "outside-replaced",
    "not-stored",
] as const;

export type FieldNotice = (typeof FIELD_NOTICES)[number];

/** What the field shows. A new object whenever anything in it changed. */
export interface FieldView {
    readonly content: EditorContent;
    /** Counts the times `content` was replaced by anybody but the user. */
    readonly revision: number;
    /**
     * Whether the field has formatting. False for one that is plain text on
     * purpose, null as long as nobody knows. An editor is built for one or the
     * other, so a field that turns out to be the other gets a new one.
     */
    readonly formatting: boolean | null;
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
