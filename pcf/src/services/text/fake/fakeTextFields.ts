/**
 * Fields with versions and drafts, for tests: what the plug-in makes of
 * `field.read`, `draft.save`, `draft.commit` and `draft.bind` when they follow
 * each other.
 *
 * `FakeTextWebApi` stands in for the platform and is told every answer. That
 * is enough for one request. For a course of many the answers have to fit each
 * other: a commit on top of an old version has to be refused, and a reading
 * catches up a commit that is still outstanding. This keeps the host columns,
 * the versions and the drafts, and answers as the contract says, with its
 * checks in its order (docs/v2-data-contract.de.md, sections 6.6, 6.8 and 6.9).
 *
 * It has no rights: everybody may read and write every record. Nothing expires,
 * no limit counts, and every column uses the tool; what `settings.read` says
 * is still the test's to tell. Not part of the shipped bundle.
 */
import { PLAIN_TEXT_RULES_VERSION, withinLengthLimit } from "../../../domain/plainText";
import { plainTextHash } from "../../../domain/plainTextHash";
import { COLUMN } from "../contract";
import type { TextRow } from "../webApi";
import type { FakeClock } from "./fakeClock";
import type { FakeAnswer, FakeRequest, FakeTextWebApi } from "./fakeTextWebApi";

/** How much younger than the save of a record a draft may be that is taken for it (`adoptionGraceSeconds`). */
export const ADOPTION_GRACE_SECONDS = 120;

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
    /** The readings whose create was worked on. What follows for them only works out the answer. */
    private readonly read = new Set<string>();

    constructor(
        private readonly api: FakeTextWebApi,
        private readonly clock: FakeClock
    ) {
        api.answerAlways("field.read", (request) => this.fieldRead(request))
            .answerAlways("draft.save", (request) => this.draftSave(request))
            .answerAlways("draft.commit", (request) => this.draftCommit(request))
            .answerAlways("draft.bind", (request) => this.draftBind(request));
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

    /** Writes the next version of a field, as somebody who committed it. */
    putVersion(field: FakeField, markdown: string, plainText: string, user = this.api.caller): this {
        this.write(field, { ...newContent(markdown, plainText), actorUserId: user });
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
        if (version === null || (!fits && version.markdown === "")) {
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
                directory: (JSON.parse(version.data) as { directory: unknown }).directory,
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
        const hasMarkdown = version !== null && version.markdown !== "";
        if (record.text === "" && hasMarkdown) {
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
        const version = (all.at(-1)?.version ?? 0) + 1;
        const savedOn = this.clock.now();
        this.versions.set(fieldKey(field), [
            ...all,
            { version, markdown, plainHash, data, rulesVersion, actorUserId, savedOn },
        ]);
        return version;
    }
}

function newContent(markdown: string, plainText: string): Pick<FakeDraft, "markdown" | "plainHash" | "data" | "rulesVersion"> {
    return {
        markdown,
        plainHash: plainTextHash(plainText),
        data: EMPTY_DIRECTORY,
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
