/** @jest-environment node */
import { drawCourse, play, shortened, withPeople } from "./support/course";
import type { Course, Growth } from "./support/course";

/**
 * The controller as a whole, in courses nobody thought of: drawn by chance from
 * fixed numbers, and played against the fake with versions. What has to hold is
 * said in `support/course.ts`.
 *
 * Nothing in here depends on the time of day or on how fast the machine is. The
 * time limit is only there for a course that never ends.
 */

/**
 * The first number of each part, and how many courses it plays. The parts were
 * chosen so that they find each of the faults below when its correction is
 * taken back, and not only the course that is written down for it.
 */
const PART = 60;
const PARTS = [1, 61, 121, 181, 241, 301, 361, 601];
/** The parts in which the text, or only its Markdown, becomes too long: the same courses, with that in between. */
const GROWING = [1, 61, 121, 181];
const NEVER_ENDS = 240_000;

const LATE = (delayMilliseconds: number) => ({ takesEffect: true, answer: "late", delayMilliseconds }) as const;

/** Courses that went wrong once, shortened to the steps it takes, and what went wrong. */
const WENT_WRONG: readonly (readonly [string, Course])[] = [
    [
        "a late report of a save set the text back",
        {
            isNew: false,
            controls: 2,
            steps: [
                { do: "fault", call: "createRecord", fault: LATE(33_000) },
                { do: "save" },
                { do: "format", at: 0.22 },
                { do: "report" },
            ],
            ends: "open",
        },
    ],
    [
        "a reading that waited set the text back",
        {
            isNew: false,
            controls: 1,
            steps: [{ do: "save" }, { do: "report" }, { do: "opened" }, { do: "type", at: 0.47 }],
            ends: "open",
        },
    ],
    [
        "the draft for a save took the place of a newer one",
        {
            isNew: false,
            controls: 1,
            steps: [
                { do: "wait", milliseconds: 1 },
                { do: "fault", call: "createRecord", fault: { arrivesAfter: 4000 } },
                { do: "type", at: 0.96 },
                { do: "wait", milliseconds: 301 },
                { do: "format", at: 0.68 },
                { do: "wait", milliseconds: 300 },
                { do: "save" },
                { do: "report" },
                { do: "format", at: 0.26 },
            ],
            ends: "open",
        },
    ],
    [
        "formatting that was changed while the field was read was dropped",
        {
            isNew: false,
            controls: 1,
            steps: [{ do: "wait", milliseconds: 1 }, { do: "opened" }, { do: "format", at: 0.7 }],
            ends: "open",
        },
    ],
    [
        "an older draft of a new record was bound for the later of two saves",
        {
            isNew: true,
            controls: 1,
            steps: [
                { do: "wait", milliseconds: 1 },
                { do: "fault", call: "createRecord", fault: { takesEffect: true, answer: "never" } },
                { do: "save" },
                { do: "report" },
                { do: "format", at: 0.16 },
                { do: "fault", call: "createRecord", fault: { arrivesAfter: 4000 } },
                { do: "save" },
                { do: "report" },
                { do: "erase", at: 0.81 },
                { do: "wait", milliseconds: 31_000 },
            ],
            ends: "left",
        },
    ],
    [
        "the draft of a second control took the place of a newer one when the field was left",
        {
            isNew: false,
            controls: 2,
            steps: [
                { do: "wait", milliseconds: 1500 },
                { do: "switch" },
                { do: "erase", at: 0.09 },
                { do: "fault", call: "createRecord", fault: LATE(1000) },
                { do: "switch" },
                { do: "type", at: 0.71 },
            ],
            ends: "left",
        },
    ],
    [
        "a draft that was refused as outdated was given up when the field was left",
        {
            isNew: false,
            controls: 2,
            steps: [
                { do: "wait", milliseconds: 1500 },
                { do: "erase", at: 0.18 },
                { do: "switch" },
                { do: "format", at: 0.5 },
            ],
            ends: "left",
        },
    ],
    [
        "the draft of a second control was bound over a newer one",
        {
            isNew: true,
            controls: 2,
            steps: [
                { do: "wait", milliseconds: 1 },
                { do: "fault", call: "createRecord", fault: { arrivesAfter: 34_000 } },
                { do: "format", at: 0.48 },
                { do: "switch" },
                { do: "save" },
                { do: "type", at: 0.4 },
                { do: "report" },
            ],
            ends: "open",
        },
    ],
    [
        "the text typed over the limit was set back when the field was read again",
        {
            isNew: false,
            controls: 1,
            steps: [
                { do: "wait", milliseconds: 1 },
                { do: "grow", at: 0.3 },
                { do: "save" },
                { do: "report" },
                { do: "opened" },
                { do: "type", at: 0.26 },
            ],
            ends: "open",
        },
    ],
    [
        "a text whose Markdown alone had become too long was set back when the field was read again",
        {
            isNew: false,
            controls: 1,
            steps: [
                { do: "wait", milliseconds: 1 },
                { do: "save" },
                { do: "report" },
                { do: "opened" },
                { do: "overflow", at: 0.3 },
            ],
            ends: "open",
        },
    ],
    [
        "a text that was shortened while the field was read ended without its formatting",
        {
            isNew: false,
            controls: 1,
            steps: [{ do: "grow", at: 0.27 }, { do: "save" }, { do: "report" }, { do: "opened" }, { do: "shrink" }],
            ends: "open",
        },
    ],
];

/** What went wrong with a course, and the shortest one that shows it. */
async function described(course: Course): Promise<string> {
    const short = await shortened(course);
    return `${(await play(short)).join("\n")}\n${JSON.stringify(short)}`;
}

describe("courses that went wrong once", () => {
    it.each(WENT_WRONG)(
        "keep the user's text and their newest state: %s",
        async (_what, course) => {
            expect(await play(course)).toEqual([]);
        },
        NEVER_ENDS
    );
});

describe("courses drawn by chance", () => {
    it.each([
        ...PARTS.map((first) => [first, "as they are", "nothing"] as const),
        ...GROWING.map((first) => [first, "with a text that becomes too long", "text"] as const),
        ...GROWING.map((first) => [first, "with Markdown that becomes too long, and a text that does not", "markdown"] as const),
    ])(
        "keep the user's text and their newest state, from number %i on, %s",
        async (first, _how, grows) => {
            const failed: string[] = [];
            for (let seed = first; seed < first + PART; seed += 1) {
                const course = drawCourse(seed, grows);
                if ((await play(course)).length > 0) {
                    failed.push(`${String(seed)}: ${await described(course)}`);
                }
            }
            expect(failed).toEqual([]);
        },
        NEVER_ENDS
    );

    it.each(PARTS.flatMap((first) => [[first, "with formatting", true] as const, [first, "without formatting", false] as const]))(
        "keep the user's text and tell whoever was picked, once, from number %i on, %s",
        async (first, _how, formatting) => {
            const failed: string[] = [];
            for (let seed = first; seed < first + PART; seed += 1) {
                const course = withPeople(drawCourse(seed), seed, formatting);
                if ((await play(course)).length > 0) {
                    failed.push(`${String(seed)}: ${await described(course)}`);
                }
            }
            expect(failed).toEqual([]);
        },
        NEVER_ENDS
    );

    it("are the same ones for the same number, and others for another", () => {
        expect(drawCourse(7)).toEqual(drawCourse(7));
        expect(drawCourse(7)).not.toEqual(drawCourse(8));
    });

    it("hold every step there is, both kinds of record, both ends, and a second control", () => {
        const drawn = (parts: readonly number[], grows: Growth): Course[] =>
            parts.flatMap((first) => Array.from({ length: PART }, (_, index) => drawCourse(first + index, grows)));
        const courses = drawn(PARTS, "nothing");
        const stepsOf = (some: readonly Course[]): string[] =>
            [...new Set(some.flatMap((course) => course.steps.map((step) => step.do)))].sort();

        const usual = [
            "away",
            "erase",
            "fault",
            "format",
            "leave",
            "opened",
            "other",
            "outside",
            "report",
            "save",
            "switch",
            "type",
            "wait",
        ];
        expect(stepsOf(courses)).toEqual(usual);
        expect(stepsOf(drawn(GROWING, "text"))).toEqual([...usual, "grow", "shrink"].sort());
        expect(stepsOf(drawn(GROWING, "markdown"))).toEqual([...usual, "overflow"].sort());
        expect(new Set(courses.map((course) => [course.isNew, course.controls, course.ends].join()))).toHaveProperty("size", 8);
    });
});
