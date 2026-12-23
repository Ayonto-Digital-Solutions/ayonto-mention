import * as React from "react";

import type { FieldSource, FieldView } from "../editor/fieldView";

/** What a source shows right now, drawn again whenever that changes; null without a source. */
export function useFieldView(source: FieldSource | null): FieldView | null {
    const [, redraw] = React.useReducer((count: number) => count + 1, 0);
    // In the same step as the drawing: nothing the source says in between is missed.
    React.useLayoutEffect(() => source?.subscribe(redraw), [source]);
    return source?.view ?? null;
}
