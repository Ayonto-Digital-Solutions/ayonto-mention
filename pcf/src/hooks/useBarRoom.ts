import * as React from "react";

/**
 * How much room a toolbar has: for all of it with its words, for its buttons
 * without them, or for the few of them that a phone shows.
 */
export type BarRoom = "wide" | "narrow" | "phone";

/** From which width on there is that much room, for a mouse and for fingers, whose buttons are larger. */
const WIDE = { mouse: 720, fingers: 880 } as const;
const NARROW = { mouse: 456, fingers: 600 } as const;
/** How much more of it one more button takes, with the gap beside it. */
const BUTTON = { mouse: 34, fingers: 46 } as const;

function isForFingers(): boolean {
    // Not every host of a control has it, and jsdom has not either.
    return typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
}

function roomFor(width: number, forFingers: boolean, extraButtons: number): BarRoom {
    const by = forFingers ? "fingers" : "mouse";
    const taken = extraButtons * BUTTON[by];
    // What was not laid out yet has no width, and says nothing.
    if (width === 0 || width >= WIDE[by] + taken) {
        return "wide";
    }
    return width >= NARROW[by] + taken ? "narrow" : "phone";
}

/**
 * Follows the width of what a toolbar stands in: the window says nothing about it, because a form has columns.
 *
 * @param extraButtons How many buttons there are that not every field has.
 */
export function useBarRoom(
    bar: React.RefObject<HTMLElement>,
    extraButtons: number,
): { readonly room: BarRoom; readonly forFingers: boolean } {
    const [forFingers] = React.useState(isForFingers);
    const [room, setRoom] = React.useState<BarRoom>("wide");
    React.useLayoutEffect(() => {
        const element = bar.current;
        if (element === null) {
            return undefined;
        }
        const measure = (): void => {
            setRoom(roomFor(element.clientWidth, forFingers, extraButtons));
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        return () => {
            observer.disconnect();
        };
    }, [bar, forFingers, extraButtons]);
    return { room, forFingers };
}
