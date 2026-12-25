/**
 * How mentions and the list of people look: Fluent tokens only, as in the theme
 * of the editor, and for forced colours what a background would have said.
 */
import { tokens } from "@fluentui/react-components";
import { EditorView } from "@codemirror/view";

/** So many people are in sight before the list scrolls. The last one is cut, so that it can be seen to go on. */
const VISIBLE_PEOPLE = 5.5;

const oneLine = {
    display: "block",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
};

export const mentionTheme = EditorView.theme({
    ".cm-ay-mention": {
        backgroundColor: tokens.colorBrandBackground2,
        borderRadius: tokens.borderRadiusCircular,
        // A long name that goes on on the next line is round there, too.
        boxDecorationBreak: "clone",
        color: tokens.colorBrandForegroundLink,
        fontWeight: tokens.fontWeightSemibold,
        padding: `1px ${tokens.spacingHorizontalS}`,
    },
    ".cm-ay-avatar": {
        alignItems: "center",
        borderRadius: tokens.borderRadiusCircular,
        boxSizing: "border-box",
        display: "inline-flex",
        flexShrink: 0,
        fontWeight: tokens.fontWeightSemibold,
        justifyContent: "center",
        lineHeight: 1,
        verticalAlign: "text-bottom",
    },
    ".cm-ay-avatar::before": { content: "attr(data-initials)" },
    // Not to be read out in between, where a browser knows how to say so. One that does not keeps the line above.
    ".cm-ay-avatar[data-initials]::before": { content: 'attr(data-initials) / ""' },
    // As high as the line it stands in, in a heading as well.
    ".cm-ay-mention .cm-ay-avatar": {
        height: "1.2em",
        marginInlineEnd: "0.3em",
        // Close to the edge, which is as round.
        marginInlineStart: `calc(2px - ${tokens.spacingHorizontalS})`,
        width: "1.2em",
    },
    ".cm-ay-mention .cm-ay-avatar::before": { fontSize: "0.55em" },
    // The sign is not left alone at the end of a line, with the name on the next one. The name goes on as any text does.
    ".cm-ay-mention-signed": { whiteSpace: "pre" },
    ".cm-ay-mention-text": { whiteSpace: "break-spaces" },
    ".cm-ay-mention-opens": { cursor: "pointer" },
    ".cm-tooltip.cm-ay-people": {
        backgroundColor: tokens.colorNeutralBackground1,
        border: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke1}`,
        borderRadius: tokens.borderRadiusMedium,
        boxShadow: tokens.shadow16,
        boxSizing: "border-box",
        color: tokens.colorNeutralForeground1,
        display: "block",
        fontFamily: tokens.fontFamilyBase,
        fontSize: tokens.fontSizeBase300,
        lineHeight: tokens.lineHeightBase300,
        maxWidth: "min(24rem, 90vw)",
        minWidth: "12rem",
        padding: tokens.spacingVerticalXS,
    },
    ".cm-ay-people-list": {
        display: "block",
        maxHeight: `calc(${VISIBLE_PEOPLE.toString()} * (${tokens.lineHeightBase300} + ${tokens.lineHeightBase200} + 2 * ${tokens.spacingVerticalXS}))`,
        overflowY: "auto",
    },
    ".cm-ay-person": {
        alignItems: "center",
        borderRadius: tokens.borderRadiusSmall,
        columnGap: tokens.spacingHorizontalS,
        cursor: "pointer",
        display: "flex",
        padding: `${tokens.spacingVerticalXS} ${tokens.spacingHorizontalS}`,
    },
    ".cm-ay-person:hover": { backgroundColor: tokens.colorNeutralBackground1Hover },
    ".cm-ay-person[aria-selected=true]": {
        backgroundColor: tokens.colorNeutralBackground1Selected,
        outline: `${tokens.strokeWidthThin} solid ${tokens.colorStrokeFocus2}`,
        outlineOffset: "-1px",
    },
    ".cm-ay-person .cm-ay-avatar": {
        fontSize: tokens.fontSizeBase200,
        height: "28px",
        width: "28px",
    },
    ".cm-ay-person-text": { flexGrow: 1, minWidth: 0 },
    ".cm-ay-person-name": oneLine,
    ".cm-ay-person-details": {
        ...oneLine,
        color: tokens.colorNeutralForeground2,
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200,
    },
    ".cm-ay-people-status": {
        color: tokens.colorNeutralForeground2,
        display: "block",
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200,
        padding: `${tokens.spacingVerticalXS} ${tokens.spacingHorizontalS}`,
    },
    "@media (forced-colors: active)": {
        ".cm-ay-mention": { textDecorationLine: "underline" },
        ".cm-ay-avatar": { border: "1px solid" },
        ".cm-ay-person[aria-selected=true]": {
            backgroundColor: "Highlight",
            color: "HighlightText",
            forcedColorAdjust: "none",
        },
        ".cm-ay-person[aria-selected=true] .cm-ay-person-details": { color: "HighlightText" },
        ".cm-ay-person[aria-selected=true] .cm-ay-avatar": { forcedColorAdjust: "auto" },
    },
});
