/**
 * The control's bundle contains other people's code, and their licence asks
 * for its notice to go with it. This holds `THIRD-PARTY-NOTICES.md` against the
 * packages that are installed: every one that can get into the bundle is
 * listed with its copyright, and nothing else is.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const PCF = join(__dirname, "..");
const NOTICES = readFileSync(join(PCF, "..", "THIRD-PARTY-NOTICES.md"), "utf8");

/** The host provides these, see `platform-library` in the manifest. They bring packages of their own. */
const FROM_THE_HOST: readonly string[] = ["react", "react-dom", "@fluentui/react-components"];

interface PackageFile {
    readonly license?: string;
    readonly dependencies?: Readonly<Record<string, string>>;
}

function packageFile(folder: string): PackageFile {
    return JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as PackageFile;
}

function folderOf(name: string): string {
    return join(PCF, "node_modules", ...name.split("/"));
}

/** Every package the bundle can contain: what the control depends on, and what that depends on. */
function bundled(): readonly string[] {
    const found = new Set<string>();
    const open = Object.keys(packageFile(PCF).dependencies ?? {}).filter((name) => !FROM_THE_HOST.includes(name));
    for (let name = open.pop(); name !== undefined; name = open.pop()) {
        if (!found.has(name)) {
            found.add(name);
            open.push(...Object.keys(packageFile(folderOf(name)).dependencies ?? {}));
        }
    }
    return [...found].sort();
}

/** The copyright line of a package's licence, without the address in it. */
function copyrightOf(name: string): string {
    const file = readdirSync(folderOf(name)).find((entry) => /^licen[cs]e/i.test(entry)) ?? "LICENSE";
    const line = readFileSync(join(folderOf(name), file), "utf8")
        .split("\n")
        .find((text) => text.startsWith("Copyright"));
    return (line ?? "no copyright line").replace(/ <[^>]*>/g, "").trim();
}

const LISTED: ReadonlyMap<string, string> = new Map(
    [...NOTICES.matchAll(/^\| `([^`]+)` \| (.+) \|$/gm)].map(([, name = "", copyright = ""]) => [name, copyright] as const)
);

describe("the notices for the code of others in the bundle", () => {
    it("lists every package that can be in it, and no other", () => {
        expect(existsSync(folderOf("@codemirror/view"))).toBe(true);
        expect([...LISTED.keys()].sort()).toEqual(bundled());
    });

    it.each(bundled())("names the copyright of %s, which is under the MIT License", (name) => {
        expect(packageFile(folderOf(name)).license).toBe("MIT");
        expect(LISTED.get(name)).toBe(copyrightOf(name));
    });
});
