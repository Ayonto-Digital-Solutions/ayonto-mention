/**
 * Whether the caret is behind an "@" that asks for somebody.
 *
 * What counts is the text as it is read, not as it is written: in front of the
 * "@" there has to be the start of the text, white space or an opening bracket
 * in the plain text. Markup that formats something is not in it and does not
 * count; signs that format nothing are, and do. So people are offered exactly
 * where a name is found again once it is written.
 *
 * In a field with formatting an "@" in code and in the address of a link asks
 * for nobody.
 */
import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";

import { findMentionTrigger, opensMention } from "../../domain/mentionText";
import type { MentionTrigger } from "../../domain/mentionText";
import { plainOffsetAt } from "../../domain/plainText";
import { fieldReading } from "../fieldState";
import { markdownLanguage } from "../language";

/** How long the editor's own parse may be waited for, in milliseconds. Past that the text is parsed on the spot. */
const PARSE_BUDGET = 50;

/** Code, and every part of a link but its text, where one is defined as well: none of it is text. */
const NOT_IN: ReadonlySet<string> = new Set([
    "InlineCode",
    "FencedCode",
    "CodeBlock",
    "URL",
    "LinkTitle",
    "LinkLabel",
]);

/** The syntax tree of all of the document. It never depends on how far the editor has got with it. */
export function wholeTree(state: EditorState): Tree {
    return (
        ensureSyntaxTree(state, state.doc.length, PARSE_BUDGET) ?? markdownLanguage.parser.parse(state.doc.toString())
    );
}

function standsInText(state: EditorState, at: number): boolean {
    // The address of a link that is not closed yet is none to the parser.
    if (state.doc.sliceString(Math.max(0, at - 2), at) === "](") {
        return false;
    }
    for (let node: SyntaxNode | null = wholeTree(state).resolveInner(at, 1); node !== null; node = node.parent) {
        if (NOT_IN.has(node.name)) {
            return false;
        }
    }
    return true;
}

/** Whether an "@" at a position of the document can ask for somebody. */
export function opensPickerAt(state: EditorState, at: number): boolean {
    const reading = state.field(fieldReading);
    if (reading.kind === "plain") {
        return opensMention(reading.plainText, at);
    }
    const { projection } = reading;
    return opensMention(projection.text, plainOffsetAt(projection, at, "after")) && standsInText(state, at);
}

/** Markup behind the "@" ends what is asked for: `@Dana**` closes a bold word. */
const MARKUP = /[*`<>|[\]]|~~|==/;

/** What the caret asks for, at its places in the document, or null when it asks for nobody. */
export function triggerAt(state: EditorState, caret: number): MentionTrigger | null {
    const line = state.doc.lineAt(caret);
    const found = findMentionTrigger(line.text, caret - line.from, (_text, at) => opensPickerAt(state, line.from + at));
    if (found === null || (state.field(fieldReading).kind === "formatted" && MARKUP.test(found.query))) {
        return null;
    }
    return { start: line.from + found.start, end: caret, query: found.query };
}
