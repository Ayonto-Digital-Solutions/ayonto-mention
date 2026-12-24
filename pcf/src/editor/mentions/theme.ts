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
        color: tokens.colorBrandForegroundLink,
        fontWeight: tokens.fontWeightSemibold,
    },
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
        borderRadius: tokens.borderRadiusSmall,
        cursor: "pointer",
        display: "block",
        padding: `${tokens.spacingVerticalXS} ${tokens.spacingHorizontalS}`,
    },
    ".cm-ay-person:hover": { backgroundColor: tokens.colorNeutralBackground1Hover },
    ".cm-ay-person[aria-selected=true]": {
        backgroundColor: tokens.colorNeutralBackground1Selected,
        outline: `${tokens.strokeWidthThin} solid ${tokens.colorStrokeFocus2}`,
        outlineOffset: "-1px",
    },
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
        ".cm-ay-person[aria-selected=true]": {
            backgroundColor: "Highlight",
            color: "HighlightText",
            forcedColorAdjust: "none",
        },
        ".cm-ay-person[aria-selected=true] .cm-ay-person-details": { color: "HighlightText" },
    },
});
