import * as React from "react";
import { FluentProvider, Tab, TabList, Text, makeStyles, tokens, webDarkTheme, webLightTheme } from "@fluentui/react-components";
import type { SelectTabData, SelectTabEvent, Theme } from "@fluentui/react-components";

import { EDITOR_MODES } from "../editor/content";
import type { EditorChange, EditorContent, EditorMode } from "../editor/content";
import type { LinkOpener } from "../editor/fieldState";
import { effectiveMode } from "../editor/setup";
import { DEFAULT_MARKDOWN_FIELD_STRINGS } from "../editor/strings";
import type { MarkdownFieldStrings } from "../editor/strings";
import { MarkdownEditor } from "./MarkdownEditor";
import type { FieldStatus } from "./MarkdownEditor";

export interface MarkdownFieldProps {
    /** What the field holds. Taken up when `revision` changes, and at no other time. */
    readonly content: EditorContent;
    /** Counts the times the content was replaced from outside. */
    readonly revision: number;
    /**
     * The mode the field starts in, and the mode it changes to whenever this
     * value changes. In between, the person using the field chooses.
     */
    readonly mode?: EditorMode | undefined;
    /** True for a field that must not change. */
    readonly readOnly?: boolean | undefined;
    /** True for a field whose value the user may not read. */
    readonly masked?: boolean | undefined;
    /** Shown above the text: whatever the caller has to say about the field. */
    readonly notice?: React.ReactNode;
    /** The accessible name of the field. */
    readonly label: string;
    readonly minRows?: number | undefined;
    /** The longest plain text the bound column takes. */
    readonly columnLimit?: number | undefined;
    readonly strings?: MarkdownFieldStrings | undefined;
    /** The host's Fluent theme. Without one, Fluent's web theme is used. */
    readonly theme?: Theme | undefined;
    readonly isDarkTheme?: boolean | undefined;
    /** Told about every change the person makes, with the plain text that belongs to it. */
    readonly onChange: (change: EditorChange) => void;
    /** Told when the focus leaves the field as a whole. */
    readonly onBlur?: (() => void) | undefined;
    /** Opens a link whose address was checked. Without it, links open in a new tab. */
    readonly openLink?: LinkOpener | undefined;
}

const useStyles = makeStyles({
    /**
     * The provider is here for its tokens, not to be seen. Fluent's provider
     * root otherwise paints a background and sets type on whatever it wraps;
     * with no box it does neither, and the variables still reach everything
     * inside.
     */
    provider: {
        display: "contents",
    },
    root: {
        display: "flex",
        flexDirection: "column",
        minWidth: 0,
        rowGap: tokens.spacingVerticalXS,
        width: "100%",
    },
    notice: {
        color: tokens.colorNeutralForeground2,
    },
});

function isEditorMode(value: unknown): value is EditorMode {
    return EDITOR_MODES.some((mode) => mode === value);
}

/**
 * A field of formatted text: the editor, the switch between its modes, and a
 * place for what the caller has to say.
 *
 * The mode is the field's own. A code component is drawn again only when its
 * host says so, so a choice the person makes has to live where a click can
 * reach it. The caller sets where it starts and may set it again.
 */
export const MarkdownField: React.FC<MarkdownFieldProps> = (props) => {
    const styles = useStyles();
    const strings = props.strings ?? DEFAULT_MARKDOWN_FIELD_STRINGS;
    const readOnly = props.readOnly === true;
    const masked = props.masked === true;

    const [chosen, setChosen] = React.useState<EditorMode>(props.mode ?? "edit");
    const requested = props.mode;
    React.useEffect(() => {
        if (requested !== undefined) {
            setChosen(requested);
        }
    }, [requested]);

    /** False for a field that is edited as plain text: it has one way of being shown. */
    const [formatted, setFormatted] = React.useState(true);
    const handleStatus = React.useCallback((status: FieldStatus) => {
        setFormatted(status.plain === null);
    }, []);

    const root = React.useRef<HTMLDivElement | null>(null);
    const { onBlur } = props;
    const handleBlur = React.useCallback(
        (event: React.FocusEvent<HTMLDivElement>) => {
            const next = event.relatedTarget;
            // Moving from the text to the mode switch is not leaving the field.
            if (next instanceof Node && root.current?.contains(next) === true) {
                return;
            }
            onBlur?.();
        },
        [onBlur],
    );

    const handleSelect = React.useCallback((_event: SelectTabEvent, data: SelectTabData) => {
        if (isEditorMode(data.value)) {
            setChosen(data.value);
        }
    }, []);

    // Plain text has one way of being shown, and no switch to leave it by: it
    // is edited, whatever was chosen while the field still had formatting.
    const mode = effectiveMode(formatted ? chosen : "edit", readOnly);
    // A field that must not change offers no editing.
    const offered = EDITOR_MODES.filter((candidate) => !(readOnly && candidate === "edit"));
    const theme = props.theme ?? (props.isDarkTheme === true ? webDarkTheme : webLightTheme);

    return (
        <FluentProvider className={styles.provider} theme={theme}>
            <div className={styles.root} onBlur={handleBlur} ref={root}>
                {masked || !formatted ? null : (
                    <TabList aria-label={strings.modes} onTabSelect={handleSelect} selectedValue={mode} size="small">
                        {offered.map((candidate) => (
                            <Tab key={candidate} value={candidate}>
                                {strings.modeNames[candidate]}
                            </Tab>
                        ))}
                    </TabList>
                )}
                {props.notice === undefined || props.notice === null ? null : (
                    <Text className={styles.notice} role="status" size={200}>
                        {props.notice}
                    </Text>
                )}
                <MarkdownEditor
                    columnLimit={props.columnLimit}
                    content={props.content}
                    label={props.label}
                    masked={masked}
                    minRows={props.minRows}
                    mode={mode}
                    onChange={props.onChange}
                    onStatus={handleStatus}
                    openLink={props.openLink}
                    readOnly={readOnly}
                    revision={props.revision}
                    strings={strings}
                />
            </div>
        </FluentProvider>
    );
};
