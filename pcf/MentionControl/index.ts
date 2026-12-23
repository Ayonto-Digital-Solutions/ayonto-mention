import * as React from "react";
import type { Theme } from "@fluentui/react-components";

import { IInputs, IOutputs } from "./generated/ManifestTypes";
import { MarkdownField } from "../src/components/MarkdownField";
import { clampFieldRows } from "../src/domain/fieldRows";
import { MAX_TEXT_LENGTH } from "../src/domain/plainText";
import { resolveRecordContext, sameRecordContext } from "../src/domain/recordContext";
import type { MentionRecordContext } from "../src/domain/recordContext";
import { contentAfter, contentFromColumn } from "../src/editor/content";
import type { EditorChange, EditorContent } from "../src/editor/content";
import type { MarkdownFieldStrings } from "../src/editor/strings";

/** Accessible name used when the host supplies no column label. */
const FALLBACK_LABEL = "Ayonto Mention";

const NO_CONTENT: EditorContent = { kind: "markdown", markdown: "" };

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
 * Markdown the editor holds lives in the editor for as long as the form is
 * open.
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
    /** What the editor is given, and how often that was replaced from outside. */
    private content: EditorContent = NO_CONTENT;
    private revision = 0;
    /**
     * The localized strings the editor shows. Resource lookups do not change
     * over the life of a control instance, so they are read once.
     */
    private strings: MarkdownFieldStrings | undefined;

    /**
     * Initializes the control instance.
     * @param context Property bag provided by the framework.
     * @param notifyOutputChanged Callback used to signal new outputs.
     */
    public init(context: ComponentFramework.Context<IInputs>, notifyOutputChanged: () => void): void {
        this.notifyOutputChanged = notifyOutputChanged;

        const opened = context.parameters.field.raw ?? "";
        this.accept(opened);
        this.loadField(opened);
    }

    /**
     * Where the content of the field comes from.
     *
     * This is the seam for the tool table. Today the column is all there is: a
     * field opens as the text of its column, written as Markdown that reads
     * back as exactly that text. What will keep the Markdown beside the column
     * takes over here, in `fieldChanged` and in `fieldLeft` — and nothing else
     * in this class knows where the Markdown lives.
     */
    private loadField(columnText: string): void {
        this.content = contentFromColumn(columnText);
        this.revision += 1;
    }

    /** One change made in the editor. Its plain text goes to the bound column. */
    private readonly fieldChanged = (change: EditorChange): void => {
        // The editor is handed this again should the host ever build it anew.
        // The count stays: the editor that reported it holds it already.
        this.content = contentAfter(change);
        // Told when the column does not hold this text, character for
        // character. A change to the formatting alone is then no news — but
        // for the first change after opening: a column that is not yet in the
        // one form plain text has ("‹" for "<") is brought into it, whatever
        // was changed. Formatting can only be kept for a column in that form.
        // Opening alone writes nothing.
        if (change.plainText !== sameLineEnds(this.current)) {
            this.emit(change.plainText);
        }
    };

    /** The focus left the field. Nothing follows from that while the column is all there is. */
    private readonly fieldLeft = (): void => undefined;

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
     * it — with its formatting — must stay. A host that kept this instance and
     * went from an unsaved record to another, existing one would look the
     * same, and nothing it reports could tell the two apart. Of the two, the
     * record that was saved while somebody types on is the common one, and the
     * one where text would be lost. Whether a host does the other at all is a
     * point of the checklist for the target environment.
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

        if (crossedBoundary) {
            // A different record's value is simply the truth, and it has to be
            // taken as such before anything compares it to the record just
            // left. Judged against the old lineage it could look like a stale
            // echo of that record's baseline, or of something it emitted, and
            // this control would carry the previous record's text into this
            // one. Accepting it also ends the old reconciliation cycle
            // outright: pending output, emitted lineage and baseline all belong
            // to a record that is no longer open.
            this.accept(host);
            this.loadField(host);
        } else if (this.reconcile(host) === "external") {
            // Somebody else decided this record's text. An acknowledgement, a
            // late echo and a text already accepted change nothing, so none of
            // them disturbs what the editor is holding.
            this.loadField(host);
        }

        // A column the user may not write to is read-only even when the form as
        // a whole is editable.
        const disabled = context.mode.isControlDisabled || field.security?.editable === false;
        // A column the user may not read shows nothing at all. The value stays
        // in this control's own state and is still reported back unchanged by
        // `getOutputs`; it is not handed to the editor, and therefore never
        // reaches the page.
        const masked = field.security?.readable === false;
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

        return React.createElement(MarkdownField, {
            // Changing on a record boundary, so React remounts the editor and
            // nothing of the record just left stays in it.
            key: `markdown-field-${this.editorGeneration.toString()}`,
            content: masked ? NO_CONTENT : this.content,
            revision: this.revision,
            readOnly: disabled,
            masked,
            notice: offline ? this.offlineNotice(context) : undefined,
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

    private offlineNotice(context: ComponentFramework.Context<IInputs>): string {
        return context.resources.getString("Editor_OfflineNotice");
    }

    /** The localized strings for the editor, read from the control's resources. */
    private getStrings(context: ComponentFramework.Context<IInputs>): MarkdownFieldStrings {
        const resources = context.resources;
        const formatting = context.formatting;
        const text = (id: string): string => resources.getString(id);
        const limit = formatting.formatInteger(MAX_TEXT_LENGTH);
        const strings: MarkdownFieldStrings = (this.strings ??= {
            placeholder: text("Editor_Placeholder"),
            maskedValue: text("Editor_MaskedValue"),
            modes: text("Editor_Modes"),
            modeNames: {
                edit: text("Editor_ModeEdit"),
                source: text("Editor_ModeSource"),
                read: text("Editor_ModeRead"),
            },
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
            notices: {
                "paste-too-large": text("Editor_PasteTooLarge"),
                "paste-over-limit": text("Editor_PasteOverLimit"),
                "paste-failed": text("Editor_PasteFailed"),
                "column-full": text("Editor_ColumnFull"),
            },
            keyboardHint: text("Editor_KeyboardHint"),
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

    /** Called when the control is removed from the DOM tree. Nothing to tear down. */
    public destroy(): void {
        this.pending = null;
        this.emittedInCycle.clear();
    }
}
