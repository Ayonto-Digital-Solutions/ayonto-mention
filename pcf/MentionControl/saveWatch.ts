/**
 * Finds out whether the form was saved. The component framework does not say.
 *
 * What is known is when the form drew the field again, and it does that after a
 * save as well. So a moment after it did, and only while a save would bring
 * something about, the bound column is read. Where it holds the text of the
 * user, or one they have typed on from, and the record is another version than
 * at the last save that was reported, the form was saved.
 *
 * Nothing here repeats itself: every reading goes back to a drawing of the form.
 * A save that is not noticed costs nothing but time. What it was to bring about
 * is caught up when the field is read the next time.
 */
import { canonicalPlainText } from "../src/domain/plainText";
import { LIMITS } from "../src/services/text/contract";
import { systemScheduler } from "../src/services/text/webApi";
import type { Scheduler, TextWebApi, TimerHandle } from "../src/services/text/webApi";

/** How long after the form drew the field the last time its column is read. */
export const LOOK_DELAY_MILLISECONDS = 1000;

/** The least time from one reading to the next. */
export const LOOK_PAUSE_MILLISECONDS = 2000;

/** The version of a record, as the Web API names it in every row it returns. */
const VERSION_TAG = "@odata.etag";

/** The bound column of a record that is saved. */
export interface HostColumn {
    readonly recordTable: string;
    readonly recordId: string;
    readonly sourceField: string;
}

/** What is to be found out for a field. */
export interface SaveQuestion {
    readonly column: HostColumn;
    /** The text of the user at the moment the column is read; null when a save would bring nothing about any more. */
    text(): string | null;
    /** Whether the user had this text before. Asked where the column holds another one than they have now. */
    wasStored(columnText: string): boolean;
    /** The form was saved, and this is what the column holds. */
    report(columnText: string): void;
}

/** What a reading of the column brought. */
interface Reading {
    /** The value of the column; null when the answer does not say. */
    readonly text: string | null;
    readonly tag: string | null;
}

export interface SaveWatchOptions {
    readonly api?: Pick<TextWebApi, "retrieveRecord"> | null | undefined;
    readonly scheduler?: Scheduler;
}

function readingOf(row: unknown, column: string): Reading {
    const { [column]: value, [VERSION_TAG]: tag } = (typeof row === "object" && row !== null ? row : {}) as Record<string, unknown>;
    return {
        text: typeof value === "string" ? value : value === null ? "" : null,
        tag: typeof tag === "string" && tag !== "" ? tag : null,
    };
}

export class SaveWatch {
    private readonly api: SaveWatchOptions["api"];
    private readonly scheduler: Scheduler;
    private question: SaveQuestion | null = null;
    private timer: TimerHandle | null = null;
    /** Ends a reading that is not answered. */
    private limit: TimerHandle | null = null;
    private isReading = false;
    private drawnAt = -Infinity;
    private readAt = -Infinity;
    /** Counts up when another record is shown: an answer for the one before does not count. */
    private epoch = 0;
    /** The version of the record at the last save that was reported. */
    private tag: string | null = null;
    /** Counts the changes of the user. */
    private changes = 0;
    /**
     * How many of them there were when the column was read for the last save
     * that was reported; null when there was none. Counts where the answer names
     * no version: what the user typed while it was on its way is in the next save.
     */
    private reportedAt: number | null = null;

    constructor({ api, scheduler = systemScheduler }: SaveWatchOptions) {
        this.api = api;
        this.scheduler = scheduler;
    }

    /** The form drew the field. With a question the column is read in a moment, without one it is not. */
    look(question: SaveQuestion | null): void {
        this.question = question;
        this.drawnAt = this.scheduler.now();
        this.arm();
    }

    /**
     * A record that was new has an id now, so it was saved. Reads at once what
     * its column was saved with; null when that cannot be had.
     */
    readFirstSave(column: HostColumn, report: (columnText: string | null) => void): void {
        const { changes } = this;
        this.read(column, (reading) => {
            if (reading !== null && reading.text !== null) {
                this.remember(reading.tag, changes);
            }
            report(reading?.text ?? null);
        });
    }

    /** The user changed the text: the next save is another one, also where nothing names it. */
    userChanged(): void {
        this.changes += 1;
    }

    /** The field is left. No answer counts any more, and the next one starts anew. */
    forget(): void {
        this.epoch += 1;
        this.question = null;
        this.stop();
        this.isReading = false;
        this.readAt = -Infinity;
        this.tag = null;
        this.reportedAt = null;
    }

    private stop(): void {
        for (const handle of [this.timer, this.limit]) {
            if (handle !== null) {
                this.scheduler.clearTimeout(handle);
            }
        }
        this.timer = null;
        this.limit = null;
    }

    /** Sets the time for the next reading, or has it wait for the one under way. */
    private arm(): void {
        if (this.isReading) {
            return;
        }
        this.stop();
        if (this.question !== null) {
            const due = Math.max(this.drawnAt + LOOK_DELAY_MILLISECONDS, this.readAt + LOOK_PAUSE_MILLISECONDS);
            this.timer = this.scheduler.setTimeout(this.ask, Math.max(0, due - this.scheduler.now()));
        }
    }

    private readonly ask = (): void => {
        const { question } = this;
        this.timer = null;
        this.question = null;
        const text = question?.text() ?? null;
        if (question === null || text === null) {
            return;
        }
        const { changes } = this;
        this.read(question.column, (reading) => {
            if (reading === null || reading.text === null) {
                return;
            }
            // What the user types while the column is read is newer than what the form saved.
            const isNewest = canonicalPlainText(reading.text) === canonicalPlainText(text);
            if (reading.tag === null ? !isNewest || this.reportedAt === changes : reading.tag === this.tag) {
                return;
            }
            // They can have typed on while the form was saving. Without a version nothing tells that from a save long ago.
            if (!isNewest && !question.wasStored(reading.text)) {
                return;
            }
            this.remember(reading.tag, changes);
            question.report(reading.text);
        });
    };

    private remember(tag: string | null, changes: number): void {
        this.tag = tag;
        this.reportedAt = changes;
    }

    /** Reads the column once. `done` gets null when there is no answer, or none in time. */
    private read({ recordTable, recordId, sourceField }: HostColumn, done: (reading: Reading | null) => void): void {
        const { epoch } = this;
        let isOver = false;
        const end = (reading: Reading | null): void => {
            if (isOver || epoch !== this.epoch) {
                return;
            }
            isOver = true;
            this.isReading = false;
            this.stop();
            done(reading);
            // The form may have drawn the field meanwhile.
            this.arm();
        };
        this.isReading = true;
        this.readAt = this.scheduler.now();
        this.limit = this.scheduler.setTimeout(() => {
            end(null);
        }, LIMITS.callTimeoutSeconds * 1000);
        try {
            if (typeof this.api?.retrieveRecord !== "function") {
                end(null);
                return;
            }
            this.api.retrieveRecord(recordTable, recordId, `?$select=${encodeURIComponent(sourceField)}`).then(
                (row) => {
                    end(readingOf(row, sourceField));
                },
                () => {
                    end(null);
                },
            );
        } catch {
            end(null);
        }
    }
}
