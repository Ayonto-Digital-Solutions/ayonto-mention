import * as React from "react";

/**
 * How much room a toolbar has: for all of it with its words, for its buttons
 * without them, or for the few of them that a phone shows.
 */
export type BarRoom = "wide" | "narrow" | "phone";

/** From which width on there is that much room, for a mouse and for fingers, whose buttons are larger. */
const WIDE = { mouse: 720, fingers: 880 } as const;
const NARROW = { mouse: 440, fingers: 600 } as const;

function isForFingers(): boolean {
    // Not every host of a control has it, and jsdom has not either.
    return typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
}

function roomFor(width: number, forFingers: boolean): BarRoom {
    const by = forFingers ? "fingers" : "mouse";
    // What was not laid out yet has no width, and says nothing.
    if (width === 0 || width >= WIDE[by]) {
        return "wide";
    }
    return width >= NARROW[by] ? "narrow" : "phone";
}

/** Follows the width of what a toolbar stands in: the window says nothing about it, because a form has columns. */
export function useBarRoom(bar: React.RefObject<HTMLElement>): { readonly room: BarRoom; readonly forFingers: boolean } {
    const [forFingers] = React.useState(isForFingers);
    const [room, setRoom] = React.useState<BarRoom>("wide");
    React.useLayoutEffect(() => {
        const element = bar.current;
        if (element === null) {
            return undefined;
        }
        const measure = (): void => {
            setRoom(roomFor(element.clientWidth, forFingers));
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        return () => {
            observer.disconnect();
        };
    }, [bar, forFingers]);
    return { room, forFingers };
}
