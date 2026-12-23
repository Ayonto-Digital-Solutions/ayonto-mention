/**
 * The language of the editor: the one Markdown parser this product has.
 *
 * The editor draws from the syntax tree `markdownParser` builds, the parser the
 * plain text is derived with, so what shows as a heading and what a view reads
 * as one cannot disagree. Nothing is configured on top of it here — no
 * subscript, no superscript, no emoji — and a test holds the two trees against
 * each other for every document of the test vectors.
 *
 * `@codemirror/lang-markdown` is deliberately not used: it brings those
 * extensions, the languages of HTML, CSS and JavaScript, and completion.
 */
import { Language, defineLanguageFacet } from "@codemirror/language";
import { NodeType, Parser, Tree } from "@lezer/common";
import type { Input, PartialParse, TreeFragment } from "@lezer/common";

import { markdownParser } from "../domain/markdownSyntax";
import { MAX_TEXT_LENGTH } from "../domain/plainText";

/** A tree that says nothing about a text of the given length. */
function emptyTree(length: number): Tree {
    return new Tree(NodeType.none, [], [], length);
}

/**
 * One parse of `markdownParser` that cannot take the editor down with it.
 *
 * The parser throws on a document nested deeper than the call stack allows, and
 * the editor parses inside a change to its state and in idle time, where an
 * error would leave a field nobody can type in. A parse that fails gives an
 * empty tree: the text shows as it is written.
 */
class GuardedParse implements PartialParse {
    private readonly inner: PartialParse | null;

    /** `start` begins the parse; null stands for a text that is not parsed at all. */
    public constructor(start: (() => PartialParse) | null, private readonly length: number) {
        let inner: PartialParse | null = null;
        try {
            inner = start === null ? null : start();
        } catch {
            inner = null;
        }
        this.inner = inner;
    }

    public advance(): Tree | null {
        if (this.inner === null) {
            return emptyTree(this.length);
        }
        try {
            return this.inner.advance();
        } catch {
            return emptyTree(this.length);
        }
    }

    public get parsedPos(): number {
        return this.inner === null ? this.length : this.inner.parsedPos;
    }

    public get stoppedAt(): number | null {
        return this.inner === null ? null : this.inner.stoppedAt;
    }

    public stopAt(position: number): void {
        this.inner?.stopAt(position);
    }
}

/**
 * `markdownParser`, asked through a guard. Every tree comes from that parser
 * and no other; this adds two refusals and no syntax.
 *
 * Text longer than the length limit is not parsed at all. The parser takes time
 * in proportion to the square of the length on text built for it, and the limit
 * is the only thing that holds against that. The editor takes the language away
 * from such a field anyway; this is the second lock on the same door.
 */
class GuardedMarkdownParser extends Parser {
    public createParse(
        input: Input,
        fragments: readonly TreeFragment[],
        ranges: readonly { from: number; to: number }[],
    ): PartialParse {
        if (input.length > MAX_TEXT_LENGTH) {
            return new GuardedParse(null, input.length);
        }
        return new GuardedParse(() => markdownParser.startParse(input, fragments, ranges), input.length);
    }
}

/** The Markdown language of the editor. */
export const markdownLanguage = new Language(defineLanguageFacet(), new GuardedMarkdownParser(), [], "markdown");
