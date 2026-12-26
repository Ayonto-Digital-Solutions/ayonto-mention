/** What files on their way know of the text they were taken for. */
import { HeldText } from "../../src/editor/images/heldText";
import { turns } from "./support";

it("is over for what was taken before, and not for what is taken after that", () => {
    const text = new HeldText();
    const { current } = text;
    expect(text.current).toBe(current);
    expect(current.isOver).toBe(false);

    text.replaced();
    expect(current.isOver).toBe(true);
    expect(text.current.isOver).toBe(false);
    expect(text.record).toBe(0);
    text.recordLeft();
    expect(text.record).toBe(1);
});

it("tells whoever wants to know, at once, and nobody who does not any more", () => {
    const text = new HeldText();
    const told: string[] = [];
    const ends = ["one", "other"].map((name) => text.subscribe(() => told.push(name)));
    text.replaced();
    expect(told).toEqual(["one", "other"]);
    ends[0]?.();
    text.recordLeft();
    expect(told).toEqual(["one", "other", "other"]);
});

it("has nobody wait where nothing is in doubt, and everybody until it is settled", async () => {
    const text = new HeldText();
    const said: string[] = [];
    const wait = async (name: string): Promise<void> => {
        await text.settled();
        said.push(name);
    };
    void wait("before");
    await turns();
    expect(said).toEqual(["before"]);

    text.doubted();
    void wait("in doubt");
    text.doubted();
    void wait("still in doubt");
    await turns();
    expect(said).toEqual(["before"]);
    expect(text.isInDoubt).toBe(true);
    text.confirmed();
    await turns();
    expect(said).toEqual(["before", "in doubt", "still in doubt"]);
    expect(text.isInDoubt).toBe(false);
});

it("lets those go whose text is over, and stays in doubt until the record is left", async () => {
    const text = new HeldText();
    const said: string[] = [];
    text.doubted();
    void text.settled().then(() => said.push("over"));
    text.replaced();
    await turns();
    expect(said).toEqual(["over"]);
    expect(text.isInDoubt).toBe(true);
    text.recordLeft();
    expect(text.isInDoubt).toBe(false);
});
