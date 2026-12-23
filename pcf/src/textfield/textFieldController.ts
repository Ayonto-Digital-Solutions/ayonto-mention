/**
 * The controller between one text field and the tool table.
 *
 * It has no user interface. The editor tells it what happens to the field —
 * it was loaded, the user changed it, left it, the form was saved — and it
 * answers with a snapshot: how the field is to be shown, the Markdown that
 * belongs to its plain text, and hints for the user. In between it talks to
 * the tool table: it asks whether the column uses the tool, reads the valid
 * version, stores the session's Markdown as a draft and has the draft made
 * the valid version once the form has saved the text.
 *
 * Three rules hold everywhere in here:
 *
 * - The record stays usable. Whatever fails — a request, the plain text core,
 *   the editor's own listener — ends in a state in which the field is plain
 *   text, never in an error the form would see.
 * - The contract decides every reaction (`services/text/reactions.ts`). This
 *   file only carries a reaction out.
 * - Loading writes nothing. A draft comes from a change the user made, and
 *   only Markdown that was read back is ever sent.
 */
import { applyOutsideChange } from "../domain/outsideChanges";
import type { OutsideChangeResult } from "../domain/outsideChanges";
import {
    PLAIN_TEXT_RULES_VERSION,
    canonicalMarkdown,
    canonicalPlainText,
    columnNeedsRewrite,
    readMarkdown,
    withinLengthLimit,
} from "../domain/plainText";
import type { MarkdownReading } from "../domain/plainText";
import { plainTextHash } from "../domain/plainTextHash";
import { normalizeDataverseId } from "../domain/recordContext";
import { CleanupSequence } from "../services/text/cleanup";
import { LIMITS } from "../services/text/contract";
import type { Reaction, RequestKind } from "../services/text/contract";
import { sharedPageMemory } from "../services/text/pageMemory";
import type { PageMemory, PageOffCause } from "../services/text/pageMemory";
import { pageOffCauseOf, reactionTo } from "../services/text/reactions";
import {
    draftBindColumns,
    draftCommitColumns,
    draftData,
    draftSaveColumns,
    fieldReadColumns,
    readBoundDraft,
    readCommittedVersion,
    readField,
    readOutcome,
    readSavedDraft,
    readSettings,
    settingsReadColumns,
    storedSequenceOf,
} from "../services/text/requests";
import type { DirectoryEntry, FieldReading, HostColumn, HostField } from "../services/text/requests";
import { RequestTransport } from "../services/text/transport";
import type { RequestOutcome } from "../services/text/transport";
import { createRequestId, systemScheduler } from "../services/text/webApi";
import type { Scheduler, TextRow, TextWebApi, TimerHandle } from "../services/text/webApi";
import type {
    TextFieldEdit,
    TextFieldHint,
    TextFieldInput,
    TextFieldSaved,
    TextFieldSnapshot,
    TextFieldState,
} from "./types";

/**
 * How long after the last change the draft is stored. The contract names the
 * time in its text only (section 6.8.3); when the user leaves the field the
 * draft is stored at once.
 */
export const DRAFT_DELAY_MILLISECONDS = 300;

/**
 * The two calls into the plain text core that work on a whole document. They
 * can be replaced, so that a test can let one fail.
 */
export interface TextCore {
    applyOutsideChange(markdown: string, plainText: string): OutsideChangeResult;
    readMarkdown(markdown: string): MarkdownReading;
}

const DOMAIN_CORE: TextCore = {
    applyOutsideChange: (markdown, plainText) => applyOutsideChange(markdown, plainText),
    readMarkdown: (markdown) => readMarkdown(markdown),
};

export interface TextFieldControllerOptions {
    /** The Web API of the form: `context.webAPI`. */
    readonly api: TextWebApi;
    /** Called with the new snapshot whenever it changed. */
    readonly onChange?: (snapshot: TextFieldSnapshot) => void;
    /** Id of the user who is working, to tell an own version from somebody else's. */
    readonly userId?: string | null;
    readonly scheduler?: Scheduler;
    /** Where request ids and draft ids come from. */
    readonly newId?: () => string;
    /** What the instances of a page share. Only tests name one of their own. */
    readonly page?: PageMemory;
    readonly core?: TextCore;
}

/** The draft the plug-in last confirmed as stored. */
interface StoredDraft {
    readonly sequence: number;
    readonly markdown: string;
    /** The base version it was saved with; a commit names the same one. */
    readonly baseVersion: number;
    committed: boolean;
}

/** What the controller holds about the field between one loading and the next. */
interface Session {
    readonly column: HostColumn;
    /** Null while the record is not saved. */
    recordId: string | null;
    /** The id the drafts of a record that is not saved yet run under. */
    draftId: string | null;
    readOnly: boolean;
    /** True once `settings.read` said that the column uses the tool. */
    settingsKnown: boolean;
    /** The Markdown as the user last left it; null when the field has no formatting. */
    markdown: string | null;
    /** The value of the column as far as the controller knows it. */
    columnText: string;
    /** Version of the field state the next draft is based on; 0 when none is known. */
    baseVersion: number;
    /** The last sequence number that was used or reported. It only ever counts up. */
    sequence: number;
    directory: readonly DirectoryEntry[];
    /** True while a change of the user has not been sent. */
    dirty: boolean;
    /** True while a task that will store the draft is waiting in the queue. */
    draftQueued: boolean;
    stored: StoredDraft | null;
    /** True from the moment the form was saved until the commit was tried. */
    commitWanted: boolean;
    /** "No draft": no further `draft.save` for this field. */
    draftsOff: boolean;
    /** "Field off": nothing more is sent for this field. */
    fieldOff: boolean;
    fieldOffCode: string | null;
    /** "Later": the scheduler's time before which no draft is sent. */
    notBefore: number | null;
}

/** What has been tried already for the draft that is being stored. */
interface Attempt {
    /** The one resend after `DRAFT_OUTDATED` was used. */
    readonly resent: boolean;
    /** The one re-read was used. */
    readonly reread: boolean;
}

const FIRST_ATTEMPT: Attempt = { resent: false, reread: false };
const NOT_SENT: RequestOutcome = { kind: "cancelled" };

const INITIAL: TextFieldSnapshot = {
    state: "loading",
    markdown: null,
    plainText: "",
    rewriteColumn: false,
    revision: 0,
    hints: [],
};

/** Logical names are compared in lower case. */
function sameColumn(one: HostColumn, other: HostColumn): boolean {
    return one.recordTable === other.recordTable && one.sourceField === other.sourceField;
}

function logicalName(value: string): string {
    return value.trim().toLowerCase();
}

/** The hint to an outside change, or null when there is nothing to say. */
function outsideChangeHint(previous: string, result: OutsideChangeResult): TextFieldHint | null {
    if (result.outcome === "unchanged") {
        return null;
    }
    // The first Markdown of a field is its plain text written down. Nothing was lost.
    if (previous === "" && result.outcome === "carried") {
        return null;
    }
    return {
        kind: "outsideChange",
        outcome: result.outcome,
        reason: result.reason,
        unformatted: result.unformatted,
        joined: result.joined,
    };
}

export class TextFieldController {
    private readonly transport: RequestTransport;
    private readonly cleanup: CleanupSequence;
    private readonly scheduler: Scheduler;
    private readonly page: PageMemory;
    private readonly core: TextCore;
    private readonly newId: () => string;
    private readonly userId: string | null;
    private readonly listener: ((snapshot: TextFieldSnapshot) => void) | null;
    private readonly stopListening: () => void;

    private disposed = false;
    /** Counts the loadings. A task that belongs to an earlier one stops. */
    private epoch = 0;
    private session: Session | null = null;
    private current: TextFieldSnapshot = INITIAL;
    private draftTimer: { readonly handle: TimerHandle } | null = null;
    private tasks: Promise<void> = Promise.resolve();

    constructor(options: TextFieldControllerOptions) {
        this.scheduler = options.scheduler ?? systemScheduler;
        this.page = options.page ?? sharedPageMemory;
        this.core = options.core ?? DOMAIN_CORE;
        this.newId = options.newId ?? createRequestId;
        this.userId = typeof options.userId === "string" ? normalizeDataverseId(options.userId) : null;
        this.listener = options.onChange ?? null;
        this.transport = new RequestTransport({ api: options.api, scheduler: this.scheduler, newId: this.newId });
        this.cleanup = new CleanupSequence(this.transport, this.scheduler, this.page);
        this.stopListening = this.page.onOff((cause) => this.showPageOff(cause));
    }

    /** What the editor is to show right now. */
    get snapshot(): TextFieldSnapshot {
        return this.current;
    }

    /**
     * Loads the field: the form was loaded, or shows another record. Everything
     * the controller knew about the field is dropped. The promise is fulfilled
     * when the field has left `loading`; it is never rejected.
     */
    load(input: TextFieldInput): Promise<void> {
        return this.start(input, true);
    }

    /**
     * Reads the field again within the same loading of the form — after the
     * form refreshed its data, say. The plug-in catches up a commit that is
     * still outstanding while it answers. "Field off" and "no draft" stay as
     * they are, and the settings are not asked for a second time.
     */
    opened(input: TextFieldInput): Promise<void> {
        return this.start(input, false);
    }

    /** The user changed the text. The draft is stored a moment after the last change. */
    change(edit: TextFieldEdit): void {
        const session = this.session;
        if (this.disposed || session === null) {
            return;
        }
        try {
            if ("markdown" in edit) {
                this.changeMarkdown(session, edit.markdown);
            } else {
                this.changePlainText(session, edit.plainText);
            }
        } catch {
            this.showError();
        }
    }

    /** The user left the field. A change that is waiting is stored at once. */
    leave(): void {
        this.stopDraftTimer();
        this.flushDraft();
    }

    /**
     * The form saved the record. The stored draft is made the valid version; a
     * record that was new has its draft bound to it first. The promise is
     * fulfilled when that is through; it is never rejected, and the editor
     * need not wait for it.
     */
    saved(info: TextFieldSaved): Promise<void> {
        const session = this.session;
        if (this.disposed || session === null) {
            return Promise.resolve();
        }
        const epoch = this.epoch;
        this.stopDraftTimer();
        return this.enqueue(async () => {
            if (this.alive(epoch)) {
                await this.afterSave(epoch, session, info);
            }
        });
    }

    /**
     * Ends the controller: timers are stopped, answers that still arrive are
     * discarded, and the listener is not called again.
     */
    dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        this.epoch += 1;
        this.stopDraftTimer();
        this.stopListening();
        this.cleanup.dispose();
        this.transport.dispose();
    }

    /** Fulfilled when nothing this controller began is waiting or under way. */
    async whenIdle(): Promise<void> {
        let seen: Promise<void>;
        do {
            seen = this.tasks;
            await seen;
        } while (seen !== this.tasks);
    }

    // --- loading ---------------------------------------------------------------

    private start(input: TextFieldInput, formLoad: boolean): Promise<void> {
        if (this.disposed) {
            return Promise.resolve();
        }
        this.stopDraftTimer();
        this.epoch += 1;
        const epoch = this.epoch;

        const column: HostColumn = {
            recordTable: logicalName(input.recordTable),
            sourceField: logicalName(input.sourceField),
        };
        const previous = this.session;
        const kept = !formLoad && previous !== null && sameColumn(previous.column, column) ? previous : null;
        const recordId = normalizeDataverseId(input.recordId ?? "");
        const isNew = recordId === "";
        const session: Session = {
            column,
            recordId: isNew ? null : recordId,
            draftId: isNew ? (kept?.draftId ?? this.newId()) : null,
            readOnly: input.readOnly === true,
            settingsKnown: kept?.settingsKnown ?? false,
            markdown: null,
            columnText: input.columnText ?? "",
            baseVersion: 0,
            sequence: 0,
            directory: [],
            dirty: false,
            draftQueued: false,
            stored: null,
            commitWanted: false,
            draftsOff: kept?.draftsOff ?? false,
            fieldOff: kept?.fieldOff ?? false,
            fieldOffCode: kept?.fieldOffCode ?? null,
            notBefore: null,
        };
        this.session = session;
        this.publish({
            state: "loading",
            markdown: null,
            plainText: session.columnText,
            rewriteColumn: false,
            hints: [],
        });

        if (this.page.off !== null) {
            this.showPageOff(this.page.off);
            return Promise.resolve();
        }
        if (column.recordTable === "" || column.sourceField === "") {
            session.fieldOff = true;
        }
        if (session.fieldOff) {
            this.showFieldOff(session);
            return Promise.resolve();
        }
        return this.enqueue(async () => {
            if (this.alive(epoch)) {
                await this.runLoad(epoch, session);
            }
        });
    }

    private async runLoad(epoch: number, session: Session): Promise<void> {
        // The first request of a field. Until it is answered nothing with content is sent.
        if (!session.settingsKnown) {
            const settings = readOutcome(
                await this.request(session, "settings.read", settingsReadColumns(session.column)),
                readSettings
            );
            if (!this.live(epoch) || settings.outcome.kind === "cancelled") {
                return;
            }
            if (settings.value === null) {
                this.react(session, "settings.read", settings.outcome);
                this.leaveLoading();
                return;
            }
            // The clean-up hangs on `due` alone, not on whether the column is enabled.
            if (settings.value.cleanupDue) {
                this.cleanup.startIfDue();
            }
            if (!settings.value.enabled) {
                this.publish({ state: "notEnabled" });
                return;
            }
            session.settingsKnown = true;
        }

        // A record that is not saved has no version yet: its text is the first Markdown.
        if (session.recordId === null) {
            this.reconcile(session, "");
            return;
        }

        const read = readOutcome(
            await this.request(session, "field.read", fieldReadColumns(this.fieldOf(session, session.recordId))),
            readField
        );
        if (!this.live(epoch) || read.outcome.kind === "cancelled") {
            return;
        }
        if (read.value === null) {
            this.react(session, "field.read", read.outcome);
            this.leaveLoading();
            return;
        }
        this.takeReading(session, read.value);
    }

    /** Whatever happened: the field does not stay in `loading`. */
    private leaveLoading(): void {
        if (this.current.state === "loading") {
            this.publish({
                state: "plainText",
                hints: this.withHint({ kind: "unavailable", scope: "field", code: null }),
            });
        }
    }

    private takeReading(session: Session, reading: FieldReading): void {
        switch (reading.state) {
            case "oversize":
                // Nothing else is known: the first draft after this names no base version.
                this.publish({ state: "tooLong" });
                return;
            case "withheld":
                // There is a version, but it is not handed to somebody who may not write.
                session.readOnly = true;
                this.publish({ state: "readOnly" });
                return;
            case "none":
                session.baseVersion = reading.baseVersion;
                session.sequence = reading.draftSequence;
                this.reconcile(session, "");
                return;
            case "version":
                session.baseVersion = reading.baseVersion;
                session.sequence = reading.draftSequence;
                session.directory = reading.directory;
                if (!reading.stale && reading.rulesVersion !== PLAIN_TEXT_RULES_VERSION) {
                    this.readWithOtherRules(session, reading.markdown);
                } else {
                    this.reconcile(session, reading.markdown);
                }
                return;
        }
    }

    /**
     * Brings the Markdown in line with the plain text the column holds and shows
     * the result. Nothing is sent: what was brought in line is stored with the
     * next change the user makes, never without one.
     */
    private reconcile(session: Session, markdown: string): void {
        let result: OutsideChangeResult;
        let rewrite: boolean;
        try {
            result = this.core.applyOutsideChange(markdown, session.columnText);
            rewrite = columnNeedsRewrite(session.columnText);
        } catch {
            this.showError();
            return;
        }
        const hint = outsideChangeHint(markdown, result);
        const hints = hint === null ? this.withoutHint("outsideChange") : this.withHint(hint);

        // Without a projection the Markdown was not read back. It is not the field's formatting.
        if (result.projection === null) {
            session.markdown = null;
            if (result.reason === "too-long") {
                this.publish({ state: "tooLong", markdown: null, rewriteColumn: false });
            } else {
                this.publish({ state: "plainText", markdown: null, rewriteColumn: false, hints });
            }
            return;
        }
        session.markdown = result.markdown;
        session.columnText = result.plainText;
        this.publish({
            state: session.readOnly ? "readOnly" : "formatted",
            markdown: result.markdown,
            plainText: result.plainText,
            rewriteColumn: !session.readOnly && rewrite,
            revision: this.current.revision + 1,
            hints,
        });
    }

    /**
     * A version that was written with other rules for the plain text: the plain
     * text is derived from the Markdown anew, instead of the Markdown being
     * brought in line with the plain text (contract, section 6.8.2).
     */
    private readWithOtherRules(session: Session, stored: string): void {
        let markdown: string;
        let reading: MarkdownReading;
        let differs: boolean;
        try {
            markdown = canonicalMarkdown(stored);
            reading = this.core.readMarkdown(markdown);
            differs =
                reading.projection !== null &&
                (reading.projection.text !== canonicalPlainText(session.columnText) ||
                    columnNeedsRewrite(session.columnText));
        } catch {
            this.showError();
            return;
        }
        if (reading.projection === null) {
            session.markdown = null;
            if (reading.failure === "too-long") {
                this.publish({ state: "tooLong", markdown: null, rewriteColumn: false });
            } else {
                this.publish({
                    state: "plainText",
                    markdown: null,
                    rewriteColumn: false,
                    hints: this.withHint({
                        kind: "outsideChange",
                        outcome: "replaced",
                        reason: reading.failure,
                        unformatted: [],
                        joined: [],
                    }),
                });
            }
            return;
        }
        session.markdown = markdown;
        session.columnText = reading.projection.text;
        this.publish({
            state: session.readOnly ? "readOnly" : "formatted",
            markdown,
            plainText: reading.projection.text,
            rewriteColumn: !session.readOnly && differs,
            revision: this.current.revision + 1,
        });
    }

    // --- changes ---------------------------------------------------------------

    private changeMarkdown(session: Session, markdown: string): void {
        const state = this.current.state;
        if (state !== "formatted" && state !== "tooLong") {
            return;
        }
        session.markdown = markdown;
        // The snapshot follows the editor without a word: nobody needs to be told what they just typed.
        this.note({ markdown });
        if (!withinLengthLimit(markdown)) {
            this.showTooLong(session);
            return;
        }
        if (state === "tooLong") {
            // Short enough again. Its plain text has a say in that too.
            const reading = this.core.readMarkdown(canonicalMarkdown(markdown));
            if (reading.projection === null && reading.failure === "too-long") {
                return;
            }
            // Markdown that cannot be read back for another reason is held back when it is to be stored.
            const plainText = reading.projection?.text ?? this.current.plainText;
            session.columnText = plainText;
            this.publish({ state: "formatted", plainText });
        }
        session.dirty = true;
        this.startDraftTimer();
    }

    private changePlainText(session: Session, plainText: string): void {
        if (this.current.state === "readOnly") {
            return;
        }
        session.columnText = plainText;
        this.note({ plainText });
        if (this.current.state !== "tooLong" || !withinLengthLimit(plainText)) {
            return;
        }
        // Short enough again: it goes on as for a field that has no version yet.
        this.reconcile(session, "");
        if (this.stateNow() === "formatted") {
            session.dirty = true;
            this.startDraftTimer();
        }
    }

    private startDraftTimer(): void {
        this.stopDraftTimer();
        const handle = this.scheduler.setTimeout(() => {
            this.draftTimer = null;
            this.flushDraft();
        }, DRAFT_DELAY_MILLISECONDS);
        this.draftTimer = { handle };
    }

    private stopDraftTimer(): void {
        if (this.draftTimer !== null) {
            this.scheduler.clearTimeout(this.draftTimer.handle);
            this.draftTimer = null;
        }
    }

    /** Has the newest state stored, unless a task that will do so is waiting already. */
    private flushDraft(): void {
        const session = this.session;
        if (session === null || !session.dirty || session.draftQueued || !this.mayStore(session)) {
            return;
        }
        session.draftQueued = true;
        const epoch = this.epoch;
        void this.enqueue(async () => {
            session.draftQueued = false;
            if (this.alive(epoch)) {
                await this.saveDraft(epoch, session, FIRST_ATTEMPT, false);
            }
        });
    }

    // --- draft and commit ------------------------------------------------------

    /** Whether a draft may be sent for the field as it stands. */
    private mayStore(session: Session): boolean {
        return (
            !this.disposed &&
            this.page.off === null &&
            !session.fieldOff &&
            !session.draftsOff &&
            !session.readOnly &&
            session.settingsKnown &&
            session.markdown !== null &&
            this.current.state === "formatted"
        );
    }

    /** True while the session's Markdown is still the one that was sent. */
    private isCurrent(session: Session, sent: string): boolean {
        return session.markdown !== null && canonicalMarkdown(session.markdown) === sent;
    }

    /**
     * Stores the Markdown of the session as a draft.
     *
     * @param force Send although no change of the user is waiting: the one
     *              resend after `DRAFT_OUTDATED`.
     */
    private async saveDraft(epoch: number, session: Session, attempt: Attempt, force: boolean): Promise<void> {
        if (!this.mayStore(session) || session.markdown === null || (!force && !session.dirty)) {
            return;
        }
        if (session.notBefore !== null) {
            // "Later": the state is kept, and it waits for a change after the time is up.
            if (this.scheduler.now() < session.notBefore) {
                return;
            }
            session.notBefore = null;
        }
        const markdown = canonicalMarkdown(session.markdown);
        const reading = this.core.readMarkdown(markdown);
        session.dirty = false;
        // Only Markdown that was read back is sent.
        if (reading.projection === null) {
            if (reading.failure === "too-long") {
                this.showTooLong(session);
            } else {
                this.showNotStored(null, null);
            }
            return;
        }
        if (draftData(session.directory).length > LIMITS.draftDataMaxLength) {
            this.showNotStored(null, null);
            return;
        }
        // What was read back is the plain text that belongs to this Markdown.
        session.columnText = reading.projection.text;
        this.note({ plainText: reading.projection.text });
        session.sequence += 1;
        const baseVersion = session.baseVersion;
        const saved = readOutcome(
            await this.request(
                session,
                "draft.save",
                draftSaveColumns({
                    ...session.column,
                    recordId: session.recordId,
                    draftId: session.draftId,
                    plainHash: plainTextHash(reading.projection.text),
                    sequence: session.sequence,
                    baseVersion,
                    markdown,
                    directory: session.directory,
                })
            ),
            readSavedDraft
        );
        if (!this.live(epoch) || saved.outcome.kind === "cancelled") {
            return;
        }
        if (saved.value === null) {
            await this.afterProblem(epoch, session, "draft.save", saved.outcome, attempt);
            return;
        }
        session.sequence = Math.max(session.sequence, saved.value.sequence);
        session.stored = { sequence: saved.value.sequence, markdown, baseVersion, committed: false };
        this.publish({ hints: this.withoutHint("notStored") });

        // A change of the formatting alone can become the valid version at once.
        if ((saved.value.matchesStored || session.commitWanted) && this.isCurrent(session, markdown)) {
            await this.commit(epoch, session, attempt);
        }
    }

    /** Has the stored draft made the valid version. */
    private async commit(epoch: number, session: Session, attempt: Attempt): Promise<void> {
        const stored = session.stored;
        session.commitWanted = false;
        if (stored === null || stored.committed || session.recordId === null || session.readOnly) {
            return;
        }
        const committed = readOutcome(
            await this.request(
                session,
                "draft.commit",
                draftCommitColumns({
                    ...this.fieldOf(session, session.recordId),
                    baseVersion: stored.baseVersion,
                    sequence: stored.sequence,
                })
            ),
            readCommittedVersion
        );
        if (!this.live(epoch) || committed.outcome.kind === "cancelled") {
            return;
        }
        if (committed.value === null) {
            await this.afterProblem(epoch, session, "draft.commit", committed.outcome, attempt);
            return;
        }
        stored.committed = true;
        // The next draft is based on the new version. The sequence number goes on counting.
        session.baseVersion = committed.value;
        this.publish({ hints: this.withoutHint("notStored") });
    }

    /** The form saved the record: bind the draft of a new record, or commit. */
    private async afterSave(epoch: number, session: Session, info: TextFieldSaved): Promise<void> {
        const recordId = normalizeDataverseId(info.recordId);
        if (recordId === "") {
            return;
        }
        if (info.columnText !== null) {
            session.columnText = info.columnText;
            this.note({ plainText: info.columnText });
        }
        if (session.recordId === null) {
            // A change that is still waiting goes out under the draft id, so that it is bound too.
            await this.saveDraft(epoch, session, FIRST_ATTEMPT, false);
            if (!this.alive(epoch)) {
                return;
            }
            const draftId = session.draftId;
            session.recordId = recordId;
            session.draftId = null;
            if (draftId !== null && session.stored !== null && !session.stored.committed) {
                await this.bind(epoch, session, recordId, draftId);
            }
            return;
        }
        if (session.recordId !== recordId) {
            return;
        }
        session.commitWanted = true;
        await this.saveDraft(epoch, session, FIRST_ATTEMPT, false);
        if (!this.alive(epoch)) {
            return;
        }
        // Only a draft that holds the Markdown as it stands is worth committing.
        if (session.commitWanted && session.stored !== null && this.isCurrent(session, session.stored.markdown)) {
            await this.commit(epoch, session, FIRST_ATTEMPT);
        }
        session.commitWanted = false;
    }

    /** Moves the draft of a record that was new to the saved record. */
    private async bind(epoch: number, session: Session, recordId: string, draftId: string): Promise<void> {
        const bound = readOutcome(
            await this.request(session, "draft.bind", draftBindColumns(this.fieldOf(session, recordId), draftId)),
            readBoundDraft
        );
        if (!this.live(epoch) || bound.outcome.kind === "cancelled") {
            return;
        }
        if (bound.value === null) {
            await this.afterProblem(epoch, session, "draft.bind", bound.outcome, FIRST_ATTEMPT);
            return;
        }
        if (bound.value.committed) {
            if (session.stored !== null) {
                session.stored.committed = true;
            }
            session.baseVersion = bound.value.version;
            this.publish({ hints: this.withoutHint("notStored") });
        } else {
            // Bound, but not the valid version: it stays a draft of the record.
            this.showNotStored(null, null);
        }
    }

    // --- reactions -------------------------------------------------------------

    /** What follows a draft request that was not done, beyond what `react` does at once. */
    private async afterProblem(
        epoch: number,
        session: Session,
        kind: RequestKind,
        outcome: RequestOutcome,
        attempt: Attempt
    ): Promise<void> {
        const reaction = this.react(session, kind, outcome);
        if (reaction === "resendOnce") {
            // Another session of the same user stored later. Count on from its number.
            const reported = storedSequenceOf(outcome);
            if (reported !== null) {
                session.sequence = Math.max(session.sequence, reported);
            }
            if (attempt.resent) {
                // Rejected a second time: this draft is given up. The next change tries again.
                return;
            }
            if (kind !== "draft.save") {
                session.commitWanted = true;
            }
            await this.saveDraft(epoch, session, { ...attempt, resent: true }, true);
            return;
        }
        if (reaction === "rereadOnce") {
            await this.reread(epoch, session, attempt);
        }
    }

    /**
     * Carries out the reaction the contract names for this outcome, as far as
     * it can be done at once, and answers with it. Sending again and reading
     * again are the caller's.
     */
    private react(session: Session, kind: RequestKind, outcome: RequestOutcome): Reaction | null {
        const reaction = reactionTo(kind, outcome);
        const code = outcome.kind === "rejected" ? outcome.code : null;
        switch (reaction) {
            case null:
            case "nothing":
                return reaction;
            case "retryOnce":
                // The one retry is the transport's. A request that still ends so has no result.
                return this.react(session, kind, { kind: "failed", cause: "transport" });
            case "pageOff":
                this.page.turnOff(pageOffCauseOf(outcome));
                return reaction;
            case "fieldOff":
                session.fieldOff = true;
                session.fieldOffCode = code;
                this.showFieldOff(session);
                return reaction;
            case "noDraft":
                session.draftsOff = true;
                this.stopDraftTimer();
                this.showNotStored(reaction, code);
                return reaction;
            case "later":
                session.notBefore = this.scheduler.now() + LIMITS.retryLaterSeconds * 1000;
                this.showNotStored(reaction, code);
                return reaction;
            case "plainText":
                this.showPlainText(session, { kind: "notStored", reaction, code });
                return reaction;
            case "plainTextUntilReload":
                this.showPlainText(session, { kind: "unavailable", scope: "field", code });
                return reaction;
            case "keepAndHint":
            case "keepAndSendWithNextChange":
            case "resendOnce":
            case "rereadOnce":
                this.showNotStored(reaction, code);
                return reaction;
        }
    }

    /**
     * Reads the field once more after a commit or a bind that did not go
     * through: the request can have taken effect all the same.
     */
    private async reread(epoch: number, session: Session, attempt: Attempt): Promise<void> {
        if (attempt.reread || session.recordId === null) {
            return;
        }
        const read = readOutcome(
            await this.request(session, "field.read", fieldReadColumns(this.fieldOf(session, session.recordId))),
            readField
        );
        if (!this.live(epoch) || read.outcome.kind === "cancelled") {
            return;
        }
        if (read.value === null) {
            // The Markdown of the session stays. Only "field off" and "page off" apply here too.
            const reaction = reactionTo("field.read", read.outcome);
            if (reaction === "pageOff" || reaction === "fieldOff") {
                this.react(session, "field.read", read.outcome);
            }
            return;
        }
        // What the reading means for the session follows the contract's block on it.
    }

    // --- states ----------------------------------------------------------------

    private showPageOff(cause: PageOffCause): void {
        const session = this.session;
        if (this.disposed || session === null) {
            return;
        }
        this.stopDraftTimer();
        this.publish({
            state: cause.pluginInactive ? "pluginInactive" : "unavailable",
            markdown: null,
            plainText: this.giveUpFormatting(session),
            rewriteColumn: false,
            hints: this.withHint({ kind: "unavailable", scope: "page", code: cause.code }),
        });
    }

    private showFieldOff(session: Session): void {
        this.stopDraftTimer();
        this.publish({
            state: "unavailable",
            markdown: null,
            plainText: this.giveUpFormatting(session),
            rewriteColumn: false,
            hints: this.withHint({ kind: "unavailable", scope: "field", code: session.fieldOffCode }),
        });
    }

    private showPlainText(session: Session, hint: TextFieldHint): void {
        this.stopDraftTimer();
        this.publish({
            state: "plainText",
            markdown: null,
            plainText: this.giveUpFormatting(session),
            rewriteColumn: false,
            hints: this.withHint(hint),
        });
    }

    /**
     * Drops the Markdown of the session and answers with the plain text the
     * field goes on with: that of the Markdown as it stood, where it can be
     * read back, so that nothing the user typed is lost with the formatting;
     * otherwise the plain text that was known before.
     */
    private giveUpFormatting(session: Session): string {
        const markdown = session.markdown;
        session.markdown = null;
        if (markdown !== null) {
            try {
                const reading = this.core.readMarkdown(canonicalMarkdown(markdown));
                if (reading.projection !== null) {
                    session.columnText = reading.projection.text;
                    return reading.projection.text;
                }
            } catch {
                // Then it stays what it was.
            }
        }
        return this.current.plainText;
    }

    private showTooLong(session: Session): void {
        this.stopDraftTimer();
        session.dirty = false;
        if (this.current.state !== "tooLong") {
            // The Markdown stays the user's. It is not stored while it is too long.
            this.publish({ state: "tooLong", rewriteColumn: false });
        }
    }

    private showNotStored(reaction: Reaction | null, code: string | null): void {
        this.publish({ hints: this.withHint({ kind: "notStored", reaction, code }) });
    }

    /** Something failed that should not have. The field falls back to plain text. */
    private showError(): void {
        const session = this.session;
        if (session !== null) {
            this.showPlainText(session, { kind: "error" });
        }
    }

    private withHint(hint: TextFieldHint): readonly TextFieldHint[] {
        return [...this.withoutHint(hint.kind), hint];
    }

    private withoutHint(kind: TextFieldHint["kind"]): readonly TextFieldHint[] {
        return this.current.hints.filter((hint) => hint.kind !== kind);
    }

    /** Takes something into the snapshot without telling the listener. */
    private note(change: Partial<TextFieldSnapshot>): void {
        if (!this.disposed) {
            this.current = { ...this.current, ...change };
        }
    }

    private publish(change: Partial<TextFieldSnapshot>): void {
        if (this.disposed) {
            return;
        }
        this.current = { ...this.current, ...change };
        if (this.listener === null) {
            return;
        }
        try {
            this.listener(this.current);
        } catch {
            // What the editor does with a snapshot is not this field's to fail on.
        }
    }

    // --- plumbing --------------------------------------------------------------

    /** The state as it is at this moment, whatever it was a line earlier. */
    private stateNow(): TextFieldState {
        return this.current.state;
    }

    /** True while a task belongs to the loading that is current. */
    private alive(epoch: number): boolean {
        return !this.disposed && this.epoch === epoch;
    }

    /**
     * True while the answer to a request still counts: the task is alive and
     * the page was not turned off while the request was under way.
     */
    private live(epoch: number): boolean {
        return this.alive(epoch) && this.page.off === null;
    }

    private fieldOf(session: Session, recordId: string): HostField {
        return { ...session.column, recordId };
    }

    /** Sends a request, unless nothing is sent for this page or this field any more. */
    private request(session: Session, kind: RequestKind, columns: TextRow): Promise<RequestOutcome> {
        if (this.disposed || this.page.off !== null || session.fieldOff) {
            return Promise.resolve(NOT_SENT);
        }
        return this.transport.send(kind, columns);
    }

    /**
     * Runs a task after everything this controller began before it, and in the
     * queue of the field, so that requests of one field never overlap. A task
     * that throws ends in plain text, not in a rejection.
     */
    private enqueue(task: () => Promise<void>): Promise<void> {
        const run = async (): Promise<void> => {
            const session = this.session;
            if (this.disposed || session === null) {
                return;
            }
            const key = `${session.column.recordTable}|${session.recordId ?? session.draftId ?? ""}|${session.column.sourceField}`;
            try {
                await this.page.queueOf(key).enqueue(task);
            } catch {
                this.showError();
            }
        };
        this.tasks = this.tasks.then(run, run);
        return this.tasks;
    }
}

