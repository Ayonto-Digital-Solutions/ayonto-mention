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
 * - A draft comes from a change the user made. The one exception is a change
 *   from outside that loading carried into the Markdown without giving any
 *   formatting up: it is stored when the field is loaded, once, so that the
 *   version does not stay stale until somebody types. Only Markdown that was
 *   read back is ever sent.
 *
 * No request that fails costs the Markdown of the session. What the user made
 * of it and is not the valid version yet is replaced in one case only: a
 * reading shows a newer version that is not this session's (`reread`,
 * `takeReading`), and that is said. Even then the text the user typed stays. The field gives its
 * formatting up where the contract says so: field off, page off, a text over
 * the limit.
 *
 * A column can be set up without formatting. Its text goes the same ways, with
 * the plain text in the place of the Markdown (`withoutFormatting.ts`). What is
 * stored for it is whom it mentions, and nothing where that is nobody.
 *
 * Whoever the user picked is registered once: when their time of grace is
 * over, when the form was saved, or when the field is left. Nobody is because
 * a field was loaded, read again or changed from outside (`people.ts`).
 */
import { isSameDirectory } from "../domain/mentionDirectory";
import type { FieldFeatures, MentionChange, MentionDirectory, MentionPerson } from "../domain/mentionTypes";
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
import type { FieldReaction, Reaction, RequestKind, RereadRow } from "../services/text/contract";
import { sharedPageMemory } from "../services/text/pageMemory";
import type { PageMemory, PageOffCause } from "../services/text/pageMemory";
import {
    hadNoAnswer,
    isPutOff,
    pageOffCauseOf,
    reactionAfterReread,
    reactionTo,
    rereadRowFor,
} from "../services/text/reactions";
import {
    draftBindColumns,
    draftCommitColumns,
    draftSaveColumns,
    fieldReadColumns,
    mentionRegisterColumns,
    readBoundDraft,
    readCommittedVersion,
    readField,
    readOutcome,
    readRegistration,
    readSavedDraft,
    readSettings,
    settingsReadColumns,
    storedSequenceOf,
} from "../services/text/requests";
import type {
    BoundDraft,
    FieldReading,
    HostColumn,
    HostField,
    ReadOutcome,
    SavedDraft,
} from "../services/text/requests";
import { RequestTransport } from "../services/text/transport";
import type { RequestOutcome } from "../services/text/transport";
import { createRequestId, systemScheduler } from "../services/text/webApi";
import type { Scheduler, TextRow, TextWebApi, TimerHandle } from "../services/text/webApi";
import type { UnclearSave } from "./newRecord";
import { PickedPeople, directoryOf, isIn, knownFrom, usablePeople } from "./people";
import type { Occasion, Pick } from "./people";
import type {
    TextFieldEdit,
    TextFieldHint,
    TextFieldInput,
    TextFieldSaved,
    TextFieldSnapshot,
    TextFieldState,
} from "./types";
import { readUnformatted, takeUnformatted } from "./withoutFormatting";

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

/** The same for a column without formatting: the text stands for itself. */
const PLAIN_CORE: TextCore = { applyOutsideChange: takeUnformatted, readMarkdown: readUnformatted };

export interface TextFieldControllerOptions {
    /** The Web API of the form: `context.webAPI`. */
    readonly api: TextWebApi;
    /** Called with the new snapshot whenever it changed. */
    readonly onChange?: (snapshot: TextFieldSnapshot) => void;
    /**
     * Id of the user who is working. Taken and normalized, and without effect
     * at this state of the contract: whether a version that is read again is
     * the session's own is told by its Markdown alone, whoever stored it.
     */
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
    /** Whom it names. */
    readonly directory: MentionDirectory;
    /** The base version it was saved with; a commit names the same one. */
    readonly baseVersion: number;
    /** Hash of the plain text the draft belongs to. */
    readonly plainHash: string;
    /** Whether that is the text of the stored column: nothing but the formatting changed. */
    readonly matchesStored: boolean;
    /** The preliminary id it is stored under; null when it is the record's, or was sent to be bound to it. */
    draftId: string | null;
    /** True once it was sent to be made the valid version, whatever became of that. */
    tried: boolean;
    committed: boolean;
    /** True once it was refused because the version is another one by now, until the field was read again. */
    metOtherVersion: boolean;
}

/** Markdown that was read back, the plain text it belongs to, and whom that mentions. */
interface DraftText {
    readonly markdown: string;
    readonly plainText: string;
    readonly plainHash: string;
    readonly directory: MentionDirectory;
}

/** What a request about a draft was sent for: the draft n, its Markdown, and the version B it is based on. */
interface DraftFacts {
    readonly sequence: number;
    readonly markdown: string;
    readonly baseVersion: number;
    /** Hash of the plain text that belongs to the Markdown. */
    readonly plainHash: string;
    /** The preliminary id the draft was stored under, for a bind; null otherwise. */
    readonly draftId: string | null;
}

/** The form saved the record, and what follows from that was not sent yet. All of it was taken in at that moment. */
interface SaveToFollow {
    readonly recordId: string;
    /** Hash of the text the form saved. When the form did not name it, that of the text the user had then. */
    readonly savedHash: string;
    /**
     * The change that was waiting to be stored when the form saved; null when
     * there was none. The user can type on before its turn comes. A version of
     * somebody else's that is found first replaces its formatting too.
     */
    change: DraftText | null;
}

/** How a request is sent: by the controller, or for a field that was left. */
type Send = (kind: RequestKind, columns: TextRow) => Promise<RequestOutcome>;

/** Markdown that comes from the session, or that it goes on from: a version as it was read, or a draft that was sent. */
interface Remembered {
    readonly markdown: string;
    /** The number of that version, or of the one the draft was based on. */
    readonly baseVersion: number;
    /** A draft that holds a change from outside the hint still calls not stored. */
    readonly isBroughtIn: boolean;
    /** True for a version, false for a draft. */
    readonly isVersion: boolean;
}

/**
 * What is still to happen before anything is sent for a record that had no id
 * a moment ago, and need not be the one that was new. Until then nothing with
 * content goes out and nobody is registered: it could take the place of what
 * another record has, and somebody could hear of that one.
 */
interface Awaited {
    /** The field is read, and there is nothing yet that another one would have. */
    reading: boolean;
    /** The user goes on with the text: then it is one of this record, whichever that is. */
    change: boolean;
}

function awaitsAnything({ awaits }: Session): boolean {
    return awaits.reading || awaits.change;
}

/** What the controller holds about the field between one loading and the next. */
interface Session {
    readonly column: HostColumn;
    /**
     * The session of the same record in the same form that this one takes over
     * from, until the field is read. A reading that is overtaken by the next
     * one, or by the field being left, has nothing of its own to pass on.
     */
    before: Session | null;
    /** Null while the record is not saved. */
    recordId: string | null;
    /** The id the drafts of a record that is not saved yet run under. */
    draftId: string | null;
    /** What is waited for while it is open whether the record is the one that was new (`savedOtherwise`). */
    awaits: Awaited;
    readOnly: boolean;
    /** True once `settings.read` said that the column uses the tool. */
    settingsKnown: boolean;
    /** What the column is set up for; null while that is not known. */
    features: FieldFeatures | null;
    /** The time of grace of somebody who was picked, in milliseconds. */
    graceMilliseconds: number;
    /**
     * The Markdown as the user last left it; null when the field has no
     * formatting. In a column that is set up without formatting it is the
     * plain text, in its canonical form (`withoutFormatting.ts`).
     */
    markdown: string | null;
    /** The value of the column as far as the controller knows it. */
    columnText: string;
    /** The value of the column when the field was asked for. */
    readonly askedFor: string;
    /**
     * True when `columnText` is newer than the Markdown: an editor that cannot
     * read its own Markdown any more, because it is too long, say, reports what
     * it holds as plain text.
     */
    textIsNewer: boolean;
    /** Version of the field state the next draft is based on; 0 when none is known. */
    baseVersion: number;
    /** The last sequence number that was used or reported. It only ever counts up. */
    sequence: number;
    /**
     * Everybody a name in the text can stand for: whom the versions that were
     * read name, and whom the picker reported. Whoever of them the text
     * mentions is the directory of the next draft.
     */
    known: MentionDirectory;
    /** Whom the version names that the next draft is based on. */
    baseDirectory: MentionDirectory;
    /**
     * True from the moment a draft goes out that names somebody until it is
     * known what became of the drafts sent since. Such a draft can become the
     * version without anybody here hearing of it, and then the version names
     * people the text does not mention any more.
     */
    draftNamedSomebody: boolean;
    /**
     * True once a text came in that names somebody who was picked in another
     * control of the field. That one stores them, and nothing says here when.
     */
    namedElsewhere: boolean;
    /** The text the form named last, and how many changes the page had counted by then. */
    heard: { readonly text: string; readonly at: number } | null;
    /** The text the form saved last; null when it did not, or did not say what. */
    savedText: string | null;
    /** Who was picked. One for every session of a loading of the form. */
    readonly picked: PickedPeople;
    /**
     * True when the column holds a text without formatting in another form
     * than the canonical one. It is written with the user's first change.
     */
    rewriteOnceChanged: boolean;
    /** True while a change of the user has not been sent. */
    dirty: boolean;
    /**
     * True while the Markdown of a field the user changed is in no draft as far
     * as is known. It is sent once more when the form saves and when the field
     * is left (`mayGoAgain`).
     */
    unstored: boolean;
    /**
     * The number of the last change of the user that is in the Markdown, as the
     * page counts them. What is read from the server holds all of them so far.
     */
    lastChange: number;
    /** The Markdown of the last draft when that was refused as outdated; null otherwise. It is sent again only once. */
    outdated: string | null;
    /** True while a task that will store the draft is waiting in the queue. */
    draftQueued: boolean;
    stored: StoredDraft | null;
    /** True while a request about a draft of the session is under way: `draft.save`, `draft.commit` or `draft.bind`. */
    sending: boolean;
    /**
     * The saves of the form that still have their turn, the oldest first. Until
     * the last of them had it no other draft goes out. A field that is left
     * meanwhile takes them along.
     */
    saves: readonly SaveToFollow[];
    /** "No draft": no further `draft.save` for this field, and the hint that says why; null while drafts are sent. */
    draftsOff: NotStoredHint | null;
    /** "Field off": nothing more is sent for this field. */
    fieldOff: boolean;
    fieldOffCode: string | null;
    /** "Later": the scheduler's time before which no draft is sent. */
    notBefore: number | null;
    /** True once an outside change was stored unasked in this loading of the form. It is tried once. */
    outsideStoreTried: boolean;
    /** True when the user changed the plain text before the field was read. */
    changedWhileLoading: boolean;
    /**
     * True once the user changed the field since it was read. Until then
     * nothing is said about formatting that is not stored: the only draft
     * there can be is one nobody asked for.
     */
    touched: boolean;
    /** What was not said for that reason. It is with the user's first change. */
    heldBack: NotStoredHint | null;
    /**
     * Everything that comes from this session, or that it goes on from, since
     * the version it is based on: the Markdown of that version, and every
     * draft that was sent. A newer version that is one of them is nobody
     * else's: a draft can become the version unheard of, and two windows can
     * store the same. It is held until a reading or a commit shows a newer
     * version, or the form is loaded anew.
     */
    remembered: readonly Remembered[];
    /**
     * The drafts of this session that were stored on top of the version it is
     * based on, the newest last. Each takes the place of the one before it. The
     * form can have saved the text of an earlier one while the user typed on.
     */
    drafts: readonly StoredDraft[];
}

type NotStoredHint = Extract<TextFieldHint, { readonly kind: "notStored" }>;

/** A reading of the field that carries a version. */
type VersionReading = Extract<FieldReading, { readonly state: "version" }>;

/** What has been tried already for the draft that is being stored, and who wanted it stored. */
interface Attempt {
    /** The one resend after `DRAFT_OUTDATED` was used. */
    readonly resent: boolean;
    /** It was stored once more on top of an earlier state of the session. That is done once, too. */
    readonly stackedUp: boolean;
    /** Nobody asked for this draft: it is what loading brought in line with the column. */
    readonly unasked: boolean;
}

const FIRST_ATTEMPT: Attempt = { resent: false, stackedUp: false, unasked: false };
/**
 * An attempt that is not followed by a draft with a higher number when the
 * plug-in finds a newer one of the user: the one resend counts as used.
 */
const NO_RESEND: Attempt = { ...FIRST_ATTEMPT, resent: true };
/**
 * What loading stores without being asked: one draft and one commit, and
 * nothing after them. A draft with a higher number could replace one the user
 * made in another window, so none is sent, neither after the draft nor after
 * the commit was refused as outdated; and no commit is sent once more after
 * the field was read again.
 */
const UNASKED: Attempt = { ...FIRST_ATTEMPT, resent: true, unasked: true };
const NOT_SENT: RequestOutcome = { kind: "cancelled" };
/** Why somebody is not registered where nobody can tell which record they were picked for. The plug-in is not asked. */
const RECORD_UNSURE = "RECORD_UNSURE";

/** Whether a reading says that something was stored for the field. Of a text that is too long it does not say. */
function isThere(reading: FieldReading): boolean {
    switch (reading.state) {
        case "oversize":
        case "withheld":
            return true;
        default:
            return reading.baseVersion > 0 || reading.draftSequence > 0;
    }
}

const INITIAL: TextFieldSnapshot = {
    state: "loading",
    features: null,
    markdown: null,
    plainText: "",
    rewriteColumn: false,
    directory: [],
    revision: 0,
    commitPending: false,
    hints: [],
    notTold: [],
};

/**
 * In these states the text is not followed any more: nobody can be mentioned,
 * and an image that is added would be words when the field is opened again.
 */
const NOT_FOLLOWED: readonly TextFieldState[] = ["plainText", "unavailable", "pluginInactive"];

const NEITHER: FieldFeatures = { formatting: false, mentions: false, images: false };

/** In these states nothing is committed any more, whatever was stored before. */
const COMMITS_NOTHING: readonly TextFieldState[] = [
    "plainText",
    "readOnly",
    "notEnabled",
    "unavailable",
    "pluginInactive",
];

/** Whether two hold the same: the Markdown, and who is meant by the names in it. */
function isSameDraft(one: DraftText | StoredDraft | null, other: DraftText | StoredDraft | null): boolean {
    if (one === null || other === null) {
        return false;
    }
    return one.markdown === other.markdown && isSameDirectory(one.directory, other.directory);
}

/** Whether the text of a session is formatted. Until the settings are known it counts as such. */
function isFormatted(session: Session): boolean {
    return session.features?.formatting !== false;
}

/** The states in which the text is edited and stored. */
function isEdited(state: TextFieldState): boolean {
    return state === "formatted" || state === "unformatted";
}

/** Whether a text is the one the form saved. Only that can become the version: the plug-in compares it with the column. */
function isSavedText(save: SaveToFollow, text: DraftText | StoredDraft | null): text is DraftText | StoredDraft {
    return text?.plainHash === save.savedHash;
}

/**
 * The text that has to be stored before a draft is committed for a save: the
 * change that was waiting then, where it is what the form saved. Otherwise the
 * draft that is stored already, where that is; then nothing is stored first,
 * because the newest state would replace it. When neither is, the newest state.
 */
function textBefore(save: SaveToFollow, stored: StoredDraft | null): "change" | "newest" | null {
    if (isSavedText(save, save.change)) {
        return isSameDraft(stored, save.change) ? null : "change";
    }
    return isSavedText(save, stored) ? null : "newest";
}

/**
 * Whether nothing has to follow a save any more, now that the form saved
 * again: the column holds another text, or the same one with a newer change.
 */
function isOver(save: SaveToFollow, later: SaveToFollow): boolean {
    return save.savedHash !== later.savedHash || !isSavedText(save, save.change) || isSavedText(later, later.change);
}

/** Logical names are compared in lower case. */
function sameColumn(one: HostColumn, other: HostColumn): boolean {
    return one.recordTable === other.recordTable && one.sourceField === other.sourceField;
}

function logicalName(value: string): string {
    return value.trim().toLowerCase();
}

/** The id `saved` names; null when there is none, whatever the editor passed in. */
function savedRecordId(info: { readonly recordId?: unknown } | null): string | null {
    const given = info?.recordId;
    const recordId = typeof given === "string" ? normalizeDataverseId(given) : "";
    return recordId === "" ? null : recordId;
}

/**
 * Whether a draft is still to be made the valid version although the form does
 * not have to save for it: only the formatting changed, and it was not tried.
 */
function isOwedCommit(stored: StoredDraft | null): boolean {
    return stored !== null && stored.matchesStored && !stored.tried && !stored.committed;
}

/**
 * What the answer to a request says about further ones for a field that was
 * left. It holds for that field alone: the page and the field that is shown
 * now find out for themselves.
 */
function lockAfter(session: Session, kind: RequestKind, outcome: RequestOutcome, now: number): void {
    const reaction = reactionTo(kind, outcome);
    switch (reaction) {
        case "pageOff":
        case "fieldOff":
            session.fieldOff = true;
            return;
        case "noDraft":
        case "plainText":
            // Only drafts end with that. Whoever was picked is registered all the same.
            session.draftsOff = { kind: "notStored", reaction, code: outcome.kind === "rejected" ? outcome.code : null };
            return;
        case "later":
            session.notBefore = now + LIMITS.retryLaterSeconds * 1000;
            return;
        default:
            return;
    }
}

/** Whether a hint says something about formatting. A text without any has nothing to say about it. */
function isAboutFormatting(hint: TextFieldHint): boolean {
    return hint.kind === "notStored" || hint.kind === "outsideChange" || hint.kind === "otherVersion";
}

/** Whether a hint says something about what the session holds and no version does yet. */
function isAboutUnstored(hint: TextFieldHint): boolean {
    return hint.kind === "notStored" || (hint.kind === "outsideChange" && !hint.stored);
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
        stored: false,
    };
}

export class TextFieldController {
    private readonly api: TextWebApi;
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
    /** Runs until the next time of grace is over. A field that is read again does not stop it. */
    private graceTimer: { readonly handle: TimerHandle } | null = null;
    /** Everything that was begun, for those who wait until nothing is under way. */
    private tasks: Promise<void> = Promise.resolve();
    /**
     * The tasks of this loading of the form, one after the other, and how many
     * of them that store or commit are waiting or under way. A new loading
     * begins with none and waits for none of the old one's.
     */
    private work = { last: Promise.resolve(), saving: 0 };
    /**
     * The field `opened` was last called for while such tasks were under way,
     * whether the user changed the field since, and the wait for the tasks.
     */
    private reopen: { input: TextFieldInput; changedSince: boolean } | null = null;
    private reopening: Promise<void> | null = null;
    /** For how many fields that were left something waits for its turn. */
    private leftFields = 0;

    constructor(options: TextFieldControllerOptions) {
        this.api = options.api;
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
     * the controller knew about the field is dropped. What the user changed and
     * what the form saved is still sent for the field that is left, and has no
     * effect here any more (`leaveField`). The promise is never rejected. It is
     * fulfilled when the reading is through — which includes storing a change
     * from outside, where that is done unasked. The snapshot leaves `loading`
     * before that: what is shown does not wait for what is stored.
     */
    load(input: TextFieldInput): Promise<void> {
        this.leaveField();
        // A form that was loaded anew waits for nothing that was begun before.
        this.reopening = null;
        this.work = { last: Promise.resolve(), saving: 0 };
        return this.begin(input, true);
    }

    /**
     * Reads the field again within the same loading of the form — after the
     * form refreshed its data, say. The plug-in catches up a commit that is
     * still outstanding while it answers. "Field off" and "no draft" stay as
     * they are, and the settings are not asked for a second time.
     *
     * What the user did before is finished first: a change that is waiting is
     * stored, and what `saved` began is carried out. So `saved` and `opened`
     * can follow each other without a wait in between. When it is called
     * again meanwhile, the last call is the one that reads. What the user
     * changes while it waits is newer than the text it was called with.
     */
    opened(input: TextFieldInput): Promise<void> {
        this.hear(input);
        this.storeWaitingChange();
        if (this.reopening === null && this.work.saving === 0) {
            return this.begin(input, false);
        }
        this.reopen = { input, changedSince: false };
        this.reopening ??= this.reopenOnceStored(this.work);
        return this.reopening;
    }

    /**
     * Takes in what the form says the text is, before the field is read again
     * for it: that can have to wait. Where the user wrote it in a second
     * control, it can name somebody who was picked there.
     */
    private hear(input: TextFieldInput): void {
        const { session } = this;
        const given: unknown = (input as { readonly columnText?: unknown } | null)?.columnText;
        if (this.disposed || session === null || typeof given !== "string") {
            return;
        }
        const text = canonicalPlainText(given);
        session.heard = { text, at: this.page.changes };
        const there = this.pickedElsewhere(session, text);
        if (there.length > 0 && text !== canonicalPlainText(this.textOf(session))) {
            // The text was written after that pick: a name in it means whoever was picked there.
            session.known = knownFrom(there, session.known);
            session.namedElsewhere = true;
        }
    }

    /**
     * Has a change stored now that would otherwise wait for its moment. A
     * change whose moment is over is left alone: it is stored already, or it
     * waits for a later time, and asking again would change nothing.
     */
    private storeWaitingChange(): void {
        if (!this.disposed && this.session !== null && this.draftTimer !== null) {
            this.stopDraftTimer();
            this.flushDraft();
        }
    }

    /**
     * Reads the field again once everything that stores or commits is through.
     *
     * @param work The tasks of this loading of the form. Once they are others, the form was loaded anew.
     */
    private async reopenOnceStored(work: { readonly last: Promise<void>; readonly saving: number }): Promise<void> {
        // There is at least one round: this is only begun while something is under way.
        do {
            await work.last;
            if (this.work !== work) {
                return;
            }
            // What the user changed meanwhile is stored as well, in one more round.
            // Every further round takes a new change or a new save: it ends.
            this.storeWaitingChange();
        } while (work.saving > 0);
        const next = this.reopen;
        this.reopen = null;
        this.reopening = null;
        if (next !== null) {
            await this.begin(next.input, false, next.changedSince);
        }
    }

    /** The user changed the text. The draft is stored a moment after the last change. */
    change(edit: TextFieldEdit): void {
        const session = this.session;
        if (this.disposed) {
            return;
        }
        if (session === null) {
            // No field is held, after a start that failed. The text is the user's all the same.
            if ("plainText" in edit && typeof edit.plainText === "string") {
                this.note({ plainText: edit.plainText });
            }
            return;
        }
        try {
            if (!isFormatted(session)) {
                this.changeUnformatted(session, "markdown" in edit ? edit.markdown : edit.plainText);
            } else if ("markdown" in edit) {
                this.changeMarkdown(session, edit.markdown);
            } else {
                this.changePlainText(session, edit.plainText);
            }
        } catch {
            this.showError();
        }
        session.lastChange = this.page.countChange();
        session.awaits.change = false;
        if (this.reopen !== null) {
            this.reopen.changedSince = true;
        }
        const heldBack = session.heldBack;
        if (session.touched && heldBack !== null) {
            session.heldBack = null;
            this.publish({ hints: this.withHint(heldBack) });
        }
    }

    /**
     * Whom the text mentions changed, or the user picked somebody. It comes in
     * the same turn as the change of the text, before it or after it, and
     * nothing is sent before that turn is over. Whoever was picked is
     * registered once their time of grace is over, or before that when the
     * form is saved or the field is left.
     */
    mentioned(change: MentionChange): void {
        const session = this.session;
        if (this.disposed || session === null || session.readOnly || this.current.state === "readOnly") {
            return;
        }
        try {
            const directory = usablePeople(change.directory);
            const [picked] = change.picked === null ? [] : usablePeople([change.picked]);
            const reported = picked === undefined ? directory : knownFrom(directory, [picked]);
            session.known = knownFrom(reported, session.known);
            this.sharePicked(session, directory, picked);
            if (session.before !== null) {
                // What the user made of the text is held by that one until the reading is through.
                session.before.known = session.known;
            }
            if (picked !== undefined && session.features?.mentions === true) {
                session.picked.add(picked, this.scheduler.now() + session.graceMilliseconds);
                this.startGraceTimer();
            }
            this.noteDirectory(session, directory);
        } catch {
            this.showError();
        }
    }

    /**
     * The user left the field. A change that is waiting is stored at once, and
     * one that could not be stored before is sent once more. Whoever was
     * picked is registered.
     */
    leave(): void {
        this.stopDraftTimer();
        this.flushDraft(true);
        void this.registerPicked("now");
    }

    /**
     * The form saved the record. The stored draft is made the valid version.
     * For a record that was new the draft is bound to the record instead, which
     * makes it the valid version in the same step. After that whoever was
     * picked is registered, whatever became of the draft: for a record that was
     * new this is the first time that is possible, and only those have their
     * turn who stand in the text it was saved with, where that is known. The
     * promise is fulfilled when that is through; it is never rejected, and the
     * editor need not wait for it: `opened` may follow at once.
     */
    saved(info: TextFieldSaved): Promise<void> {
        const session = this.session;
        const recordId = savedRecordId(info);
        if (this.disposed || session === null || recordId === null) {
            return Promise.resolve();
        }
        // A record that was new is the one it was saved as first, also before its draft was bound.
        if ((session.recordId ?? session.saves[0]?.recordId ?? recordId) !== recordId) {
            // Nothing this field has to do with. A change that is waiting goes on waiting for its moment.
            return Promise.resolve();
        }
        this.nameReopened(recordId);
        // The column holds what the user has here, so that belongs to the record, and whoever was picked for it does.
        session.awaits = { reading: false, change: false };
        session.picked.release();
        const epoch = this.epoch;
        const isFirst = session.recordId === null && session.saves.length === 0;
        this.stopDraftTimer();
        // The column and the change that is waiting are taken in now: what the user types from here on is newer.
        const savedHash = this.takeSavedColumn(session, info.columnText) ?? this.hashOfText(session);
        const save: SaveToFollow = { recordId, savedHash, change: this.changeSaved(session, savedHash) };
        session.savedText = info.columnText === null ? null : canonicalPlainText(info.columnText);
        if (isFirst) {
            // The next new record of the form is another one.
            this.page.forgetPicked(this.pickedKeyOf(session));
        }
        session.saves = [...session.saves.filter((earlier) => !isOver(earlier, save)), save];
        const followed = this.enqueue(async () => {
            if (this.alive(epoch)) {
                await this.afterSave(epoch, session, save);
            }
        }, true);
        return this.registerPicked(isFirst ? "firstSave" : "now", info.columnText) ?? followed;
    }

    /**
     * There is an id where there was none, and the column holds another text
     * than the user had. Something changed it while it was saved, or this is
     * another record. No draft belongs to that text: the one that is stored
     * stays under its preliminary id, where it runs out. What the user made of
     * the field stays, as a change that is in no draft. `opened` follows, and
     * may at once: it brings the Markdown in line with what the form holds.
     *
     * Nothing is sent before the field is read. Where a version or a draft
     * turns out to be there already it is another record, and is loaded as any
     * other. A notification cannot be taken back, nor what the person got to
     * read with it: whoever was picked before waits until `saved` says that the
     * column holds the text, or until the field is left for good after that.
     *
     * @param became What is known. While it is `unproven`, nothing is sent before the user goes on with the text, and
     * this can be called once more when the form shows something else. With a `similar` text nobody who was picked is
     * registered: the user is told so, and can pick them again.
     */
    savedOtherwise(recordId: string, became: UnclearSave): Promise<void> {
        const { session, epoch } = this;
        const id = savedRecordId({ recordId });
        if (this.disposed || session === null || id === null || session.saves.length > 0) {
            // As in `saved`: nothing this field has to do with.
            return Promise.resolve();
        }
        if (session.recordId !== null && (session.recordId !== id || !session.awaits.change)) {
            return Promise.resolve();
        }
        this.nameReopened(id);
        this.page.forgetPicked(this.pickedKeyOf(session));
        session.awaits = { reading: true, change: became === "unproven" };
        if (became === "similar") {
            session.picked.refuseAll(RECORD_UNSURE, this.peopleOf(session));
        } else {
            session.picked.hold();
        }
        return this.enqueue(async () => {
            if (this.alive(epoch) && session.recordId === null) {
                this.leaveUnbound(session, id);
            }
            return Promise.resolve();
        }, true);
    }

    /** `opened` can have been called before the record had an id, and still wait. It is this record. */
    private nameReopened(recordId: string): void {
        if (this.reopen !== null && normalizeDataverseId(this.reopen.input.recordId ?? "") === "") {
            this.reopen.input = { ...this.reopen.input, recordId };
        }
    }

    /**
     * Whether a text is one the user has typed on from: a draft of it was
     * stored since the version the field is based on, and is not that version.
     * Where the column is found to hold it the form saved it, and `saved` is to
     * be called with it although the field shows a newer one.
     */
    wasStored(columnText: string): boolean {
        const { session } = this;
        return !this.disposed && session !== null && this.draftOf(session, plainTextHash(columnText)) !== null;
    }

    /**
     * Ends the controller: timers are stopped, answers that still arrive are
     * discarded, and the listener is not called again. What the user changed
     * and what the form saved is still sent (`leaveField`).
     */
    dispose(): void {
        if (this.disposed) {
            return;
        }
        this.leaveField();
        this.disposed = true;
        this.epoch += 1;
        this.stopDraftTimer();
        this.cleanup.dispose();
        this.endTransport();
    }

    /**
     * Ends the requests of a controller that was disposed of. While something
     * waits to be sent for a field that was left, the one request before it is
     * let through: its answer says which version and which number to name.
     */
    private endTransport(): void {
        if (this.disposed && this.leftFields === 0) {
            this.stopListening();
            this.transport.dispose();
        }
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

    /**
     * Starts a reading. Whatever fails on the way ends in plain text, not in an error for the editor.
     *
     * @param changedSince The user changed the field after the text of `input` was named.
     */
    private begin(input: TextFieldInput, formLoad: boolean, changedSince = false): Promise<void> {
        try {
            return this.start(input, formLoad, changedSince);
        } catch {
            const given: unknown = (input as { readonly columnText?: unknown } | null)?.columnText;
            this.epoch += 1;
            this.session = null;
            this.publish({
                state: "plainText",
                features: null,
                markdown: null,
                plainText: typeof given === "string" ? given : "",
                rewriteColumn: false,
                directory: [],
                hints: [{ kind: "error" }],
                notTold: [],
            });
            return Promise.resolve();
        }
    }

    private start(input: TextFieldInput, formLoad: boolean, changedSince: boolean): Promise<void> {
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
        const same = kept?.recordId === (isNew ? null : recordId) ? kept : null;
        // A reading that is not through yet passes on what it was to take over itself.
        const before = same?.before ?? same;
        // A record that is still not saved goes on under its preliminary id: the number counts on,
        // the draft that is stored stays the one to bind, and the formatting is the session's.
        const unsaved = isNew ? before : null;
        const held = this.heldOf(before, isNew);
        // What the user made of the text since is newer than what the form held when it asked for the reading.
        const columnText = same !== null && changedSince ? this.textOf(same) : (input.columnText ?? "");
        // What the user typed before that reading was through, or without formatting, where it is what the form
        // holds now, and what they typed since into a field that has no formatting: a change of theirs, not one
        // from outside.
        const typed =
            same !== null &&
            ((changedSince && same.markdown === null) ||
                ((same.changedWhileLoading || same.textIsNewer) &&
                    canonicalPlainText(same.columnText) === canonicalPlainText(columnText)));
        const session: Session = {
            column,
            before,
            recordId: isNew ? null : recordId,
            draftId: isNew ? (unsaved?.draftId ?? this.newId()) : null,
            awaits: { reading: false, change: false, ...same?.awaits },
            readOnly: input.readOnly === true,
            settingsKnown: kept?.settingsKnown ?? false,
            features: kept?.settingsKnown === true ? kept.features : null,
            graceMilliseconds: kept?.graceMilliseconds ?? 0,
            markdown: null,
            columnText,
            askedFor: input.columnText ?? "",
            textIsNewer: false,
            baseVersion: 0,
            sequence: unsaved?.sequence ?? 0,
            known: same?.known ?? [],
            baseDirectory: [],
            draftNamedSomebody: same?.draftNamedSomebody ?? false,
            namedElsewhere: same?.namedElsewhere ?? false,
            heard: same?.heard ?? null,
            savedText: same?.savedText ?? null,
            // Whoever was picked for this record is still to be registered. "Mentions are off" is said of the column.
            picked: same?.picked ?? new PickedPeople(kept?.picked.off),
            rewriteOnceChanged: false,
            dirty: held?.dirty ?? false,
            unstored: held?.unstored ?? false,
            // Counted where the user made it: that can be the reading that is overtaken here.
            lastChange: same !== null && (typed || held !== null) ? same.lastChange : this.page.changes,
            outdated: held?.outdated ?? null,
            draftQueued: false,
            // Known before the field is read: the form can save meanwhile, and the field can be left.
            stored: (held ?? unsaved)?.stored ?? null,
            sending: false,
            saves: [],
            draftsOff: kept?.draftsOff ?? null,
            fieldOff: kept?.fieldOff ?? false,
            fieldOffCode: kept?.fieldOffCode ?? null,
            notBefore: kept?.notBefore ?? null,
            outsideStoreTried: kept?.outsideStoreTried ?? false,
            changedWhileLoading: typed,
            // The draft that is still to be bound is the user's, and so is what is not the version yet.
            touched: typed || (held?.touched ?? false),
            // Still the same record in the same form: a draft of before can be the version that is read.
            remembered: before?.remembered ?? [],
            drafts: before?.drafts ?? [],
            // Nothing is unstored yet. That no draft will be sent is said once there is a change to store.
            heldBack: kept?.draftsOff ?? null,
        };
        this.session = session;
        if (same === null) {
            session.known = this.pickedElsewhere(session, canonicalPlainText(columnText));
            session.namedElsewhere = session.known.length > 0;
        }
        this.publish({
            state: "loading",
            features: kept === null ? null : this.current.features,
            markdown: null,
            plainText: session.columnText,
            rewriteColumn: false,
            directory: this.mentionedIn(session, session.columnText),
            // What was not stored is still not stored.
            hints: held === null ? [] : this.current.hints.filter(isAboutUnstored),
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
                await this.runLoad(epoch, session, before);
            }
        });
    }

    /**
     * The session a reading takes over from, where its Markdown goes on: the
     * record is not saved, or the user made something of it that is not the
     * valid version yet and is nowhere to be read. Null otherwise. The user can
     * change it until the reading is through (`changeWhileLoading`).
     */
    private heldOf(before: Session | null, isNew: boolean): Session | null {
        if (before === null || before.markdown === null) {
            return null;
        }
        return isNew || (before.touched && (before.unstored || this.hasOpenDraft(before))) ? before : null;
    }

    /**
     * @param before The session of the same record in the same form that this reading takes over from; null
     *               when the field is loaded.
     */
    private async runLoad(epoch: number, session: Session, before: Session | null): Promise<void> {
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
            const { enabled, formatting, mentions, images, graceSeconds } = settings.value;
            if (!enabled || (!formatting && !mentions)) {
                // Set up for neither, it is a simple text field, and nothing is read or stored for it.
                session.features = NEITHER;
                this.publish({ state: "notEnabled" });
                return;
            }
            session.settingsKnown = true;
            session.features = { formatting, mentions, images };
            session.graceMilliseconds = graceSeconds * 1000;
        }

        // A record that is not saved has no version yet: its text is the first Markdown.
        if (session.recordId === null) {
            session.before = null;
            this.goOnWith(session, this.heldOf(before, true)?.markdown ?? "");
            return;
        }

        const read = readOutcome(
            await this.request(session, "field.read", fieldReadColumns(this.fieldOf(session, session.recordId))),
            readField
        );
        if (!this.live(epoch) || read.outcome.kind === "cancelled") {
            return;
        }
        session.before = null;
        if (read.value === null) {
            if (before !== null && before.markdown !== null) {
                this.keepAsBefore(session, before, before.markdown, read.outcome);
                return;
            }
            this.react(session, "field.read", read.outcome);
            this.leaveLoading();
            return;
        }
        const wasOpen = awaitsAnything(session);
        if (wasOpen && isThere(read.value)) {
            // The record had something stored before this session did that: it is another one. Nothing of the one that
            // was new follows, and what is there is left alone.
            const { recordTable, sourceField } = session.column;
            const { recordId, columnText, readOnly } = session;
            void this.begin({ recordTable, sourceField, recordId, columnText, readOnly }, true);
            return;
        }
        session.awaits.reading = false;
        if (this.takeReading(session, read.value, this.heldOf(before, false))) {
            // In this task still, so that a second control of the field reads only after it is through.
            session.outsideStoreTried = true;
            await this.saveDraft(epoch, session, UNASKED, true);
            if (this.alive(epoch) && session.stored?.committed === false) {
                // That was the one attempt: the form saving does not have this draft committed after all.
                session.stored = null;
                this.refreshCommitPending();
            }
        } else if (wasOpen && session.dirty) {
            // The user typed on while nothing was to be sent. Its moment is over, so it gets another one.
            this.startDraftTimer();
        }
    }

    /**
     * The field was to be read again, and could not be. Only when a field is
     * loaded does that end in plain text: the Markdown of the session stays,
     * in line with the column as the form holds it now, and what follows is
     * what follows any reading that failed.
     */
    private keepAsBefore(session: Session, before: Session, markdown: string, outcome: RequestOutcome): void {
        session.readOnly ||= before.readOnly;
        session.baseVersion = before.baseVersion;
        session.sequence = before.sequence;
        session.baseDirectory = before.baseDirectory;
        session.stored = before.stored;
        this.goOnWith(session, markdown);
        this.afterRereadProblem(session, outcome);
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

    /**
     * Shows what a reading of the field says.
     *
     * @param held The session before it, where that holds a change that is not the valid version yet.
     * @returns True when it found a change from outside that is to be stored at once.
     */
    private takeReading(session: Session, reading: FieldReading, held: Session | null): boolean {
        // Whether the draft of the session before is still the one to commit is decided anew (`goOnOver`).
        session.stored = null;
        this.takePeople(session, reading);
        if (!isFormatted(session) && reading.state !== "oversize" && reading.state !== "withheld") {
            this.takeUnformattedReading(session, reading, held);
            return false;
        }
        switch (reading.state) {
            case "oversize":
                if (
                    held !== null &&
                    held.markdown !== null &&
                    this.plainTextOfSession(held) === canonicalPlainText(session.columnText)
                ) {
                    // Only the server still has the long text. The user has shortened it, and what they made of it goes
                    // on, as it does when they shorten it after the answer. No base version is known in either case.
                    session.sequence = Math.max(session.sequence, held.sequence);
                    this.goOnOver(session, held, held.markdown, 0);
                    return false;
                }
                // Nothing else is known: the first draft after this names no base version.
                session.dirty = false;
                session.unstored = false;
                this.publish({ state: "tooLong", hints: [] });
                if (session.changedWhileLoading) {
                    // The user may have shortened the text already.
                    session.changedWhileLoading = false;
                    this.changePlainText(session, session.columnText);
                }
                return false;
            case "withheld":
                // There is a version, but it is not handed to somebody who may not write.
                session.readOnly = true;
                this.publish({ state: "readOnly", hints: this.withoutHint("outsideChange") });
                return false;
            case "plain":
            case "none":
                session.baseVersion = reading.baseVersion;
                session.sequence = Math.max(held?.sequence ?? 0, reading.draftSequence);
                this.forgetBelow(session, reading.baseVersion);
                if (held !== null && held.markdown !== null) {
                    this.goOnOver(session, held, held.markdown, reading.draftSequence);
                    return false;
                }
                this.takeTypedOver(session, this.reconcile(session, ""));
                return false;
            case "version": {
                const kept = held === null ? null : this.markdownOver(held, reading);
                session.baseVersion = reading.baseVersion;
                session.sequence = Math.max(held?.sequence ?? 0, reading.draftSequence);
                if (held?.remembered.some((entry) => entry.markdown === reading.markdown && entry.isBroughtIn) === true) {
                    // What was brought in line with the column is in the version by now.
                    this.note({ hints: this.withoutHint("outsideChange") });
                }
                this.goOnFrom(session, reading.baseVersion, reading.markdown);
                if (held !== null && kept !== null) {
                    this.goOnOver(session, held, kept, reading.draftSequence);
                    return false;
                }
                if (held !== null && this.dropHeld(session, held, reading)) {
                    return false;
                }
                if (
                    !reading.stale &&
                    reading.rulesVersion !== PLAIN_TEXT_RULES_VERSION &&
                    !session.changedWhileLoading
                ) {
                    this.readWithOtherRules(session, reading.markdown);
                    return false;
                }
                // The column as the form holds it, before it is taken in its canonical form.
                const column = session.columnText;
                // What the user typed meanwhile is no change from outside. Only a stale version tells of one, unless
                // it had the text the form held before, and the form saved the user's while the field was read.
                const isOwn =
                    !reading.stale ||
                    (this.textInMarkdown(session, reading.markdown) === canonicalPlainText(session.askedFor) &&
                        session.saves.some((save) => save.savedHash === reading.storedHash));
                const result = this.reconcile(session, reading.markdown, session.changedWhileLoading && isOwn);
                this.takeTypedOver(session, result);
                return result !== null && this.isOutsideChangeToStore(session, reading, result, column);
            }
        }
    }

    /** Whom a version names that was read is known from here on. Somebody of the session goes first. */
    private takePeople(session: Session, reading: FieldReading): void {
        if (reading.state === "version" || reading.state === "plain" || reading.state === "none") {
            session.baseDirectory = reading.directory;
            session.draftNamedSomebody &&= reading.draftSequence > 0;
            session.known = knownFrom(session.known, reading.directory);
        }
    }

    /**
     * What a reading says about a field without formatting: whom its version
     * names, and which one that is. The text is the column's, also where the
     * version has formatting. That stays where it is until a draft of the user
     * takes its place.
     */
    private takeUnformattedReading(
        session: Session,
        reading: Extract<FieldReading, { readonly state: "version" | "plain" | "none" }>,
        held: Session | null
    ): void {
        session.baseVersion = reading.baseVersion;
        session.sequence = Math.max(held?.sequence ?? 0, reading.draftSequence);
        this.forgetBelow(session, reading.baseVersion);
        const markdown = held?.markdown ?? null;
        if (held === null || markdown === null) {
            this.reconcile(session, "");
            // What they typed meanwhile is a change, whatever the text says: nobody knows the one of the version.
            this.takeChangeWhileLoading(session);
            return;
        }
        // The draft became the version with this reading: the column holds the text, and a newer version names
        // whoever stands in it. Nothing is left to store.
        const isStored =
            reading.baseVersion > held.baseVersion &&
            reading.storedHash === plainTextHash(markdown) &&
            isSameDirectory(reading.directory, this.mentionedIn(session, markdown));
        if (!isStored) {
            this.goOnOver(session, held, markdown, reading.draftSequence);
            return;
        }
        session.dirty = false;
        session.unstored = false;
        for (const save of session.saves) {
            save.change = save.change?.markdown === markdown ? null : save.change;
        }
        this.goOnWith(session, markdown);
    }

    /**
     * The Markdown of a session that holds a change that is not the valid
     * version yet, where it goes on over the version that was read; null where
     * the version takes its place. It goes on over the version it was made
     * from, and over one that comes from this very session: the plug-in
     * catches up a commit while it reads, so an older state of the session can
     * be the version.
     */
    private markdownOver(held: Session, reading: VersionReading): string | null {
        if (held.markdown === null || this.isVersionOf(held, reading)) {
            return null;
        }
        const isOwn = held.remembered.some((entry) => entry.markdown === reading.markdown);
        return reading.baseVersion <= held.baseVersion || isOwn ? held.markdown : null;
    }

    /** Whether a version holds what a session holds: the Markdown, and who is meant by the names in it. */
    private isVersionOf(held: Session, reading: VersionReading): boolean {
        if (!this.isCurrent(held, reading.markdown)) {
            return false;
        }
        const text = this.textInMarkdown(held, reading.markdown);
        return (
            text === null || isSameDirectory(this.mentionedIn(held, text), directoryOf(text, reading.directory))
        );
    }

    /**
     * The Markdown of the session goes on over what was read. Its stored draft
     * still waits for the form to save. A draft that names another version than
     * the one that was read, or that is not there any more, could not be
     * committed: it is stored once more on top of that version, like any change
     * of the user.
     *
     * @param draftSequence The number of the user's draft the reading names; 0 when there is none.
     */
    private goOnOver(session: Session, held: Session, markdown: string, draftSequence: number): void {
        const open = this.hasOpenDraft(held);
        const there =
            session.baseVersion === held.baseVersion && held.stored !== null && draftSequence >= held.stored.sequence;
        if (open && there) {
            session.stored = held.stored;
        } else if (open) {
            this.loseDraft(session);
        }
        if (this.goOnWith(session, markdown) || !open || there || held.unstored) {
            return;
        }
        session.dirty = true;
        this.startDraftTimer();
    }

    /**
     * Shows the Markdown the session goes on with, in line with the column as
     * the form holds it now.
     *
     * Where something else wrote the column, that Markdown is in no draft. It
     * is not sent by itself; it goes out with what the user does next: when
     * the form saves, or the field is left. A field the user has not changed
     * has nothing of theirs to store.
     *
     * @returns True when the user typed meanwhile: then a draft follows by itself.
     */
    private goOnWith(session: Session, markdown: string): boolean {
        if (this.keepUnread(session, markdown)) {
            return this.takeChangeWhileLoading(session);
        }
        const result = this.reconcile(session, markdown, session.changedWhileLoading, false, true);
        if (session.touched && result !== null && result.outcome !== "unchanged") {
            session.unstored = true;
            this.refreshCommitPending();
        }
        return this.takeChangeWhileLoading(session);
    }

    /**
     * Shows Markdown of the user that cannot be read back, because it is too
     * long, say, where the column holds it as it is written. Nothing else wrote
     * the column, so nothing takes the place of that Markdown: it goes on
     * waiting until it can be stored.
     *
     * @returns False when it can be read back, or the column holds another text.
     */
    private keepUnread(session: Session, markdown: string): boolean {
        let failure: MarkdownReading["failure"];
        try {
            failure = this.coreOf(session).readMarkdown(canonicalMarkdown(markdown)).failure;
        } catch {
            return false;
        }
        const column = session.columnText;
        if (failure === null || this.textInMarkdown(session, markdown) !== canonicalPlainText(column)) {
            return false;
        }
        const isTooLong = failure === "too-long";
        session.markdown = markdown;
        this.publish({
            state: session.readOnly ? "readOnly" : isTooLong ? "tooLong" : "formatted",
            markdown,
            plainText: column,
            rewriteColumn: !session.readOnly && !isTooLong && columnNeedsRewrite(column),
            directory: this.mentionedIn(session, column),
            revision: this.current.revision + 1,
        });
        return true;
    }

    /**
     * The version that was read takes the place of a change that was not the
     * version yet: it is that very Markdown, and nothing is left to store, or
     * it is somebody else's, and the user is told. Where the form still holds
     * the text of the change, that text stays the user's, as it does when such
     * a version is found after a commit (`showOtherVersion`).
     *
     * @returns True when the version is shown with the text of the change.
     */
    private dropHeld(session: Session, held: Session, reading: VersionReading): boolean {
        session.dirty = false;
        session.unstored = false;
        const hints = this.withoutHint("notStored");
        if (this.isVersionOf(held, reading)) {
            for (const save of session.saves) {
                // What is the version already is not stored again. Another change the form saved still is.
                save.change = save.change?.markdown === reading.markdown ? null : save.change;
            }
            this.note({ hints });
            return false;
        }
        this.carrySavesOver(session, reading.markdown);
        this.note({ hints: [...hints, { kind: "otherVersion" }] });
        if (
            session.changedWhileLoading ||
            this.plainTextOfSession(held) !== canonicalPlainText(session.columnText)
        ) {
            return false;
        }
        this.takeTextOver(session, reading.markdown, false);
        return true;
    }

    /**
     * Brings Markdown in line with the text of the user. What becomes of it is
     * a change of theirs like any other.
     */
    private takeTextOver(session: Session, markdown: string, rewrite: boolean): void {
        const result = this.reconcile(session, markdown, true, rewrite);
        if (result !== null && result.outcome !== "unchanged" && isEdited(this.stateNow())) {
            session.dirty = true;
            session.unstored = true;
            this.startDraftTimer();
        }
    }

    /**
     * A change the user made while the field was loading is a change like any
     * other: its draft is stored a moment later. True when there was one.
     */
    private takeChangeWhileLoading(session: Session): boolean {
        if (!session.changedWhileLoading) {
            return false;
        }
        session.changedWhileLoading = false;
        if (isEdited(this.stateNow())) {
            session.dirty = true;
            session.unstored = true;
            this.startDraftTimer();
        }
        return true;
    }

    /**
     * What the user typed while the field was loading was brought in line with
     * what was read. Where that is their very text already there is nothing to
     * store: a version of somebody else would only become one of theirs.
     */
    private takeTypedOver(session: Session, result: OutsideChangeResult | null): void {
        if (result?.outcome === "unchanged") {
            session.changedWhileLoading = false;
            return;
        }
        this.takeChangeWhileLoading(session);
    }

    /**
     * Whether the Markdown that loading brought in line with the column is
     * stored at once, without a change of the user. It is where that can only
     * keep formatting and never replace it:
     *
     * - the version is stale, and nothing was stored unasked in this loading
     *   of the form yet;
     * - the user has not changed the field: what they made of it is theirs to
     *   store;
     * - every change was carried into the Markdown, or some of it: a Markdown
     *   that took the plain text whole is stored with the user's next change;
     * - the user has no draft of their own for the field, from another window
     *   say, that this one would replace;
     * - the column needs no rewriting, and the plug-in sees the text the form
     *   holds, which is the plain text of that Markdown: one hash, three times.
     *
     * That the field may be written and uses the tool is asked where it is
     * asked for every draft (`mayStore`).
     */
    private isOutsideChangeToStore(
        session: Session,
        reading: VersionReading,
        result: OutsideChangeResult,
        column: string
    ): boolean {
        if (!reading.stale || session.outsideStoreTried || session.touched) {
            return false;
        }
        if (result.outcome !== "carried" && result.outcome !== "partly") {
            return false;
        }
        if (reading.draftSequence !== 0) {
            return false;
        }
        if (columnNeedsRewrite(column)) {
            return false;
        }
        const hash = plainTextHash(column);
        const own = result.projection?.text;
        return reading.storedHash === hash && own !== undefined && plainTextHash(own) === hash;
    }

    /**
     * Brings the Markdown in line with the plain text the column holds and shows
     * the result. Nothing is sent in here.
     *
     * @param silent  No hint: what differs is the user's own change.
     * @param rewrite The column is known to need rewriting, whatever the text says that is brought in line.
     * @param goesOn  It is the Markdown the session had before the field was read again: what was said about it holds.
     * @returns What the core made of it; null when the field has no formatting after it.
     */
    private reconcile(
        session: Session,
        markdown: string,
        silent = false,
        rewrite = false,
        goesOn = false
    ): OutsideChangeResult | null {
        let result: OutsideChangeResult;
        try {
            result = this.coreOf(session).applyOutsideChange(markdown, session.columnText);
            rewrite ||= columnNeedsRewrite(session.columnText);
        } catch {
            this.showError();
            return null;
        }
        const hint = silent ? null : outsideChangeHint(markdown, result);
        const hints = hint !== null ? this.withHint(hint) : goesOn ? this.current.hints : this.withoutHint("outsideChange");

        // Without a projection the Markdown was not read back. It is not the field's formatting.
        if (result.projection === null) {
            session.markdown = null;
            const plainText = session.columnText;
            this.note({ directory: this.mentionedIn(session, plainText) });
            if (result.reason === "too-long") {
                this.publish({ state: "tooLong", markdown: null, plainText, rewriteColumn: false });
            } else {
                // Why the field is plain text is said, whoever changed the text.
                const reason = outsideChangeHint(markdown, result);
                this.publish({
                    state: "plainText",
                    markdown: null,
                    plainText,
                    rewriteColumn: false,
                    hints: reason === null ? hints : this.withHint(reason),
                });
            }
            return null;
        }
        session.markdown = result.markdown;
        session.columnText = result.plainText;
        session.textIsNewer = false;
        if (!isFormatted(session)) {
            // Opening the form writes nothing. The column gets its canonical form with the user's first change.
            session.rewriteOnceChanged = rewrite;
            rewrite &&= session.touched;
        }
        const directory = this.mentionedIn(session, result.plainText);
        session.picked.keepOnly(directory);
        this.publish({
            state: session.readOnly ? "readOnly" : "formatted",
            markdown: result.markdown,
            plainText: result.plainText,
            rewriteColumn: !session.readOnly && rewrite,
            directory,
            revision: this.current.revision + 1,
            hints,
        });
        return result;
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
            reading = this.coreOf(session).readMarkdown(markdown);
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
                        stored: false,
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
            directory: this.mentionedIn(session, reading.projection.text),
            revision: this.current.revision + 1,
        });
    }

    // --- changes ---------------------------------------------------------------

    private changeMarkdown(session: Session, markdown: string): void {
        const state = this.current.state;
        if (state === "loading") {
            this.changeWhileLoading(session, markdown);
            return;
        }
        if (!isEdited(state) && state !== "tooLong") {
            return;
        }
        session.touched = true;
        session.unstored = true;
        session.markdown = markdown;
        session.textIsNewer = false;
        // The snapshot follows the editor without a word: nobody needs to be told what they just typed.
        this.note({ markdown });
        if (!withinLengthLimit(markdown)) {
            this.showTooLong(session);
            return;
        }
        if (state === "tooLong") {
            // Short enough again. Its plain text has a say in that too.
            const reading = this.coreOf(session).readMarkdown(canonicalMarkdown(markdown));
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

    /**
     * The user changed the text of a column without formatting. It goes the way
     * Markdown goes, and the snapshot shows it as the plain text it is.
     */
    private changeUnformatted(session: Session, given: string): void {
        const { state } = this.current;
        if (!isEdited(state) && state !== "tooLong" && state !== "loading") {
            // The field is plain text for another reason, and nothing is stored for it.
            this.changePlainText(session, given);
            return;
        }
        const text = canonicalPlainText(given);
        if (state !== "loading") {
            session.columnText = text;
            this.note({ plainText: text });
            this.noteDirectory(session, this.mentionedIn(session, text));
            if (!this.current.rewriteColumn && (session.rewriteOnceChanged || columnNeedsRewrite(given))) {
                this.publish({ rewriteColumn: true });
            }
        }
        this.changeMarkdown(session, text);
    }

    /**
     * The editor reports Markdown while the field is read. When it is read
     * again, that is what the user made of the Markdown they go on with: the
     * session before holds it until the reading is through. Before the first
     * reading there is none to go on with, and only its text counts, as if it
     * had been typed as plain text.
     */
    private changeWhileLoading(session: Session, markdown: string): void {
        const before = session.before;
        if (session.readOnly || before?.readOnly === true) {
            return;
        }
        const canonical = canonicalMarkdown(markdown);
        const plainText = this.coreOf(session).readMarkdown(canonical).projection?.text ?? canonicalPlainText(canonical);
        if (before !== null && before.markdown !== null) {
            before.markdown = markdown;
            before.textIsNewer = false;
            before.touched = true;
            before.dirty = true;
            before.unstored = true;
            session.dirty = true;
            session.unstored = true;
        }
        this.changePlainText(session, plainText);
    }

    private changePlainText(session: Session, plainText: string): void {
        if (this.current.state === "readOnly") {
            return;
        }
        session.touched = true;
        session.columnText = plainText;
        session.textIsNewer = true;
        this.note({ plainText });
        if (this.current.state === "loading") {
            // Typed before the field was read: the user's change, not one from outside.
            session.changedWhileLoading = true;
            return;
        }
        if (this.current.state !== "tooLong" || !withinLengthLimit(plainText)) {
            return;
        }
        // Short enough again: it goes on as for a field that has no version yet.
        this.reconcile(session, "");
        if (isEdited(this.stateNow())) {
            session.dirty = true;
            session.unstored = true;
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

    /**
     * Has the newest state stored, unless a task that will do so is waiting already.
     *
     * @param again Also when it was sent before and is in no draft.
     */
    private flushDraft(again = false): void {
        const session = this.session;
        if (session === null || session.draftQueued || !this.mayStore(session)) {
            return;
        }
        if (!session.dirty && !(again && this.mayGoAgain(session))) {
            return;
        }
        session.draftQueued = true;
        const epoch = this.epoch;
        void this.enqueue(async () => {
            session.draftQueued = false;
            if (this.alive(epoch)) {
                // Decided now: what was under way can have been stored meanwhile.
                session.dirty ||= again && this.mayGoAgain(session);
                await this.storeNewest(epoch, session);
            }
        }, true);
    }

    /**
     * Whether the user's formatting is in no draft and may be sent once more
     * without a new change: when the form saves, and when the field is left.
     * After "later" only a new change is sent (contract, section 6.1).
     */
    private mayGoAgain(session: Session): boolean {
        return session.unstored && session.notBefore === null && !this.isLocked(session);
    }

    /**
     * Whether something newer was sent for the record already: the user went on
     * with the field in a second control of the page. What they made here is
     * older, and is not sent over it.
     */
    private isOvertaken(session: Session): boolean {
        return this.page.isOvertaken(this.keyOf(session), session.lastChange);
    }

    /** The same for a draft under the preliminary id that is to be bound to the record now. */
    private isOvertakenAs(session: Session, recordId: string): boolean {
        return this.page.isOvertaken(this.queueKey(session.column, recordId), session.lastChange);
    }

    /**
     * Stores the newest state, unless the form saved meanwhile and what follows
     * from that still has its turn: the change the form saved goes first, and
     * the newest state after it.
     */
    private async storeNewest(epoch: number, session: Session): Promise<void> {
        if (session.saves.length === 0) {
            await this.saveDraft(epoch, session, FIRST_ATTEMPT, false);
        }
    }

    // --- a field that is left --------------------------------------------------

    /**
     * The field is left for good: the form shows another record, or the
     * controller ends. What the user changed and what the form saved goes out
     * all the same, for the field it belongs to:
     *
     * - A change that is waiting for its moment or for its turn, as one draft.
     * - The commit, or the bind of a record that was new, that `saved` began.
     * - The commit of the last draft when only the formatting had changed. The
     *   plug-in would not catch that one up when the field is read the next
     *   time, because the version it has belongs to the text of the column.
     *   Any other draft it does catch up, so nothing is committed for it here.
     *
     * A change that could not be stored before is sent once more, as one that
     * is waiting is. Nobody waits for the answers, and they change nothing: not
     * the snapshot, and nothing of the field that is loaded now. Nothing is
     * sent a second time but the newest draft, once, when the user has one with
     * a higher number, or when the server made an earlier draft of this session
     * the version meanwhile; only to find that out, the field is read once.
     * What forbids a draft for the field forbids all of this too.
     *
     * Leaving the field is also the last occasion for whoever was picked and
     * is not registered yet. That needs a record and not a draft.
     */
    private leaveField(): void {
        const session = this.session;
        if (session === null) {
            return;
        }
        this.stopGraceTimer();
        this.page.forgetPicked(this.pickedKeyOf(session));
        const commits = !COMMITS_NOTHING.includes(this.current.state);
        if (commits && this.current.state === "loading") {
            this.takeBack(session);
        }
        // Read back now: from here on the session is not the editor's any more.
        const newest = commits ? this.newestText(session) : null;
        const latest = commits ? this.latestMarkdown(session) : null;
        const save = session.saves[session.saves.length - 1] ?? null;
        const isOpen =
            commits &&
            (session.dirty ||
                session.sending ||
                this.mayGoAgain(session) ||
                isOwedCommit(session.stored) ||
                session.stored?.metOtherVersion === true ||
                save !== null);
        const text = this.isBehind(session) ? (session.savedText ?? this.latestText(session)) : this.latestText(session);
        const people = this.mentionedIn(session, text);
        const picks =
            (session.recordId === null && save === null) || awaitsAnything(session) || !this.mayRegister(session)
                ? []
                : session.picked.lastTurn(people);
        if (!isOpen && picks.length === 0) {
            return;
        }
        this.leftFields += 1;
        const finish = (): Promise<void> =>
            this.page.queueOf(this.keyOf(session)).enqueue(async () => {
                // What was under way for the field is through: the version and the number are the latest known.
                this.leftFields -= 1;
                this.endTransport();
                // A transport of its own: this one goes on when the controller has ended.
                const transport = new RequestTransport({ api: this.api, scheduler: this.scheduler, newId: this.newId });
                const stopListening = this.page.onOff(() => transport.dispose());
                const send: Send = async (kind, columns) => {
                    const outcome = await transport.send(kind, columns);
                    lockAfter(session, kind, outcome, this.scheduler.now());
                    return outcome;
                };
                try {
                    if (isOpen) {
                        await this.finishLeft(session, latest, newest, async (kind, columns) =>
                            this.isLocked(session) ? NOT_SENT : send(kind, columns)
                        );
                    }
                    // Without a record there are no picks here.
                    const recordId = session.recordId ?? save?.recordId ?? "";
                    for (const pick of picks) {
                        await this.sendRegistration(session, pick, recordId, people, send);
                    }
                } finally {
                    stopListening();
                }
            });
        // The record exists by now, and can be the one that is loaded next. It is read after this.
        const isNew = save !== null && session.recordId === null;
        const left = isNew ? this.page.queueOf(this.queueKey(session.column, save.recordId)).enqueue(finish) : finish();
        // There is nobody left to tell when it fails.
        this.keepTrackOf(left.catch(() => undefined));
    }

    /**
     * The field is left while it is read again. The answer does not count any
     * more, so what the user made of the Markdown goes on from where it was
     * before the reading, with the text they have now.
     */
    private takeBack(session: Session): void {
        const before = session.before;
        if (before === null || before.markdown === null || !before.touched) {
            return;
        }
        session.before = null;
        session.baseVersion = before.baseVersion;
        session.sequence = Math.max(session.sequence, before.sequence);
        session.baseDirectory = before.baseDirectory;
        session.dirty = before.dirty;
        session.unstored = before.unstored;
        if (
            session.changedWhileLoading &&
            this.textInMarkdown(session, before.markdown) !== canonicalPlainText(session.columnText)
        ) {
            // They typed plain text. It is brought into the Markdown, as the reading would have done.
            session.dirty = true;
            session.unstored = true;
            try {
                const result = this.coreOf(session).applyOutsideChange(before.markdown, session.columnText);
                session.markdown = result.projection === null ? null : result.markdown;
            } catch {
                // The text is in the column.
            }
            return;
        }
        session.markdown = before.markdown;
    }

    /**
     * The change that goes with a save: the one that is waiting. While the form
     * was saving the user can have typed on, and the draft of that text can have
     * taken the place of the one that was saved. Then it is that one again,
     * unless a save that has its turn yet holds a newer change of that text.
     */
    private changeSaved(session: Session, savedHash: string): DraftText | null {
        const waiting = this.waitingChange(session);
        if (
            this.hashOfText(session) === savedHash ||
            session.saves.some(({ change }) => change?.plainHash === savedHash)
        ) {
            return waiting;
        }
        const draft = this.draftOf(session, savedHash);
        if (draft === null) {
            return waiting;
        }
        try {
            const { draft: text } = this.readBack(session, draft.markdown);
            // A name can mean somebody else by now.
            return text === null ? waiting : { ...text, directory: draft.directory };
        } catch {
            // The core failed. The text is in the column.
            return waiting;
        }
    }

    /** The last draft that was stored for a text, where that is not the version the field is based on. */
    private draftOf(session: Session, plainHash: string): StoredDraft | null {
        const draft = session.drafts.filter((entry) => entry.plainHash === plainHash).pop() ?? null;
        const isVersion = session.remembered.some((entry) => entry.isVersion && entry.markdown === draft?.markdown);
        return isVersion ? null : draft;
    }

    /** The change of the user that no draft is known to hold; null when there is none, or none that can be sent. */
    private waitingChange(session: Session): DraftText | null {
        if (this.current.state === "loading") {
            return this.changeBeforeReading(session);
        }
        return session.dirty || this.mayGoAgain(session) ? this.newestText(session) : null;
    }

    /**
     * The same while the field is read again: what the user made of the
     * Markdown they go on with, with the text they have now. The session before
     * holds it until the reading is through.
     */
    private changeBeforeReading(session: Session): DraftText | null {
        const before = session.before;
        if (before === null || before.markdown === null || !before.touched || !(before.dirty || this.mayGoAgain(before))) {
            return null;
        }
        try {
            const { draft } = this.readBack(before);
            const plainText = canonicalPlainText(session.columnText);
            return draft === null || draft.plainText === plainText
                ? draft
                : this.carriedOver(session, { ...draft, plainText }, before.markdown);
        } catch {
            // The core failed. The text is in the column.
            return null;
        }
    }

    /** The newest state of the field, as a draft; null when it cannot be sent. */
    private newestText(session: Session): DraftText | null {
        if (!this.mayStore(session)) {
            return null;
        }
        try {
            return this.readBack(session).draft;
        } catch {
            // The core failed. The text is in the column.
            return null;
        }
    }

    /** Hash of the text the user has right now: that of the Markdown, or the text that was typed where there is none. */
    private hashOfText(session: Session): string {
        return plainTextHash(this.textOf(session));
    }

    /** The Markdown the user has left the field with; null when it is not known, because they typed before it was read. */
    private latestMarkdown(session: Session): string | null {
        const markdown =
            session.before === null || session.changedWhileLoading ? session.markdown : session.before.markdown;
        return markdown === null ? null : canonicalMarkdown(markdown);
    }

    /**
     * Sends what is left to send for a field that was left.
     *
     * @param latest The Markdown it was left with; null when it is not known.
     * @param newest The same as a draft; null when it cannot be sent.
     */
    private async finishLeft(session: Session, latest: string | null, newest: DraftText | null, send: Send): Promise<void> {
        const store = async (text: DraftText): Promise<void> => {
            const isResend = session.outdated === text.markdown;
            await this.sendDraft(session, text, send);
            // The user has a draft with a higher number. What they made here goes out under the next one, as it
            // does for a field that is not left: once, and only the newest state.
            if (text === newest && !isResend && session.outdated === text.markdown) {
                await this.sendDraft(session, text, send);
            }
        };
        session.dirty ||= this.mayGoAgain(session);
        for (const save of session.saves) {
            const before = session.stored;
            // Once the record has its id, a draft under the preliminary one is bound before the next one is stored.
            const isBoundFirst = session.recordId !== null && before !== null && before.draftId !== null;
            if (isBoundFirst) {
                await this.sendAdoption(session, before, save.recordId, send);
            }
            const first = textBefore(save, session.stored);
            const change = isSameDraft(save.change, newest) ? newest : save.change;
            const text = first === "change" ? change : first === "newest" && session.dirty ? newest : null;
            if (text !== null) {
                await store(text);
                // An older state took the place of whatever was stored. The newest one follows.
                session.dirty = !isSameDraft(text, newest);
            }
            const ready = session.stored;
            if (ready === null || ready.committed || (isBoundFirst && ready === before)) {
                continue;
            }
            // Only a save makes the draft of a record that was new the record's.
            if (ready.draftId !== null || isSavedText(save, ready)) {
                await this.sendAdoption(session, ready, save.recordId, send);
            }
        }
        if (newest !== null && session.dirty) {
            await store(newest);
        }
        const last = session.stored;
        // An older one is not made the version over what the user made of it since.
        if (last?.markdown !== latest || session.recordId === null) {
            return;
        }
        if (isOwedCommit(last)) {
            await this.sendAdoption(session, last, session.recordId, send);
        }
        // The server can have made an earlier draft the version when this one took its place. The commit that was
        // refused for it can also have been under way as the field was left. Nothing else that refuses it is worth
        // a reading here.
        if (newest === null || !last.metOtherVersion || !session.touched) {
            return;
        }
        if (await this.isOnEarlierOwn(session, last, session.recordId, send)) {
            await store(newest);
            const again = session.stored;
            if (again?.markdown === latest && isOwedCommit(again)) {
                await this.sendAdoption(session, again, session.recordId, send);
            }
        }
    }

    /**
     * Reads the field once after the last commit of a field that was left was
     * refused. True when the server made an earlier draft of this session the
     * version meanwhile, and nobody else changed anything: then what the user
     * left the field with goes on top of that version. A version of somebody
     * else stays as it is.
     */
    private async isOnEarlierOwn(session: Session, draft: StoredDraft, recordId: string, send: Send): Promise<boolean> {
        if (!isFormatted(session)) {
            return false;
        }
        const read = readOutcome(
            await send("field.read", fieldReadColumns(this.fieldOf(session, recordId))),
            readField
        );
        if (read.value?.state !== "version") {
            return false;
        }
        const row = rereadRowFor(
            {
                after: "draft.commit",
                baseVersion: draft.baseVersion,
                sequence: draft.sequence,
                markdown: draft.markdown,
                remembered: session.remembered.map((entry) => entry.markdown),
            },
            read.value
        );
        this.basedOn(session, read.value);
        return row.then === "saveAgainOnReadVersion";
    }

    /** Whether nothing with content is sent for the field right now, whatever there is to send. */
    private isLocked(session: Session): boolean {
        return (
            session.fieldOff ||
            session.draftsOff !== null ||
            session.readOnly ||
            this.isOvertaken(session) ||
            (session.notBefore !== null && this.scheduler.now() < session.notBefore)
        );
    }

    // --- draft and commit ------------------------------------------------------

    /**
     * Reads Markdown of the session back, the newest unless told otherwise, as
     * it has to be before it is sent. `draft` is null when it must not be sent.
     */
    private readBack(
        session: Session,
        markdown = canonicalMarkdown(session.markdown ?? "")
    ): { readonly draft: DraftText | null; readonly tooLong: boolean } {
        const reading = this.coreOf(session).readMarkdown(markdown);
        if (reading.projection === null) {
            return { draft: null, tooLong: reading.failure === "too-long" };
        }
        const plainText = reading.projection.text;
        const directory = this.mentionedIn(session, plainText);
        // Every name stands in a text that is short enough, so the directory never gets too long as JSON.
        if (directory.length > LIMITS.directoryMaxEntries) {
            return { draft: null, tooLong: false };
        }
        return { draft: { markdown, plainText, plainHash: plainTextHash(plainText), directory }, tooLong: false };
    }

    /**
     * Whether there is anything to store about a text. Without formatting that
     * is only whom it mentions: a text that names nobody, over a version that
     * names nobody, is the column's alone (contract, section 6.14). A draft of
     * this session that names somebody counts like such a version, because it
     * can have become one, and so does what another control of the field stores.
     */
    private isWorthStoring(session: Session, text: DraftText): boolean {
        return (
            isFormatted(session) ||
            text.directory.length > 0 ||
            session.baseDirectory.length > 0 ||
            session.draftNamedSomebody ||
            session.namedElsewhere
        );
    }

    /** Whether a draft of the session is stored or under way that is not the valid version yet. */
    private hasOpenDraft(session: Session): boolean {
        return session.sending || (session.stored !== null && !session.stored.committed);
    }

    /** Whether a draft may be sent for the field as it stands. */
    private mayStore(session: Session): boolean {
        return (
            !this.disposed &&
            this.page.off === null &&
            !session.fieldOff &&
            !awaitsAnything(session) &&
            session.draftsOff === null &&
            !session.readOnly &&
            session.settingsKnown &&
            session.markdown !== null &&
            // While it is read the session has Markdown only once the field was left (`takeBack`).
            (isEdited(this.current.state) || this.current.state === "loading")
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
     *              resend after `DRAFT_OUTDATED`, and what loading brought in
     *              line with the column.
     */
    private async saveDraft(epoch: number, session: Session, attempt: Attempt, force: boolean): Promise<void> {
        if (!this.mayStore(session) || session.markdown === null || (!force && !session.dirty)) {
            return;
        }
        if (this.isOvertaken(session)) {
            session.dirty = false;
            return;
        }
        if (session.notBefore !== null) {
            // "Later": the state is kept, and it waits for a change after the time is up.
            if (this.scheduler.now() < session.notBefore) {
                return;
            }
            session.notBefore = null;
        }
        // Only Markdown that was read back is sent.
        const { draft: text, tooLong } = this.readBack(session);
        session.dirty = false;
        if (text === null) {
            if (tooLong) {
                this.showTooLong(session);
            } else {
                this.showNotStored(session, null, null);
            }
            return;
        }
        if (!session.textIsNewer) {
            // What was read back is the plain text that belongs to this Markdown.
            session.columnText = text.plainText;
            this.note({ plainText: text.plainText });
            this.noteDirectory(session, text.directory);
        }
        await this.storeText(epoch, session, text, attempt);
    }

    /** Stores Markdown that was read back as a draft, and has it committed when it is time for that. */
    private async storeText(epoch: number, session: Session, text: DraftText, attempt: Attempt): Promise<void> {
        const { markdown, plainHash } = text;
        const baseVersion = session.baseVersion;
        const saved = await this.sendDraft(session, text, this.sendFor(session));
        if (!this.live(epoch) || saved.outcome.kind === "cancelled") {
            return;
        }
        if (saved.value === null) {
            const { sequence, draftId } = session;
            const draft: DraftFacts = { sequence, markdown, plainHash, baseVersion, draftId };
            await this.afterProblem(epoch, session, "draft.save", saved.outcome, attempt, draft);
            return;
        }
        this.publish({ hints: this.withoutHint("notStored") });

        // A change of the formatting alone can become the valid version at once. Any other can once the
        // form saved its text.
        if (this.live(epoch) && saved.value.matchesStored && this.isCurrent(session, markdown)) {
            await this.commit(epoch, session, attempt);
        }
    }

    /**
     * Stores the newest state once more and has it committed, where a commit
     * was under way for the text it still has. Another text the plug-in would
     * refuse: the form did not save it.
     *
     * @param plainHash Hash of the text the commit was for; null when there was none.
     */
    private async storeAgain(epoch: number, session: Session, attempt: Attempt, plainHash: string | null): Promise<void> {
        await this.saveDraft(epoch, session, attempt, true);
        const stored = session.stored;
        if (this.live(epoch) && stored !== null && !stored.tried && stored.plainHash === plainHash) {
            await this.commit(epoch, session, attempt);
        }
    }

    /**
     * Sends one `draft.save` and takes the answer into the session it belongs
     * to, whether or not that is still the one the editor shows.
     */
    private async sendDraft(session: Session, text: DraftText, send: Send): Promise<ReadOutcome<SavedDraft>> {
        const { markdown, plainHash, directory } = text;
        if (!this.isWorthStoring(session, text)) {
            // Asked now, because what was sent before this one can have changed whom the version names.
            session.unstored &&= !this.isCurrent(session, markdown);
            if (session.stored?.committed === false) {
                // What it says of the text of before does not hold any more, and it is not to become the version.
                session.stored = null;
            }
            this.refreshCommitPending();
            return { outcome: NOT_SENT, value: null };
        }
        const { baseVersion, draftId } = session;
        session.sequence += 1;
        session.sending = true;
        session.draftNamedSomebody ||= directory.length > 0;
        if (session.touched) {
            // What loading stores without being asked is no change of the user, and overtakes none.
            this.page.noteSent(this.keyOf(session), session.lastChange);
        }
        // It can be stored without an answer, and become the version with the reading of somebody else.
        const isBroughtIn = this.current.hints.some((hint) => hint.kind === "outsideChange" && !hint.stored);
        this.remember(session, { markdown, baseVersion, isBroughtIn, isVersion: false });
        this.refreshCommitPending();
        const saved = readOutcome(
            await send(
                "draft.save",
                draftSaveColumns({
                    ...session.column,
                    recordId: session.recordId,
                    draftId,
                    plainHash,
                    sequence: session.sequence,
                    baseVersion,
                    markdown: isFormatted(session) ? markdown : null,
                    directory,
                })
            ),
            readSavedDraft
        );
        session.sending = false;
        this.countOn(session, storedSequenceOf(saved.outcome));
        session.outdated = reactionTo("draft.save", saved.outcome) === "resendOnce" ? markdown : null;
        if (saved.value !== null) {
            const { sequence, matchesStored } = saved.value;
            session.stored = {
                sequence,
                markdown,
                directory,
                baseVersion,
                plainHash,
                matchesStored,
                draftId,
                tried: false,
                committed: false,
                metOtherVersion: false,
            };
            session.drafts = [...session.drafts, session.stored];
            session.unstored = !this.isCurrent(session, markdown);
        } else {
            // As far as is known it is in no draft. What nobody asked for is not the user's to be stored.
            session.unstored ||= session.touched;
        }
        return saved;
    }

    /** Sends one `draft.commit` for a stored draft and takes the answer into the session it belongs to. */
    private async sendCommit(
        session: Session,
        stored: StoredDraft,
        recordId: string,
        send: Send
    ): Promise<ReadOutcome<number>> {
        stored.tried = true;
        session.sending = true;
        const { baseVersion, sequence } = stored;
        const committed = readOutcome(
            await send("draft.commit", draftCommitColumns({ ...this.fieldOf(session, recordId), baseVersion, sequence })),
            readCommittedVersion
        );
        session.sending = false;
        stored.metOtherVersion = committed.outcome.kind === "rejected" && committed.outcome.code === "VERSION_CONFLICT";
        this.countOn(session, storedSequenceOf(committed.outcome));
        if (committed.value !== null) {
            stored.committed = true;
            // The next draft is based on the new version. The sequence number goes on counting.
            session.baseVersion = committed.value;
            session.baseDirectory = stored.directory;
            session.draftNamedSomebody = false;
            session.namedElsewhere = false;
        }
        return committed;
    }

    /**
     * Sends one `draft.bind` for a stored draft and takes the answer into the
     * session it belongs to. From here on that is the record's.
     */
    private async sendBind(
        session: Session,
        stored: StoredDraft,
        recordId: string,
        draftId: string,
        send: Send
    ): Promise<ReadOutcome<BoundDraft>> {
        stored.tried = true;
        stored.draftId = null;
        session.recordId = recordId;
        session.draftId = null;
        session.sending = true;
        this.page.noteSent(this.keyOf(session), session.lastChange);
        const bound = readOutcome(
            await send("draft.bind", draftBindColumns(this.fieldOf(session, recordId), draftId)),
            readBoundDraft
        );
        session.sending = false;
        if (bound.value?.committed === true) {
            stored.committed = true;
            session.baseVersion = bound.value.version;
            session.baseDirectory = stored.directory;
            session.draftNamedSomebody = false;
            session.namedElsewhere = false;
        }
        return bound;
    }

    /**
     * The draft that was stored is not there any more, or can no longer become
     * the version. The Markdown stays, and what the user made of it is in no
     * draft now.
     */
    private loseDraft(session: Session): void {
        session.stored = null;
        session.unstored ||= session.touched;
        this.refreshCommitPending();
    }

    /**
     * The draft of a record that was new does not become the record's: something
     * newer from a second control is that already, and bound now the older one
     * of this control would take its place, or the record was saved with another
     * text. It stays under the preliminary id, where it runs out.
     */
    private leaveUnbound(session: Session, recordId: string): void {
        session.recordId = recordId;
        session.draftId = null;
        this.loseDraft(session);
    }

    /** The one request that makes a stored draft the valid version of the record. */
    private async sendAdoption(
        session: Session,
        stored: StoredDraft,
        recordId: string,
        send: Send
    ): Promise<void> {
        if (stored.draftId === null) {
            await this.sendCommit(session, stored, recordId, send);
        } else {
            await this.sendBind(session, stored, recordId, stored.draftId, send);
        }
    }

    /**
     * Has the stored draft made the valid version.
     *
     * @param second This is the one request that is sent once more after the
     *               field was read again. Nothing follows it but a hint.
     */
    private async commit(epoch: number, session: Session, attempt: Attempt, second = false): Promise<void> {
        const stored = session.stored;
        if (stored === null || stored.committed || session.recordId === null || session.readOnly) {
            return;
        }
        const committed = await this.sendCommit(session, stored, session.recordId, this.sendFor(session));
        if (!this.live(epoch) || committed.outcome.kind === "cancelled") {
            return;
        }
        if (committed.value === null) {
            if (second) {
                this.afterRereadProblem(session, committed.outcome);
            } else {
                await this.afterProblem(epoch, session, "draft.commit", committed.outcome, attempt, {
                    ...stored,
                    draftId: null,
                });
            }
            return;
        }
        this.goOnFrom(session, committed.value, stored.markdown);
        this.publish({ hints: this.hintsOnceCommitted(session, stored.markdown) });
    }

    /**
     * Takes in what the form says about the column it saved, and answers with
     * the hash of that text; null when it is not known. The text itself is not
     * taken over: the report can come late, and what the user typed since is
     * newer. A text that something else wrote comes with `opened`.
     */
    private takeSavedColumn(session: Session, columnText: string | null): string | null {
        if (typeof columnText !== "string") {
            return null;
        }
        // The column was saved in the form its plain text has: nothing is left to rewrite.
        if (!columnNeedsRewrite(columnText)) {
            session.rewriteOnceChanged = false;
            if (this.current.rewriteColumn) {
                this.publish({ rewriteColumn: false });
            }
        }
        return plainTextHash(columnText);
    }

    /**
     * The form saved the record: what belongs to the text it saved becomes the
     * valid version, and the newest state is stored after it.
     */
    private async afterSave(epoch: number, session: Session, save: SaveToFollow): Promise<void> {
        const isNew = session.recordId === null;
        const isPending = (): boolean => session.saves.includes(save);
        // A field that has no formatting any more has nothing to be made the version.
        const follows = isPending() && (isNew || session.markdown !== null);
        const before = session.stored;
        if (follows) {
            session.dirty ||= this.mayGoAgain(session);
            await this.storeBefore(epoch, session, save);
        }
        const adoptAndGoOn = async (): Promise<void> => {
            // Left meanwhile: then it is sent for the field that was left.
            if (!this.alive(epoch)) {
                return;
            }
            // The form can have saved another text by now. Then the later save has the draft committed, or bound.
            // Only when the field is the record's already it is bound here all the same: the next draft is stored
            // for the record.
            const adopts = follows && (isPending() || (isNew && session.recordId !== null));
            session.saves = session.saves.filter((entry) => entry !== save);
            const ready = session.stored;
            // One that only changed the formatting was committed when it was stored, whatever became of that.
            if (adopts && ready !== null && (ready === before || !ready.tried)) {
                await this.adopt(epoch, session, save, ready);
            }
            // A change whose moment has not come yet waits for it.
            if (this.alive(epoch) && this.draftTimer === null) {
                await this.storeNewest(epoch, session);
            }
            // Nothing may have been sent at all: a second control can have overtaken this one.
            this.refreshCommitPending();
        };
        if (!isNew || !follows || !isPending() || !this.alive(epoch)) {
            await adoptAndGoOn();
            return;
        }
        // From here on the field is the record's, and so is its queue: two controls of the
        // field, each with a preliminary id of its own, bind one after the other.
        session.recordId = save.recordId;
        session.draftId = null;
        await this.page.queueOf(this.queueKey(session.column, save.recordId)).enqueue(adoptAndGoOn);
    }

    /** Stores what has to be stored before a draft can be committed for a save. */
    private async storeBefore(epoch: number, session: Session, save: SaveToFollow): Promise<void> {
        const first = textBefore(save, session.stored);
        if (first === null || session.markdown === null) {
            return;
        }
        if (first === "newest" || save.change === null || this.isCurrent(session, save.change.markdown)) {
            // For a record that was new it goes out under the preliminary id, so that it is bound too.
            await this.saveDraft(epoch, session, FIRST_ATTEMPT, false);
            return;
        }
        // The user typed on before it was the turn of the change the form saved. It goes first all the same,
        // and takes the place of whatever is stored: the newest state follows it in any case.
        session.dirty = true;
        if (!this.isLocked(session)) {
            await this.storeText(epoch, session, save.change, NO_RESEND);
        }
    }

    /** Has the stored draft made the valid version of the record the form saved. */
    private async adopt(epoch: number, session: Session, save: SaveToFollow, ready: StoredDraft): Promise<void> {
        // A newer state follows in any case, under the next number: then nothing is sent again here.
        const attempt = this.isCurrent(session, ready.markdown) ? FIRST_ATTEMPT : NO_RESEND;
        if (ready.draftId !== null && this.isOvertakenAs(session, save.recordId)) {
            this.leaveUnbound(session, save.recordId);
        } else if (ready.draftId !== null) {
            await this.bind(epoch, session, save.recordId, ready.draftId, attempt);
        } else if (isSavedText(save, ready)) {
            await this.commit(epoch, session, attempt);
        }
    }

    /**
     * Moves the draft of a record that was new to the saved record.
     *
     * @param second This is the one request that is sent once more after the
     *               field was read again. Nothing follows it but a hint.
     */
    private async bind(
        epoch: number,
        session: Session,
        recordId: string,
        draftId: string,
        attempt: Attempt,
        second = false
    ): Promise<void> {
        const stored = session.stored;
        if (stored === null) {
            return;
        }
        const bound = await this.sendBind(session, stored, recordId, draftId, this.sendFor(session));
        if (!this.live(epoch) || bound.outcome.kind === "cancelled") {
            return;
        }
        if (bound.value === null) {
            if (second) {
                if (bound.outcome.kind === "rejected") {
                    this.loseDraft(session);
                }
                this.afterRereadProblem(session, bound.outcome);
            } else {
                await this.afterProblem(epoch, session, "draft.bind", bound.outcome, attempt, { ...stored, draftId });
            }
            return;
        }
        if (bound.value.committed) {
            this.goOnFrom(session, bound.value.version, stored.markdown);
            this.publish({ hints: this.hintsOnceCommitted(session, stored.markdown) });
        } else {
            // Bound, but not the valid version: it stays a draft of the record.
            this.showNotStored(session, null, null);
        }
    }

    // --- mentions --------------------------------------------------------------

    private startGraceTimer(): void {
        this.stopGraceTimer();
        const due = this.session?.picked.nextDue ?? null;
        if (due === null) {
            return;
        }
        const handle = this.scheduler.setTimeout(
            () => {
                this.graceTimer = null;
                void this.registerPicked("graceOver");
                this.startGraceTimer();
            },
            Math.max(0, due - this.scheduler.now())
        );
        this.graceTimer = { handle };
    }

    private stopGraceTimer(): void {
        if (this.graceTimer !== null) {
            this.scheduler.clearTimeout(this.graceTimer.handle);
            this.graceTimer = null;
        }
    }

    /** Whether anybody can be registered for the field at all. Whether a draft may be sent has no say in it. */
    private mayRegister(session: Session): boolean {
        return this.page.off === null && !session.fieldOff && !session.picked.off;
    }

    /**
     * Registers those whose turn it is, after everything that was begun for the
     * field before. So after a save the text is the version first, and a record
     * that was new has its id.
     *
     * @param savedText The text the form saved, where that is the occasion and it is known.
     * @returns When that is through; null when it is nobody's turn.
     */
    private registerPicked(occasion: Occasion, savedText: string | null = null): Promise<void> | null {
        const session = this.session;
        if (this.disposed || session === null || !this.mayRegister(session)) {
            return null;
        }
        const { picked } = session;
        const inSaved = savedText === null ? null : this.mentionedInSaved(session, savedText);
        const due = picked.turn(occasion, this.scheduler.now(), inSaved);
        return due.length === 0
            ? null
            : this.enqueue(async () => {
                  for (const pick of due) {
                      await this.register(picked, pick, savedText);
                  }
              });
    }

    /**
     * Whom the text mentions that the form saved. An earlier one than the user
     * has now means whom its draft named: a name can mean somebody else by now.
     */
    private mentionedInSaved(session: Session, savedText: string): MentionDirectory {
        const savedHash = plainTextHash(savedText);
        const draft = savedHash === this.hashOfText(session) ? null : this.draftOf(session, savedHash);
        return draft?.directory ?? this.mentionedIn(session, canonicalPlainText(savedText));
    }

    /** Registers one person, if it is still their turn and their name stands in the text now. */
    private async register(picked: PickedPeople, pick: Pick, savedText: string | null): Promise<void> {
        // The field can have been read again meanwhile. When another one is held, this one was seen to as it was left.
        const session = this.session;
        if (this.disposed || session?.picked !== picked || !picked.isDue(pick)) {
            return;
        }
        const { recordId } = session;
        // What a second control stored of the text since is newer than what is known here. The form knows the text
        // of both, and says it as it saves.
        const text = this.isBehind(session) ? savedText : this.latestText(session);
        if (recordId === null || awaitsAnything(session) || text === null || !this.mayRegister(session)) {
            picked.skip(pick);
            return;
        }
        const people = this.mentionedIn(session, canonicalPlainText(text));
        const outcome = await this.sendRegistration(session, pick, recordId, people, this.sendFor(session));
        const shown = this.session;
        if (this.disposed || shown?.picked !== picked) {
            return;
        }
        switch (reactionTo("mention.register", outcome)) {
            case "pageOff":
            case "fieldOff":
            case "noDraft":
                // These say something about the field, whatever was asked.
                this.react(shown, "mention.register", outcome);
                break;
            default:
                break;
        }
        this.noteDirectory(shown, this.peopleOf(shown));
    }

    /**
     * Sends one `mention.register`, where it is still the turn of the person
     * and their name stands in the text, and takes the answer in for whoever
     * was picked.
     *
     * @param people Whom the text mentions.
     */
    private async sendRegistration(
        session: Session,
        pick: Pick,
        recordId: string,
        people: MentionDirectory,
        send: Send
    ): Promise<RequestOutcome> {
        const { picked } = session;
        if (!picked.isDue(pick) || !this.mayRegister(session)) {
            return NOT_SENT;
        }
        if (!isIn(people, pick.person) || picked.isPutOff(this.scheduler.now())) {
            picked.skip(pick);
            return NOT_SENT;
        }
        picked.send(pick);
        const columns = mentionRegisterColumns(this.fieldOf(session, recordId), pick.person.userId);
        const { outcome } = readOutcome(await send("mention.register", columns), readRegistration);
        const code = outcome.kind === "rejected" ? outcome.code : null;
        switch (reactionTo("mention.register", outcome)) {
            case null:
                if (outcome.kind === "done") {
                    picked.done(pick);
                } else {
                    picked.again(pick, null);
                }
                break;
            case "registerAgain":
            case "retryOnce":
                // Without a hint. Where the first one took effect after all, the plug-in says so. In rare cases it
                // cannot (contract, section 10.1).
                picked.again(pick, isPutOff(outcome) ? this.scheduler.now() + LIMITS.retryLaterSeconds * 1000 : null);
                break;
            case "mentionsOff":
            case "fieldOff":
            case "pageOff":
                picked.refuse(pick, code, people);
                picked.turnOff(code, people);
                break;
            default:
                // The name stays in the text and in the directory. They are registered only when they are picked anew.
                picked.refuse(pick, code, people);
        }
        return outcome;
    }

    /** Nobody is registered for the field any more, for a reason that says so of the field or of the page. */
    private registerNobody(session: Session, code: string | null): void {
        this.stopGraceTimer();
        session.picked.turnOff(code, this.peopleOf(session));
    }

    // --- reactions -------------------------------------------------------------

    /**
     * What follows a draft request that was not done, beyond what `react` does at once.
     *
     * @param draft The draft the request was about.
     */
    private async afterProblem(
        epoch: number,
        session: Session,
        kind: RequestKind,
        outcome: RequestOutcome,
        attempt: Attempt,
        draft: DraftFacts
    ): Promise<void> {
        const reaction = this.react(session, kind, outcome);
        if (reaction === "later" && kind !== "draft.save") {
            // What was refused so goes out again only with a new change, and that makes a draft of its own.
            this.loseDraft(session);
        }
        this.refreshCommitPending();
        if (reaction === "resendOnce") {
            // Another session of the same user stored later. The number counts on from its one already.
            if (attempt.resent) {
                // Rejected a second time: this draft is given up. The next change tries again.
                this.showNotStored(session, reaction, outcome.kind === "rejected" ? outcome.code : null);
                return;
            }
            await this.storeAgain(epoch, session, { ...attempt, resent: true }, kind === "draft.save" ? null : draft.plainHash);
            return;
        }
        if (reaction === "rereadOnce") {
            await this.reread(epoch, session, kind, outcome, attempt, draft);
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
                session.draftsOff = { kind: "notStored", reaction, code };
                this.stopDraftTimer();
                this.showNotStored(session, reaction, code);
                return reaction;
            case "later":
                session.notBefore = this.scheduler.now() + LIMITS.retryLaterSeconds * 1000;
                this.showNotStored(session, reaction, code);
                return reaction;
            case "plainText":
                this.showPlainText(session, this.notStoredHint(session, reaction, code));
                return reaction;
            case "plainTextUntilReload":
                this.showPlainText(session, { kind: "unavailable", scope: "field", code });
                return reaction;
            case "keepAndHint":
            case "keepAndSendWithNextChange":
                this.showNotStored(session, reaction, code);
                return reaction;
            case "notNotified":
            case "mentionsOff":
            case "registerAgain":
                // About a mention. A request about the field is answered so only by a plug-in that breaks its word.
                this.showNotStored(session, "keepAndHint", code);
                return reaction;
            case "resendOnce":
            case "rereadOnce":
                // No hint yet: what is sent or read next decides whether there is anything to say.
                return reaction;
        }
    }

    // --- after the field was read again ----------------------------------------

    /**
     * Reads the field once more after a request about a draft that did not go
     * through: it can have taken effect all the same. What the reading shows
     * decides what holds, by the contract's table (`rereadRowFor`); this
     * method carries the row out.
     *
     * @param kind  The request kind that was not done.
     * @param first How it ended.
     * @param draft The draft it was about: n, its Markdown, and the version B it is based on.
     */
    private async reread(
        epoch: number,
        session: Session,
        kind: RequestKind,
        first: RequestOutcome,
        attempt: Attempt,
        draft: DraftFacts
    ): Promise<void> {
        const firstCode = first.kind === "rejected" ? first.code : null;
        const unanswered = hadNoAnswer(first);
        if (session.recordId === null) {
            // A record that is not saved has no field to read.
            this.showNotStored(session, "keepAndSendWithNextChange", firstCode);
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
            this.afterRereadProblem(session, read.outcome);
            return;
        }
        if (session.stored !== null) {
            session.stored.metOtherVersion = false;
        }
        const reading = read.value;
        this.takePeople(session, reading);
        if (!isFormatted(session)) {
            this.goOnUnformatted(session, reading, draft);
            return;
        }
        const row = rereadRowFor(
            {
                after: kind === "draft.bind" ? "draft.bind" : "draft.commit",
                baseVersion: draft.baseVersion,
                sequence: draft.sequence,
                markdown: draft.markdown,
                remembered: session.remembered.map((entry) => entry.markdown),
            },
            reading
        );
        // Whatever the row: a version the reading names is what the next draft is based on,
        // and the sequence number counts on from the one that is stored.
        if (reading.state === "version" || reading.state === "plain" || reading.state === "none") {
            this.basedOn(session, reading);
        }
        if (reading.state === "version") {
            this.rememberVersion(session, reading.baseVersion, reading.markdown);
        }
        if (session.markdown === null) {
            // The field has no formatting any more: there is nothing to keep and nothing to replace.
            return;
        }
        this.showPeople(session);
        await this.carryOut(epoch, session, row, reading, { kind, firstCode, unanswered, attempt, draft });
    }

    /** The next draft is based on the version that was read, and its number counts on from the one that is stored. */
    private basedOn(session: Session, reading: { readonly baseVersion: number; readonly draftSequence: number }): void {
        session.baseVersion = reading.baseVersion;
        session.sequence = Math.max(session.sequence, reading.draftSequence);
        this.forgetBelow(session, reading.baseVersion);
    }

    /**
     * What follows the reading for a text without formatting (contract, section
     * 6.14). The rows compare Markdown and do not hold here. The text stays, it
     * is the column's; whom the version names is known besides those of the
     * session; and nothing is sent until the user changes something.
     */
    private goOnUnformatted(session: Session, reading: FieldReading, draft: DraftFacts): void {
        if (reading.state === "oversize") {
            this.showOversize(session);
            return;
        }
        if (reading.state === "withheld") {
            return;
        }
        this.basedOn(session, reading);
        if (session.stored?.sequence === draft.sequence) {
            session.stored = null;
        }
        // A change that is waiting goes out by itself. What was in the draft is not sent once more.
        session.unstored = session.dirty;
        this.showPeople(session);
        this.refreshCommitPending();
    }

    /**
     * Whom the text mentions, now that more people are known. Where that is
     * somebody else than before, the editor takes it over like a text the
     * controller replaced.
     */
    private showPeople(session: Session): void {
        const directory = this.peopleOf(session);
        if (!isSameDirectory(directory, this.current.directory)) {
            this.publish({ directory, revision: this.current.revision + 1 });
        }
    }

    /** Does what a row of the table says. */
    private async carryOut(
        epoch: number,
        session: Session,
        row: RereadRow,
        reading: FieldReading,
        first: {
            readonly kind: RequestKind;
            readonly firstCode: string | null;
            readonly unanswered: boolean;
            readonly attempt: Attempt;
            readonly draft: DraftFacts;
        }
    ): Promise<void> {
        const { attempt, draft } = first;
        switch (row.then) {
            case "continue":
                // The commit took effect, or somebody stored the very same Markdown: it is the valid version.
                if (session.stored?.sequence === draft.sequence) {
                    session.stored.committed = true;
                }
                this.publish({ hints: this.hintsOnceCommitted(session, draft.markdown) });
                return;
            case "saveAgainOnReadVersion":
                if (reading.state !== "version") {
                    return;
                }
                if (!session.touched) {
                    this.showOtherVersion(session, reading);
                    return;
                }
                if (attempt.unasked) {
                    // The change the user made meanwhile is waiting. It goes out by itself, on top of this version.
                    return;
                }
                // The draft it was stored as names a version that is not the last one any more.
                this.loseDraft(session);
                if (attempt.stackedUp) {
                    // It happened a second time in a row: the next occasion tries again.
                    this.showNotStored(session, "keepAndSendWithNextChange", first.firstCode);
                    return;
                }
                // An earlier state of this session became the version, or the one it is based on was stored
                // again. Nobody changed anything: the Markdown of the session is stored once more on top of
                // it, and committed by the usual rule.
                await this.storeAgain(
                    epoch,
                    session,
                    { ...attempt, stackedUp: true },
                    first.kind === "draft.save" ? null : draft.plainHash
                );
                // It may have been put off: then nothing is under way.
                this.refreshCommitPending();
                return;
            case "showReadVersion":
                if (reading.state === "version") {
                    this.showOtherVersion(session, reading);
                }
                return;
            case "sendOnceMore":
                if (!first.unanswered || attempt.unasked) {
                    if (first.kind === "draft.bind") {
                        // It stays under the preliminary id, and that is not the field's any more.
                        this.loseDraft(session);
                    }
                    // Refused with a code, it would be refused with the same code again; and what nobody asked
                    // for is not sent once more at all.
                    this.showNotStored(session, "keepAndSendWithNextChange", first.firstCode);
                    return;
                }
                // The same request once more, as a new one, for the draft n and not for a newer state.
                if (first.kind === "draft.bind") {
                    if (draft.draftId !== null && session.recordId !== null) {
                        await this.bind(epoch, session, session.recordId, draft.draftId, attempt, true);
                    }
                } else {
                    await this.commit(epoch, session, attempt, true);
                }
                return;
            case "saveWithNextChange":
                if (
                    (reading.state === "version" || reading.state === "plain" || reading.state === "none") &&
                    session.stored?.sequence !== reading.draftSequence
                ) {
                    // The draft is not there any more: there is nothing to commit.
                    this.loseDraft(session);
                }
                this.showNotStored(session, "keepAndSendWithNextChange", first.firstCode);
                return;
            case "asOversizeOnLoad":
                this.showOversize(session);
                return;
        }
    }

    /**
     * What follows when the reading itself, or the one request after it, was
     * not done. Only "page off" and "field off" apply here; everything else
     * leaves the Markdown of the session as it is, with a hint. Nothing is
     * read or sent again.
     */
    private afterRereadProblem(session: Session, outcome: RequestOutcome): void {
        const reaction = reactionAfterReread(outcome);
        const code = outcome.kind === "rejected" ? outcome.code : null;
        switch (reaction) {
            case null:
                return;
            case "pageOff":
                this.page.turnOff(pageOffCauseOf(outcome));
                return;
            case "fieldOff":
                session.fieldOff = true;
                session.fieldOffCode = code;
                this.showFieldOff(session);
                return;
            default:
                this.showNotStored(session, reaction, code);
        }
    }

    /**
     * A newer version that is not this session's replaces its Markdown. The
     * text stays the user's: what they typed since is carried into the version
     * that was read, with the comparison loading uses for a change from
     * outside, and goes on as any change of theirs.
     *
     * While the user has not changed the field there is nothing of theirs to
     * replace: the version is shown as loading would have shown it, without a
     * word.
     */
    private showOtherVersion(session: Session, reading: VersionReading): void {
        const quiet = !session.touched;
        let own: string | null = session.columnText;
        if (!quiet) {
            own = session.textIsNewer ? session.columnText : this.plainTextOfSession(session);
            if (own === null) {
                // The Markdown as it stands cannot be read back, so its text cannot be carried over.
                // It stays the user's, and is stored with their next change that can be read back.
                this.showNotStored(session, "keepAndSendWithNextChange", null);
                return;
            }
        }
        this.stopDraftTimer();
        // The draft of the session stays where it is, and its number counts on. It is not committed any more.
        session.stored = null;
        session.dirty = false;
        session.unstored = false;
        session.columnText = own;
        this.carrySavesOver(session, reading.markdown);
        if (!quiet) {
            // Taken into the snapshot that shows the version, so that the two arrive as one.
            this.note({ hints: [...this.withoutHint("notStored"), { kind: "otherVersion" }] });
        }
        // What the column still has to be written as is not changed by a version that was read.
        const rewrite = this.current.rewriteColumn;
        if (quiet) {
            this.reconcile(session, reading.markdown, false, rewrite);
        } else {
            this.takeTextOver(session, reading.markdown, rewrite);
        }
    }

    /** What the form saved is still to become the version, but no more with the formatting of before this one. */
    private carrySavesOver(session: Session, markdown: string): void {
        for (const save of session.saves) {
            save.change = this.carriedOver(session, save.change, markdown);
        }
    }

    /** The text of a change with the formatting of a version that was read; null when that holds the text already. */
    private carriedOver(session: Session, change: DraftText | null, markdown: string): DraftText | null {
        if (change === null) {
            return null;
        }
        try {
            const result = this.coreOf(session).applyOutsideChange(markdown, change.plainText);
            if (result.outcome === "unchanged" || result.projection === null) {
                return null;
            }
            const { plainText } = result;
            const directory = this.mentionedIn(session, plainText);
            return { markdown: result.markdown, plainText, plainHash: plainTextHash(plainText), directory };
        } catch {
            return null;
        }
    }

    /** The text of the user as it stands: that of the Markdown, or what they typed where that is newer. */
    private textOf(session: Session): string {
        const { markdown, textIsNewer, columnText } = session;
        return markdown === null || textIsNewer ? columnText : (this.textInMarkdown(session, markdown) ?? columnText);
    }

    /** Whom the text of the user mentions as it stands. */
    private peopleOf(session: Session): MentionDirectory {
        return this.mentionedIn(session, this.textOf(session));
    }

    /** Whom a text of the field mentions, of everybody known. */
    private mentionedIn(session: Session, plainText: string): MentionDirectory {
        return directoryOf(plainText, session.known);
    }

    /** Whether a second control stored something of the field that is newer than the text known here. */
    private isBehind(session: Session): boolean {
        return this.page.isOvertaken(this.keyOf(session), Math.max(session.lastChange, session.heard?.at ?? 0));
    }

    /**
     * The text of the field as it is known here: that of this control, or what
     * the form said since, where the user went on in a second one.
     */
    private latestText(session: Session): string {
        const { heard, lastChange } = session;
        return heard !== null && heard.at > lastChange ? heard.text : this.textOf(session);
    }

    /**
     * Has the page know who was picked here. Whoever the editor only reports
     * matters where somebody else of that name was picked before: that was
     * undone, and the name means the first one again.
     */
    private sharePicked(session: Session, reported: MentionDirectory, picked: MentionPerson | undefined): void {
        const key = this.pickedKeyOf(session);
        for (const { name } of this.page.pickedIn(key)) {
            const meant = reported.find((person) => person.name === name);
            if (meant !== undefined) {
                this.page.notePicked(key, meant);
            }
        }
        if (picked !== undefined) {
            this.page.notePicked(key, picked);
        }
    }

    /** Whom a text that came from the form names, of those the user picked in the field. */
    private pickedElsewhere(session: Session, text: string): MentionDirectory {
        return directoryOf(text, this.page.pickedIn(this.pickedKeyOf(session)));
    }

    /** What reads the text of a session: the plain text core, or for a column without formatting nothing but the text. */
    private coreOf(session: Session): TextCore {
        return isFormatted(session) ? this.core : PLAIN_CORE;
    }

    /**
     * The text Markdown has; null when the core fails. Markdown that is too
     * long, or cannot be read back, is no formatting of the field: its text is
     * the Markdown as it is written, as it is in the editor. Nothing is read
     * over the limit, because that can take very long.
     */
    private textInMarkdown(session: Session, markdown: string): string | null {
        try {
            const canonical = canonicalMarkdown(markdown);
            return this.coreOf(session).readMarkdown(canonical).projection?.text ?? canonicalPlainText(canonical);
        } catch {
            return null;
        }
    }

    /** The plain text of the session's Markdown as it stands; null when it cannot be read back. */
    private plainTextOfSession(session: Session): string | null {
        if (session.markdown === null) {
            return null;
        }
        const reading = this.coreOf(session).readMarkdown(canonicalMarkdown(session.markdown));
        return reading.projection?.text ?? null;
    }

    /**
     * The plain text of the column is too long for a field with formatting, as
     * a reading says: as when the field is loaded so, the formatting is given
     * up and nothing is stored until the text is short enough.
     */
    private showOversize(session: Session): void {
        this.stopDraftTimer();
        session.dirty = false;
        session.unstored = false;
        session.stored = null;
        this.publish({
            state: "tooLong",
            markdown: null,
            plainText: this.giveUpFormatting(session),
            rewriteColumn: false,
            hints: [],
        });
    }

    /** The sequence number counts on from one the plug-in names; it never counts back. */
    private countOn(session: Session, reported: number | null): void {
        if (reported !== null) {
            session.sequence = Math.max(session.sequence, reported);
        }
    }

    /** The session goes on from this version: what it did on top of an older one says nothing any more. */
    private goOnFrom(session: Session, version: number, markdown: string): void {
        this.forgetBelow(session, version);
        this.rememberVersion(session, version, markdown);
    }

    private rememberVersion(session: Session, version: number, markdown: string): void {
        this.remember(session, { markdown, baseVersion: version, isBroughtIn: false, isVersion: true });
    }

    private remember(session: Session, entry: Remembered): void {
        const { markdown, baseVersion } = entry;
        if (!session.remembered.some((other) => other.markdown === markdown && other.baseVersion === baseVersion)) {
            session.remembered = [...session.remembered, entry];
        }
    }

    private forgetBelow(session: Session, version: number): void {
        session.remembered = session.remembered.filter((entry) => entry.baseVersion >= version);
        session.drafts = session.drafts.filter((entry) => entry.baseVersion >= version);
    }

    // --- states ----------------------------------------------------------------

    private showPageOff(cause: PageOffCause): void {
        // Nothing more is sent on this page. What is under way ends here too: no second create, no further read.
        this.cleanup.dispose();
        this.transport.dispose();
        const session = this.session;
        if (this.disposed || session === null) {
            return;
        }
        this.stopDraftTimer();
        this.registerNobody(session, cause.code);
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
        this.registerNobody(session, session.fieldOffCode);
        this.publish({
            state: "unavailable",
            markdown: null,
            plainText: this.giveUpFormatting(session),
            rewriteColumn: false,
            hints: this.withHint({ kind: "unavailable", scope: "field", code: session.fieldOffCode }),
        });
    }

    private showPlainText(session: Session, hint: TextFieldHint | null): void {
        this.stopDraftTimer();
        this.publish({
            state: "plainText",
            markdown: null,
            plainText: this.giveUpFormatting(session),
            rewriteColumn: false,
            hints: hint === null ? this.current.hints : this.withHint(hint),
        });
    }

    /**
     * Drops the Markdown of the session and answers with the plain text the
     * field goes on with: that of the user as it stands, so that nothing they
     * typed is lost with the formatting.
     */
    private giveUpFormatting(session: Session): string {
        const text = this.textOf(session);
        session.markdown = null;
        session.columnText = text;
        return text;
    }

    private showTooLong(session: Session): void {
        this.stopDraftTimer();
        session.dirty = false;
        if (this.current.state !== "tooLong") {
            // The Markdown stays the user's. It is not stored while it is too long.
            this.publish({ state: "tooLong", rewriteColumn: false });
        }
    }

    private showNotStored(session: Session, reaction: FieldReaction | null, code: string | null): void {
        const hint = this.notStoredHint(session, reaction, code);
        if (hint !== null) {
            this.publish({ hints: this.withHint(hint) });
        }
    }

    /**
     * The hint that the formatting is not stored; null while the user has not
     * changed the field. Then they asked for nothing, and `stored` of the hint
     * about the change from outside says what there is to say: this one is
     * held back until their first change. Where no draft goes out until the
     * form is loaded again, that is what it says, whatever fails after it.
     */
    private notStoredHint(session: Session, reaction: FieldReaction | null, code: string | null): NotStoredHint | null {
        const hint: NotStoredHint = session.draftsOff ?? { kind: "notStored", reaction, code };
        if (session.touched) {
            return hint;
        }
        session.heldBack = hint;
        return null;
    }

    /** Something failed that should not have. The field falls back to plain text. */
    private showError(): void {
        const session = this.session;
        if (session !== null) {
            this.showPlainText(session, { kind: "error" });
        }
    }

    /**
     * The hints once a draft of the session is the valid version: what was
     * brought in line with the column is there for everybody. Only when that
     * draft holds the Markdown as it stands is nothing unstored any more, and
     * no other version in its place.
     */
    private hintsOnceCommitted(session: Session, committed: string): readonly TextFieldHint[] {
        const current = this.isCurrent(session, committed);
        if (current) {
            // Nothing is unstored now. The next change will be, where no draft goes out any more.
            session.heldBack = session.draftsOff;
        }
        return this.current.hints
            .filter((hint) => !current || (hint.kind !== "notStored" && hint.kind !== "otherVersion"))
            .map((hint) => (hint.kind === "outsideChange" && !hint.stored ? { ...hint, stored: true } : hint));
    }

    private withHint(hint: TextFieldHint): readonly TextFieldHint[] {
        return [...this.withoutHint(hint.kind), hint];
    }

    private withoutHint(kind: TextFieldHint["kind"]): readonly TextFieldHint[] {
        return this.current.hints.filter((hint) => hint.kind !== kind);
    }

    /**
     * Whether a save of the form is to be followed by something: a draft of
     * the session still has to become the valid version, or formatting that
     * could not be stored may go out once more. A change that is waiting for
     * its moment goes out by itself, and what a second control overtook is
     * nothing that is still to be the version. Somebody who was picked and is
     * not registered yet waits for a save as well, at the latest.
     */
    private isCommitPending({ state, directory }: TextFieldSnapshot): boolean {
        const session = this.session;
        if (session === null) {
            return false;
        }
        if (this.mayRegister(session) && session.picked.isPending(directory)) {
            return true;
        }
        if (COMMITS_NOTHING.includes(state) || this.isOvertaken(session)) {
            return false;
        }
        if (awaitsAnything(session)) {
            // Not even a change of the user goes out by itself: the save is what it waits for.
            return session.dirty || session.unstored;
        }
        return this.hasOpenDraft(session) || (state !== "tooLong" && !session.dirty && this.mayGoAgain(session));
    }

    /** Tells the listener when that changed and nothing else did. */
    private refreshCommitPending(): void {
        if (this.isCommitPending(this.current) !== this.current.commitPending) {
            this.publish({});
        }
    }

    /**
     * Takes in whom the text mentions now, and what became of those who were
     * picked. The snapshot follows without a word, unless the editor has to
     * show something else for it: a hint about somebody, or that nobody can be
     * mentioned any more.
     */
    private noteDirectory(session: Session, directory: MentionDirectory): void {
        session.picked.keepOnly(directory);
        const next = this.shown({ directory });
        if (next.notTold !== this.current.notTold || next.features !== this.current.features) {
            this.publish({ directory });
            return;
        }
        this.note({ directory });
        this.refreshCommitPending();
    }

    /** Takes something into the snapshot without telling the listener. */
    private note(change: Partial<TextFieldSnapshot>): void {
        if (!this.disposed) {
            this.current = this.shown(change);
        }
    }

    /**
     * The next snapshot. What is said about people and about the settings is
     * the session's. A column without formatting shows its text as what it is:
     * no Markdown, and nothing to say about formatting.
     */
    private shown(change: Partial<TextFieldSnapshot>): TextFieldSnapshot {
        const next = { ...this.current, ...change };
        const { session } = this;
        if (session === null) {
            return next;
        }
        const { notTold } = session.picked;
        const features = this.featuresIn(session, next);
        if (isFormatted(session)) {
            return { ...next, features, notTold };
        }
        return {
            ...next,
            features,
            notTold,
            state: next.state === "formatted" ? "unformatted" : next.state,
            markdown: null,
            hints: next.hints.some(isAboutFormatting)
                ? next.hints.filter((hint) => !isAboutFormatting(hint))
                : next.hints,
        };
    }

    /** What the column is set up for, as far as it still holds in this state. While the field is read nothing changes. */
    private featuresIn(session: Session, next: TextFieldSnapshot): FieldFeatures | null {
        const { features } = session;
        if (next.state === "loading" || features === null) {
            return next.state === "loading" ? next.features : null;
        }
        const isFollowed = !NOT_FOLLOWED.includes(next.state);
        const mentions = features.mentions && !session.picked.off && isFollowed;
        const images = features.images && isFollowed;
        const shown = this.current.features;
        return shown?.formatting === features.formatting && shown.mentions === mentions && shown.images === images
            ? shown
            : { formatting: features.formatting, mentions, images };
    }

    private publish(change: Partial<TextFieldSnapshot>): void {
        if (this.disposed) {
            return;
        }
        const next = this.shown(change);
        this.current = { ...next, commitPending: this.isCommitPending(next) };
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
    private async request(session: Session, kind: RequestKind, columns: TextRow): Promise<RequestOutcome> {
        if (this.disposed || this.page.off !== null || session.fieldOff) {
            return NOT_SENT;
        }
        const outcome = await this.transport.send(kind, columns);
        if (this.disposed || this.session !== session) {
            // The field was left meanwhile. What is still to be sent for it keeps to the answer.
            lockAfter(session, kind, outcome, this.scheduler.now());
        }
        return outcome;
    }

    /** How the controller sends for the field it holds. */
    private sendFor(session: Session): Send {
        return (kind, columns) => this.request(session, kind, columns);
    }

    /**
     * Runs a task after everything this controller began before it in this
     * loading of the form, and in the queue of the field, so that requests of
     * one field never overlap. A task that throws ends in plain text, not in a
     * rejection.
     *
     * @param saves The task stores or commits. `opened` waits for such tasks.
     */
    private enqueue(task: () => Promise<void>, saves = false): Promise<void> {
        const epoch = this.epoch;
        const work = this.work;
        if (saves) {
            work.saving += 1;
        }
        const run = async (): Promise<void> => {
            try {
                const session = this.session;
                if (this.disposed || session === null) {
                    return;
                }
                try {
                    await this.page.queueOf(this.keyOf(session)).enqueue(task);
                } catch {
                    if (this.alive(epoch)) {
                        this.showError();
                    }
                }
            } finally {
                if (saves) {
                    work.saving -= 1;
                }
            }
        };
        work.last = work.last.then(run);
        this.keepTrackOf(work.last);
        return work.last;
    }

    /** `whenIdle` waits for it. */
    private keepTrackOf(task: Promise<void>): void {
        this.tasks = Promise.all([this.tasks, task]).then(() => undefined);
    }

    /** The queue of the field a session is about. */
    private keyOf(session: Session): string {
        return this.queueKey(session.column, session.recordId ?? session.draftId);
    }

    /**
     * Under what the page keeps who was picked in a field: the record's id from
     * the moment the form says it. Two controls of a record that is not saved
     * have a preliminary id each: for this it has none.
     */
    private pickedKeyOf(session: Session): string {
        return this.queueKey(session.column, session.recordId ?? session.saves[0]?.recordId ?? null);
    }

    /** The queue of a field: the record's, or that of its preliminary id while it is not saved. */
    private queueKey(column: HostColumn, id: string | null): string {
        return `${column.recordTable}|${id ?? ""}|${column.sourceField}`;
    }
}
