/**
 * The guide has a script that an administrator pastes into the browser console.
 * Nobody compiles it, so this runs it, as it stands in the guide, against a
 * table that answers as the contract says: only the columns of a request are
 * accepted, no number outside its column's range, and settings that are there
 * are not replaced.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";

const REPO = join(__dirname, "..", "..");
const GUIDE = readFileSync(join(REPO, "docs", "INSTALLATION-2.0.de.md"), "utf8");

interface Choice {
    readonly name: string;
    readonly value: number;
}

interface Column {
    readonly logicalName: string;
    readonly minValue?: number;
    readonly maxValue?: number;
}

interface Contract {
    readonly columns: readonly Column[];
    readonly requestRow: { readonly clientColumns: readonly string[] };
    readonly requestKinds: readonly (Choice & { readonly input: readonly { readonly column: string; readonly need: string }[] })[];
}

const CONTRACT = JSON.parse(readFileSync(join(REPO, "powerplatform", "contract", "ayonto_text.contract.json"), "utf8")) as Contract;

const DONE = 141440002;
const REJECTED = 141440003;

type Row = Readonly<Record<string, unknown>>;

/** The script of the guide: its only block of JavaScript. */
function script(): string {
    const blocks = [...GUIDE.matchAll(/```js\n([\s\S]*?)```/g)];
    expect(blocks).toHaveLength(1);
    return blocks[0]?.[1] ?? "";
}

function outsideRange({ minValue = -Infinity, maxValue = Infinity }: Column, value: unknown): boolean {
    return typeof value === "number" && (value < minValue || value > maxValue);
}

/** The table, seen from the console: who asks, and what was saved for the column before. */
class Table {
    public version = 0;
    public enabled = false;
    public admin = true;
    public active = true;
    public supported = true;
    public refusal: string | null = null;
    public readonly rows = new Map<string, Row>();
    public readonly kinds: string[] = [];

    public createRecord(table: string, row: Row): Promise<unknown> {
        expect(table).toBe("ayonto_text");
        if (this.refusal !== null) {
            return Promise.reject(new Error(this.refusal));
        }
        const kind = CONTRACT.requestKinds.find(({ value }) => value === row.ayonto_requestkind);
        const allowed = [...CONTRACT.requestRow.clientColumns, ...(kind?.input ?? []).map(({ column }) => column)];
        expect(Object.keys(row).filter((column) => !allowed.includes(column))).toEqual([]);
        expect((kind?.input ?? []).filter(({ column, need }) => need === "required" && row[column] === undefined)).toEqual([]);
        // Dataverse refuses such a number (0x8004432F) before the plug-in is asked.
        expect(CONTRACT.columns.filter((column) => outsideRange(column, row[column.logicalName]))).toEqual([]);
        expect(row.ayonto_key).toBe(`r|${String(row.ayonto_textid)}`);
        this.kinds.push(kind?.name ?? "unknown");
        this.rows.set(String(row.ayonto_textid), this.active ? { ...row, ...this.answer(kind?.name, row) } : row);
        return Promise.resolve({ id: row.ayonto_textid });
    }

    public retrieveRecord(_table: string, id: string): Promise<unknown> {
        return Promise.resolve(this.rows.get(id));
    }

    public deleteRecord(_table: string, id: string): Promise<unknown> {
        this.rows.delete(id);
        return Promise.resolve({ id });
    }

    private answer(kind: string | undefined, row: Row): Row {
        if (kind === "settings.read") {
            return this.done({ enabled: this.enabled, version: this.version });
        }
        const expected = row.ayonto_version ?? this.version;
        const code = !this.admin ? "ADMIN_REQUIRED" : !this.supported ? "COLUMN_NOT_SUPPORTED" : expected === this.version ? null : "VERSION_CONFLICT";
        if (code !== null) {
            return { ayonto_requeststatus: REJECTED, ayonto_errorcode: code };
        }
        this.version += 1;
        this.enabled = (JSON.parse(String(row.ayonto_data)) as { enabled: boolean }).enabled;
        return this.done({ version: this.version });
    }

    private done(result: Row): Row {
        return { ayonto_requeststatus: DONE, ayonto_result: JSON.stringify(result) };
    }
}

async function run(table: Table): Promise<readonly string[]> {
    const said: string[] = [];
    let id = 0;
    await (runInNewContext(script(), {
        Xrm: { WebApi: table },
        console: { log: (text: string) => said.push(text) },
        crypto: { randomUUID: () => `00000000-0000-4000-8000-${String((id += 1)).padStart(12, "0")}` },
    }) as Promise<void>);
    return said;
}

describe("the script that takes a column in", () => {
    it("takes in a column that has no settings yet", async () => {
        const table = new Table();
        expect(await run(table)).toEqual(["Eingeschaltet"]);
        expect(table).toMatchObject({ enabled: true, version: 1, kinds: ["settings.read", "settings.save"] });
        expect(table.rows.size).toBe(0);
    });

    it.each([
        [true, "ja"],
        [false, "nein"],
    ])("leaves settings alone that are there (enabled: %s)", async (enabled, word) => {
        const table = Object.assign(new Table(), { version: 3, enabled });
        expect(await run(table)).toEqual([`Schon eingerichtet, nichts geändert. Eingeschaltet: ${word}`]);
        expect(table).toMatchObject({ enabled, version: 3, kinds: ["settings.read"] });
    });

    it.each<[string, Partial<Table>]>([
        ["ADMIN_REQUIRED", { admin: false }],
        ["COLUMN_NOT_SUPPORTED", { supported: false }],
        ["Das Plug-in ist nicht aktiv", { active: false }],
        ["AYONTO_TEXT|KEY_INDEX_INACTIVE|", { refusal: "AYONTO_TEXT|KEY_INDEX_INACTIVE|" }],
        ["no privilege", { refusal: "no privilege" }],
    ])("says why it did not: %s", async (reason, state) => {
        const table = Object.assign(new Table(), state);
        expect(await run(table)).toEqual([`Nicht eingeschaltet: ${reason}`]);
        expect(table.version).toBe(0);
        expect(table.rows.size).toBe(0);
    });

    it("is explained for every answer", () => {
        const answers = GUIDE.slice(GUIDE.indexOf("| Antwort | Bedeutung |"), GUIDE.indexOf("## 4."));
        for (const answer of ["Eingeschaltet", "Schon eingerichtet", "ADMIN_REQUIRED", "COLUMN_NOT_SUPPORTED", "KEY_INDEX_INACTIVE", "Das Plug-in ist nicht aktiv"]) {
            expect(answers).toContain(answer);
        }
    });
});
