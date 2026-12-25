/**
 * Keeps images in `msdyn_richtextfile`, one row to an image.
 *
 * Everything runs with the rights of the person, like in the rich text editor
 * of the platform. No role of this product gives a right to that table.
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
import { systemScheduler } from "../text/webApi";
import type { Scheduler } from "../text/webApi";
import { meaningOf } from "./errors";
import { readImageFile } from "./readFile";
import { IMAGE_COLUMN, IMAGE_TABLE, TEXT_COLUMN_LENGTH } from "./table";

type Row = Record<string, unknown>;

/** The four calls this needs. `context.webAPI` of the component framework fits as it is. */
export interface ImageWebApi {
    createRecord(entityType: string, data: Row): Promise<unknown>;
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

export class RichTextFiles implements ImageService {
    private readonly api: ImageWebApi;
    private readonly place: () => ImagePlace | null;
    private readonly scheduler: Scheduler;
    private asked: Promise<ImageAvailability> | null = null;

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

    discard(imageId: string): void {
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

    private async ask(): Promise<ImageAvailability> {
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
        const reading = await readImageFile(file);
        if ("failure" in reading) {
            return { kind: "failed", reason: reading.failure };
        }
        if (isOver()) {
            return { kind: "cancelled" };
        }
        try {
            const answer = await this.api.createRecord(IMAGE_TABLE, {
                [IMAGE_COLUMN.name]: name,
                [IMAGE_COLUMN.image]: reading.base64,
                ...placeColumns(this.place()),
            });
            const imageId = idIn(answer);
            return imageId === null ? { kind: "failed", reason: "failed" } : { kind: "stored", imageId };
        } catch (error) {
            return { kind: "failed", reason: storeFailure(error) };
        }
    }

    /** A call that fails at once fails like any other. */
    private async attempt(call: () => Promise<unknown>): Promise<void> {
        await call();
    }
}
