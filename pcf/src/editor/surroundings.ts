/**
 * What a paste must leave alone: everything around it.
 */
import type { NodeType, Tree } from "@lezer/common";

export function isList(name: string): boolean {
    return name === "BulletList" || name === "OrderedList";
}

/** A paste may split a paragraph or an entry in two, and join two lists into one. */
function mayChange(name: string): boolean {
    return name === "Document" || name === "Paragraph" || name === "ListItem" || isList(name);
}

/**
 * A block, or a cell of a table, that ends or starts where something is pasted
 * takes it in: words at the end of a heading belong to the heading. A link, an
 * address or a mark that did so would be another one.
 */
function mayGrow(type: NodeType): boolean {
    return type.is("Block") || type.name === "TableCell";
}

/** What is around a stretch: the nodes that have to stay, and those that can stand for them. */
interface Surroundings {
    readonly nodes: ReadonlySet<string>;
    readonly offered: ReadonlySet<string>;
}

/**
 * What the parser makes of a document outside of a stretch: every node by name,
 * place and depth of the lists around it. Places behind the stretch are counted
 * from the end, so that two documents that differ in the stretch alone give the
 * same ones. A node that may grow into the stretch goes by the end that is
 * outside of it.
 */
function surroundings(tree: Tree, from: number, to: number): Surroundings {
    const nodes = new Set<string>();
    const offered = new Set<string>();
    const size = tree.length;
    let depth = 0;
    tree.iterate({
        enter({ name, type, from: start, to: end }) {
            if (isList(name)) {
                depth++;
            }
            if (mayChange(name)) {
                return;
            }
            // The mark of a quote in front of a list is in the list or not, by where that list starts.
            const node = name === "QuoteMark" ? name : `${name} ${depth.toString()}`;
            const grows = mayGrow(type);
            if (start < from) {
                const opened = `${node} from ${start.toString()}`;
                const whole = `${opened} to ${end.toString()}`;
                if (end <= from) {
                    nodes.add(grows && end === from ? opened : whole);
                    offered.add(whole);
                }
                if (grows && end >= from) {
                    offered.add(opened);
                }
            }
            if (end > to) {
                const closed = `${node} to -${(size - end).toString()}`;
                const whole = `${closed} from -${(size - start).toString()}`;
                if (start >= to) {
                    nodes.add(grows && start === to ? closed : whole);
                    offered.add(whole);
                }
                if (grows && start <= to) {
                    offered.add(closed);
                }
            }
        },
        leave({ name }) {
            if (isList(name)) {
                depth--;
            }
        },
    });
    return { nodes, offered };
}

/** A stretch of a document. */
export interface Stretch {
    readonly from: number;
    readonly to: number;
}

/**
 * True when everything around a stretch still reads as it did before the
 * stretch was replaced. New nodes may appear, the halves of what was split;
 * none of the old ones may be gone.
 */
export function keepsSurroundings(before: Tree, replaced: Stretch, after: Tree, inserted: Stretch): boolean {
    const { offered } = surroundings(after, inserted.from, inserted.to);
    return [...surroundings(before, replaced.from, replaced.to).nodes].every((node) => offered.has(node));
}
