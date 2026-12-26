/**
 * A fake of the Web API for `msdyn_richtextfile`, for tests.
 *
 * It refuses what the platform refuses, as far as Microsoft documents it: a
 * table that is not there, rights that are missing, a value longer than its
 * column, a file that is no image or too large, a row that does not exist. An
 * error carries a number and a text, the number with or without a sign, because
 * the platform gives it both ways.
 *
 * One thing it does against the documentation, as an environment did it on
 * 26.12.2026: an image sent along with a new row is left out, and nobody is
 * told. Not part of the shipped bundle.
 */
import { MAX_IMAGE_BYTES, imageKindOf } from "../../../domain/imageFile";
import type { ImageWebApi } from "../richTextFiles";
import { IMAGE_COLUMN, IMAGE_TABLE, TEXT_COLUMN_LENGTH } from "../table";

type Row = Record<string, unknown>;
type Right = "create" | "read" | "write" | "delete";

export interface FakeCall {
    readonly name: "createRecord" | "updateRecord" | "retrieveRecord" | "retrieveMultipleRecords" | "deleteRecord";
    readonly args: readonly unknown[];
}

const TEXT_COLUMNS: readonly string[] = [
    IMAGE_COLUMN.name,
    IMAGE_COLUMN.parentId,
    IMAGE_COLUMN.parentEntity,
    IMAGE_COLUMN.parentColumn,
];

/** The columns of a row but for its image. */
function withoutImage(data: Row): Row {
    return Object.fromEntries(Object.entries(data).filter(([column]) => column !== IMAGE_COLUMN.image));
}

export class FakeRichTextFiles implements ImageWebApi {
    /** False for an environment without the table. */
    hasTable = true;
    readonly rights = new Set<Right>(["create", "read", "write", "delete"]);
    /** True while there is no connection: an error without a number. */
    isOffline = false;
    /** Whether numbers come with a sign. */
    isSigned = false;
    /** Whether an image that is put into a row is left out as well, without an error. */
    losesImages = false;
    /** How many looks at a row still say that it holds no image, though it does. */
    lagsBehindFor = 0;
    /** The number the next call fails with, whatever it asks. */
    nextError: number | null = null;
    readonly rows = new Map<string, Row>();
    readonly calls: FakeCall[] = [];
    private holding: (() => void)[] | null = null;
    private nextId = 1;

    /** Keeps answers back until `release`. */
    hold(): void {
        this.holding ??= [];
    }

    /** Lets the calls that were kept back go on, in their order. */
    release(): void {
        const held = this.holding ?? [];
        this.holding = null;
        for (const goOn of held) {
            goOn();
        }
    }

    async createRecord(entityType: string, data: Row): Promise<unknown> {
        await this.answer("createRecord", [entityType, data], entityType, "create");
        this.checkColumns(data);
        const id = `00000000-0000-4000-8000-${(this.nextId++).toString(16).padStart(12, "0")}`;
        this.rows.set(id, withoutImage(data));
        // In capitals and in braces, as some of the platform's clients write an id.
        return { entityType, id: `{${id.toUpperCase()}}` };
    }

    async updateRecord(entityType: string, id: string, data: Row): Promise<unknown> {
        await this.answer("updateRecord", [entityType, id, data], entityType, "write");
        this.checkColumns(data);
        this.checkImage(data);
        this.rows.set(id, { ...this.row(id), ...(this.losesImages ? withoutImage(data) : data) });
        return { entityType, id };
    }

    /**
     * Puts another image into a row, as a process of the environment does that
     * makes images smaller. The row stays the same, and so does its id.
     */
    replaceImage(id: string, bytes: readonly number[]): void {
        this.rows.set(id, { ...this.row(id), [IMAGE_COLUMN.image]: globalThis.btoa(String.fromCharCode(...bytes)) });
    }

    async retrieveRecord(entityType: string, id: string, options?: string): Promise<unknown> {
        await this.answer("retrieveRecord", [entityType, id, options], entityType, "read");
        const isFilled = this.row(id)[IMAGE_COLUMN.image] !== undefined;
        const columns: Row = { msdyn_richtextfileid: id, msdyn_imageblob_url: isFilled ? `/Image/download.aspx?Id=${id}` : null };
        const selected = /^\?\$select=([a-z_,]+)$/.exec(options ?? "")?.[1]?.split(",") ?? [];
        for (const column of selected) {
            if (!(column in columns)) {
                throw this.error(0x80060888, `Could not find a property named '${column}'`);
            }
        }
        if (isFilled && this.lagsBehindFor > 0 && selected.includes("msdyn_imageblob_url")) {
            this.lagsBehindFor -= 1;
            columns.msdyn_imageblob_url = null;
        }
        return Object.fromEntries(selected.map((column) => [column, columns[column]]));
    }

    async retrieveMultipleRecords(entityType: string, options?: string, maxPageSize?: number): Promise<unknown> {
        await this.answer("retrieveMultipleRecords", [entityType, options, maxPageSize], entityType, "read");
        return { entities: [...this.rows.keys()].slice(0, maxPageSize).map((id) => ({ [IMAGE_COLUMN.id]: id })) };
    }

    async deleteRecord(entityType: string, id: string): Promise<unknown> {
        await this.answer("deleteRecord", [entityType, id], entityType, "delete");
        if (!this.rows.delete(id)) {
            throw this.error(0x80040217, "Does not exist");
        }
        return { entityType, id };
    }

    private row(id: string): Row {
        const row = this.rows.get(id);
        if (row === undefined) {
            throw this.error(0x80040217, "Does not exist");
        }
        return row;
    }

    private checkImage(data: Row): void {
        const image = data[IMAGE_COLUMN.image];
        if (image === undefined) {
            return;
        }
        const bytes = typeof image === "string" ? globalThis.atob(image) : "";
        if (bytes.length > MAX_IMAGE_BYTES || imageKindOf(Array.from(bytes.slice(0, 8), (byte) => byte.charCodeAt(0))) === null) {
            throw this.error(0x80072553, "Process image failure");
        }
    }

    private checkColumns(data: Row): void {
        for (const [column, value] of Object.entries(data)) {
            if (column !== IMAGE_COLUMN.image && !TEXT_COLUMNS.includes(column)) {
                throw this.error(0x80060888, "Undeclared property");
            }
            if (TEXT_COLUMNS.includes(column) && (typeof value !== "string" || value.length > TEXT_COLUMN_LENGTH)) {
                throw this.error(0x80044331, "A validation error occurred");
            }
        }
    }

    private async answer(name: FakeCall["name"], args: readonly unknown[], entityType: string, right: Right): Promise<void> {
        this.calls.push({ name, args });
        const { holding } = this;
        if (holding !== null) {
            await new Promise<void>((resolve) => {
                holding.push(resolve);
            });
        }
        if (this.nextError !== null) {
            const code = this.nextError;
            this.nextError = null;
            throw this.error(code, "Told to fail");
        }
        if (this.isOffline) {
            throw new TypeError("Failed to fetch");
        }
        if (!this.hasTable || entityType !== IMAGE_TABLE) {
            throw this.error(0x80060888, "Resource not found for the segment");
        }
        if (!this.rights.has(right)) {
            throw this.error(0x80040220, "Privilege denied");
        }
    }

    private error(code: number, message: string): Error {
        return Object.assign(new Error(message), { errorCode: this.isSigned ? code | 0 : code });
    }
}
