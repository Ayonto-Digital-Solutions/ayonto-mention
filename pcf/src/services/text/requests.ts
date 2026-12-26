/**
 * The requests in the control's own terms: what goes into the row of each kind,
 * and what its result means.
 *
 * The transport checks that a result carries every field of its case. Here a
 * result is read into the few values the control uses, and a field that is
 * there but is not what the contract says it is — a text where a number
 * belongs — makes the whole result unusable. Such a request counts as one that
 * has no result, like an incomplete one.
 */
import type { MentionDirectory, MentionPerson } from "../../domain/mentionTypes";
import { PLAIN_TEXT_RULES_VERSION, canonicalMarkdown } from "../../domain/plainText";
import {
    CLEANUP_STATE_RUNNING,
    COLUMN,
    FIELD_STATE_PLAIN,
    MENTION_OUTCOME,
    SETTINGS_MARKDOWN_FIELD,
    SETTINGS_WITHOUT_MARKDOWN,
    UNKNOWN_FIELD_STATE_COUNTS_AS,
} from "./contract";
import type { JsonObject, RequestOutcome } from "./transport";
import type { TextRow } from "./webApi";

/** The host column a field of a form is bound to. */
export interface HostColumn {
    /** Logical name of the host table, lower case. */
    readonly recordTable: string;
    /** Logical name of the host column, lower case. */
    readonly sourceField: string;
}

/** A field of a saved record. */
export interface HostField extends HostColumn {
    /** Id of the host record, lower case and without braces. */
    readonly recordId: string;
}

type Done = Extract<RequestOutcome, { kind: "done" }>;

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

/** How a request ended, and its result once it was read; null when it was not done or has none that can be read. */
export interface ReadOutcome<T> {
    readonly outcome: RequestOutcome;
    readonly value: T | null;
}

/**
 * Reads the outcome of a request into the control's terms. A request that was
 * done but whose result cannot be read ends as one without a result.
 */
export function readOutcome<T>(
    outcome: RequestOutcome,
    read: (done: Done) => T | null
): ReadOutcome<T> {
    if (outcome.kind !== "done") {
        return { outcome, value: null };
    }
    const value = read(outcome);
    return value === null ? { outcome: { kind: "failed", cause: "incomplete" }, value } : { outcome, value };
}

// --- settings.read -----------------------------------------------------------

export function settingsReadColumns(column: HostColumn): TextRow {
    return {
        [COLUMN.recordTable]: column.recordTable,
        [COLUMN.sourceField]: column.sourceField,
    };
}

/** What the control takes from the settings of a column. */
export interface ColumnSettings {
    /** Whether the column uses the tool. */
    readonly enabled: boolean;
    /** Whether its text is formatted. */
    readonly formatting: boolean;
    /** Whether people can be mentioned in it. */
    readonly mentions: boolean;
    /** Whether images can be added to it. Never without formatting: only Markdown can hold one. */
    readonly images: boolean;
    /** How long after a person was picked they are registered, unless the form is saved or the field is left before. */
    readonly graceSeconds: number;
    /** Whether a clean-up run is due. `overdue` is not looked at before M3. */
    readonly cleanupDue: boolean;
}

/**
 * Whether the column is formatted and whether people can be mentioned in it.
 * A plug-in of 2.0 does not say the one, and what it says about the other does
 * not count: it does not answer `mention.register`.
 */
function readFeatures(markdown: unknown, mentions: Record<string, unknown>): Pick<ColumnSettings, "formatting" | "mentions"> | null {
    if (markdown === undefined) {
        return { formatting: SETTINGS_WITHOUT_MARKDOWN.markdown, mentions: SETTINGS_WITHOUT_MARKDOWN.mentions };
    }
    return isObject(markdown) && typeof markdown.enabled === "boolean" && typeof mentions.enabled === "boolean"
        ? { formatting: markdown.enabled, mentions: mentions.enabled }
        : null;
}

/**
 * Whether images can be added. A plug-in that does not say so has none, and an
 * answer nobody can read is no reason to do without everything else.
 */
function readImages(images: unknown): boolean {
    return isObject(images) && images.enabled === true;
}

export function readSettings(done: Done): ColumnSettings | null {
    const { enabled, cleanup, mentions } = done.result;
    if (typeof enabled !== "boolean" || !isObject(cleanup) || typeof cleanup.due !== "boolean" || !isObject(mentions)) {
        return null;
    }
    const features = readFeatures(done.result[SETTINGS_MARKDOWN_FIELD], mentions);
    const { graceSeconds } = mentions;
    if (features === null || (features.mentions && !isCount(graceSeconds))) {
        return null;
    }
    // A plug-in of 2.0 does not know how an image is written, whatever its settings say.
    const images = done.result[SETTINGS_MARKDOWN_FIELD] !== undefined && features.formatting && readImages(done.result.images);
    // Where nobody can be mentioned nobody waits for the time either.
    return { enabled, ...features, images, graceSeconds: isCount(graceSeconds) ? graceSeconds : 0, cleanupDue: cleanup.due };
}

// --- field.read --------------------------------------------------------------

export function fieldReadColumns(field: HostField): TextRow {
    return {
        [COLUMN.recordTable]: field.recordTable,
        [COLUMN.recordId]: field.recordId,
        [COLUMN.sourceField]: field.sourceField,
    };
}

/**
 * What `field.read` says about a field.
 *
 * `version`:   a valid version exists; `stale` is true when it does not belong
 *              to the plain text the caller sees and is to be brought in line.
 * `withheld`:  there is a version that does not belong to the plain text, and
 *              the caller may not write: its Markdown is not handed out.
 * `plain`:     the version has no formatting and names people. Whether it
 *              belongs to the plain text is not said.
 * `none`:      there is no version to show. `baseVersion` still names the
 *              number of the field state the next draft is based on.
 * `oversize`:  the plain text is longer than the limit; nothing else is said.
 */
export type FieldReading =
    | {
          readonly state: "version";
          readonly stale: boolean;
          readonly markdown: string;
          readonly baseVersion: number;
          readonly rulesVersion: number;
          readonly actorUserId: string;
          readonly directory: MentionDirectory;
          readonly draftSequence: number;
          /**
           * Hash of the plain text the plug-in sees in the column; null when
           * the result names none that can be compared.
           */
          readonly storedHash: string | null;
      }
    | { readonly state: "withheld" }
    | {
          readonly state: "plain" | "none";
          readonly baseVersion: number;
          /** Whom the version names: nobody where there is none. */
          readonly directory: MentionDirectory;
          readonly draftSequence: number;
          readonly storedHash: string | null;
      }
    | { readonly state: "oversize" };

/**
 * The directory of a result, each entry with the two members it has and no
 * other: the plug-in refuses a draft whose entries hold anything else, and that
 * would turn the page off. Null when it is no directory.
 */
function readDirectory(value: unknown): MentionDirectory | null {
    if (!Array.isArray(value)) {
        return null;
    }
    const directory: MentionPerson[] = [];
    for (const entry of value as readonly unknown[]) {
        if (!isObject(entry) || typeof entry.name !== "string" || typeof entry.userId !== "string") {
            return null;
        }
        directory.push({ name: entry.name, userId: entry.userId });
    }
    return directory;
}

export function readField(done: Done): FieldReading | null {
    const result = done.result;
    const state = result.state;
    if (typeof state !== "string") {
        return null;
    }
    if (state === "oversize") {
        return { state: "oversize" };
    }
    if (state === "stale" && result.withheld === true) {
        return { state: "withheld" };
    }
    if (state === "current" || state === "stale") {
        const { version, rulesVersion, actorUserId, draftSequence, storedHash } = result;
        const directory = readDirectory(result.directory);
        if (
            !isCount(version) ||
            !isCount(rulesVersion) ||
            !isCount(draftSequence) ||
            typeof actorUserId !== "string" ||
            directory === null
        ) {
            return null;
        }
        return {
            state: "version",
            stale: state === "stale",
            // A column can come back with "\r\n". In here it has the form drafts are sent in, so the two compare.
            markdown: canonicalMarkdown(done.outputColumns[COLUMN.markdown] ?? ""),
            baseVersion: version,
            rulesVersion,
            actorUserId,
            directory,
            draftSequence,
            storedHash: typeof storedHash === "string" ? storedHash : null,
        };
    }
    // `plain`, `none`, and every state the control does not know, which counts as `none`.
    const { version, draftSequence, storedHash } = result;
    const isPlain = state === FIELD_STATE_PLAIN;
    const directory = isPlain ? readDirectory(result.directory) : [];
    if (!isCount(version) || !isCount(draftSequence) || directory === null) {
        return null;
    }
    return {
        state: isPlain ? FIELD_STATE_PLAIN : UNKNOWN_FIELD_STATE_COUNTS_AS,
        baseVersion: version,
        directory,
        draftSequence,
        storedHash: typeof storedHash === "string" ? storedHash : null,
    };
}

// --- draft.save --------------------------------------------------------------

export interface DraftToSave extends HostColumn {
    /** The saved record the draft belongs to; null for a record that is not saved yet. */
    readonly recordId: string | null;
    /** The id drafts of a record that is not saved yet run under. Used only without `recordId`. */
    readonly draftId: string | null;
    /** Hash of the plain text of this Markdown. */
    readonly plainHash: string;
    /** Sequence number of this save, 1 or more. */
    readonly sequence: number;
    /** Version of the field state the draft is based on; 0 when none is known. */
    readonly baseVersion: number;
    /** The Markdown; null for a column without formatting, whose draft holds none. */
    readonly markdown: string | null;
    readonly directory: MentionDirectory;
}

/**
 * The value of `ayonto_data` of a draft: the directory, as JSON without white
 * space. An entry has the two members the contract names, whatever else a
 * person carries: the plug-in refuses anything more.
 */
export function draftData(directory: MentionDirectory): string {
    return JSON.stringify({ directory: directory.map(({ name, userId }) => ({ name, userId })) });
}

export function draftSaveColumns(draft: DraftToSave): TextRow {
    const row: TextRow = {
        [COLUMN.recordTable]: draft.recordTable,
        [COLUMN.sourceField]: draft.sourceField,
        [COLUMN.plainHash]: draft.plainHash,
        [COLUMN.sequence]: draft.sequence,
        [COLUMN.rulesVersion]: PLAIN_TEXT_RULES_VERSION,
        [COLUMN.data]: draftData(draft.directory),
    };
    // One of the two, never both: the saved record wins.
    if (draft.recordId !== null) {
        row[COLUMN.recordId] = draft.recordId;
    } else if (draft.draftId !== null) {
        row[COLUMN.draftId] = draft.draftId;
    }
    // A base version of 0 cannot be sent. Leaving it out says: no field state known.
    if (draft.baseVersion > 0) {
        row[COLUMN.version] = draft.baseVersion;
    }
    // Without the column there is no formatting. For Markdown that is so of an empty text alone.
    if (draft.markdown !== null && draft.markdown.length > 0) {
        row[COLUMN.markdown] = draft.markdown;
    }
    return row;
}

export interface SavedDraft {
    /** Whether the hash belongs to the stored plain text: the draft can be committed at once. */
    readonly matchesStored: boolean;
    /** The sequence number that was stored. */
    readonly sequence: number;
}

export function readSavedDraft(done: Done): SavedDraft | null {
    const { matchesStored, sequence } = done.result;
    if (typeof matchesStored !== "boolean" || !isCount(sequence)) {
        return null;
    }
    return { matchesStored, sequence };
}

/** The sequence number a rejection with `DRAFT_OUTDATED` reports, or null when it reports none. */
export function storedSequenceOf(outcome: RequestOutcome): number | null {
    if (outcome.kind !== "rejected") {
        return null;
    }
    const sequence = outcome.result.sequence;
    return isCount(sequence) ? sequence : null;
}

// --- draft.commit ------------------------------------------------------------

export interface DraftToCommit extends HostField {
    /** The same base version the draft was saved with; 0 when none is known. */
    readonly baseVersion: number;
    /** Sequence number of the save that is to become the valid version. */
    readonly sequence: number;
}

export function draftCommitColumns(draft: DraftToCommit): TextRow {
    const row: TextRow = {
        [COLUMN.recordTable]: draft.recordTable,
        [COLUMN.recordId]: draft.recordId,
        [COLUMN.sourceField]: draft.sourceField,
        [COLUMN.sequence]: draft.sequence,
    };
    if (draft.baseVersion > 0) {
        row[COLUMN.version] = draft.baseVersion;
    }
    return row;
}

/** The number of the new version, or null when the result names none. */
export function readCommittedVersion(done: Done): number | null {
    const version = done.result.version;
    return isCount(version) ? version : null;
}

// --- draft.bind --------------------------------------------------------------

export function draftBindColumns(field: HostField, draftId: string): TextRow {
    return {
        [COLUMN.recordTable]: field.recordTable,
        [COLUMN.recordId]: field.recordId,
        [COLUMN.sourceField]: field.sourceField,
        [COLUMN.draftId]: draftId,
    };
}

export interface BoundDraft {
    /** Whether the draft became the valid version while it was bound. */
    readonly committed: boolean;
    /** Number of that version; 0 when it did not. */
    readonly version: number;
}

export function readBoundDraft(done: Done): BoundDraft | null {
    const { committed, version } = done.result;
    if (typeof committed !== "boolean" || !isCount(version)) {
        return null;
    }
    return { committed, version };
}

// --- mention.register --------------------------------------------------------

export function mentionRegisterColumns(field: HostField, userId: string): TextRow {
    return {
        [COLUMN.recordTable]: field.recordTable,
        [COLUMN.recordId]: field.recordId,
        [COLUMN.sourceField]: field.sourceField,
        [COLUMN.recipientUserId]: userId,
    };
}

export interface Registration {
    /** Id of the time in which the person is mentioned in the field. */
    readonly eventId: string;
    /** False when the person had been registered before: then nothing was sent again. */
    readonly isNew: boolean;
}

export function readRegistration(done: Done): Registration | null {
    const { eventId, outcome } = done.result;
    if (typeof eventId !== "string" || (outcome !== MENTION_OUTCOME.created && outcome !== MENTION_OUTCOME.duplicate)) {
        return null;
    }
    return { eventId, isNew: outcome === MENTION_OUTCOME.created };
}

// --- cleanup.run -------------------------------------------------------------

/** Whether a clean-up call asks for another one: its run is not finished. */
export function cleanupWantsAnotherCall(done: Done): boolean {
    return done.result.state === CLEANUP_STATE_RUNNING;
}
