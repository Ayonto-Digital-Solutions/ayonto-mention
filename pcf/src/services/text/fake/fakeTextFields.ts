/**
 * Fields with versions, drafts and mentions, for tests: what the plug-in makes
 * of `field.read`, `draft.save`, `draft.commit`, `draft.bind` and
 * `mention.register` when they follow each other.
 *
 * `FakeTextWebApi` stands in for the platform and is told every answer. That
 * is enough for one request. For a course of many the answers have to fit each
 * other: a commit on top of an old version has to be refused, and a reading
 * catches up a commit that is still outstanding. A mention is registered once
 * for as long as the person stands in the versions of the field, and that time
 * ends with the version that does not name them any more. If none ever did, the
 * next registration ends it. This keeps the host columns, the versions, the
 * drafts and the mentions, and answers as the contract says, with its checks in
 * its order (docs/v2-data-contract.de.md, sections 6.6, 6.8, 6.9, 8.2 and 10.1).
 *
 * It has no rights: everybody may read and write every record. Nothing expires,
 * no limit counts, nobody is sent anything, and every column uses the tool;
 * what `settings.read` says is still the test's to tell. Not part of the
 * shipped bundle.
 */
import { PLAIN_TEXT_RULES_VERSION, withinLengthLimit } from "../../../domain/plainText";
import { plainTextHash } from "../../../domain/plainTextHash";
import { COLUMN, FIELD_STATE_PLAIN, MENTION_OUTCOME } from "../contract";
import type { MentionDirectory } from "../../../domain/mentionTypes";
import type { TextRow } from "../webApi";
import type { FakeClock } from "./fakeClock";
import type { FakeAnswer, FakeRequest, FakeTextWebApi } from "./fakeTextWebApi";

/** How much younger than the save of a record a draft may be that is taken for it (`adoptionGraceSeconds`). */
export const ADOPTION_GRACE_SECONDS = 120;

/** How long a mention no version ever named goes on, in hours (`unlistedMentionHours`). */
export const UNLISTED_MENTION_HOURS = 24;

/** How many open mentions of a field an adoption looks at (`openMentionsSeen`). The next one sees to the rest. */
export const OPEN_MENTIONS_SEEN = 200;

/** Who the plug-in itself writes as. */
export const SYSTEM_USER = "99999999-9999-4999-8999-999999999999";

/** A valid version of a field, as it was written. */
export interface FakeVersion {
    readonly version: number;
    readonly markdown: string;
    readonly plainHash: string;
    readonly data: string;
    readonly rulesVersion: number;
    readonly actorUserId: string;
    readonly savedOn: number;
}

export interface FakeDraft {
    readonly markdown: string;
    readonly plainHash: string;
    readonly data: string;
    readonly rulesVersion: number;
    readonly sequence: number;
    /** The version the draft is based on; null when it names none. */
    readonly version: number | null;
    readonly user: string;
    readonly savedOn: number;
}

/** The time in which a person is mentioned in a field: from the registration to the version that does not name them. */
export interface FakeEpisode {
    readonly eventId: string;
    readonly episode: number;
    readonly userId: string;
    /** Who registered them. */
    readonly actorUserId: string;
    readonly requestedOn: number;
    readonly isOpen: boolean;
}

interface HostRecord {
    /** The bound column as it is stored. */
    text: string;
    readonly createdBy: string;
    readonly createdOn: number;
}

const EMPTY_DIRECTORY = JSON.stringify({ directory: [] });

function textOf(row: TextRow, column: string): string {
    const value = row[column];
    return typeof value === "string" ? value : "";
}

function numberOf(row: TextRow, column: string): number | null {
    const value = row[column];
    return typeof value === "number" ? value : null;
}

/** Whom `ayonto_data` names. */
function directoryOf(data: string): MentionDirectory {
    return (JSON.parse(data) as { directory: MentionDirectory }).directory;
}

function names(data: string, userId: string): boolean {
    return directoryOf(data).some((entry) => entry.userId === userId);
}

/** The table keeps no part of a second. */
function wholeSeconds(time: number): number {
    return Math.floor(time / 1000);
}

/** A time as the plug-in writes it: UTC, in whole seconds. */
function timeText(time: number): string {
    return new Date(time).toISOString().replace(/\.\d+Z$/, "Z");
}

function done(result: NonNullable<FakeAnswer["result"]>, markdown?: string): FakeAnswer {
    return {
        outcome: "done",
        result,
        ...(markdown === undefined ? {} : { outputColumns: { [COLUMN.markdown]: markdown === "" ? null : markdown } }),
    };
}

function rejected(code: string, result?: FakeAnswer["result"]): FakeAnswer {
    return { outcome: "rejected", code, ...(result === undefined ? {} : { result }) };
}

export class FakeTextFields {
    /** Every version that was ever written, by field, the oldest first. */
    private readonly versions = new Map<string, FakeVersion[]>();
    private readonly drafts = new Map<string, FakeDraft>();
    private readonly records = new Map<string, HostRecord>();
    /** Every episode there ever was, by field, the oldest first. */
    private readonly episodes = new Map<string, FakeEpisode[]>();
    private registered = 0;
    /** The readings whose create was worked on. What follows for them only works out the answer. */
    private readonly read = new Set<string>();

    constructor(
        private readonly api: FakeTextWebApi,
        private readonly clock: FakeClock
    ) {
        api.answerAlways("field.read", (request) => this.fieldRead(request))
            .answerAlways("draft.save", (request) => this.draftSave(request))
            .answerAlways("draft.commit", (request) => this.draftCommit(request))
            .answerAlways("draft.bind", (request) => this.draftBind(request))
            .answerAlways("mention.register", (request) => this.mentionRegister(request));
    }

    // --- what a test does and asks ---------------------------------------------

    /** The form saves: the record is created if it is not there, and its column holds the text. */
    save(recordId: string, text: string, user = this.api.caller, createdOn = this.clock.now()): this {
        const record = this.records.get(recordId);
        if (record === undefined) {
            this.records.set(recordId, { text, createdBy: user, createdOn });
        } else {
            record.text = text;
        }
        return this;
    }

    /** Writes the next version of a field, as somebody who committed it. Without Markdown it is one without formatting. */
    putVersion(
        field: FakeField,
        markdown: string,
        plainText: string,
        user = this.api.caller,
        directory: MentionDirectory = []
    ): this {
        this.write(field, { ...newContent(markdown, plainText, directory), actorUserId: user });
        return this;
    }

    /** Puts a version into the table as it is. */
    setVersion(field: FakeField, version: FakeVersion): this {
        this.versions.set(fieldKey(field), [...this.versionsOf(field), version]);
        return this;
    }

    /** Puts a draft into the table as it is: one of the record, or one of a record that is not saved. */
    setDraft(row: TextRow, draft: FakeDraft): this {
        const isBound = textOf(row, COLUMN.recordId) !== "";
        this.drafts.set(isBound ? draftKey(fieldOf(row), draft.user) : unboundKey(draft.user, row), draft);
        return this;
    }

    /** The text the stored column holds; null when there is no such record. */
    columnOf(recordId: string): string | null {
        return this.records.get(recordId)?.text ?? null;
    }

    versionsOf(field: FakeField): readonly FakeVersion[] {
        return this.versions.get(fieldKey(field)) ?? [];
    }

    /** The last version of a field; null when it has none. Whether it belongs to the column is another question. */
    versionOf(field: FakeField): FakeVersion | null {
        return this.versionsOf(field).at(-1) ?? null;
    }

    /** Whom the last version of a field names. */
    directoryOf(field: FakeField): MentionDirectory {
        const version = this.versionOf(field);
        return version === null ? [] : directoryOf(version.data);
    }

    /** Puts an episode into the table as it is. */
    setEpisode(field: FakeField, episode: FakeEpisode): this {
        this.episodes.set(fieldKey(field), [...this.episodesOf(field), episode]);
        return this;
    }

    /** The episodes of a field, or those of one person in it, the oldest first. */
    episodesOf(field: FakeField, userId?: string): readonly FakeEpisode[] {
        const all = this.episodes.get(fieldKey(field)) ?? [];
        return userId === undefined ? all : all.filter((episode) => episode.userId === userId);
    }

    draftOf(field: FakeField, user = this.api.caller): FakeDraft | null {
        return this.drafts.get(draftKey(field, user)) ?? null;
    }

    /** The drafts of records that are not saved, of one user. */
    unboundDrafts(user = this.api.caller): readonly FakeDraft[] {
        return [...this.drafts].filter(([key]) => key.startsWith(unboundPrefix(user))).map(([, draft]) => draft);
    }

    // --- the requests ------------------------------------------------------------

    private draftSave(request: FakeRequest): FakeAnswer {
        const { row } = request;
        const recordId = textOf(row, COLUMN.recordId);
        const field = fieldOf(row);
        const record = this.records.get(recordId);
        if (recordId !== "" && record === undefined) {
            return rejected("HOST_NOT_READABLE");
        }
        const markdown = textOf(row, COLUMN.markdown);
        if (!withinLengthLimit(markdown)) {
            return rejected("MARKDOWN_TOO_LONG");
        }
        const key = record === undefined ? unboundKey(this.api.caller, row) : draftKey(field, this.api.caller);
        const sequence = numberOf(row, COLUMN.sequence) ?? 0;
        const stored = this.drafts.get(key);
        if (stored !== undefined && sequence <= stored.sequence) {
            return rejected("DRAFT_OUTDATED", { sequence: stored.sequence });
        }
        const plainHash = textOf(row, COLUMN.plainHash);
        const matchesStored = record !== undefined && plainHash === plainTextHash(record.text);
        if (record !== undefined && !matchesStored && stored !== undefined && this.isAdoptable(field, stored, record)) {
            // The draft of the saved text is about to be overwritten: it becomes the version first.
            this.write(field, { ...stored, actorUserId: stored.user });
        }
        this.drafts.set(key, {
            markdown,
            plainHash,
            data: textOf(row, COLUMN.data) || EMPTY_DIRECTORY,
            rulesVersion: numberOf(row, COLUMN.rulesVersion) ?? PLAIN_TEXT_RULES_VERSION,
            sequence,
            version: numberOf(row, COLUMN.version),
            user: this.api.caller,
            savedOn: this.clock.now(),
        });
        return done({
            matchesStored,
            expiresOn: timeText(this.clock.now()),
            sequence,
        });
    }

    private draftCommit(request: FakeRequest): FakeAnswer {
        const { row } = request;
        const field = fieldOf(row);
        const record = this.records.get(field.recordId);
        if (record === undefined) {
            return rejected("HOST_NOT_READABLE");
        }
        if (!withinLengthLimit(record.text)) {
            return rejected("MARKDOWN_TOO_LONG");
        }
        const key = draftKey(field, this.api.caller);
        const draft = this.drafts.get(key);
        if (draft === undefined) {
            return rejected("DRAFT_NOT_FOUND");
        }
        const sequence = numberOf(row, COLUMN.sequence);
        if (sequence !== null && sequence !== draft.sequence) {
            return rejected("DRAFT_OUTDATED", { sequence: draft.sequence });
        }
        if (numberOf(row, COLUMN.version) !== draft.version) {
            return rejected("VERSION_CONFLICT");
        }
        if (draft.plainHash !== plainTextHash(record.text)) {
            return rejected("HASH_MISMATCH");
        }
        if (!this.isVersionCurrent(field, draft, record)) {
            return rejected("VERSION_CONFLICT");
        }
        return done({ version: this.adopt(field, key, draft) });
    }

    private draftBind(request: FakeRequest): FakeAnswer {
        const { row } = request;
        const field = fieldOf(row);
        const record = this.records.get(field.recordId);
        if (record === undefined) {
            return rejected("HOST_NOT_READABLE");
        }
        const from = unboundKey(this.api.caller, row);
        const draft = this.drafts.get(from);
        if (draft === undefined) {
            return rejected("DRAFT_NOT_FOUND");
        }
        const key = draftKey(field, this.api.caller);
        const commits = this.isAdoptable(field, draft, record);
        this.drafts.delete(from);
        if (commits) {
            // A draft of the user that lies at the record is deleted, whatever its number.
            return done({ bound: true, committed: true, version: this.adopt(field, key, draft), images: 0 });
        }
        this.drafts.set(key, draft);
        return done({ bound: true, committed: false, version: 0, images: 0 });
    }

    /** Without the checks of the person and without the limits: whoever is named can be told. */
    private mentionRegister(request: FakeRequest): FakeAnswer {
        const field = fieldOf(request.row);
        const userId = textOf(request.row, COLUMN.recipientUserId);
        if (!this.records.has(field.recordId)) {
            return rejected("HOST_NOT_READABLE");
        }
        const mine = this.episodesOf(field, userId);
        const open = mine.find((episode) => episode.isOpen);
        if (open !== undefined) {
            if (!this.isOver(field, open)) {
                const { eventId, episode } = open;
                return done({ eventId, episode, outcome: MENTION_OUTCOME.duplicate });
            }
            this.close(field, (episode) => episode === open);
        }
        this.registered += 1;
        const eventId = `eeeeeeee-eeee-4eee-8eee-${String(this.registered).padStart(12, "0")}`;
        const episode = Math.max(0, ...mine.map((entry) => entry.episode)) + 1;
        this.setEpisode(field, {
            eventId,
            episode,
            userId,
            actorUserId: this.api.caller,
            requestedOn: this.clock.now(),
            isOpen: true,
        });
        return done({ eventId, episode, outcome: MENTION_OUTCOME.created });
    }

    private fieldRead(request: FakeRequest): FakeAnswer {
        const field = fieldOf(request.row);
        const record = this.records.get(field.recordId);
        if (record === undefined) {
            return rejected("HOST_NOT_READABLE");
        }
        const isLong = !withinLengthLimit(record.text);
        if (!this.read.has(request.id)) {
            // At create: what is outstanding is caught up. The answer is worked out at every retrieve.
            this.read.add(request.id);
            if (!isLong) {
                this.catchUp(field, record);
            }
        }
        if (isLong) {
            return done({ state: "oversize" });
        }
        const storedHash = plainTextHash(record.text);
        const version = this.versionOf(field);
        const draftSequence = this.draftOf(field)?.sequence ?? 0;
        const fits = version?.plainHash === storedHash;
        const directory = version === null ? [] : directoryOf(version.data);
        if (version?.markdown === "" && record.text !== "" && directory.length > 0) {
            // No formatting, whether it belongs to the text or not: whoever is named is known all the same.
            return done({
                state: FIELD_STATE_PLAIN,
                version: version.version,
                rulesVersion: version.rulesVersion,
                storedHash,
                modifiedOn: timeText(version.savedOn),
                directory,
                draftSequence,
            });
        }
        if (version === null || (version.markdown === "" && (!fits || record.text !== ""))) {
            return done({ state: "none", version: version?.version ?? 0, storedHash, draftSequence });
        }
        return done(
            {
                state: fits ? "current" : "stale",
                version: version.version,
                rulesVersion: version.rulesVersion,
                storedHash,
                actorUserId: version.actorUserId,
                modifiedOn: timeText(version.savedOn),
                directory,
                withheld: false,
                draftSequence,
            },
            version.markdown
        );
    }

    // --- the rules ---------------------------------------------------------------

    /** The adoption rule of section 6.6, but for the rights: everybody may write here. */
    private isAdoptable(field: FakeField, draft: FakeDraft, record: HostRecord): boolean {
        return (
            withinLengthLimit(record.text) &&
            draft.plainHash === plainTextHash(record.text) &&
            this.isVersionCurrent(field, draft, record)
        );
    }

    /** Condition 3 of the adoption: no version belongs to the text, or it is the one the draft is based on. */
    private isVersionCurrent(field: FakeField, draft: FakeDraft, record: HostRecord): boolean {
        const version = this.versionOf(field);
        return version?.plainHash !== plainTextHash(record.text) || version.version === draft.version;
    }

    /** The late adoption of section 6.9, in its four steps. */
    private catchUp(field: FakeField, record: HostRecord): void {
        const version = this.versionOf(field);
        const hash = plainTextHash(record.text);
        if (version?.plainHash === hash) {
            return;
        }
        const holdsSomething = version !== null && (version.markdown !== "" || directoryOf(version.data).length > 0);
        if (record.text === "" && holdsSomething) {
            this.write(field, {
                markdown: "",
                plainHash: hash,
                data: EMPTY_DIRECTORY,
                rulesVersion: PLAIN_TEXT_RULES_VERSION,
                actorUserId: SYSTEM_USER,
            });
            return;
        }
        const newest = [...this.drafts]
            .filter(([key, draft]) => key.startsWith(`${fieldKey(field)}|`) && draft.plainHash === hash)
            .sort(([, one], [, other]) => other.savedOn - one.savedOn)[0];
        if (newest !== undefined) {
            this.adopt(field, newest[0], newest[1]);
            return;
        }
        if (version !== null || record.text === "") {
            return;
        }
        const unbound = [...this.drafts].filter(
            ([key, draft]) =>
                key.startsWith(unboundPrefix(record.createdBy)) &&
                key.endsWith(`|${field.recordTable}|${field.sourceField}`) &&
                draft.plainHash === hash
        );
        const only = unbound.length === 1 ? unbound[0] : undefined;
        if (only !== undefined && only[1].savedOn <= record.createdOn + ADOPTION_GRACE_SECONDS * 1000) {
            this.adopt(field, only[0], only[1]);
        }
    }

    private adopt(field: FakeField, key: string, draft: FakeDraft): number {
        const version = this.write(field, { ...draft, actorUserId: draft.user });
        this.drafts.delete(key);
        return version;
    }

    private write(field: FakeField, content: Omit<FakeVersion, "version" | "savedOn">): number {
        const { markdown, plainHash, data, rulesVersion, actorUserId } = content;
        const all = this.versionsOf(field);
        const replaced = all.at(-1);
        const version = (replaced?.version ?? 0) + 1;
        const savedOn = this.clock.now();
        this.closeEpisodes(field, replaced?.data ?? EMPTY_DIRECTORY, data);
        this.versions.set(fieldKey(field), [
            ...all,
            { version, markdown, plainHash, data, rulesVersion, actorUserId, savedOn },
        ]);
        return version;
    }

    /**
     * What a new version ends (section 8.2): the episodes of everybody it does
     * not name, where the version before it named them, or where they were
     * registered so long ago that no draft can name them any more.
     */
    private closeEpisodes(field: FakeField, before: string, after: string): void {
        const ends = (episode: FakeEpisode): boolean =>
            !names(after, episode.userId) && (names(before, episode.userId) || this.isUnlistedForLong(episode));
        const seen = new Set(
            this.episodesOf(field)
                .filter((episode) => episode.isOpen)
                .slice(0, OPEN_MENTIONS_SEEN)
        );
        this.close(field, (episode) => seen.has(episode) && ends(episode));
    }

    /**
     * Whether an open episode is over although no version ended it (section 10.1):
     * the last one does not name the person, and it was written after the
     * registration by who registered them, or that was too long ago. A field
     * without a version names nobody.
     */
    private isOver(field: FakeField, episode: FakeEpisode): boolean {
        const version = this.versionOf(field);
        if (version !== null && names(version.data, episode.userId)) {
            return false;
        }
        const isTakenOut =
            version?.actorUserId === episode.actorUserId &&
            wholeSeconds(version.savedOn) > wholeSeconds(episode.requestedOn);
        return isTakenOut || this.isUnlistedForLong(episode);
    }

    private isUnlistedForLong({ requestedOn }: FakeEpisode): boolean {
        return wholeSeconds(this.clock.now()) - wholeSeconds(requestedOn) > UNLISTED_MENTION_HOURS * 3_600;
    }

    private close(field: FakeField, ends: (episode: FakeEpisode) => boolean): void {
        this.episodes.set(
            fieldKey(field),
            this.episodesOf(field).map((episode) => (ends(episode) ? { ...episode, isOpen: false } : episode))
        );
    }
}

function newContent(
    markdown: string,
    plainText: string,
    directory: MentionDirectory
): Pick<FakeDraft, "markdown" | "plainHash" | "data" | "rulesVersion"> {
    return {
        markdown,
        plainHash: plainTextHash(plainText),
        data: JSON.stringify({ directory }),
        rulesVersion: PLAIN_TEXT_RULES_VERSION,
    };
}

/** A column of a saved record. */
export interface FakeField {
    readonly recordTable: string;
    readonly recordId: string;
    readonly sourceField: string;
}

function fieldOf(row: TextRow): FakeField {
    return {
        recordTable: textOf(row, COLUMN.recordTable),
        recordId: textOf(row, COLUMN.recordId),
        sourceField: textOf(row, COLUMN.sourceField),
    };
}

function fieldKey(field: FakeField): string {
    return `d|${field.recordTable}|${field.recordId}|${field.sourceField}`;
}

function draftKey(field: FakeField, user: string): string {
    return `${fieldKey(field)}|${user}`;
}

function unboundPrefix(user: string): string {
    return `dn|${user}|`;
}

function unboundKey(user: string, row: TextRow): string {
    const field = fieldOf(row);
    return `${unboundPrefix(user)}${textOf(row, COLUMN.draftId)}|${field.recordTable}|${field.sourceField}`;
}
