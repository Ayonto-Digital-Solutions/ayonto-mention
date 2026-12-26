/**
 * Keeps images in `msdyn_richtextfile`, one row to an image.
 *
 * Everything runs with the rights of the person, like in the rich text editor
 * of the platform. No role of this product gives a right to that table.
 *
 * The row is made first, and the image is put into it after that. Sent along
 * with a new row, the platform left it out without an error: the row was there,
 * and nothing in it. So the row is looked at as well before a text refers to it.
 *
 * A file goes in as it is. What becomes of it in its row later is up to whoever
 * looks after the table; the reference in the text stays the same.
 */
import type {
    ImageAvailability,
    ImagePlace,
    ImageService,
    ImageUpload,
    MissingReason,
    StoreFailure,
    StoreResult,
} from "../../domain/imageTypes";
import { isDataverseId, normalizeDataverseId } from "../../domain/recordContext";
import { LIMITS } from "../text/contract";
import { systemScheduler } from "../text/webApi";
import type { Scheduler } from "../text/webApi";
import { meaningOf } from "./errors";
import { readImageFile } from "./readFile";
import { IMAGE_COLUMN, IMAGE_TABLE, TEXT_COLUMN_LENGTH } from "./table";

type Row = Record<string, unknown>;

/** The calls this needs. `context.webAPI` of the component framework fits as it is. */
export interface ImageWebApi {
    createRecord(entityType: string, data: Row): Promise<unknown>;
    updateRecord(entityType: string, id: string, data: Row): Promise<unknown>;
    retrieveRecord(entityType: string, id: string, options?: string): Promise<unknown>;
    retrieveMultipleRecords(entityType: string, options?: string, maxPageSize?: number): Promise<unknown>;
    deleteRecord(entityType: string, id: string): Promise<unknown>;
}

export interface RichTextFilesOptions {
    readonly api: ImageWebApi;
    /** Asked when a row is made: a new record can have been saved by then. */
    readonly place: () => ImagePlace | null;
    readonly scheduler?: Scheduler;
}

/**
 * How long an upload may take. An image of the largest size is 13 MB on its
 * way, and takes two minutes over a slow line. Who does not want to wait
 * cancels.
 */
export const STORE_TIMEOUT_MS = 5 * 60_000;

/** How long a question to the table may take: whether images can be kept, and whether one is there. Without an answer it goes on as if it were. */
export const ASK_TIMEOUT_MS = LIMITS.callTimeoutSeconds * 1000;

/** How long to wait before a row that looks empty is looked at again. Nobody promises that a row says at once what it was just given. */
export const LOOK_AGAIN_MS = 2000;

/** Which record and column an image belongs to, as far as the table can hold it. */
function placeColumns(place: ImagePlace | null): Row {
    const { parentId, parentEntity, parentColumn } = IMAGE_COLUMN;
    const wanted: readonly (readonly [string, string | null])[] = [
        [parentId, place?.recordId ?? null],
        [parentEntity, place?.entityName ?? null],
        [parentColumn, place?.columnName ?? null],
    ];
    return Object.fromEntries(wanted.filter(([, value]) => value !== null && value !== "" && value.length <= TEXT_COLUMN_LENGTH));
}

/** The id of the row an answer names, or null. */
function idIn(answer: unknown): string | null {
    const id = typeof answer === "object" && answer !== null ? (answer as { readonly id?: unknown }).id : null;
    const normalized = typeof id === "string" ? normalizeDataverseId(id) : "";
    return isDataverseId(normalized) ? normalized : null;
}

function storeFailure(error: unknown): StoreFailure {
    const meaning = meaningOf(error);
    // A new row is asked for, so what is not there is the table.
    return meaning === "not-there" ? "no-table" : meaning;
}

function missingReason(error: unknown): MissingReason {
    const meaning = meaningOf(error);
    switch (meaning) {
        case "no-rights":
        case "no-table":
            return meaning;
        case "not-there":
            return "gone";
        default:
            return "unreachable";
    }
}

/** One record the control was at before it had an id: the id it was given, and the rows that were made without it. */
interface Visit {
    recordId: string | null;
    readonly images: Set<string>;
}

export class RichTextFiles implements ImageService {
    private readonly api: ImageWebApi;
    private readonly place: () => ImagePlace | null;
    private readonly scheduler: Scheduler;
    private asked: Promise<ImageAvailability> | null = null;
    private visit: Visit = { recordId: null, images: new Set() };

    constructor({ api, place, scheduler = systemScheduler }: RichTextFilesOptions) {
        this.api = api;
        this.place = place;
        this.scheduler = scheduler;
    }

    /**
     * Reads one row to learn whether there is a table and a right to read it.
     * That somebody may not add rows shows only when one is added; asking
     * beforehand takes a feature the manifest of the control does not declare.
     */
    availability(): Promise<ImageAvailability> {
        this.asked ??= this.ask().then((answer) => {
            if (answer === "unknown") {
                // No answer is nothing to remember.
                this.asked = null;
            }
            return answer;
        });
        return this.asked;
    }

    store(file: Blob, name: string): ImageUpload {
        let settle: (result: StoreResult) => void = () => undefined;
        let isOver = false;
        const done = new Promise<StoreResult>((resolve) => {
            settle = resolve;
        });
        const finish = (result: StoreResult): void => {
            if (!isOver) {
                isOver = true;
                this.scheduler.clearTimeout(timer);
                settle(result);
            }
        };
        const timer = this.scheduler.setTimeout(() => {
            finish({ kind: "failed", reason: "timeout" });
        }, STORE_TIMEOUT_MS);

        const run = async (): Promise<void> => {
            const result = await this.storing(file, name, () => isOver);
            if (isOver && result.kind === "stored") {
                // Nobody waits any more, and no text will ever refer to it.
                this.discard(result.imageId);
            }
            finish(result);
        };
        void run();
        return {
            done,
            cancel: () => {
                finish({ kind: "cancelled" });
            },
        };
    }

    /**
     * Enters the record in the rows of the images that were added before it had
     * an id. For the control to call once a new record is saved, with the id it
     * was given and with the text it was saved with. Nobody waits for it, and it
     * may fail: the row is then found by its identifier alone, which the column
     * names.
     *
     * An image that text does not name is none of that record yet, whatever the
     * form said on the way there. It waits for a save that names it.
     */
    recordSaved(recordId: string, savedText: string): void {
        const { visit } = this;
        visit.recordId = recordId;
        for (const imageId of [...visit.images].filter((candidate) => savedText.includes(candidate))) {
            visit.images.delete(imageId);
            this.enter(imageId, recordId);
        }
    }

    /** Whether a text names an image whose row does not name the record yet, so that a save of it is worth finding out. */
    isWaitedFor(text: string): boolean {
        return [...this.visit.images].some((imageId) => text.includes(imageId));
    }

    /**
     * Forgets those rows, also one that is still being made. For the control to
     * call whenever it goes on to another record: an image of the one before
     * must not be entered for the next.
     */
    recordLeft(): void {
        this.visit = { recordId: null, images: new Set() };
    }

    private enter(imageId: string, recordId: string): void {
        const columns = placeColumns({ entityName: "", recordId, columnName: "" });
        void this.attempt(() => this.api.updateRecord(IMAGE_TABLE, imageId, columns)).catch(() => undefined);
    }

    discard(imageId: string): void {
        this.visit.images.delete(imageId);
        // Whoever may add a row may not always delete it. It stays then.
        void this.attempt(() => this.api.deleteRecord(IMAGE_TABLE, imageId)).catch(() => undefined);
    }

    async whyMissing(imageId: string): Promise<MissingReason> {
        try {
            await this.api.retrieveRecord(IMAGE_TABLE, imageId, `?$select=${IMAGE_COLUMN.id}`);
            return "no-image";
        } catch (error) {
            return missingReason(error);
        }
    }

    private ask(): Promise<ImageAvailability> {
        return this.inTime(this.asking(), "unknown");
    }

    /** The answer to a question that never fails, or what holds when none comes in time. */
    private inTime<Answer>(asking: Promise<Answer>, otherwise: Answer): Promise<Answer> {
        return new Promise((resolve) => {
            const timer = this.scheduler.setTimeout(() => {
                resolve(otherwise);
            }, ASK_TIMEOUT_MS);
            void asking.then((answer) => {
                this.scheduler.clearTimeout(timer);
                resolve(answer);
                return answer;
            });
        });
    }

    private async asking(): Promise<ImageAvailability> {
        try {
            await this.api.retrieveMultipleRecords(IMAGE_TABLE, `?$select=${IMAGE_COLUMN.id}&$top=1`, 1);
            return "ready";
        } catch (error) {
            const meaning = meaningOf(error);
            if (meaning === "no-table" || meaning === "not-there") {
                return "no-table";
            }
            return meaning === "no-rights" ? meaning : "unknown";
        }
    }

    private async storing(file: Blob, name: string, isOver: () => boolean): Promise<StoreResult> {
        if (this.place()?.recordId === null && this.visit.recordId !== null) {
            // Without an id after one that has it: another record, though nobody said so.
            this.recordLeft();
        }
        const { visit } = this;
        const reading = await readImageFile(file);
        if ("failure" in reading) {
            return { kind: "failed", reason: reading.failure };
        }
        if (isOver()) {
            return { kind: "cancelled" };
        }
        // The record can have been left while the file was read, and the one there is now is not the image's.
        const place = visit === this.visit ? this.place() : null;
        let imageId: string | null;
        try {
            imageId = idIn(await this.api.createRecord(IMAGE_TABLE, { [IMAGE_COLUMN.name]: name, ...placeColumns(place) }));
        } catch (error) {
            return { kind: "failed", reason: storeFailure(error) };
        }
        if (imageId === null) {
            return { kind: "failed", reason: "failed" };
        }
        if (isOver()) {
            this.discard(imageId);
            return { kind: "cancelled" };
        }
        const failure = await this.fill(imageId, reading.base64);
        if (failure !== null) {
            this.discard(imageId);
            return { kind: "failed", reason: failure };
        }
        if (place?.recordId === null && !isOver()) {
            if (visit.recordId === null) {
                visit.images.add(imageId);
            } else {
                // The record was saved while the file was on its way.
                this.enter(imageId, visit.recordId);
            }
        }
        return { kind: "stored", imageId };
    }

    /** Puts an image into its row, and says why it is not in there; null when it is. */
    private async fill(imageId: string, base64: string): Promise<StoreFailure | null> {
        try {
            await this.api.updateRecord(IMAGE_TABLE, imageId, { [IMAGE_COLUMN.image]: base64 });
        } catch (error) {
            const meaning = meaningOf(error);
            // The table was there a moment ago. What is gone is the row.
            return meaning === "not-there" ? "failed" : meaning;
        }
        return (await this.isEmpty(imageId)) ? "failed" : null;
    }

    /** Whether a row holds no image. It takes two looks that say so, because its row is deleted then. */
    private async isEmpty(imageId: string): Promise<boolean> {
        if (!(await this.inTime(this.looksEmpty(imageId), false))) {
            return false;
        }
        await new Promise<void>((resolve) => {
            this.scheduler.setTimeout(resolve, LOOK_AGAIN_MS);
        });
        return this.inTime(this.looksEmpty(imageId), false);
    }

    /** Whether the platform says so. Without an answer nothing is known, and nothing is taken back. */
    private async looksEmpty(imageId: string): Promise<boolean> {
        try {
            const row = await this.api.retrieveRecord(IMAGE_TABLE, imageId, `?$select=${IMAGE_COLUMN.imageUrl}`);
            return typeof row === "object" && row !== null && (row as Row)[IMAGE_COLUMN.imageUrl] === null;
        } catch {
            return false;
        }
    }

    /** A call that fails at once fails like any other. */
    private async attempt(call: () => Promise<unknown>): Promise<void> {
        await call();
    }
}
