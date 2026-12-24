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
 * `offline`:         there is no connection, and the text can be edited.
 * `offline-locked`:  there is none, and it cannot.
 * `incomplete`:      the form does not say which record, table or column the
 *                    field belongs to, so its formatting cannot be kept.
 * `unavailable`:     formatting cannot be had for this field at the moment.
 * `mentions-unavailable`: the same of mentions, in a field that is there for
 *                    them alone.
 * `other-version`:   a newer version was saved meanwhile, by somebody else or
 *                    in another window of the same user, and the formatting
 *                    shown is that one's. The text can be, too.
 * `outside-partly`:  the text was changed outside the field, and some of its
 *                    formatting did not outlast that.
 * `outside-replaced`: the same, and none of it did.
 * `not-stored`:      the formatting shown is not stored yet.
 * `not-stored-any-more`: it is not, and nothing is until the form is loaded
 *                    again.
 * `not-stored-locked`: it is not, in a field where nothing can be done about it.
 */
export const FIELD_NOTICES = [
    "offline",
    "offline-locked",
    "incomplete",
    "unavailable",
    "mentions-unavailable",
    "other-version",
    "outside-partly",
    "outside-replaced",
    "not-stored",
    "not-stored-any-more",
    "not-stored-locked",
] as const;

export type FieldNotice = (typeof FIELD_NOTICES)[number];

/** What is said in a field that cannot be changed instead of what holds for one that can. */
const LOCKED: Partial<Readonly<Record<FieldNotice, FieldNotice>>> = {
    offline: "offline-locked",
    "not-stored": "not-stored-locked",
    "not-stored-any-more": "not-stored-locked",
};

/**
 * What there is to say about a field that is edited or locked, of all that is
 * known. That nobody can be mentioned is nothing to somebody who cannot write,
 * and goes without saying where there is no connection.
 */
export function noticesFor(notices: readonly FieldNotice[], isLocked: boolean): readonly FieldNotice[] {
    const isIdle = isLocked || notices.includes("offline");
    const said = isIdle ? notices.filter((notice) => notice !== "mentions-unavailable") : notices;
    return isLocked ? said.map((notice) => LOCKED[notice] ?? notice) : said;
}

/**
 * Why somebody who was picked will not hear of it, as far as there are words.
 *
 * `account`:       there is no such account, it is not active or not readable, or it is the user's own.
 * `recently`:      they were mentioned on this record a short while ago.
 * `field-full`:    the field has as many people to be told as it may.
 * `hour-full`:     the user mentioned as many people in this hour as they may.
 * `not-available`: the installed tool does not do it yet.
 * `turned-off`:    mentions were turned off for the column.
 * `other`:         anything else.
 */
export type NotToldReason = "account" | "recently" | "field-full" | "hour-full" | "not-available" | "turned-off" | "other";

/** Everybody who will not hear of being mentioned, for one reason. */
export interface NotTold {
    readonly reason: NotToldReason;
    readonly names: readonly string[];
}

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
    /** Whom the user picked and who will not hear of it. Each reason once. */
    readonly notTold: readonly NotTold[];
}

/** Where a field gets what it shows. */
export interface FieldSource {
    readonly view: FieldView;
    /** Has the listener told whenever `view` changed by itself. Returns what ends that. */
    subscribe(listener: () => void): () => void;
}
