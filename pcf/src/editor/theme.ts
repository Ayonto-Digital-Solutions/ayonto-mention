/**
 * How the editor looks.
 *
 * Every colour, font and distance is a Fluent token, which is a CSS variable
 * the surrounding `FluentProvider` defines. The editor therefore follows the
 * app's theme — light, dark, or whatever a maker built — without knowing
 * which one it is, and a theme that changes under a running control changes
 * the editor with it.
 *
 * High contrast is the browser's forced colours. Text, borders and focus rings
 * are recoloured there without anybody's help; what needs saying is only where
 * a background carries meaning, because backgrounds are taken away.
 */
import { tokens } from "@fluentui/react-components";
import { EditorView } from "@codemirror/view";

import { MAX_FIELD_ROWS } from "../domain/fieldRows";

const heading = (fontSize: string, lineHeight: string): Record<string, string> => ({
    fontSize,
    fontWeight: tokens.fontWeightSemibold,
    lineHeight,
});

/** The indent of a list level, one step per level. */
function listIndents(): Record<string, Record<string, string>> {
    const rules: Record<string, Record<string, string>> = {};
    for (let depth = 2; depth <= 6; depth++) {
        rules[`.cm-ay-depth-${depth.toString()}`] = { paddingInlineStart: `${((depth - 1) * 1.25).toString()}em` };
    }
    return rules;
}

const hintColours: Readonly<Record<string, string>> = {
    note: tokens.colorPaletteBlueBorderActive,
    tip: tokens.colorPaletteGreenBorderActive,
    important: tokens.colorPalettePurpleBorderActive,
    warning: tokens.colorPaletteDarkOrangeBorderActive,
    caution: tokens.colorPaletteRedBorderActive,
};

function hintRules(): Record<string, Record<string, string>> {
    const rules: Record<string, Record<string, string>> = {};
    for (const [kind, colour] of Object.entries(hintColours)) {
        rules[`.cm-ay-hint-${kind}`] = { borderInlineStartColor: colour };
        rules[`.cm-ay-hint-${kind} .cm-ay-hint-label`] = { color: colour };
    }
    return rules;
}

export const editorTheme = EditorView.theme({
    "&": {
        backgroundColor: tokens.colorNeutralBackground1,
        border: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke1}`,
        borderBottomColor: tokens.colorNeutralStrokeAccessible,
        borderRadius: tokens.borderRadiusMedium,
        boxSizing: "border-box",
        color: tokens.colorNeutralForeground1,
        fontFamily: tokens.fontFamilyBase,
        fontSize: tokens.fontSizeBase300,
        lineHeight: tokens.lineHeightBase300,
        minHeight: "inherit",
        width: "100%",
    },
    "&.cm-focused": {
        outline: `${tokens.strokeWidthThick} solid ${tokens.colorStrokeFocus2}`,
        outlineOffset: "-1px",
    },
    "&.cm-ay-locked": {
        backgroundColor: tokens.colorNeutralBackground2,
        borderBottomColor: tokens.colorNeutralStroke1,
    },
    ".cm-scroller": {
        fontFamily: "inherit",
        lineHeight: "inherit",
        maxHeight: `calc(${MAX_FIELD_ROWS.toString()} * ${tokens.lineHeightBase300})`,
        minHeight: "inherit",
        overflow: "auto",
    },
    ".cm-content": {
        caretColor: tokens.colorNeutralForeground1,
        padding: `${tokens.spacingVerticalSNudge} ${tokens.spacingHorizontalMNudge}`,
    },
    ".cm-line": { padding: "0" },
    ".cm-placeholder": { color: tokens.colorNeutralForeground4 },
    "&.cm-ay-mode-source .cm-content": { fontFamily: tokens.fontFamilyMonospace },

    ".cm-ay-mark": { color: tokens.colorNeutralForeground3 },
    ".cm-ay-heading": { fontWeight: tokens.fontWeightSemibold },
    ".cm-ay-h1": heading(tokens.fontSizeBase600, tokens.lineHeightBase600),
    ".cm-ay-h2": heading(tokens.fontSizeBase500, tokens.lineHeightBase500),
    ".cm-ay-h3": heading(tokens.fontSizeBase400, tokens.lineHeightBase400),
    ".cm-ay-strong": { fontWeight: tokens.fontWeightBold },
    ".cm-ay-em": { fontStyle: "italic" },
    ".cm-ay-strike": { textDecorationLine: "line-through" },
    ".cm-ay-highlight": {
        backgroundColor: tokens.colorPaletteYellowBackground2,
        borderRadius: tokens.borderRadiusSmall,
    },
    ".cm-ay-code": {
        backgroundColor: tokens.colorNeutralBackground3,
        borderRadius: tokens.borderRadiusSmall,
        fontFamily: tokens.fontFamilyMonospace,
    },
    ".cm-ay-codeblock": {
        backgroundColor: tokens.colorNeutralBackground3,
        fontFamily: tokens.fontFamilyMonospace,
        paddingInline: tokens.spacingHorizontalS,
    },
    ".cm-ay-codeinfo": { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
    ".cm-ay-quote": {
        borderInlineStart: `${tokens.strokeWidthThick} solid ${tokens.colorNeutralStroke1}`,
        color: tokens.colorNeutralForeground2,
        paddingInlineStart: tokens.spacingHorizontalM,
    },
    ".cm-ay-hint": { backgroundColor: tokens.colorNeutralBackground2, color: tokens.colorNeutralForeground1 },
    ".cm-ay-hint-label": { fontWeight: tokens.fontWeightSemibold },
    ...hintRules(),
    ".cm-ay-list-number": { color: tokens.colorNeutralForeground2 },
    ".cm-ay-bullet": { color: tokens.colorNeutralForeground2 },
    ...listIndents(),
    // The box brings its own size: the page around the control has rules for
    // every `input` of its own, and one of those would stretch it over the line.
    ".cm-ay-task": {
        boxSizing: "border-box",
        cursor: "pointer",
        height: "1em",
        margin: "0 0.4em 0 0",
        padding: "0",
        verticalAlign: "middle",
        width: "1em",
    },
    ".cm-ay-task:disabled": { cursor: "default" },
    ".cm-ay-rule": {
        borderTop: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke1}`,
        display: "inline-block",
        verticalAlign: "middle",
        width: "100%",
    },
    ".cm-ay-link": {
        color: tokens.colorBrandForegroundLink,
        cursor: "pointer",
        textDecorationLine: "underline",
    },
    ".cm-ay-link-text": { color: tokens.colorBrandForegroundLink },
    ".cm-ay-link-blocked": { textDecorationLine: "underline", textDecorationStyle: "dotted" },
    ".cm-ay-image": {
        border: `${tokens.strokeWidthThin} dashed ${tokens.colorNeutralStroke1}`,
        borderRadius: tokens.borderRadiusSmall,
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        padding: `0 ${tokens.spacingHorizontalXS}`,
    },
    ".cm-ay-image-source": { color: tokens.colorNeutralForeground3 },
    ".cm-ay-table": { fontFamily: tokens.fontFamilyMonospace, whiteSpace: "pre" },
    ".cm-ay-table-header": { fontWeight: tokens.fontWeightSemibold },
    ".cm-ay-pipe": { display: "inline-block", textAlign: "center", width: "2ch" },
    ".cm-ay-html": { color: tokens.colorNeutralForeground3, fontFamily: tokens.fontFamilyMonospace },
    ".cm-ay-linkdef": { color: tokens.colorNeutralForeground3 },
    ".cm-ay-footnote-ref": {
        color: tokens.colorBrandForegroundLink,
        fontSize: tokens.fontSizeBase100,
        verticalAlign: "super",
    },
    ".cm-ay-footnote-def": { color: tokens.colorNeutralForeground2, fontSize: tokens.fontSizeBase200 },
    ".cm-ay-footnote-label": { fontWeight: tokens.fontWeightSemibold },

    "@media (forced-colors: active)": {
        "&.cm-focused": { outlineColor: "Highlight" },
        ".cm-ay-mark": { color: "GrayText" },
        ".cm-ay-highlight": { backgroundColor: "Mark", color: "MarkText", forcedColorAdjust: "none" },
        ".cm-ay-code": { outline: "1px solid CanvasText" },
        ".cm-ay-codeblock": { borderInline: "1px solid CanvasText" },
        ".cm-ay-hint": { borderInlineEnd: "1px solid CanvasText" },
        ".cm-ay-link, .cm-ay-link-text": { color: "LinkText" },
    },
});
