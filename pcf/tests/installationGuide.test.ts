/**
 * The guide has scripts that an administrator pastes into the browser console.
 * Nobody compiles them, so this runs them, as they stand in the guide, against a
 * table that answers as the contract says: only the columns of a request are
 * accepted, no number outside its column's range, and settings that are there
 * are not replaced. What a script asks for has to exist in the contract.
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

interface Step {
    readonly name: string;
    readonly stage: number;
    readonly mode: string;
    readonly packaged?: boolean;
}

interface Addition {
    readonly path: string;
    readonly entry: unknown;
}

interface Contract {
    readonly columns: readonly Column[];
    readonly choices: Readonly<Record<string, readonly Choice[]>>;
    readonly requestRow: { readonly clientColumns: readonly string[] };
    readonly requestKinds: readonly (Choice & { readonly input: readonly { readonly column: string; readonly need: string }[] })[];
    readonly steps: readonly Step[];
    readonly settings: readonly { readonly path: string; readonly default: unknown; readonly min: number | null; readonly max: number | null }[];
    readonly mentionDelivery: { readonly codes: readonly { readonly code: string; readonly channels: readonly string[] }[] };
    readonly additions: readonly Addition[];
}

const CONTRACT = JSON.parse(readFileSync(join(REPO, "powerplatform", "contract", "ayonto_text.contract.json"), "utf8")) as Contract;

/** A list of the contract with everything that was added to it since the first milestone. */
function complete<Entry>(path: string, base: readonly Entry[]): readonly Entry[] {
    return [...base, ...CONTRACT.additions.filter((addition) => addition.path === path).map(({ entry }) => entry as Entry)];
}

const REQUEST_KINDS = complete("requestKinds", CONTRACT.requestKinds);
const SETTINGS = complete("settings", CONTRACT.settings);
const STEPS = complete("steps", CONTRACT.steps).filter(({ packaged }) => packaged !== false);

function valueOf(choice: string, name: string): number {
    const found = (CONTRACT.choices[choice] ?? []).find((option) => option.name === name);
    if (!found) {
        throw new Error(`${choice} has no ${name}`);
    }
    return found.value;
}

const DONE = valueOf("ayonto_requeststatus", "done");
const REJECTED = valueOf("ayonto_requeststatus", "rejected");

type Row = Readonly<Record<string, unknown>>;

/** A script of the guide, by the comment it begins with. */
function script(title: string): string {
    const found = [...GUIDE.matchAll(/```js\n([\s\S]*?)```/g)].map(([, text]) => text ?? "").filter((text) => text.startsWith(`// ${title}\n`));
    expect(found).toHaveLength(1);
    return found[0] ?? "";
}

function outsideRange({ minValue = -Infinity, maxValue = Infinity }: Column, value: unknown): boolean {
    return typeof value === "number" && (value < minValue || value > maxValue);
}

/** The names a query uses, all of which the table has to have. */
function expectColumns(names: readonly string[]): void {
    const known = CONTRACT.columns.map(({ logicalName }) => logicalName);
    expect(names.filter((name) => name !== "ayonto_textid" && !known.includes(name))).toEqual([]);
}

/** Whether a row meets a filter of `eq`, `and`, `or` and brackets. Anything else is no filter these scripts use. */
function meets(row: Row, filter: string): boolean {
    expect(filter).toMatch(/^(?:[()\s]|\b(?:eq|and|or|\d+|ayonto_[a-z]+)\b)+$/);
    expectColumns(filter.match(/ayonto_[a-z]+/g) ?? []);
    const text = filter.replace(/ayonto_[a-z]+/g, (name) => `row.${name}`).replace(/\beq\b/g, "===").replace(/\band\b/g, "&&").replace(/\bor\b/g, "||");
    return runInNewContext(text, { row }) as boolean;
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
    /** What the plug-in answers to the kinds that work on more than one column, in turn. */
    public readonly answers: Record<string, Row[]> = {};
    /** The rows of the plug-in, as somebody sees them who may read everything. */
    public stored: Row[] = [];

    public createRecord(table: string, row: Row): Promise<unknown> {
        expect(table).toBe("ayonto_text");
        if (this.refusal !== null) {
            return Promise.reject(new Error(this.refusal));
        }
        const kind = REQUEST_KINDS.find(({ value }) => value === row.ayonto_requestkind);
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

    public retrieveMultipleRecords(table: string, options: string): Promise<unknown> {
        expect(table).toBe("ayonto_text");
        const query = new Map(options.replace(/^\?/, "").split("&").map((part) => [part.slice(0, part.indexOf("=")), part.slice(part.indexOf("=") + 1)] as const));
        expect([...query.keys()].filter((name) => !["$select", "$filter", "$orderby", "$top"].includes(name))).toEqual([]);
        const select = (query.get("$select") ?? "").split(",");
        expectColumns([...select, ...(query.get("$orderby")?.split(" ").slice(0, 1) ?? [])]);
        const entities = this.stored
            .filter((row) => meets(row, query.get("$filter") ?? ""))
            .slice(0, Number(query.get("$top") ?? 5000))
            .map((row) => Object.fromEntries(select.map((name) => [name, row[name]])));
        return Promise.resolve({ entities });
    }

    public deleteRecord(_table: string, id: string): Promise<unknown> {
        this.rows.delete(id);
        return Promise.resolve({ id });
    }

    private answer(kind: string | undefined, row: Row): Row {
        if (kind === "settings.read") {
            return this.done({ enabled: this.enabled, version: this.version });
        }
        if (kind === "shares.revoke" || kind === "cleanup.run") {
            const next = this.answers[kind]?.shift();
            return next ? this.done(next) : { ayonto_requeststatus: REJECTED, ayonto_errorcode: "ADMIN_REQUIRED" };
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

async function run(title: string, page: Record<string, unknown>): Promise<readonly string[]> {
    const said: string[] = [];
    let id = 0;
    await (runInNewContext(script(title), {
        console: { log: (text: string) => said.push(text) },
        crypto: { randomUUID: () => `00000000-0000-4000-8000-${String((id += 1)).padStart(12, "0")}` },
        ...page,
    }) as Promise<void>);
    return said;
}

const inApp = (table: Table): Record<string, unknown> => ({ Xrm: { WebApi: table } });

it("has no script that nothing here runs", () => {
    expect([...GUIDE.matchAll(/```js\n\/\/ (.*)\n/g)].map(([, title]) => title)).toEqual([
        "Stand nach dem Import",
        "Eine Spalte einschalten",
        "Die letzten zehn Erwähnungen",
        "Vor der Deinstallation",
    ]);
    expect(GUIDE.match(/```js\n/g)).toHaveLength(4);
});

describe("the script that takes a column in", () => {
    const takeIn = (table: Table): Promise<readonly string[]> => run("Eine Spalte einschalten", inApp(table));

    it("takes in a column that has no settings yet", async () => {
        const table = new Table();
        expect(await takeIn(table)).toEqual(["Eingeschaltet"]);
        expect(table).toMatchObject({ enabled: true, version: 1, kinds: ["settings.read", "settings.save"] });
        expect(table.rows.size).toBe(0);
    });

    it.each([
        [true, "ja"],
        [false, "nein"],
    ])("leaves settings alone that are there (enabled: %s)", async (enabled, word) => {
        const table = Object.assign(new Table(), { version: 3, enabled });
        expect(await takeIn(table)).toEqual([`Schon eingerichtet, nichts geändert. Eingeschaltet: ${word}`]);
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
        expect(await takeIn(table)).toEqual([`Nicht eingeschaltet: ${reason}`]);
        expect(table.version).toBe(0);
        expect(table.rows.size).toBe(0);
    });

    it("is explained for every answer", () => {
        const answers = GUIDE.slice(GUIDE.indexOf("| Antwort | Bedeutung |"), GUIDE.indexOf("## 4."));
        for (const answer of ["Eingeschaltet", "Schon eingerichtet", "ADMIN_REQUIRED", "COLUMN_NOT_SUPPORTED", "PROTOCOL_FIELDS", "KEY_INDEX_INACTIVE", "Das Plug-in ist nicht aktiv"]) {
            expect(answers).toContain(answer);
        }
    });
});

describe("the script that looks at the import", () => {
    const steps = STEPS.map(({ name, stage, mode }) => ({ name: `Ayonto Mention: ${name}`, stage, mode: mode === "asynchronous" ? 1 : 0, statecode: 0 }));
    const answers: Record<string, readonly Row[]> = {
        solutions: [{ version: "2.1.0.0" }],
        sdkmessageprocessingsteps: steps,
        "EntityDefinitions(LogicalName='ayonto_text')/Keys": [{ LogicalName: "ayonto_text_ak_key", EntityKeyIndexStatus: "Active" }],
        roles: ["Benutzer", "Verwaltung", "Benutzer"].map((role) => ({ name: `Ayonto Text – ${role}`, isinherited: 1 })),
    };
    const look = (changed: Record<string, readonly Row[] | number>): Promise<readonly string[]> =>
        run("Stand nach dem Import", {
            fetch: (address: string) => {
                const path = address.replace("/api/data/v9.2/", "").split("?")[0] ?? "";
                const value = { ...answers, ...changed }[path];
                return Promise.resolve({ ok: typeof value === "object", status: value, json: () => Promise.resolve({ value }) });
            },
        });

    it("says what the guide shows for an import that worked", async () => {
        const shown = /```\n(Version: [\s\S]*?)```/.exec(GUIDE)?.[1] ?? "";
        expect(shown.trim().split("\n")).toEqual(await look({}));
    });

    it("names a step that is off, and goes on after a question that was refused", async () => {
        const said = await look({ sdkmessageprocessingsteps: steps.map((step) => ({ ...step, statecode: step.stage === 20 ? 1 : 0 })), roles: 403 });
        expect(said[1]).toContain(`Schritte: ${steps.length}, davon aktiv ${steps.length - 1}`);
        expect(said[1]).toContain("processing 20 AUS");
        expect(said[3]).toBe("Rollen: nicht lesbar, 403 bei roles");
    });
});

const mention = (columns: Row = {}): Row => ({
    ayonto_kind: valueOf("ayonto_kind", "mention"),
    ayonto_recordtable: "account",
    ayonto_sourcefield: "description",
    ayonto_deliveryrequestedon: "2026-01-15T08:00:00Z",
    ayonto_inappstatus: valueOf("ayonto_channelstatus", "delivered"),
    ayonto_emailstatus: valueOf("ayonto_channelstatus", "notrequested"),
    ayonto_teamsstatus: valueOf("ayonto_channelstatus", "notrequested"),
    ayonto_sharestatus: valueOf("ayonto_sharestatus", "none"),
    ayonto_data: JSON.stringify({ texts: {}, delivery: {} }),
    ...columns,
});

describe("the script that looks at what was delivered", () => {
    const look = (stored: Row[]): Promise<readonly string[]> => run("Die letzten zehn Erwähnungen", inApp(Object.assign(new Table(), { stored })));

    it("says what became of each channel, with the code and without a text", async () => {
        const failed = mention({
            ayonto_emailstatus: valueOf("ayonto_channelstatus", "failed"),
            ayonto_data: JSON.stringify({ texts: { inApp: { title: "Erika Muster" } }, delivery: { inApp: {}, email: { code: "SENDER_MISSING" } } }),
        });
        expect(await look([failed])).toEqual(["2026-01-15T08:00:00Z account.description | App: zugestellt | E-Mail: gescheitert (SENDER_MISSING) | Freigabe: keine"]);
    });

    it("has a word for every status", async () => {
        const channels = CONTRACT.choices.ayonto_channelstatus ?? [];
        const shares = CONTRACT.choices.ayonto_sharestatus ?? [];
        const said = [
            ...(await look(channels.map(({ value }) => mention({ ayonto_inappstatus: value, ayonto_emailstatus: value })))),
            ...(await look(shares.map(({ value }) => mention({ ayonto_sharestatus: value })))),
        ];
        expect(said).toHaveLength(channels.length + shares.length);
        expect(said.join()).not.toContain("undefined");
        expect(new Set(said).size).toBe(said.length);
    });

    it.each([null, "", "{", JSON.stringify({ texts: {} })])("goes on after a row whose data tell nothing (%s)", async (data) => {
        const said = await look([mention({ ayonto_data: data }), mention()]);
        expect(said).toHaveLength(2);
        expect(said[0]).toBe(said[1]);
    });

    it("says that nothing is there, or nothing to be seen", async () => {
        expect(await look([])).toEqual(["Keine Erwähnungen, oder dir fehlt das Leserecht für alle Zeilen"]);
    });

    it("is explained for every code of the channels there are", () => {
        const explained = GUIDE.slice(GUIDE.indexOf("| Code | Was zu tun ist |"), GUIDE.indexOf("## Update von 2.0"));
        const codes = CONTRACT.mentionDelivery.codes.filter(({ channels }) => channels.some((channel) => channel !== "teams")).map(({ code }) => code);
        expect(codes.filter((code) => !explained.includes(`\`${code}\``))).toEqual([]);
    });
});

describe("the script before the solution is removed", () => {
    const settings = (mentions: boolean, enabled = true): Row => ({
        ayonto_kind: valueOf("ayonto_kind", "settings"),
        ayonto_recordtable: "account",
        ayonto_sourcefield: "description",
        ayonto_data: JSON.stringify({ enabled, mentions: { enabled: mentions } }),
    });
    const prepare = async (table: Table): Promise<{ readonly said: readonly string[]; readonly waits: readonly number[] }> => {
        const waits: number[] = [];
        const said = await run("Vor der Deinstallation", {
            ...inApp(table),
            setTimeout: (then: () => void, delay: number) => {
                waits.push(delay);
                then();
            },
        });
        expect(table.rows.size).toBe(0);
        return { said, waits };
    };
    const running = { state: "running", deleted: 0, emptied: 0 };
    const finished = { state: "finished", deleted: 0, emptied: 0 };

    it("takes back every share, cleans up to the end and says that it is done", async () => {
        const table = new Table();
        table.stored = [settings(false), settings(true, false), mention({ ayonto_sharestatus: valueOf("ayonto_sharestatus", "revoked") })];
        table.answers["shares.revoke"] = [{ state: "running", revoked: 49, kept: 1 }, { state: "done", revoked: 3, kept: 0 }];
        table.answers["cleanup.run"] = [running, finished];
        const { said, waits } = await prepare(table);
        expect(said).toEqual(["Freigaben zurückgenommen: 52, von Hand erweitert und behalten: 1", "Fertig"]);
        expect(table.kinds).toEqual(["shares.revoke", "shares.revoke", "cleanup.run", "cleanup.run"]);
        expect(waits).toEqual([10000]);
    });

    it("does nothing while somebody can still be mentioned", async () => {
        const table = Object.assign(new Table(), { stored: [settings(true)] });
        expect((await prepare(table)).said).toEqual(["Zuerst Erwähnungen ausschalten: account.description"]);
        expect(table.kinds).toEqual([]);
    });

    it("does not take silence for an answer when nothing can be read", async () => {
        const table = new Table();
        expect((await prepare(table)).said).toEqual(["Nicht prüfbar: Es gibt keine Einstellungen, oder dir fehlt das Leserecht für alle Zeilen"]);
        expect(table.kinds).toEqual([]);
    });

    it.each(["ayonto_inappstatus", "ayonto_emailstatus", "ayonto_teamsstatus", "ayonto_sharestatus"])("takes no share back while a delivery waits (%s)", async (column) => {
        const waiting = valueOf(column === "ayonto_sharestatus" ? column : "ayonto_channelstatus", "pending");
        const table = Object.assign(new Table(), { stored: [settings(false), mention({ [column]: waiting })] });
        table.answers["cleanup.run"] = [{ ...finished, state: "skipped" }];
        expect((await prepare(table)).said).toEqual([
            "Noch nicht fertig. Zustellungen offen: 1, E-Mails nicht bestätigt: 0, Freigaben vergeben: 0. In einer Stunde noch einmal ausführen",
        ]);
        expect(table.kinds).toEqual(["cleanup.run"]);
    });

    it.each<[string, Row, string]>([
        ["an e-mail is not confirmed", { ayonto_emailstatus: valueOf("ayonto_channelstatus", "sending") }, "E-Mails nicht bestätigt: 1, Freigaben vergeben: 0"],
        ["a share is still there", { ayonto_sharestatus: valueOf("ayonto_sharestatus", "granted") }, "E-Mails nicht bestätigt: 0, Freigaben vergeben: 1"],
    ])("is not done while %s", async (_what, columns, words) => {
        const table = Object.assign(new Table(), { stored: [settings(false), mention(columns)] });
        table.answers["shares.revoke"] = [{ state: "done", revoked: 0, kept: 0 }];
        table.answers["cleanup.run"] = [finished];
        expect((await prepare(table)).said.at(-1)).toContain(words);
    });

    it("says why it stopped", async () => {
        const table = Object.assign(new Table(), { stored: [settings(false)] });
        expect((await prepare(table)).said).toEqual(["Abgebrochen: ADMIN_REQUIRED"]);
    });
});

describe("the settings the guide lists", () => {
    const listed = [...GUIDE.slice(GUIDE.indexOf("### Weitere Einstellungen"), GUIDE.indexOf("**Texte.**")).matchAll(/^\| (`.*?) \| (.*?) \| (.*) \|$/gm)];

    it("are settings of the contract, with its defaults and ranges", () => {
        expect(listed.length).toBeGreaterThan(5);
        for (const [, names = "", shown = "", meaning = ""] of listed) {
            const [first = "", ...others] = [...names.matchAll(/`([^`]+)`/g)].map(([, name]) => name ?? "");
            const paths = [first, ...others.map((name) => first.replace(/\.[^.]+$/, name))];
            for (const path of paths) {
                const setting = SETTINGS.find((candidate) => candidate.path === path);
                expect(`${path}: ${shown}`).toBe(`${path}: ${setting?.default === "" ? "leer" : setting?.default === true ? "`true`" : String(setting?.default)}`);
                if (typeof setting?.default === "number") {
                    expect(meaning).toContain(`${String(setting.min)} bis ${String(setting.max)}`);
                }
                // An id has one length. How long a text may be, its author has to know.
                if (setting?.default === "" && !path.endsWith("Id")) {
                    expect(`${path}: ${meaning}`).toMatch(new RegExp(`höchstens .*\\b${String(setting.max)}\\b`));
                }
            }
        }
    });
});
