/**
 * What the controller of a text field tells the editor, and what the editor
 * tells it. There is no user interface in here: texts for the user, colours
 * and placement are the editor's.
 */
import type { FieldFeatures, MentionDirectory, MentionNotTold } from "../domain/mentionTypes";
import type { OutsideChangeReason, PlainTextRange } from "../domain/outsideChanges";
import type { FieldReaction } from "../services/text/contract";

/**
 * How the field is to be shown and edited.
 *
 * `loading`:        the field is being read. The first time nothing is known
 *                   yet, and it shows its plain text. When it is read again
 *                   the editor goes on with the Markdown it shows. What the
 *                   user changes meanwhile counts.
 * `formatted`:      the field has Markdown and is edited with formatting.
 * `unformatted`:    the column is set up without formatting and with mentions.
 *                   The text is edited as it is written: "**" stays "**", and
 *                   what is pasted arrives as plain text. Who is mentioned in
 *                   it is stored. This is no failure, and there is nothing to
 *                   say about it.
 * `plainText`:      the field is edited as plain text until it is loaded
 *                   again; a hint says why.
 * `tooLong`:        the text is longer than a field with formatting may be:
 *                   the user's, or the column's as the plug-in sees it.
 *                   Nothing is stored for it. Once it is short enough it has
 *                   formatting again.
 * `readOnly`:       the user may not change the field. Nothing is stored. The
 *                   Markdown is shown when there is one to show.
 * `notEnabled`:     the column does not use the tool, or is set up for neither
 *                   formatting nor mentions. Plain text, and nothing is sent.
 * `unavailable`:    the tool cannot be used for this field, or for this page,
 *                   and nothing more is sent for it. Plain text; a hint says
 *                   which of the two.
 * `pluginInactive`: the plug-in is not active. Nothing more is sent on this
 *                   page. Plain text.
 *
 * In every state the field stays usable as plain text, and the record can be
 * opened and saved.
 */
export type TextFieldState =
    | "loading"
    | "formatted"
    | "unformatted"
    | "plainText"
    | "tooLong"
    | "readOnly"
    | "notEnabled"
    | "unavailable"
    | "pluginInactive";

/**
 * Something the user should be told. A hint is data; the editor chooses the
 * words. There is at most one hint of each kind at a time.
 *
 * `outsideChange`: the text was changed outside the editor and the Markdown
 *                  was brought in line with it. `unformatted` and `joined` are
 *                  stretches of the plain text in the snapshot. `stored` says
 *                  whether that Markdown is the valid version of the field by
 *                  now: false while only this session holds and shows it,
 *                  true once it was committed and everybody sees it. The
 *                  controller stores it itself when the field is loaded, where
 *                  that can only keep formatting; otherwise with the next
 *                  change the user makes.
 * `notStored`:     the formatting is not being stored at the moment. The field
 *                  stays as it is. `reaction` is the contract's name for what
 *                  the control does about it, `code` the plug-in's reason;
 *                  both are null when the control held the Markdown back
 *                  itself. While the user has not changed the field since it
 *                  was read it is held back: the only draft there can be is
 *                  the one loading stores without being asked, and `stored`
 *                  of `outsideChange` says what there is to say. It is given
 *                  with their first change.
 * `unavailable`:   the tool does not answer, for this field or for the page.
 * `otherVersion`:  somebody else stored a newer version, and it replaced the
 *                  formatting of this session: the snapshot has a new
 *                  `revision`. The text is still the user's: what they typed
 *                  since their last draft was carried into that version. The
 *                  hint stays until the Markdown of the session has become
 *                  the valid version, or the field is loaded again.
 * `error`:         something failed that should not have. The field is plain
 *                  text until it is loaded again.
 */
export type TextFieldHint =
    | {
          readonly kind: "outsideChange";
          readonly outcome: "carried" | "partly" | "replaced";
          readonly reason: OutsideChangeReason | null;
          readonly unformatted: readonly PlainTextRange[];
          readonly joined: readonly PlainTextRange[];
          readonly stored: boolean;
      }
    | { readonly kind: "notStored"; readonly reaction: FieldReaction | null; readonly code: string | null }
    | { readonly kind: "unavailable"; readonly scope: "page" | "field"; readonly code: string | null }
    | { readonly kind: "otherVersion" }
    | { readonly kind: "error" };

/** What the editor shows. A new object whenever anything in it changed. */
export interface TextFieldSnapshot {
    readonly state: TextFieldState;
    /**
     * What the column is set up for. It is there from the snapshot on in which
     * the state is not `loading` any more, and null before that and when the
     * settings could not be read. `formatting` stays as it is until the field
     * is loaded again. `mentions` goes from true to false when nobody can be
     * mentioned any more: the plug-in said that mentions are off, or the field
     * became `plainText`, `unavailable` or `pluginInactive`. In these states
     * `images` is false as well. It says nothing about whether the user may
     * change the field.
     */
    readonly features: FieldFeatures | null;
    /**
     * The Markdown of the field as the controller holds it; null when the
     * field has no formatting. At a new `revision` it is what the editor is
     * to show, with "\n" line ends. After that it follows what the editor
     * reports, without the listener being called for it.
     */
    readonly markdown: string | null;
    /**
     * The plain text the controller holds for the column. After loading with
     * formatting it is the plain text of `markdown`, which is what belongs in
     * the column; without formatting it is the value of the column, unchanged.
     * Later it follows what the editor reports and what a draft was read back
     * as. In `unformatted` that is the reported text in its canonical form, and
     * at a new `revision` it is what the editor is to show.
     */
    readonly plainText: string;
    /**
     * True when the column holds `plainText` in another form than this one and
     * the editor is to write it. The controller never writes the column. It
     * stays true until the form reports a save of the column in that form
     * (`saved`), or the field is loaded again. In `unformatted` it is false
     * until the user changes the text: opening the form writes nothing.
     */
    readonly rewriteColumn: boolean;
    /**
     * Who is mentioned in the text, each person once, in the order their names
     * first stand in it. At a new `revision` it is the one that belongs to the
     * text shown then, and what a picker begins with. After that it follows
     * what the picker reports, without the listener being called for it. It is
     * there when `features.mentions` is false as well: names stay what they are.
     */
    readonly directory: MentionDirectory;
    /**
     * Counts up whenever the controller itself replaced the Markdown: after
     * loading, after reading again, and when a plain text that was too long
     * became short enough and was written down as Markdown. The editor takes
     * `markdown` over when this changes, and leaves its own text alone when
     * it does not. In `unformatted` the same holds for `plainText`.
     */
    readonly revision: number;
    /**
     * True while something is to follow the next save of the form: a draft of
     * this session is stored or under way that is not the valid version yet,
     * formatting could not be stored and may be sent once more, or somebody the
     * user picked is still to be registered. PCF does not
     * tell a control that the form was saved: as long as this is true it is
     * worth finding out, and calling `saved` then. While it is false a save has
     * nothing to bring about; a change that is still waiting for its moment
     * makes it true as soon as its draft goes out, and one that a second
     * control of the field overtook never does. The controller itself never
     * reads the column.
     */
    readonly commitPending: boolean;
    readonly hints: readonly TextFieldHint[];
    /**
     * The people the user picked who will not hear of it, each once, with the
     * code the plug-in gave. Their names stay in the text and in `directory`.
     * Somebody leaves the list when they are picked again, when their name
     * does not stand in the text any more, and when the field is loaded again.
     * It stands beside `hints` because it is about people and not about the
     * field. A registration that had no answer is not in here: it is sent
     * again at the next occasion.
     */
    readonly notTold: readonly MentionNotTold[];
}

/** The field a controller is asked to load. */
export interface TextFieldInput {
    /** Logical name of the host table. */
    readonly recordTable: string;
    /** Id of the host record; null or empty for a record that is not saved yet. */
    readonly recordId: string | null;
    /** Logical name of the host column. */
    readonly sourceField: string;
    /** The value of the bound column; null for an empty one. */
    readonly columnText: string | null;
    /** True when the form does not let the user change the field. */
    readonly readOnly?: boolean;
}

/**
 * A change the user made. An editor with formatting reports its Markdown, one
 * that edits plain text reports the text. So does an editor with formatting
 * from the change on that made its Markdown too long: it reports the plain text
 * with that change in it, not the Markdown as it is written. Such a text is
 * often within the limit itself, as it is mostly the Markdown alone that is
 * over it.
 *
 * While the state is `formatted` such a text is the user's newest one and is
 * never set back. Nothing is stored for it. The formatting comes back in one of
 * two ways: the editor brings the text into the last Markdown it knows as soon
 * as the two fit, and reports Markdown again; or the field is read again, and
 * the last Markdown is brought in line with the text here.
 *
 * A field that is `unformatted` reports its text and never Markdown.
 *
 * Who is mentioned is not part of the edit. The picker says so on its own, with
 * a `MentionChange` in the same turn and in no fixed order. The controller
 * sends nothing before that turn is over.
 */
export type TextFieldEdit = { readonly markdown: string } | { readonly plainText: string };

/** What the form reports once it has saved the record. */
export interface TextFieldSaved {
    /** Id of the record; for a new record this is the first time it is known. */
    readonly recordId: string;
    /**
     * The value of the bound column as it was saved. An empty column is the
     * empty text here; null says that the value is not known. Then the text
     * the user had made at that moment is taken for the saved one.
     */
    readonly columnText: string | null;
}
