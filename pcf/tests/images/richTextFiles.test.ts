import { MAX_IMAGE_BYTES } from "../../src/domain/imageFile";
import type { ImagePlace, StoreResult } from "../../src/domain/imageTypes";
import { toPlainText } from "../../src/domain/plainText";
import { errorNumber, meaningOf } from "../../src/services/images/errors";
import { FakeRichTextFiles } from "../../src/services/images/fake/fakeRichTextFiles";
import { ASK_TIMEOUT_MS, LOOK_AGAIN_MS, RichTextFiles, STORE_TIMEOUT_MS } from "../../src/services/images/richTextFiles";
import { FakeClock } from "../../src/services/text/fake/fakeClock";
import { HEADS, fileOf, fileOfSize, imageId, turns } from "./support";

const PLACE: ImagePlace = {
    entityName: "account",
    recordId: "11111111-1111-4111-8111-111111111111",
    columnName: "description",
};

function setUp(place: ImagePlace | null = PLACE): { api: FakeRichTextFiles; clock: FakeClock; files: RichTextFiles } {
    const api = new FakeRichTextFiles();
    const clock = new FakeClock();
    return { api, clock, files: new RichTextFiles({ api, place: () => place, scheduler: clock }) };
}

/** Lets a file be read. The browser does that in its own time and not on the clock of the test. */
async function until(condition: () => boolean): Promise<void> {
    while (!condition()) {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
}

const created = (api: FakeRichTextFiles): unknown[] =>
    api.calls.filter(({ name }) => name === "createRecord").map(({ args }) => args[1]);
/** What was put into which row, but for its image. */
const entered = (api: FakeRichTextFiles): unknown[] =>
    api.calls.filter(({ name, args }) => name === "updateRecord" && !isImage(args[2])).map(({ args }) => args.slice(1));
/** The images that were put into rows, as Base64. */
const filled = (api: FakeRichTextFiles): unknown[] =>
    api.calls.flatMap(({ name, args }) => (name === "updateRecord" && isImage(args[2]) ? [[args[1], args[2].msdyn_imageblob]] : []));
const isImage = (data: unknown): data is { readonly msdyn_imageblob: string } =>
    typeof data === "object" && data !== null && "msdyn_imageblob" in data;
/** Keeps the image back, and not the row it goes into. */
function holdImage(api: FakeRichTextFiles): void {
    const create = api.createRecord.bind(api);
    jest.spyOn(api, "createRecord").mockImplementation(async (...args) => {
        const answer = await create(...args);
        api.hold();
        return answer;
    });
}
/** The looks at a row, whether its image is there. */
const looks = (api: FakeRichTextFiles): unknown[] =>
    api.calls.filter(({ name }) => name === "retrieveRecord").map(({ args }) => args);
/** Keeps back what a row says of its image, and not the image. */
function holdLook(api: FakeRichTextFiles): void {
    const update = api.updateRecord.bind(api);
    jest.spyOn(api, "updateRecord").mockImplementation(async (...args) => {
        const answer = await update(...args);
        api.hold();
        return answer;
    });
}
const deleted = (api: FakeRichTextFiles): unknown[] =>
    api.calls.filter(({ name }) => name === "deleteRecord").map(({ args }) => args[1]);

const failed = (reason: string): StoreResult => ({ kind: "failed", reason }) as StoreResult;

describe("storing an image", () => {
    it("makes one row with the place it belongs to, and then puts the file into it as it is", async () => {
        const { api, clock, files } = setUp();
        const file = fileOf(HEADS.png, "Besuch.png", 1000);

        const result = await files.store(file, "Besuch.png").done;

        expect(result).toEqual({ kind: "stored", imageId: "00000000-0000-4000-8000-000000000001" });
        expect(api.calls.map(({ name }) => name)).toEqual(["createRecord", "updateRecord", "retrieveRecord"]);
        expect(new Set(api.calls.map(({ args }) => args[0]))).toEqual(new Set(["msdyn_richtextfile"]));
        // Without the image: the platform would leave it out, and say nothing.
        expect(created(api)).toEqual([
            {
                msdyn_name: "Besuch.png",
                msdyn_parentid: PLACE.recordId,
                msdyn_parententityname: "account",
                msdyn_parententity_fieldname: "description",
            },
        ]);
        expect(filled(api)).toEqual([[imageId(1), expect.any(String) as string]]);
        expect(looks(api)).toEqual([["msdyn_richtextfile", imageId(1), "?$select=msdyn_imageblob_url"]]);
        const [[, base64] = []] = filled(api) as string[][];
        const bytes = Array.from(atob(base64 ?? ""), (character) => character.charCodeAt(0));
        expect(bytes).toEqual([...HEADS.png, ...new Array<number>(992).fill(0)]);
        expect(clock.waiting).toBe(0);
    });

    it.each(["png", "jpeg", "gif"] as const)("takes a %s, whatever the name says", async (kind) => {
        const { files } = setUp();

        expect(await files.store(fileOf(HEADS[kind], "x.dat", 20, ""), "x.dat").done).toMatchObject({ kind: "stored" });
    });

    it("leaves the record out while it has no id", async () => {
        const { api, files } = setUp({ ...PLACE, recordId: null });

        await files.store(fileOf(HEADS.png), "a.png").done;

        expect(created(api)[0]).not.toHaveProperty("msdyn_parentid");
        expect(created(api)[0]).toMatchObject({ msdyn_parententityname: "account" });
    });

    it("asks for the place when the row is made, not when the control starts", async () => {
        const api = new FakeRichTextFiles();
        let place: ImagePlace = { ...PLACE, recordId: null };
        const files = new RichTextFiles({ api, place: () => place, scheduler: new FakeClock() });
        place = PLACE;

        await files.store(fileOf(HEADS.png), "a.png").done;

        expect(created(api)[0]).toMatchObject({ msdyn_parentid: PLACE.recordId });
    });

    it("stores the image all the same where nothing is known of the place, or a name is longer than its column", async () => {
        const nowhere = setUp(null);
        const long = setUp({ ...PLACE, entityName: "e".repeat(101) });

        expect(await nowhere.files.store(fileOf(HEADS.png), "a.png").done).toMatchObject({ kind: "stored" });
        expect(await long.files.store(fileOf(HEADS.png), "a.png").done).toMatchObject({ kind: "stored" });
        expect(Object.keys(created(nowhere.api)[0] as object).sort()).toEqual(["msdyn_name"]);
        expect(created(long.api)[0]).not.toHaveProperty("msdyn_parententityname");
    });

    it.each([
        ["an SVG", "wrong-type", (): File => new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], "a.svg", { type: "image/svg+xml" })],
        ["an SVG that says it is a PNG", "wrong-type", (): File => new File(["<svg onload=alert(1)>"], "a.png", { type: "image/png" })],
        ["a text of two characters", "wrong-type", (): File => new File(["ab"], "a.png", { type: "image/png" })],
        ["an empty file", "empty", (): File => new File([], "a.png", { type: "image/png" })],
        ["a file of one byte more than the column takes", "too-large", (): File => fileOfSize(MAX_IMAGE_BYTES + 1)],
    ])("sends nothing for %s", async (_what, reason, file) => {
        const { api, files } = setUp();

        expect(await files.store(file(), "a").done).toEqual(failed(reason));
        expect(api.calls).toEqual([]);
    });

    it("takes a file of exactly the size the column takes", async () => {
        const { files } = setUp();

        expect(await files.store(fileOfSize(MAX_IMAGE_BYTES), "a.png").done).toMatchObject({ kind: "stored" });
    });

    it("does not read a file that is too large", async () => {
        const { files } = setUp();
        const read = jest.spyOn(FileReader.prototype, "readAsDataURL");

        await files.store(fileOfSize(MAX_IMAGE_BYTES * 100), "Film.png").done;

        expect(read).not.toHaveBeenCalled();
        read.mockRestore();
    });

    it("says so when the browser cannot read the file", async () => {
        const { api, files } = setUp();
        const read = jest.spyOn(FileReader.prototype, "readAsDataURL").mockImplementation(function (this: FileReader) {
            this.onerror?.(new ProgressEvent("error") as ProgressEvent<FileReader>);
        });

        expect(await files.store(fileOf(HEADS.png), "a.png").done).toEqual(failed("unreadable"));
        expect(api.calls).toEqual([]);
        read.mockRestore();
    });

    it.each([false, true])("says which of table and rights is missing (numbers with a sign: %s)", async (isSigned) => {
        const noTable = setUp();
        noTable.api.isSigned = isSigned;
        noTable.api.hasTable = false;
        const noRights = setUp();
        noRights.api.isSigned = isSigned;
        noRights.api.rights.delete("create");

        expect(await noTable.files.store(fileOf(HEADS.png), "a.png").done).toEqual(failed("no-table"));
        expect(await noRights.files.store(fileOf(HEADS.png), "a.png").done).toEqual(failed("no-rights"));
    });

    it.each([
        [0x80072553, "refused"],
        [0x80044a02, "too-large"],
        [0x80040217, "no-table"],
        [0x80072321, "failed"],
    ])("reads the error 0x%s of the platform as %s", async (code, reason) => {
        const { api, files } = setUp();
        api.nextError = code;

        expect(await files.store(fileOf(HEADS.png), "a.png").done).toEqual(failed(reason));
    });

    it("says so when there is no connection, and tries nothing again by itself", async () => {
        const { api, files } = setUp();
        api.isOffline = true;

        expect(await files.store(fileOf(HEADS.png), "a.png").done).toEqual(failed("unreachable"));
        expect(api.calls).toHaveLength(1);
    });

    it("does not say that an image is stored which the platform left out, and takes the empty row away", async () => {
        const { api, clock, files } = setUp();
        api.losesImages = true;
        const upload = files.store(fileOf(HEADS.png), "a.png");
        await until(() => looks(api).length === 1);
        await clock.advance(LOOK_AGAIN_MS - 1);
        expect(looks(api)).toHaveLength(1);
        expect(deleted(api)).toEqual([]);
        await clock.advance(1);

        expect(await upload.done).toEqual(failed("failed"));
        await turns();
        expect(looks(api)).toHaveLength(2);
        expect(api.rows.size).toBe(0);
        expect(clock.waiting).toBe(0);
    });

    it("keeps an image whose row says only at the second look that it is there", async () => {
        const { api, clock, files } = setUp();
        api.lagsBehindFor = 1;
        const upload = files.store(fileOf(HEADS.png), "a.png");
        await until(() => looks(api).length === 1);
        await clock.advance(LOOK_AGAIN_MS);

        expect(await upload.done).toEqual({ kind: "stored", imageId: imageId(1) });
        await turns();
        expect(deleted(api)).toEqual([]);
        expect(clock.waiting).toBe(0);
    });

    it.each([
        ["the first", 0],
        ["the second", 1],
    ])("keeps an image where %s look at its row is never answered, and does not wait for it any longer than for other questions", async (_which, before) => {
        const { api, clock, files } = setUp();
        api.lagsBehindFor = before;
        const look = api.retrieveRecord.bind(api);
        jest.spyOn(api, "retrieveRecord").mockImplementation((...args) =>
            looks(api).length < before ? look(...args) : new Promise(() => undefined),
        );
        const upload = files.store(fileOf(HEADS.png), "a.png");
        await until(() => clock.waiting === 2);
        await clock.advance(before * LOOK_AGAIN_MS + ASK_TIMEOUT_MS - 1);
        expect(clock.waiting).toBe(2);
        await clock.advance(1);

        expect(await upload.done).toEqual({ kind: "stored", imageId: imageId(1) });
        await turns();
        expect(deleted(api)).toEqual([]);
        expect(clock.waiting).toBe(0);
    });

    it.each([
        ["no answer", (api: FakeRichTextFiles) => jest.spyOn(api, "retrieveRecord").mockRejectedValue(new TypeError("Failed to fetch"))],
        ["an answer that does not say", (api: FakeRichTextFiles) => jest.spyOn(api, "retrieveRecord").mockResolvedValue({})],
        ["an answer that is none", (api: FakeRichTextFiles) => jest.spyOn(api, "retrieveRecord").mockResolvedValue(null)],
    ])("keeps an image the platform took, where there is %s to whether it is there", async (_what, given) => {
        const { api, files } = setUp();
        given(api);

        expect(await files.store(fileOf(HEADS.png), "a.png").done).toEqual({ kind: "stored", imageId: imageId(1) });
        await turns();
        expect(deleted(api)).toEqual([]);
    });

    it.each([
        [0x80040220, "no-rights"],
        [0x80072553, "refused"],
        [0x80044a02, "too-large"],
        // The table is there, or there would be no row. It is the row that is gone.
        [0x80040217, "failed"],
        [0x80072321, "failed"],
        [undefined, "unreachable"],
    ])("takes the row away where the image does not go in, with the error %s read as %s", async (errorCode, reason) => {
        const { api, files } = setUp();
        jest.spyOn(api, "updateRecord").mockRejectedValueOnce(Object.assign(new Error("Told to fail"), { errorCode }));

        expect(await files.store(fileOf(HEADS.png), "a.png").done).toEqual(failed(reason));
        await turns();
        expect(deleted(api)).toEqual([imageId(1)]);
        expect(api.rows.size).toBe(0);
    });

    it("stores nothing it could not refer to", async () => {
        const { api, files } = setUp();
        jest.spyOn(api, "createRecord").mockResolvedValue({ entityType: "msdyn_richtextfile", id: "no identifier" });

        expect(await files.store(fileOf(HEADS.png), "a.png").done).toEqual(failed("failed"));
    });
});

describe("an upload that is given up", () => {
    it("settles at once, and sends nothing when the file was not read yet", async () => {
        const { api, clock, files } = setUp();

        const upload = files.store(fileOf(HEADS.png), "a.png");
        upload.cancel();

        expect(await upload.done).toEqual({ kind: "cancelled" });
        await clock.settle();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(api.calls).toEqual([]);
        expect(clock.waiting).toBe(0);
    });

    it("takes the row away that was made all the same", async () => {
        const { api, files } = setUp();
        api.hold();
        const upload = files.store(fileOf(HEADS.png), "a.png");
        await until(() => api.calls.length === 1);

        upload.cancel();
        expect(await upload.done).toEqual({ kind: "cancelled" });
        expect(deleted(api)).toEqual([]);
        api.release();
        await until(() => deleted(api).length === 1);
        await until(() => api.rows.size === 0);
    });

    it("puts nothing more into a row that was made for nobody", async () => {
        const { api, files } = setUp();
        api.hold();
        const upload = files.store(fileOf(HEADS.png), "a.png");
        await until(() => api.calls.length === 1);
        upload.cancel();
        api.release();
        await until(() => api.rows.size === 0 && deleted(api).length === 1);

        expect(filled(api)).toEqual([]);
    });

    it("takes the row away as well when it is given up while the image goes into it", async () => {
        const { api, files } = setUp();
        holdImage(api);
        const upload = files.store(fileOf(HEADS.png), "a.png");
        await until(() => filled(api).length === 1);

        upload.cancel();
        expect(await upload.done).toEqual({ kind: "cancelled" });
        api.release();
        await until(() => deleted(api).length === 1 && api.rows.size === 0);
        await turns();
        expect(deleted(api)).toEqual([imageId(1)]);
    });

    it("is given up when it takes too long, and its row is taken away as well", async () => {
        const { api, clock, files } = setUp();
        api.hold();
        const upload = files.store(fileOf(HEADS.png), "a.png");
        await until(() => api.calls.length === 1);

        await clock.advance(STORE_TIMEOUT_MS - 1);
        expect(clock.waiting).toBe(1);
        await clock.advance(1);
        expect(await upload.done).toEqual(failed("timeout"));
        api.release();
        await until(() => deleted(api).length === 1);
    });

    it("takes the row away, too, when the time is over while the image goes into it", async () => {
        const { api, clock, files } = setUp();
        holdImage(api);
        const upload = files.store(fileOf(HEADS.png), "a.png");
        await until(() => filled(api).length === 1);
        await clock.advance(STORE_TIMEOUT_MS);

        expect(await upload.done).toEqual(failed("timeout"));
        expect(deleted(api)).toEqual([]);
        api.release();
        await until(() => deleted(api).length === 1 && api.rows.size === 0);
        await turns();
        expect(deleted(api)).toEqual([imageId(1)]);
    });

    it("takes the row away as well when it is given up while the row is looked at", async () => {
        const { api, files } = setUp();
        holdLook(api);
        const upload = files.store(fileOf(HEADS.png), "a.png");
        await until(() => looks(api).length === 1);

        upload.cancel();
        expect(await upload.done).toEqual({ kind: "cancelled" });
        api.release();
        await until(() => deleted(api).length === 1 && api.rows.size === 0);
        await turns();
        expect(deleted(api)).toEqual([imageId(1)]);
    });

    it("keeps the row of an upload that is cancelled after it is done", async () => {
        const { api, clock, files } = setUp();
        const upload = files.store(fileOf(HEADS.png), "a.png");
        await upload.done;

        upload.cancel();
        await clock.settle();

        expect(deleted(api)).toEqual([]);
        expect(api.rows.size).toBe(1);
    });

    it("leaves a row where it is when the person may not delete it", async () => {
        const { api, clock, files } = setUp();
        const result = await files.store(fileOf(HEADS.png), "a.png").done;
        api.rights.delete("delete");

        files.discard(result.kind === "stored" ? result.imageId : "");
        await clock.settle();

        expect(deleted(api)).toHaveLength(1);
        expect(api.rows.size).toBe(1);
    });
});

describe("an image that is added before its record is saved", () => {
    const NEW: ImagePlace = { ...PLACE, recordId: null };
    /** The text of a column that names these images. */
    const naming = (...ids: readonly string[]): string => ids.map((id) => `[Bild: a.png (${id})]`).join("\n");
    const store = async (files: RichTextFiles): Promise<string> => {
        const result = await files.store(fileOf(HEADS.png), "a.png").done;
        return result.kind === "stored" ? result.imageId : "";
    };

    it("is told its record once that has an id, and only once", async () => {
        const { api, files } = setUp(NEW);
        const ids = [await store(files), await store(files)];
        const waits = (): boolean[] => [naming(...ids), naming(ids[1] ?? ""), "Vor Ort"].map((text) => files.isWaitedFor(text));
        expect(waits()).toEqual([true, true, false]);

        files.recordSaved(PLACE.recordId ?? "", naming(...ids));
        expect(waits()).toEqual([false, false, false]);
        files.recordSaved(PLACE.recordId ?? "", naming(...ids));
        await turns();

        expect(entered(api)).toEqual(ids.map((id) => [id, { msdyn_parentid: PLACE.recordId }]));
        expect(api.rows.get(ids[0] ?? "")).toMatchObject({ msdyn_parentid: PLACE.recordId, msdyn_name: "a.png" });
    });

    it("waits for a save whose text names it, whatever the form said before", async () => {
        const { api, files } = setUp(NEW);
        const [left, own] = [await store(files), await store(files)];
        const other = "bbbbbbbb-1111-4222-8333-444444444444";

        // Two new records one after the other look like one: only the text tells whose image it is.
        files.recordSaved(other, naming(own));
        await turns();
        expect(entered(api)).toEqual([[own, { msdyn_parentid: other }]]);

        // Somebody took the image out before the save, and took that back after it.
        files.recordSaved(other, naming(own, left));
        await turns();
        expect(entered(api).slice(1)).toEqual([[left, { msdyn_parentid: other }]]);
    });

    it("is told its record also by a heading, whose text the column has in capitals", async () => {
        const { api, files } = setUp(NEW);
        const ids: string[] = [];
        while (ids.length < 10) {
            ids.push(await store(files));
        }
        const last = ids[9] ?? "";
        expect(last).toMatch(/[a-f]/);

        files.recordSaved(PLACE.recordId ?? "", toPlainText(`# ![a.png](ayonto-image:${last})`));
        await turns();
        expect(entered(api)).toEqual([[last, { msdyn_parentid: PLACE.recordId }]]);
    });

    it("is not given the record that is there by the time its file was read", async () => {
        const api = new FakeRichTextFiles();
        let place = PLACE;
        const files = new RichTextFiles({ api, place: () => place, scheduler: new FakeClock() });
        const upload = files.store(fileOf(HEADS.png), "a.png");

        // The file is still being read. The next record is one with an id, or a new one.
        files.recordLeft();
        place = { ...PLACE, recordId: "bbbbbbbb-1111-4222-8333-444444444444" };
        await upload.done;

        expect([...api.rows.values()]).toEqual([expect.not.objectContaining({ msdyn_parentid: expect.anything() as unknown })]);
        expect(entered(api)).toEqual([]);
    });

    it("is told it also when the record was saved while the file was on its way", async () => {
        const api = new FakeRichTextFiles();
        let place = NEW;
        const files = new RichTextFiles({ api, place: () => place, scheduler: new FakeClock() });
        api.hold();
        const upload = files.store(fileOf(HEADS.png), "a.png");
        await until(() => api.calls.length === 1);
        place = PLACE;
        // The text it was saved with does not name the image: it was not in there yet.
        files.recordSaved(PLACE.recordId ?? "", "");
        api.release();
        await upload.done;
        await turns();

        expect(entered(api)).toHaveLength(1);
    });

    it("is told it also when the record was saved while the image went into its row", async () => {
        const { api, files } = setUp(NEW);
        holdImage(api);
        const upload = files.store(fileOf(HEADS.png), "a.png");
        await until(() => filled(api).length === 1);
        files.recordSaved(PLACE.recordId ?? "", "");
        api.release();
        await upload.done;
        await turns();

        expect(entered(api)).toEqual([[imageId(1), { msdyn_parentid: PLACE.recordId }]]);
    });

    it("is told nothing where it has its record, was given up, or the control went on to another record", async () => {
        const known = setUp();
        known.files.recordSaved(PLACE.recordId ?? "", naming(await store(known.files)));
        const given = setUp(NEW);
        const gone = await store(given.files);
        given.files.discard(gone);
        given.files.recordSaved(PLACE.recordId ?? "", naming(gone));
        const left = setUp(NEW);
        const before = await store(left.files);
        left.files.recordLeft();
        left.files.recordSaved(PLACE.recordId ?? "", naming(before));
        await turns();

        expect([known, given, left].map(({ api }) => entered(api))).toEqual([[], [], []]);
    });

    it("is told nothing of the next record when it was still on its way as the control went on", async () => {
        const api = new FakeRichTextFiles();
        let place = NEW;
        const files = new RichTextFiles({ api, place: () => place, scheduler: new FakeClock() });
        const first = await store(files);
        api.hold();
        const upload = files.store(fileOf(HEADS.png), "a.png");
        await until(() => api.calls.filter(({ name }) => name === "createRecord").length === 2);
        place = PLACE;
        files.recordLeft();
        files.recordSaved(PLACE.recordId ?? "", naming(first, imageId(2)));
        api.release();
        expect(await upload.done).toEqual({ kind: "stored", imageId: imageId(2) });
        await turns();

        expect(entered(api)).toEqual([]);
    });

    it.each([
        ["its image went into its row", holdImage, filled],
        ["its row was looked at", holdLook, looks],
    ])("is told nothing of the next record when the control went on while %s", async (_when, hold, seen) => {
        const { api, files } = setUp(NEW);
        hold(api);
        const upload = files.store(fileOf(HEADS.png), "a.png");
        await until(() => seen(api).length === 1);
        files.recordLeft();
        files.recordSaved(PLACE.recordId ?? "", naming(imageId(1)));
        api.release();
        expect(await upload.done).toEqual({ kind: "stored", imageId: imageId(1) });
        await turns();

        expect(entered(api)).toEqual([]);
    });

    it("is told nothing of the record before, though nobody said that the control went on", async () => {
        const { api, files } = setUp(NEW);
        files.recordSaved(PLACE.recordId ?? "", naming(await store(files)));
        const next = await store(files);
        await turns();
        expect(entered(api)).toHaveLength(1);

        const other = "bbbbbbbb-1111-4222-8333-444444444444";
        files.recordSaved(other, naming(next));
        await turns();
        expect(entered(api).slice(1)).toEqual([[next, { msdyn_parentid: other }]]);
    });

    it("is told nothing of a record nobody said was saved", async () => {
        const api = new FakeRichTextFiles();
        let place = NEW;
        const files = new RichTextFiles({ api, place: () => place, scheduler: new FakeClock() });
        api.hold();
        const upload = files.store(fileOf(HEADS.png), "a.png");
        await until(() => api.calls.length === 1);
        place = PLACE;
        api.release();
        await upload.done;
        await turns();

        expect(entered(api)).toEqual([]);
    });

    it("stays as it is when the person may not change it", async () => {
        const { api, files } = setUp(NEW);
        const id = await store(files);
        api.rights.delete("write");
        files.recordSaved(PLACE.recordId ?? "", naming(id));
        await turns();

        expect(entered(api)).toHaveLength(1);
        expect(api.rows.get(id)).not.toHaveProperty("msdyn_parentid");
    });
});

describe("whether images can be added", () => {
    it("is asked once, with one row and no content", async () => {
        const { api, files } = setUp();

        expect(await Promise.all([files.availability(), files.availability()])).toEqual(["ready", "ready"]);
        expect(await files.availability()).toBe("ready");
        expect(api.calls).toEqual([
            { name: "retrieveMultipleRecords", args: ["msdyn_richtextfile", "?$select=msdyn_richtextfileid&$top=1", 1] },
        ]);
    });

    it("tells a table that is missing from a right that is", async () => {
        const noTable = setUp();
        noTable.api.hasTable = false;
        const unknown = setUp();
        unknown.api.nextError = 0x80040217;
        const noRights = setUp();
        noRights.api.rights.delete("read");

        expect(await noTable.files.availability()).toBe("no-table");
        expect(await unknown.files.availability()).toBe("no-table");
        expect(await noRights.files.availability()).toBe("no-rights");
    });

    it("is not known when nobody answers, and is asked again then", async () => {
        const { api, clock, files } = setUp();
        api.hold();
        const answer = files.availability();
        await clock.advance(ASK_TIMEOUT_MS - 1);
        expect(clock.waiting).toBe(1);
        await clock.advance(1);
        expect(await answer).toBe("unknown");

        api.release();
        expect(await files.availability()).toBe("ready");
        expect(api.calls).toHaveLength(2);
        expect(clock.waiting).toBe(0);
    });

    it("is not known without a connection, and is asked again then", async () => {
        const { api, files } = setUp();
        api.isOffline = true;
        expect(await files.availability()).toBe("unknown");

        api.isOffline = false;
        expect(await files.availability()).toBe("ready");
    });
});

describe("why an image does not show", () => {
    const ID = "00000000-0000-4000-8000-000000000001";

    it("is looked up without its content", async () => {
        const { api, files } = setUp();
        await files.whyMissing(ID);

        expect(api.calls).toEqual([{ name: "retrieveRecord", args: ["msdyn_richtextfile", ID, "?$select=msdyn_richtextfileid"] }]);
    });

    it.each<[string, (api: FakeRichTextFiles) => void, string]>([
        ["the row was deleted", () => undefined, "gone"],
        ["nobody may read it", (api) => api.rights.delete("read"), "no-rights"],
        ["there is no table", (api) => (api.hasTable = false), "no-table"],
        ["there is no connection", (api) => (api.isOffline = true), "unreachable"],
        ["the platform has another trouble", (api) => (api.nextError = 0x80072321), "unreachable"],
        ["the row holds no image", (api) => api.rows.set(ID, {}), "no-image"],
    ])("says that %s", async (_what, given, reason) => {
        const { api, files } = setUp();
        given(api);

        expect(await files.whyMissing(ID)).toBe(reason);
    });
});

describe("the number of an error", () => {
    it.each([
        [{ errorCode: 2147746336 }, 0x80040220],
        [{ errorCode: -2147220960 }, 0x80040220],
        [{ errorCode: "0x80040220" }, 0x80040220],
        [{ errorCode: "-2147220960" }, 0x80040220],
        [{ code: 0x80040220 }, 0x80040220],
        [{ errorCode: 0 }, null],
        [{ errorCode: "PrivilegeDenied" }, null],
        [{ message: "0x80040220" }, null],
        [new TypeError("Failed to fetch"), null],
        ["0x80040220", null],
        [null, null],
        [undefined, null],
    ])("in %j", (error, number) => {
        expect(errorNumber(error)).toBe(number);
    });

    it("means a lost connection where there is none", () => {
        expect(meaningOf(new TypeError("Failed to fetch"))).toBe("unreachable");
    });
});
