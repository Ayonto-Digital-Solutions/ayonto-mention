import * as React from "react";
import type { Theme } from "@fluentui/react-components";

import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { ConnectedField } from "../src/components/ConnectedField";
import { clampFieldRows } from "../src/domain/fieldRows";
import type { ImagePlace, MissingReason } from "../src/domain/imageTypes";
import type { MentionPerson, MentionSetup, MentionStrings } from "../src/domain/mentionTypes";
import { MAX_TEXT_LENGTH } from "../src/domain/plainText";
import { isDataverseId, normalizeDataverseId, resolveRecordContext, sameRecordContext } from "../src/domain/recordContext";
import type { MentionRecordContext } from "../src/domain/recordContext";
import type { EditorChange } from "../src/editor/content";
import { HeldText } from "../src/editor/images/images";
import type { ImageFailure, ImageSetup, ImageStrings } from "../src/editor/images/images";
import type { MarkdownFieldStrings } from "../src/editor/strings";
import { DataverseUserSearchService } from "../src/services/dataverseUserSearchService";
import { pictureElement } from "../src/services/images/pictureElement";
import { RichTextFiles } from "../src/services/images/richTextFiles";
import { LIMITS } from "../src/services/text/contract";
import { NewRecordTexts } from "../src/textfield";
import type { FirstSave } from "../src/textfield";
import { FieldConnection } from "./fieldConnection";
import type { ConnectionOptions } from "./fieldConnection";
import { SaveWatch } from "./saveWatch";
import type { HostColumn, SaveQuestion } from "./saveWatch";

/** Accessible name used when the host supplies no column label. */
const FALLBACK_LABEL = "Ayonto Mention";

/** What the form says a field belongs to. A record that was never saved has no id. */
interface FieldTarget extends Omit<HostColumn, "recordId"> {
    readonly recordId: string | null;
}

/** Null where the form does not say enough for the field to be found in the tool table. */
function targetOf({ field, recordId, recordTable }: IInputs): FieldTarget | null {
    const id = normalizeDataverseId(recordId.raw ?? "");
    const table = (recordTable.raw ?? "").trim().toLowerCase();
    const column = (field.attributes?.LogicalName ?? "").trim().toLowerCase();
    if (table === "" || column === "" || (id !== "" && !isDataverseId(id))) {
        return null;
    }
    return { recordTable: table, recordId: id === "" ? null : id, sourceField: column };
}

/**
 * What one `updateView` turned out to be, from the control's point of view.
 *
 * `unchanged` is the ordinary case by far — the framework re-renders a control
 * for all sorts of reasons, and the text it reports is usually the very text
 * already accepted. An acknowledgement is this control's own output coming
 * back; an echo is a value the user has already moved past. Only a text
 * somebody else decided is news, and only that one replaces what the editor
 * holds.
 */
type ReconcileVerdict = "unchanged" | "acknowledged" | "echo" | "external";

/**
 * The host's theme as a Fluent theme. The platform types it as `any`; anything
 * that is not a bag of tokens at all is no theme, and the editor falls back.
 */
function asTheme(value: unknown): Theme | undefined {
    return typeof value === "object" && value !== null ? (value as Theme) : undefined;
}

/** Puts one value into a resource string that carries a `{0}` placeholder. */
function interpolate(template: string, value: string): string {
    // By a function: a "$" in the value is a character, not a pattern.
    return template.replace("{0}", () => value);
}

/**
 * A column's text with the line ends the editor writes. A Dataverse column
 * returns "\r\n" where "\n" was saved, and that is the same text: compared as
 * they are, every save would look like somebody else's change.
 */
function sameLineEnds(text: string): string {
    return text.replace(/\r\n?/g, "\n");
}

/**
 * Power Apps component framework adapter for the Ayonto Mention control.
 *
 * Deliberately thin: it implements the framework lifecycle, owns the one piece
 * of state the framework forces on it — reconciling host values against local
 * edits — and delegates everything else to the editor under `src/`.
 *
 * It writes one thing: the plain text of the field, into the bound column. The
 * Markdown is kept beside it, in the tool table, by the `FieldConnection`; the
 * column does not wait for that, and is written whatever becomes of it.
 */
export class AyontoMentionControl implements ComponentFramework.ReactControl<IInputs, IOutputs> {
    private notifyOutputChanged: () => void;

    /**
     * What `getOutputs` reports: the text of the bound column.
     *
     * Until this session changes the text it is whatever the host holds, as the
     * host holds it: a record is opened, not rewritten.
     */
    private current = "";
    /**
     * The text that opened the current reconciliation cycle: the last one this
     * control actually accepted. It is the baseline a cycle is measured against
     * and is deliberately **not** touched by local edits, nor by a host report
     * that was classified as stale — a stale update must never become the new
     * baseline merely because `updateView` happened to see it.
     */
    private accepted = "";
    /** The most recent local output awaiting acknowledgement, or null when no cycle is open. */
    private pending: string | null = null;
    /**
     * Every text this control emitted during the current cycle, the newest
     * included. The host may report any of them late, and each such report is
     * an echo of a value the user has already moved past.
     */
    private readonly emittedInCycle = new Set<string>();
    /**
     * The record the field belongs to, or null while there is none.
     * Re-resolved on every `updateView`, never frozen at init: on a form for a
     * new record the id only appears once Dataverse has saved it.
     *
     * Nothing is written with it. It marks record boundaries, which is what
     * keeps one record's text and its undo history from following the editor
     * to the next.
     */
    private recordContext: MentionRecordContext | null = null;
    /**
     * Bumped when the editor moves to a different record, so React remounts
     * it. Whatever the editor holds beyond the text — its history, its mode,
     * content still waiting for the caret to leave — belongs to the record it
     * was made for.
     */
    private editorGeneration = 0;
    /** Holds what the editor shows, and keeps it in the tool table. */
    private connection: FieldConnection;
    /**
     * What the connection is still to be asked for: to load a field it was not
     * told of yet, or to read the one it has again. Null when it is up to date.
     * It waits while the column may not be read: nothing is asked for a value
     * the user may not see.
     */
    private due: "load" | "opened" | null = "load";
    /** What the form said last: what the field belongs to, and whether the user may edit and read it. */
    private target: FieldTarget | null = null;
    private readOnly = false;
    private masked = false;
    /**
     * What the last `updateView` was given. Kept to ask the host about the
     * connection, and to have it open a person, at the moment it matters, which
     * is not when the field is drawn.
     */
    private lastContext: ComponentFramework.Context<IInputs>;
    /** Finds out when the form was saved. */
    private saves: SaveWatch;
    /** True while the connection holds the field of a record that has no id yet. */
    private isNew = false;
    /** The texts the field had since a new record was opened, until it is known what became of that; null for any other. */
    private newTexts: NewRecordTexts | null = null;
    /** The id there is by now, while nothing proves yet that it is that record's. */
    private unprovenId: string | null = null;
    /**
     * True while the record is taken for the one that was new, and nothing but that speaks for it. The text goes on
     * with it, because it follows what the form shows. An image does not: its row names the record for good.
     */
    private isAssumed = false;
    /** The id a new record seems to have been saved under, until the connection was told. */
    private savedAs: string | null = null;
    /**
     * The localized strings the editor shows. Resource lookups do not change
     * over the life of a control instance, so they are read once.
     */
    private strings: MarkdownFieldStrings | undefined;
    /** What every picker of people is built from; null where the host cannot look anybody up. Made once, as the strings are. */
    private mentions: MentionSetup | null | undefined;
    /** Keeps the images of the text; null where the host cannot keep any. */
    private files: RichTextFiles | null = null;
    /** What showing and adding images is built from; null without the one above. Made once, as the strings are. */
    private images: ImageSetup | null = null;
    /** Tells the files on their way into the text when the field holds another one. */
    private readonly heldText = new HeldText();

    /** @param runsOn What the connection runs on in a test. The framework hands nothing in. */
    constructor(private readonly runsOn: ConnectionOptions = {}) {}

    /**
     * Initializes the control instance.
     * @param context Property bag provided by the framework.
     * @param notifyOutputChanged Callback used to signal new outputs.
     */
    public init(context: ComponentFramework.Context<IInputs>, notifyOutputChanged: () => void): void {
        this.notifyOutputChanged = notifyOutputChanged;

        this.accept(context.parameters.field.raw ?? "");
        // Not every host has every part of the context.
        const { webAPI, userSettings }: Partial<ComponentFramework.Context<IInputs>> = context;
        const options: ConnectionOptions = { api: webAPI, userId: userSettings?.userId ?? null, ...this.runsOn };
        this.connection = new FieldConnection(options, () => {
            this.heldText.replaced();
        });
        this.saves = new SaveWatch(options);
        this.files = this.filesOf(webAPI);
    }

    /** What keeps the images. It needs more of the Web API than anything else here, and not every host has all of it. */
    private filesOf(webAPI: Partial<ComponentFramework.WebApi> | undefined): RichTextFiles | null {
        const { createRecord, updateRecord, retrieveRecord, retrieveMultipleRecords, deleteRecord } = webAPI ?? {};
        const calls: readonly unknown[] = [createRecord, updateRecord, retrieveRecord, retrieveMultipleRecords, deleteRecord];
        if (!calls.every((call) => typeof call === "function")) {
            return null;
        }
        const { scheduler } = this.runsOn;
        return new RichTextFiles({
            api: webAPI as ComponentFramework.WebApi,
            place: () => this.imagePlace(),
            ...(scheduler === undefined ? {} : { scheduler }),
        });
    }

    /**
     * Where an image is added. The record is named only once it is certain: as
     * long as it is open whether an id is that of the record that was new, the
     * image waits for the save that proves it.
     */
    private imagePlace(): ImagePlace | null {
        const { target } = this;
        if (target === null) {
            return null;
        }
        const isCertain = this.newTexts === null && this.savedAs === null && this.unprovenId === null && !this.isAssumed;
        return { entityName: target.recordTable, recordId: isCertain ? target.recordId : null, columnName: target.sourceField };
    }

    /**
     * Has the connection load the field, or read it again, when that is due.
     *
     * Which record it is only shows once the control is drawn, so the first
     * loading is asked for by the first `updateView` and not by `init`. A new
     * record has no id yet, and is loaded without one. Once there is one it was
     * saved, or the form went on to another record, and finding that out comes
     * first: only then the field is the record's. What the form holds by then
     * does not wait for that. Somebody can have taken a name out in a second
     * control, and nobody is to hear of it after that. Only a text that comes
     * with the id and that the field had before does wait: a form can repeat
     * what it saved for a moment, and the user has typed on since.
     *
     * @param isNews The form holds another text now, or another lock.
     */
    private openField(isNews = false): void {
        const { target } = this;
        if (this.masked) {
            return;
        }
        let isRepeated = false;
        if (this.savedAs === null && this.isNew && this.due !== "load" && target !== null && target.recordId !== null) {
            this.isNew = false;
            this.due = "opened";
            isRepeated = this.newTexts?.canRepeat(this.current) === true;
            if (this.connection.isInUse) {
                this.takeFirstSave({ ...target, recordId: target.recordId });
            } else {
                this.newTexts = null;
            }
        }
        if (this.savedAs !== null) {
            if (isNews && !isRepeated && target !== null) {
                this.connection.opened({ ...target, recordId: null, columnText: this.current, readOnly: this.readOnly });
            }
            return;
        }
        if (this.due === null) {
            return;
        }
        if (target === null) {
            // It stays due: a host may say the rest later.
            this.due = "load";
            this.connection.openWithoutTarget(this.current);
            return;
        }
        const input = { ...target, columnText: this.current, readOnly: this.readOnly };
        if (this.due === "load") {
            this.connection.load(input);
        } else {
            this.connection.opened(input);
        }
        if (this.due === "load") {
            this.newTexts = target.recordId === null ? new NewRecordTexts(this.current) : null;
        }
        this.due = null;
        this.isNew = target.recordId === null;
    }

    /** There is an id where there was none: the connection is told what that means, and the field is read after that. */
    private takeFirstSave(column: HostColumn): void {
        this.savedAs = column.recordId;
        this.heldText.doubted();
        this.saves.readFirstSave(column, (columnText) => {
            this.tellFirstSave(columnText);
            this.openField();
        });
    }

    /**
     * Says what an id means that was not there before.
     *
     * @param columnText What the column holds; null when it cannot be read. Then what the form shows counts: the
     * text of somebody else is judged as if the column held it, and with the user's own it is taken for a save.
     */
    private tellFirstSave(columnText: string | null): void {
        const { savedAs: recordId } = this;
        this.savedAs = null;
        if (recordId === null) {
            return;
        }
        const became = this.newTexts?.judge(columnText) ?? "saved";
        // Only a text that was the new record's own proves it.
        const proof = became === "saved" && columnText !== null && this.newTexts?.knows(columnText) === true ? columnText : null;
        if (proof === null) {
            // The text goes along all the same. A file that is on its way does not: it was meant for the new record.
            this.heldText.replaced();
        }
        this.heldText.confirmed();
        if (became === "saved") {
            // Without a proof the images that are in the text wait for the next save.
            this.isAssumed = proof === null;
            this.newTexts = null;
            if (proof !== null) {
                this.files?.recordSaved(recordId, proof);
            }
            this.connection.saved({ recordId, columnText });
        } else {
            this.unprovenId = recordId;
            this.takeAsOther(became);
        }
    }

    /**
     * It is open whether an id is that of the record that was new, or it is
     * another one. While nothing says anything about that the texts are kept:
     * the form can show the text of another record later than it names that.
     */
    private takeAsOther(became: Exclude<FirstSave, "saved">): void {
        const { unprovenId } = this;
        if (unprovenId === null) {
            return;
        }
        if (became !== "unproven") {
            this.unprovenId = null;
        }
        if (became === "another") {
            // Nothing of the one that was given up follows. The editor stays, and shows the other text once the
            // focus is not in it: somebody can be typing, and what is typed counts.
            this.due = "load";
            this.leaveImages();
        } else {
            this.connection.savedOtherwise(unprovenId, became);
        }
    }

    /** Nothing more is to be found out about the record that was new. */
    private settleNew(): void {
        this.newTexts = null;
        this.unprovenId = null;
        this.isAssumed = false;
    }

    /**
     * The record is left, or the control is. A first save that was not told yet
     * is told now, without the text: the formatting would stay with a record
     * that does not exist. Where the form shows the text of somebody else by
     * then, it is no save anybody could be sure of, and nothing is told.
     */
    private leaveRecord(): void {
        if (this.newTexts?.isElsewhere !== true) {
            this.tellFirstSave(null);
        }
        this.savedAs = null;
        this.settleNew();
        this.leaveImages();
        this.saves.forget();
    }

    /**
     * The form went on from a new record to the next new one, as after "save
     * and new", and names no id for either. What was stored for the one that is
     * left stays as it is: under the id it was saved with nobody comes back to
     * it, but whoever opens that record finds it by its text. It would be gone
     * if the next one was stored in its place.
     */
    private leaveNewRecord(): void {
        this.editorGeneration += 1;
        this.connection.quietly(() => {
            this.settleNew();
            this.leaveImages();
            this.saves.forget();
        });
        this.due = "load";
    }

    /** Neither the images that wait for their record nor the files on their way go on to the next one. */
    private leaveImages(): void {
        this.files?.recordLeft();
        this.heldText.recordLeft();
    }

    /**
     * What to find out after this drawing, or null. A save is worth finding out
     * where something waits for it, and can be told where the form holds the
     * text of the user: while that is still on its way, the form cannot have
     * saved it. While an id is not proven, only a text that proves it is
     * looked for: any record can have been saved with the others.
     */
    private saveQuestion(): SaveQuestion | null {
        const { target } = this;
        const text = (): string | null => {
            const isTelling = this.unprovenId === null || this.newTexts?.knows(this.current) === true;
            // Formatting that is stored after the save needs none any more, and an image in that text still does.
            const isWaitedFor = this.connection.commitPending || this.files?.isWaitedFor(this.current) === true;
            return this.pending === null && isWaitedFor && isTelling ? this.current : null;
        };
        if (target === null || target.recordId === null || this.masked || this.savedAs !== null || text() === null) {
            return null;
        }
        const { recordId } = target;
        return {
            column: { ...target, recordId },
            text,
            wasStored: (columnText) => this.connection.wasStored(columnText) || this.newTexts?.knows(columnText) === true,
            report: (columnText) => {
                this.settleNew();
                this.files?.recordSaved(recordId, columnText);
                this.connection.saved({ recordId, columnText });
            },
        };
    }

    /** One change made in the editor. Its plain text goes to the bound column, first of all. */
    private readonly fieldChanged = (change: EditorChange): void => {
        // Told when the column does not hold this text, character for
        // character. A change to the formatting alone is then no news — but
        // for the first change after opening: a column that is not yet in the
        // one form plain text has ("‹" for "<") is brought into it, whatever
        // was changed. Formatting can only be kept for a column in that form.
        // Opening alone writes nothing.
        if (change.plainText !== sameLineEnds(this.current)) {
            this.emit(change.plainText);
        }
        this.newTexts?.typed(change.plainText, this.recordContext !== null);
        // The user goes on with what the field shows: that is a text of this record, whichever it is. The texts are
        // kept, because whoever was picked before still waits for a save that proves it.
        this.unprovenId = null;
        this.saves.userChanged();
        this.connection.change(change);
    };

    /** The focus left the field, and content that waited for that is in place. */
    private readonly fieldLeft = (): void => {
        this.connection.leave();
    };

    /**
     * Takes a text as the truth and closes any cycle that was open: it becomes
     * the new baseline, nothing is outstanding, and the texts emitted during
     * the closed cycle are forgotten. Past this point the host may legitimately
     * set one of those values again.
     */
    private accept(text: string): void {
        this.current = text;
        this.accepted = sameLineEnds(text);
        this.pending = null;
        this.emittedInCycle.clear();
    }

    /**
     * Hands one output to the framework and keeps it outstanding until the host
     * reports exactly it back.
     */
    private emit(text: string): void {
        this.current = text;
        this.pending = text;
        // The lineage grows; the cycle's baseline deliberately does not move.
        this.emittedInCycle.add(text);
        this.notifyOutputChanged();
    }

    /**
     * Reconciles what the host reports against the output that may not have
     * been acknowledged yet.
     *
     * The framework does not tell a control whether an `updateView` carries the
     * result of its own last output or a value decided elsewhere, and it may
     * report any earlier value for a render or two after `notifyOutputChanged`.
     * A reconciliation *cycle* therefore runs from the last text this control
     * accepted until its newest output is acknowledged, or the host decides a
     * text of its own. Four cases, in this order and with no timers involved:
     *
     * 1. **Acknowledgement of the current output.** The only thing that closes
     *    a cycle from the control's own side. Checked first, and first on
     *    purpose: an edit may legitimately return the text to the value the
     *    cycle started from.
     * 2. **Stale pre-edit echo** — the text the cycle started from. The user
     *    has moved past it.
     * 3. **Stale earlier-output echo** — a text emitted earlier in this cycle.
     *    Typing "A" to "AB" to "ABC" leaves the host free to report "AB" late,
     *    and taking it would drag the text back a keystroke.
     * 4. **A genuinely external text** — anything else. It wins, even over an
     *    outstanding edit, because a business rule or another control may have
     *    set it deliberately, and it closes the cycle.
     *
     * Texts are compared with the same line ends, because a column gives back
     * "\r\n" for the "\n" it was given. Taking that for somebody else's change
     * would cost a field its formatting on every save.
     *
     * One ambiguity cannot be resolved without guessing: an external system may
     * deliberately choose a text identical to an earlier local output while a
     * newer one is still pending. Inside an open cycle that reading loses to
     * case 3, because silently dragging the text back a keystroke under the
     * user's hands is the worse failure. Once the cycle closes, the same value
     * is accepted normally.
     */
    private reconcile(reported: string): ReconcileVerdict {
        const host = sameLineEnds(reported);
        const pending = this.pending;
        if (pending === null) {
            // No cycle open: the host is authoritative. But the text already
            // accepted is not news about anything.
            if (host === this.accepted) {
                return "unchanged";
            }
            this.accept(reported);
            return "external";
        }

        if (host === pending) {
            // 1: the output came back. What is reported stays the editor's own
            // text; the cycle closes on it.
            this.accepted = pending;
            this.pending = null;
            this.emittedInCycle.clear();
            return "acknowledged";
        }

        if (host === this.accepted || this.emittedInCycle.has(host)) {
            // 2 and 3: a text the user has moved past.
            return "echo";
        }

        // 4: a genuinely external text closes the cycle.
        this.accept(reported);
        return "external";
    }

    /**
     * Moves the editor to the record the host now reports, and says whether
     * that crossed a real record boundary.
     *
     * Going from "no id yet" to a real id is **not** a boundary: that is the
     * same editing session finally becoming persistable, and what was typed in
     * it — with its formatting — must stay. A host that keeps this instance
     * and goes from an unsaved record to another, existing one looks the same
     * at this point. The editor stays in both cases, because of the two the
     * record that was saved while somebody types on is the common one, and the
     * one where text would be lost. Which of them it was is found out by the
     * text of the column (`NewRecordTexts`), and the other record is loaded
     * then. Whether a host does that at all is a point of the checklist for
     * the target environment.
     *
     * Anything else — another record, another table, another column, or losing
     * the context entirely — is a boundary, and nothing from the old scope may
     * follow.
     *
     * The answer is returned rather than recomputed by the caller, so the rule
     * for what counts as a boundary lives in exactly one place.
     */
    private applyRecordContext(next: MentionRecordContext | null): boolean {
        const previous = this.recordContext;
        this.recordContext = next;

        const crossedBoundary = previous !== null && !sameRecordContext(previous, next);
        if (crossedBoundary) {
            this.editorGeneration += 1;
        }

        return crossedBoundary;
    }

    /**
     * Called whenever a value in the property bag changes.
     * @param context Property bag provided by the framework.
     * @returns The root React element for the control.
     */
    public updateView(context: ComponentFramework.Context<IInputs>): React.ReactElement {
        this.lastContext = context;
        const field = context.parameters.field;
        const host = field.raw ?? "";

        // Which record this is gets settled first, because it decides how the
        // value is to be read.
        const crossedBoundary = this.applyRecordContext(
            resolveRecordContext({
                recordId: context.parameters.recordId.raw,
                recordTable: context.parameters.recordTable.raw,
                sourceField: field.attributes?.LogicalName,
            }),
        );

        let isNews = false;
        if (crossedBoundary) {
            // A different record's value is simply the truth, and it has to be
            // taken as such before anything compares it to the record just
            // left. Judged against the old lineage it could look like a stale
            // echo of that record's baseline, or of something it emitted, and
            // this control would carry the previous record's text into this
            // one. Accepting it also ends the old reconciliation cycle
            // outright: pending output, emitted lineage and baseline all belong
            // to a record that is no longer open.
            this.connection.quietly(() => {
                this.leaveRecord();
            });
            this.accept(host);
            this.due = "load";
        } else if (this.reconcile(host) === "external") {
            if (this.isNew && this.recordContext === null && this.newTexts?.isNextNew(host) === true) {
                this.leaveNewRecord();
            }
            // Somebody else decided this record's text. An acknowledgement, a
            // late echo and a text already accepted change nothing, so none of
            // them disturbs what the editor is holding.
            isNews = true;
            this.newTexts?.given(host, this.recordContext !== null);
            if (this.unprovenId !== null && this.newTexts?.isElsewhere === true) {
                // What the form shows is what the column holds, now that it is no text of the user.
                const became = this.newTexts.judge(host);
                if (became !== "saved") {
                    this.connection.quietly(() => {
                        this.takeAsOther(became);
                    });
                }
            }
        }

        // A column the user may not write to is read-only even when the form as
        // a whole is editable.
        const disabled = context.mode.isControlDisabled || field.security?.editable === false;
        if (disabled !== this.readOnly) {
            this.readOnly = disabled;
            isNews = true;
        }
        if (isNews) {
            this.due ??= "opened";
        }
        // A column the user may not read shows nothing at all. The value stays
        // in this control's own state and is still reported back unchanged by
        // `getOutputs`; it is not handed to the editor, and therefore never
        // reaches the page.
        const masked = field.security?.readable === false;
        this.masked = masked;
        this.target = targetOf(context.parameters);
        this.connection.quietly(() => {
            this.openField(isNews);
        });
        this.saves.look(this.saveQuestion());
        const strings = this.getStrings(context);
        // Without a connection the field says so. Typing is untouched: an
        // offline field is still a field. The platform is asked, never the
        // browser — `navigator.onLine` reports a network interface, not whether
        // Dataverse can be reached.
        const offline = this.isOffline(context);
        const hostLabel = context.mode.label;
        // The theme is read on every update rather than once: an app's theme
        // can change under a running control. Both values are optional on the
        // context, so a host that predates modern theming, or an app with it
        // switched off, simply says nothing and the editor falls back.
        // https://learn.microsoft.com/power-apps/developer/component-framework/fluent-modern-theming
        const design = context.fluentDesignLanguage;
        const tokenTheme: unknown = design?.tokenTheme;

        return React.createElement(ConnectedField, {
            // Changing on a record boundary, so React remounts the editor and
            // nothing of the record just left stays in it.
            key: `markdown-field-${this.editorGeneration.toString()}`,
            source: masked ? null : this.connection,
            mentions: this.getMentions(context),
            images: this.getImages(context),
            readOnly: disabled,
            masked,
            notices: offline ? ["offline"] : [],
            columnLimit: field.attributes?.MaxLength,
            minRows: this.configuredRows(context),
            label: hostLabel.trim().length > 0 ? hostLabel : FALLBACK_LABEL,
            strings,
            theme: asTheme(tokenTheme),
            isDarkTheme: design?.isDarkTheme,
            onChange: this.fieldChanged,
            onBlur: this.fieldLeft,
        });
    }

    /**
     * How tall the field is at its smallest, in rows of text.
     *
     * The form knows how tall the maker drew the field and does not say:
     * `allocatedHeight` is -1 for a field component in a model-driven app,
     * whether or not container resizing is tracked, and reaching outside the
     * component to measure the box it was given is not supported. So the maker
     * says it instead.
     *
     * Read through a partial view of the property bag deliberately. The
     * property is optional and was added after the control first existed, so a
     * form configured before it — or a host that simply does not pass it — has
     * no entry there at all, and that is one more value to fall back from
     * rather than something to fail on.
     */
    private configuredRows(context: ComponentFramework.Context<IInputs>): number {
        const parameters: Partial<IInputs> = context.parameters;

        return clampFieldRows(parameters.minRows?.raw);
    }

    /**
     * True when Dataverse cannot be reached.
     *
     * Both methods are documented for model-driven apps only, and a host that
     * does not implement them simply does not answer — which is treated as
     * "not known to be offline" rather than as an error.
     */
    private isOffline(context: ComponentFramework.Context<IInputs>): boolean {
        const client: Partial<ComponentFramework.Client> = context.client;
        return client.isOffline?.() === true || client.isNetworkAvailable?.() === false;
    }

    /**
     * What the picker of people is built from. It is there from the first
     * editor on, also while the field is read and where its value may not be
     * read: whether anybody can be mentioned, it asks before it does anything.
     */
    private getMentions(context: ComponentFramework.Context<IInputs>): MentionSetup | null {
        if (this.mentions === undefined) {
            // Not every host has every part of the context.
            const { webAPI, navigation }: Partial<ComponentFramework.Context<IInputs>> = context;
            const { retrieveMultipleRecords }: Partial<ComponentFramework.WebApi> = webAPI ?? {};
            this.mentions =
                webAPI === undefined || typeof retrieveMultipleRecords !== "function"
                    ? null
                    : {
                          directory: () => this.connection.directory,
                          // Made once, asked every time: the connection comes and goes while the form is open.
                          enabled: () => this.connection.canMention && !this.isOffline(this.lastContext),
                          search: new DataverseUserSearchService(webAPI),
                          maxPeople: LIMITS.directoryMaxEntries,
                          strings: this.mentionStrings(context),
                          open:
                              typeof (navigation as Partial<ComponentFramework.Navigation> | undefined)?.openForm === "function"
                                  ? (person) => {
                                        void this.openPerson(person);
                                    }
                                  : null,
                          onChange: (change) => {
                              this.connection.mentioned(change);
                          },
                      };
        }
        return this.mentions;
    }

    /**
     * What showing and adding images is built from. As with the people: it is
     * there from the first editor on, and whether images can be added, it asks.
     * It does not ask for the connection. Who adds an image without one is told
     * why it did not work, and whoever pasted one would otherwise see nothing.
     */
    private getImages(context: ComponentFramework.Context<IInputs>): ImageSetup | null {
        if (this.files !== null) {
            this.images ??= {
                service: this.files,
                picture: pictureElement,
                enabled: () => this.connection.canAddImages,
                strings: this.imageStrings(context),
                text: this.heldText,
            };
        }
        return this.images;
    }

    /**
     * Opens the record of a person, through the framework's own navigation. A
     * failure is consumed: it can carry the address of the environment, the text
     * is as readable as before, and whoever reads it could do nothing about it.
     */
    private async openPerson({ userId }: MentionPerson): Promise<void> {
        const entityId = normalizeDataverseId(userId);
        // The id was read from a table. Only one that can be a record goes into a navigation.
        if (!isDataverseId(entityId)) {
            return;
        }
        try {
            await this.lastContext.navigation.openForm({ entityName: "systemuser", entityId });
        } catch {
            // Said above.
        }
    }

    /** The localized strings for the picker of people. */
    private mentionStrings({ resources, formatting }: ComponentFramework.Context<IInputs>): MentionStrings {
        const text = (id: string): string => resources.getString(id);
        return {
            people: text("Editor_People"),
            who: text("Editor_MentionWho"),
            searching: text("Editor_Searching"),
            noMatches: text("Editor_NoResults"),
            searchFailed: text("Editor_LookupFailed"),
            moreMatches: text("Editor_MoreResults"),
            peopleFound: (count: number) =>
                interpolate(
                    count === 1 ? text("Editor_SuggestionCountOne") : text("Editor_SuggestionCount"),
                    formatting.formatInteger(count),
                ),
            openPerson: (name) => interpolate(text("Editor_OpenPerson"), name),
            openPersonHint: (name) => interpolate(text("Editor_OpenPersonHint"), name),
            openPersonKeys: text("Editor_OpenPersonKeys"),
            refusals: {
                "same-name": text("Editor_MentionSameName"),
                "too-long": text("Editor_MentionTooLong"),
                "too-many": text("Editor_MentionTooMany"),
                "unusable-name": text("Editor_MentionUnusableName"),
                "read-otherwise": text("Editor_MentionReadOtherwise"),
            },
        };
    }

    /** The localized strings for images. */
    private imageStrings({ resources }: ComponentFramework.Context<IInputs>): ImageStrings {
        const text = (id: string): string => resources.getString(id);
        const named = (template: string) => (name: string) => interpolate(template, name);
        const dismiss = text("Editor_ImageDismiss");
        const dismissFailure = named(text("Editor_ImageDismissFailure"));
        const failures: Readonly<Record<ImageFailure, string>> = {
            "wrong-type": text("Editor_ImageWrongType"),
            "too-large": text("Editor_ImageTooLarge"),
            empty: text("Editor_ImageEmpty"),
            unreadable: text("Editor_ImageUnreadable"),
            "no-table": text("Editor_ImageNoTable"),
            "no-rights": text("Editor_ImageNoRights"),
            refused: text("Editor_ImageRefused"),
            unreachable: text("Editor_ImageUnreachable"),
            timeout: text("Editor_ImageTimeout"),
            failed: text("Editor_ImageFailed"),
            "too-many": text("Editor_ImageTooMany"),
            "not-here": text("Editor_ImageNotHere"),
            "column-full": text("Editor_ImageColumnFull"),
            "too-long": text("Editor_ImageTooLong"),
            "no-formatting": text("Editor_ImageNoFormatting"),
            locked: text("Editor_ImageLocked"),
            interrupted: text("Editor_ImageInterrupted"),
        };
        const missing: Readonly<Record<MissingReason, string>> = {
            "no-rights": text("Editor_ImageHidden"),
            "no-table": text("Editor_ImageHiddenNoTable"),
            gone: text("Editor_ImageGone"),
            unreachable: text("Editor_ImageHiddenUnreachable"),
            "no-image": text("Editor_ImageHiddenNoImage"),
        };
        return {
            pastedName: text("Editor_ImagePastedName"),
            waiting: named(text("Editor_ImageWaiting")),
            uploading: named(text("Editor_ImageUploading")),
            inserted: named(text("Editor_ImageInserted")),
            cancel: text("Editor_ImageCancel"),
            cancelUpload: named(text("Editor_ImageCancelUpload")),
            cancelled: named(text("Editor_ImageCancelled")),
            dismiss,
            dismissFailure: (name) => (name === "" ? dismiss : dismissFailure(name)),
            failed: (name, reason) => interpolate(failures[reason], name),
            loading: named(text("Editor_ImageLoading")),
            missing: (reason) => missing[reason],
        };
    }

    /** The localized strings for the editor, read from the control's resources. */
    private getStrings(context: ComponentFramework.Context<IInputs>): MarkdownFieldStrings {
        const resources = context.resources;
        const formatting = context.formatting;
        const text = (id: string): string => resources.getString(id);
        const limit = formatting.formatInteger(MAX_TEXT_LENGTH);
        const named = (template: string) => (names: string) => interpolate(template, names);
        const strings: MarkdownFieldStrings = (this.strings ??= {
            placeholder: text("Editor_Placeholder"),
            maskedValue: text("Editor_MaskedValue"),
            plainNotices: {
                "too-long": interpolate(text("Editor_PlainTooLong"), limit),
                unreadable: text("Editor_PlainUnreadable"),
                limit: text("Editor_PlainLimit"),
                error: text("Editor_PlainError"),
            },
            droppedNotices: {
                "too-long": interpolate(text("Editor_DroppedTooLong"), limit),
                unreadable: text("Editor_DroppedFormatting"),
                limit: text("Editor_DroppedFormatting"),
                error: text("Editor_DroppedFormatting"),
            },
            nearLimit: interpolate(text("Editor_NearLimit"), limit),
            charactersLeft: (remaining: number) =>
                interpolate(text("Editor_CharactersLeft"), formatting.formatInteger(remaining)),
            mentionHint: text("Editor_FooterMention"),
            signsHint: text("Editor_FooterSigns"),
            readOnlyHint: text("Editor_FooterReadOnly"),
            fieldNotices: {
                offline: text("Editor_OfflineNotice"),
                "offline-locked": text("Editor_OfflineLockedNotice"),
                incomplete: text("Editor_IncompleteNotice"),
                unavailable: text("Editor_UnavailableNotice"),
                "mentions-unavailable": text("Editor_MentionsUnavailableNotice"),
                "other-version": text("Editor_OtherVersionNotice"),
                "outside-partly": text("Editor_OutsidePartlyNotice"),
                "outside-replaced": text("Editor_OutsideReplacedNotice"),
                "not-stored": text("Editor_NotStoredNotice"),
                "not-stored-any-more": text("Editor_NotStoredAnyMoreNotice"),
                "not-stored-locked": text("Editor_NotStoredLockedNotice"),
            },
            notTold: {
                account: named(text("Editor_NotToldAccount")),
                recently: named(text("Editor_NotToldRecently")),
                "field-full": named(text("Editor_NotToldFieldFull")),
                "hour-full": named(text("Editor_NotToldHourFull")),
                "not-available": named(text("Editor_NotToldNotAvailable")),
                "turned-off": named(text("Editor_NotToldTurnedOff")),
                other: named(text("Editor_NotToldOther")),
            },
            notices: {
                "paste-too-large": text("Editor_PasteTooLarge"),
                "paste-over-limit": text("Editor_PasteOverLimit"),
                "paste-failed": text("Editor_PasteFailed"),
                "column-full": text("Editor_ColumnFull"),
                "format-not-possible": text("Editor_FormatNotPossible"),
                "format-in-code": text("Editor_FormatInCode"),
                "format-in-table": text("Editor_FormatInTable"),
                "mention-not-possible": text("Editor_MentionNotPossible"),
                "mention-in-code": text("Editor_MentionInCode"),
            },
            keyboardHint: text("Editor_KeyboardHint"),
            toolbar: {
                label: text("Editor_Toolbar"),
                controlKey: text("Editor_ControlKey"),
                textStyle: text("Editor_TextStyle"),
                textStyleHint: text("Editor_TextStyleHint"),
                textStyles: {
                    0: text("Editor_StyleText"),
                    1: text("Editor_StyleHeadingLarge"),
                    2: text("Editor_StyleHeading"),
                    3: text("Editor_StyleHeadingSmall"),
                },
                groups: {
                    font: text("Editor_GroupFont"),
                    lists: text("Editor_GroupLists"),
                    insert: text("Editor_GroupInsert"),
                    history: text("Editor_GroupHistory"),
                },
                more: text("Editor_More"),
                mention: text("Editor_Mention"),
                mentionHint: text("Editor_MentionHint"),
                showSigns: text("Editor_ShowSigns"),
                inline: {
                    strong: text("Editor_Bold"),
                    emphasis: text("Editor_Italic"),
                    strikethrough: text("Editor_Strikethrough"),
                    highlight: text("Editor_Highlight"),
                    code: text("Editor_Code"),
                },
                boldLetter: text("Editor_BoldLetter"),
                italicLetter: text("Editor_ItalicLetter"),
                lists: {
                    bullet: text("Editor_BulletList"),
                    ordered: text("Editor_OrderedList"),
                    task: text("Editor_TaskList"),
                },
                quote: text("Editor_Quote"),
                rule: text("Editor_Rule"),
                undo: text("Editor_Undo"),
                redo: text("Editor_Redo"),
                link: text("Editor_Link"),
                linkEdit: text("Editor_LinkEdit"),
                linkText: text("Editor_LinkText"),
                linkAddress: text("Editor_LinkAddress"),
                linkApply: text("Editor_LinkApply"),
                linkRemove: text("Editor_LinkRemove"),
                linkCancel: text("Editor_LinkCancel"),
                linkRefused: text("Editor_LinkRefused"),
                image: text("Editor_InsertImage"),
                imageHint: text("Editor_InsertImageHint"),
            },
            preview: {
                image: (alternativeText: string) =>
                    alternativeText === ""
                        ? text("Editor_ImageNoText")
                        : interpolate(text("Editor_Image"), alternativeText),
                linkBlocked: text("Editor_LinkBlocked"),
                openLinkHint: text("Editor_OpenLinkHint"),
                task: text("Editor_Task"),
                hints: {
                    note: text("Editor_HintNote"),
                    tip: text("Editor_HintTip"),
                    important: text("Editor_HintImportant"),
                    warning: text("Editor_HintWarning"),
                    caution: text("Editor_HintCaution"),
                },
            },
        });
        return strings;
    }

    /** @returns The outputs defined as "bound" or "output" in the manifest. */
    public getOutputs(): IOutputs {
        return { field: this.current };
    }

    /** Called when the control is removed from the DOM tree. */
    public destroy(): void {
        this.pending = null;
        this.emittedInCycle.clear();
        this.leaveRecord();
        this.connection.dispose();
    }
}
