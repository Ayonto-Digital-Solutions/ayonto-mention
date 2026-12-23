/**
 * What changed between two versions of a text, line by line.
 *
 * Used to find out what somebody did to a field's plain text outside the editor,
 * so that the same can be done to its Markdown. The comparison works on lines
 * first, because that is how such changes come: a line appended, a line removed,
 * a word corrected. Inside the lines that differ it then narrows each change to
 * the characters that really did, and in the row of a table, whose cells stand
 * between tabs, cell by cell.
 *
 * Pure text in, positions out. No Markdown, no DOM.
 */

/** One replacement: the characters from `from` to `to` of the old text become `insert`. */
export interface TextChange {
    readonly from: number;
    readonly to: number;
    readonly insert: string;
}

/**
 * Above this many line pairs the differing stretch is not aligned line by line
 * but taken as one change. The table the alignment needs has one cell per pair;
 * this keeps it at a few megabytes for a text that was rewritten wholesale.
 */
const MAX_ALIGNMENT_CELLS = 4_000_000;

/**
 * A text as lines, each with the line break that ends it. The last line has
 * none — so a text that ends in a line break has an empty last line, and
 * appending to it is an insertion rather than a change to its last line.
 */
function linesOf(text: string): string[] {
    const lines: string[] = [];
    let start = 0;
    for (let end = text.indexOf("\n"); end !== -1; end = text.indexOf("\n", start)) {
        lines.push(text.slice(start, end + 1));
        start = end + 1;
    }
    lines.push(text.slice(start));
    return lines;
}

interface Hunk {
    /** Lines of the old text, from and to. */
    readonly oldFrom: number;
    readonly oldTo: number;
    /** Lines of the new text, from and to. */
    readonly newFrom: number;
    readonly newTo: number;
}

/**
 * Aligns two stretches of lines by their longest common subsequence and returns
 * the stretches in between, in order.
 */
function alignLines(before: readonly string[], after: readonly string[], offsetOld: number, offsetNew: number): Hunk[] {
    const rows = before.length;
    const columns = after.length;
    if (rows === 0 || columns === 0 || rows * columns > MAX_ALIGNMENT_CELLS) {
        return [{ oldFrom: offsetOld, oldTo: offsetOld + rows, newFrom: offsetNew, newTo: offsetNew + columns }];
    }

    // common[row * width + column]: the length of the longest common
    // subsequence of before[row..] and after[column..].
    const width = columns + 1;
    const common = new Uint16Array((rows + 1) * width);
    const at = (row: number, column: number): number => common[row * width + column] ?? 0;
    for (let row = rows - 1; row >= 0; row--) {
        for (let column = columns - 1; column >= 0; column--) {
            common[row * width + column] =
                before[row] === after[column]
                    ? at(row + 1, column + 1) + 1
                    : Math.max(at(row + 1, column), at(row, column + 1));
        }
    }

    const hunks: Hunk[] = [];
    let row = 0;
    let column = 0;
    let oldFrom = 0;
    let newFrom = 0;
    const close = (): void => {
        if (row > oldFrom || column > newFrom) {
            hunks.push({
                oldFrom: offsetOld + oldFrom,
                oldTo: offsetOld + row,
                newFrom: offsetNew + newFrom,
                newTo: offsetNew + column,
            });
        }
    };
    while (row < rows && column < columns) {
        if (before[row] === after[column]) {
            close();
            row++;
            column++;
            oldFrom = row;
            newFrom = column;
        } else if (at(row + 1, column) >= at(row, column + 1)) {
            row++;
        } else {
            column++;
        }
    }
    row = rows;
    column = columns;
    close();
    return hunks;
}

/** True when a position would fall between the two halves of a surrogate pair. */
function splitsPair(text: string, position: number): boolean {
    const high = text.charCodeAt(position - 1);
    const low = text.charCodeAt(position);
    return high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff;
}

/** One change that turns `before` into `after`, narrowed to the characters that differ. Null for equal texts. */
export function narrowChange(before: string, after: string, offset: number): TextChange | null {
    if (before === after) {
        return null;
    }
    const shorter = Math.min(before.length, after.length);
    let prefix = 0;
    while (prefix < shorter && before.charCodeAt(prefix) === after.charCodeAt(prefix)) {
        prefix++;
    }
    if (splitsPair(before, prefix) || splitsPair(after, prefix)) {
        prefix--;
    }
    let suffix = 0;
    while (
        suffix < shorter - prefix &&
        before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)
    ) {
        suffix++;
    }
    if (splitsPair(before, before.length - suffix) || splitsPair(after, after.length - suffix)) {
        suffix--;
    }
    return {
        from: offset + prefix,
        to: offset + before.length - suffix,
        insert: after.slice(prefix, after.length - suffix),
    };
}

/**
 * The changes that turn one line into another. With as many tabs in both, each
 * cell changed in itself: two addresses corrected in one row of a table are two
 * changes, and the border between their cells is none.
 */
function narrowLine(before: string, after: string, offset: number): TextChange[] {
    const oldCells = before.split("\t");
    const newCells = after.split("\t");
    const pairs: (readonly [string, string])[] =
        oldCells.length === newCells.length
            ? oldCells.map((cell, index) => [cell, newCells[index] ?? ""] as const)
            : [[before, after]];

    const changes: TextChange[] = [];
    let position = offset;
    for (const [oldCell, newCell] of pairs) {
        const change = narrowChange(oldCell, newCell, position);
        if (change !== null) {
            changes.push(change);
        }
        position += oldCell.length + 1;
    }
    return changes;
}

/**
 * The changes that turn `before` into `after`.
 *
 * In ascending order, not overlapping, with positions in `before`. Applying all
 * of them gives exactly `after`.
 */
export function diffText(before: string, after: string): TextChange[] {
    if (before === after) {
        return [];
    }
    const oldLines = linesOf(before);
    const newLines = linesOf(after);

    // Lines that are the same at both ends need no alignment.
    const shorter = Math.min(oldLines.length, newLines.length);
    let head = 0;
    while (head < shorter && oldLines[head] === newLines[head]) {
        head++;
    }
    let tail = 0;
    while (
        tail < shorter - head &&
        oldLines[oldLines.length - 1 - tail] === newLines[newLines.length - 1 - tail]
    ) {
        tail++;
    }

    const hunks = alignLines(
        oldLines.slice(head, oldLines.length - tail),
        newLines.slice(head, newLines.length - tail),
        head,
        head,
    );

    const starts: number[] = [0];
    for (const line of oldLines) {
        starts.push((starts[starts.length - 1] ?? 0) + line.length);
    }
    const startOf = (line: number): number => starts[line] ?? before.length;

    const changes: TextChange[] = [];
    for (const hunk of hunks) {
        const oldCount = hunk.oldTo - hunk.oldFrom;
        const newCount = hunk.newTo - hunk.newFrom;
        if (oldCount === newCount) {
            // The same number of lines: each one changed in itself.
            for (let index = 0; index < oldCount; index++) {
                changes.push(
                    ...narrowLine(
                        oldLines[hunk.oldFrom + index] ?? "",
                        newLines[hunk.newFrom + index] ?? "",
                        startOf(hunk.oldFrom + index),
                    ),
                );
            }
            continue;
        }
        const change = narrowChange(
            oldLines.slice(hunk.oldFrom, hunk.oldTo).join(""),
            newLines.slice(hunk.newFrom, hunk.newTo).join(""),
            startOf(hunk.oldFrom),
        );
        if (change !== null) {
            changes.push(change);
        }
    }
    return changes;
}

/** Applies changes as `diffText` returns them. */
export function applyChanges(text: string, changes: readonly TextChange[]): string {
    let result = "";
    let position = 0;
    for (const change of changes) {
        result += text.slice(position, change.from) + change.insert;
        position = change.to;
    }
    return result + text.slice(position);
}
