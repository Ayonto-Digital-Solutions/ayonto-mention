import * as React from "react";
import { FluentProvider, Text, makeStyles, tokens, webDarkTheme, webLightTheme } from "@fluentui/react-components";
import type { Theme } from "@fluentui/react-components";
import type { Extension } from "@codemirror/state";

import type { EditorChange, EditorContent, EditorMode, PlainReason } from "../editor/content";
import type { LinkOpener } from "../editor/fieldState";
import { FIELD_NOTICES } from "../editor/fieldView";
import type { FieldNotice, NotTold } from "../editor/fieldView";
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
     * False for a field that is plain text on purpose: a text field, with no
     * buttons for formatting. Settled when the field is first drawn, as in
     * `MarkdownEditor`. True when left out.
     */
    readonly formatting?: boolean | undefined;
    /** What is added to the editor by somebody else. Read when the editor is built, as in `MarkdownEditor`. */
    readonly additions?: readonly Extension[] | undefined;
    /** Said with the editor's own hint on its keys, see `MarkdownEditorProps`. */
    readonly additionsHint?: string | null | undefined;
    /** How the caller finds the editor again, as in `MarkdownEditor`. */
    readonly seat?: Extension | undefined;
    /** True for a field that must not change. */
    readonly readOnly?: boolean | undefined;
    /** True for a field whose value the user may not read. */
    readonly masked?: boolean | undefined;
    /** Shown above the text: what there is to say about the field. Each kind once, in a fixed order. */
    readonly notices?: readonly FieldNotice[] | undefined;
    /** Shown below the notices: who will not hear of being mentioned. Each reason once. */
    readonly notTold?: readonly NotTold[] | undefined;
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
        width: "100%",
    },
    notice: {
        color: tokens.colorNeutralForeground2,
        display: "block",
        overflowWrap: "anywhere",
        paddingBottom: tokens.spacingVerticalXS,
    },
});

/**
 * A field of formatted text: the editor, and a place for what the caller has to
 * say.
 *
 * Reading and writing are one and the same field. Whoever clicks into it writes,
 * and as long as nobody does, it reads like a finished text. The signs the text
 * is written with can be shown by a button. That is the field's own choice: a
 * code component is drawn again only when its host says so, so it has to live
 * where a click can reach it.
 */
export const MarkdownField: React.FC<MarkdownFieldProps> = (props) => {
    const styles = useStyles();
    const strings = props.strings ?? DEFAULT_MARKDOWN_FIELD_STRINGS;
    const readOnly = props.readOnly === true;
    const masked = props.masked === true;

    const [formatting] = React.useState(props.formatting !== false);
    const [showsSigns, setShowsSigns] = React.useState(false);

    /** Why the field is edited as plain text, or null for one with formatting. */
    const [plain, setPlain] = React.useState<PlainReason | null>(null);
    const handleStatus = React.useCallback((status: FieldStatus) => {
        setPlain(status.plain);
    }, []);

    const root = React.useRef<HTMLDivElement | null>(null);
    const { onBlur } = props;
    const handleBlur = React.useCallback(
        (event: React.FocusEvent<HTMLDivElement>) => {
            const next = event.relatedTarget;
            // Moving from the text to a button is not leaving the field.
            if (next instanceof Node && root.current?.contains(next) === true) {
                return;
            }
            onBlur?.();
        },
        [onBlur],
    );

    // Plain text has no signs to show, and is edited whatever was chosen while
    // the field still had formatting. In a field that must not change there is
    // no button to choose with.
    const hasSigns = formatting && plain === null && showsSigns;
    const writingMode: EditorMode = hasSigns ? "source" : "edit";
    const mode = readOnly ? "read" : writingMode;
    const theme = props.theme ?? (props.isDarkTheme === true ? webDarkTheme : webLightTheme);

    return (
        <FluentProvider className={styles.provider} theme={theme}>
            <div className={styles.root} onBlur={handleBlur} ref={root}>
                {/* Always there, so that what is added to it is read out — and only that. */}
                <div aria-atomic="false" aria-live="polite" role="status">
                    {FIELD_NOTICES.filter((notice) => props.notices?.includes(notice)).map((notice) => (
                        <Text className={styles.notice} key={notice} size={200}>
                            {strings.fieldNotices[notice]}
                        </Text>
                    ))}
                    {props.notTold?.map(({ reason, names }) => (
                        <Text className={styles.notice} key={`not-told-${reason}`} size={200}>
                            {strings.notTold[reason](names.join(", "))}
                        </Text>
                    ))}
                </div>
                <MarkdownEditor
                    additions={props.additions}
                    additionsHint={props.additionsHint}
                    columnLimit={props.columnLimit}
                    content={props.content}
                    formatting={formatting}
                    isLockTold={props.notices?.includes("offline-locked")}
                    label={props.label}
                    masked={masked}
                    minRows={props.minRows}
                    mode={mode}
                    onChange={props.onChange}
                    onShowSigns={setShowsSigns}
                    onStatus={handleStatus}
                    seat={props.seat}
                    openLink={props.openLink}
                    readOnly={readOnly}
                    revision={props.revision}
                    strings={strings}
                />
            </div>
        </FluentProvider>
    );
};
