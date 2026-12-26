/**
 * How images and files on their way look: Fluent tokens only, as in the theme
 * of the editor, and for forced colours what a background would have said.
 */
import { tokens } from "@fluentui/react-components";
import { EditorView } from "@codemirror/view";

/** A box within the line, for what is no picture. */
const box = {
    alignItems: "center",
    backgroundColor: tokens.colorNeutralBackground3,
    border: `${tokens.strokeWidthThin} solid ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusMedium,
    boxSizing: "border-box",
    color: tokens.colorNeutralForeground2,
    display: "inline-flex",
    flexWrap: "wrap",
    fontSize: tokens.fontSizeBase200,
    fontWeight: tokens.fontWeightRegular,
    gap: `0 ${tokens.spacingHorizontalS}`,
    lineHeight: tokens.lineHeightBase200,
    maxWidth: "100%",
    // A line of a table does not wrap, and a sentence has to.
    overflowWrap: "anywhere",
    padding: `${tokens.spacingVerticalXS} ${tokens.spacingHorizontalS}`,
    whiteSpace: "normal",
};

export const imageTheme = EditorView.theme({
    ".cm-ay-picture": { display: "inline-block", maxWidth: "100%", verticalAlign: "bottom" },
    // As large as it is, and never wider than the field.
    ".cm-ay-picture img": {
        borderRadius: tokens.borderRadiusMedium,
        display: "block",
        height: "auto",
        maxWidth: "100%",
    },
    ".cm-ay-picture[data-state=loading], .cm-ay-picture[data-state=missing]": { ...box, verticalAlign: "baseline" },
    // It has to be in the page to be loaded, and there is nothing to see of it yet.
    ".cm-ay-picture[data-state=loading] img": { height: "1px", overflow: "hidden", width: "1px" },
    ".cm-ay-picture[data-state=missing] .cm-ay-picture-label": {
        color: tokens.colorNeutralForeground1,
        fontWeight: tokens.fontWeightSemibold,
    },
    ".cm-ay-upload": { ...box, cursor: "default", userSelect: "none" },
    ".cm-ay-upload[data-state=failed]": {
        backgroundColor: tokens.colorStatusDangerBackground1,
        borderColor: tokens.colorStatusDangerBorder1,
        color: tokens.colorStatusDangerForeground1,
    },
    ".cm-ay-upload-button": {
        backgroundColor: "transparent",
        border: "none",
        borderRadius: tokens.borderRadiusSmall,
        color: "inherit",
        cursor: "pointer",
        fontFamily: "inherit",
        fontSize: "inherit",
        fontWeight: tokens.fontWeightSemibold,
        lineHeight: "inherit",
        // Large enough for a finger.
        minHeight: "24px",
        padding: `0 ${tokens.spacingHorizontalXS}`,
        textDecorationLine: "underline",
    },
    ".cm-ay-upload-button:focus-visible": {
        outline: `${tokens.strokeWidthThick} solid ${tokens.colorStrokeFocus2}`,
    },
    "@media (forced-colors: active)": {
        ".cm-ay-upload[data-state=failed]": { borderStyle: "dashed" },
    },
});
