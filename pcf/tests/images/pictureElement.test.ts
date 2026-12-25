import * as fs from "node:fs";
import * as path from "node:path";

import { pictureElement } from "../../src/services/images/pictureElement";
import { IMAGE_COLUMN, IMAGE_TABLE, TEXT_COLUMN_LENGTH, imageAddress } from "../../src/services/images/table";

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const nothing = { onShown: (): void => undefined, onMissing: (): void => undefined };

describe("the address of an image", () => {
    it("is the one the Web API of this environment has for it, in full size", () => {
        expect(imageAddress(ID)).toBe(
            "/api/data/v9.2/msdyn_richtextfiles(0f8fad5b-d9cb-469f-a165-70867728950e)/msdyn_imageblob/$value?size=full",
        );
    });

    it("leads to the host the page came from", () => {
        const url = new URL(imageAddress(ID) ?? "", "https://org.example.com/main.aspx?app=1");

        expect(url.origin).toBe("https://org.example.com");
    });

    it.each(["", "1", `${ID})/$value`, `../${ID}`, `${ID}?x=1`, ID.toUpperCase(), `{${ID}}`, `//example.com/${ID}`, `${ID}\n`])(
        "is not built from %j",
        (id) => {
            expect(imageAddress(id)).toBeNull();
            expect(pictureElement(id, "a.png", nothing)).toBeNull();
        },
    );
});

describe("the element that shows an image", () => {
    it("loads one address, late, and says what the image is called", () => {
        const picture = pictureElement(ID, 'a"b<c>.png', nothing);

        expect(picture?.tagName).toBe("IMG");
        expect(picture?.getAttribute("src")).toBe(imageAddress(ID));
        expect(picture?.getAttribute("alt")).toBe('a"b<c>.png');
        expect(picture?.getAttribute("loading")).toBe("lazy");
        expect(picture?.getAttribute("draggable")).toBe("false");
    });

    it("is told to load late before it is told what to load", () => {
        const order: string[] = [];
        const attribute = jest.spyOn(Element.prototype, "setAttribute").mockImplementation((name) => {
            order.push(name);
        });
        const source = jest.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(() => {
            order.push("src");
        });

        pictureElement(ID, "a.png", nothing);

        expect(order.indexOf("loading")).toBeGreaterThanOrEqual(0);
        expect(order.indexOf("loading")).toBeLessThan(order.indexOf("src"));
        attribute.mockRestore();
        source.mockRestore();
    });

    it("says when the image is there and when it is not", () => {
        const told: string[] = [];
        const picture = pictureElement(ID, "a.png", { onShown: () => told.push("shown"), onMissing: () => told.push("missing") });

        picture?.dispatchEvent(new Event("load"));
        picture?.dispatchEvent(new Event("error"));

        expect(told).toEqual(["shown", "missing"]);
    });
});

/**
 * The control loads nothing a text names. An image of the environment is the
 * one exception, and it is made in one place, from a checked identifier.
 */
describe("the whole source of the control", () => {
    const ROOT = path.join(__dirname, "..", "..");
    const sources = ["src", "MentionControl"].flatMap((folder) =>
        fs
            .readdirSync(path.join(ROOT, folder), { encoding: "utf8", recursive: true })
            .filter((name) => /\.tsx?$/.test(name))
            .map((name) => path.join(folder, name)),
    );
    const holding = (pattern: RegExp): string[] =>
        sources.filter((name) => pattern.test(fs.readFileSync(path.join(ROOT, name), "utf8"))).map((name) => name.split(path.sep).join("/"));

    it.each<[string, RegExp]>([
        ["makes an element that loads a picture", /createElement(?:NS)?\([^)]*["'`](?:img|picture|image)["'`]|\bnew Image\b|<(?:img|picture)\b[^>]*=/i],
        ["puts an address on one", /\.(?:src|srcset)\s*=(?!=)|setAttribute(?:NS)?\([^)]*["'`](?:src|srcset)["'`]/],
    ])("%s in one place", (_what, pattern) => {
        expect(sources.length).toBeGreaterThan(80);
        expect(holding(pattern)).toEqual(["src/services/images/pictureElement.ts"]);
    });

    it("knows the address of an image in one place", () => {
        expect(holding(/\/api\/data\//)).toEqual(["src/services/images/table.ts"]);
    });

    it("has the fake in no other source", () => {
        expect(holding(/fakeRichTextFiles/)).toEqual([]);
    });
});

describe("the table", () => {
    it("is the one the contract names", () => {
        const contract = JSON.parse(
            fs.readFileSync(path.join(__dirname, "..", "..", "..", "powerplatform", "contract", "ayonto_text.contract.json"), "utf8"),
        ) as { readonly additions: readonly { readonly path: string; readonly name?: string; readonly entry: Record<string, unknown> }[] };
        const entry = contract.additions.find(({ path: at, name }) => at === "imageReference" && name === "richTextFile")?.entry;

        expect(entry).toMatchObject({
            table: IMAGE_TABLE,
            columns: {
                image: IMAGE_COLUMN.image,
                name: IMAGE_COLUMN.name,
                parentId: IMAGE_COLUMN.parentId,
                parentEntity: IMAGE_COLUMN.parentEntity,
                parentColumn: IMAGE_COLUMN.parentColumn,
            },
            textColumnLength: TEXT_COLUMN_LENGTH,
            address: imageAddress(ID)?.replace(ID, "<imageId>"),
        });
    });
});
