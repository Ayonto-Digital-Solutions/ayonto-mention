import * as React from "react";
import { Text, makeStyles, mergeClasses, shorthands, tokens } from "@fluentui/react-components";
import { Transaction } from "@codemirror/state";
import type { EditorState, Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { DEFAULT_FIELD_ROWS } from "../domain/fieldRows";
import { changeOf, isTold, lengthShare } from "../editor/content";
import type { EditorChange, EditorContent, EditorMode, PlainReason } from "../editor/content";
import { columnRemaining, editorNotice, fieldReading, plainField, setFocused } from "../editor/fieldState";
import type { EditorNotice, LinkOpener } from "../editor/fieldState";
import { LENGTH_WARNING_SHARE } from "../editor/limits";
import type { LinkDraft } from "../editor/formatting/link";
import { NO_TOOLS, linkAsked, sameTools, toolsOf } from "../editor/formatting/tools";
import type { Tools } from "../editor/formatting/tools";
import { insertImages, offersImages, refuseImages } from "../editor/images/images";
import { applyUnlessLocked, isLocked } from "../editor/lock";
import { canMention } from "../editor/mentions/config";
import { createEditorState, hasAdditions, reconfigure, withoutAdditions } from "../editor/setup";
import type { EditorSetup } from "../editor/setup";
import { DEFAULT_MARKDOWN_FIELD_STRINGS } from "../editor/strings";
import type { MarkdownFieldStrings } from "../editor/strings";
import { TEXT_PADDING } from "../editor/theme";
import { contentTakenUp, isSameContent, isSameText, selectionIn } from "../editor/takeOver";
import { FormattingToolbar } from "./FormattingToolbar";
import { useImagePicker } from "./ImagePicker";

/** What the editor says about its field, beyond the text. */
export interface FieldStatus {
    /** Why the field has no formatting, or null when it has. */
    readonly plain: PlainReason | null;
    /** True when a change made here cost the field its formatting: undoing it brings that back. */
    readonly dropped: boolean;
    /** True when a field with formatting is close to the length limit. */
    readonly nearLimit: boolean;
    /** How many characters the column still takes, or null when it sets no limit. */
    readonly remaining: number | null;
}

const NO_STATUS: FieldStatus = { plain: null, dropped: false, nearLimit: false, remaining: null };

function statusOf(state: EditorState): FieldStatus {
    const reading = state.field(fieldReading);
    return {
        plain: reading.kind === "plain" ? reading.reason : null,
        dropped: state.field(plainField)?.dropped === true,
        nearLimit: lengthShare(reading) >= LENGTH_WARNING_SHARE,
        remaining: columnRemaining(state),
    };
}

function sameStatus(left: FieldStatus, right: FieldStatus): boolean {
    return (
        left.plain === right.plain &&
        left.dropped === right.dropped &&
        left.nearLimit === right.nearLimit &&
        left.remaining === right.remaining
    );
}

export interface MarkdownEditorProps {
    /**
     * What the field holds. Taken up when the editor is built and when
     * `revision` changes, and at no other time. Whoever may build the editor
     * anew — by mounting it again, or by masking and unmasking it — has to hand
     * it what `onChange` last reported (see `contentAfter`).
     */
    readonly content: EditorContent;
    /**
     * Counts the times the content was replaced from outside. The editor holds
     * its own document from the moment it is given one; only a new count makes
     * it take `content` again.
     */
    readonly revision: number;
    /** How a field with formatting is shown. A field without has one way, and this is not looked at. */
    readonly mode: EditorMode;
    /** Told when the person wants to see the signs the text is written with, or no longer. Without it nothing changes. */
    readonly onShowSigns?: ((shows: boolean) => void) | undefined;
    /**
     * False for a field that is plain text on purpose: every character stays the
     * one it is, there are no buttons, and nothing is said about formatting
     * that is missing. Hand it the text of the column (`plainContent`); Markdown
     * would show as it is written. True when left out.
     *
     * It is settled before there is an editor. A value that changes later is not
     * taken up; whoever needs that gives the component another `key`.
     */
    readonly formatting?: boolean | undefined;
    /**
     * What is added to the editor by somebody else, in a field with formatting
     * and in one without alike. Read when the editor is built and at no other
     * time; content that is replaced later gets the same ones, in a new state.
     * A new revision that changes nothing leaves the state alone, and they are
     * told of it (see `contentTakenUp`). They are asked before the editor's own
     * keys and handlers. The lock and the limit of the column stand above them.
     *
     * A state can be built only to be compared with the one that is shown, so
     * building one must not do anything to what is outside of it.
     *
     * When one of them fails, all of them are gone until the next editor is
     * built, and nothing is said about it. The text goes on without them.
     */
    readonly additions?: readonly Extension[] | undefined;
    /** What the additions have on keys, read out with the editor's own hint, and in a field without formatting alone. */
    readonly additionsHint?: string | null | undefined;
    /** How the caller finds the editor again. It stays when the additions fail, and is read when they are. */
    readonly seat?: Extension | undefined;
    /** True for a field that must not change. */
    readonly readOnly: boolean;
    /**
     * True when the caller says why the field cannot be changed right now. "You
     * can only read this" next to that would sound like a right that is missing.
     */
    readonly isLockTold?: boolean | undefined;
    /** True for a field whose value the user may not read. Nothing of it reaches the page. */
    readonly masked: boolean;
    /** The accessible name of the field. */
    readonly label: string;
    readonly minRows?: number | undefined;
    /** The longest plain text the bound column takes. */
    readonly columnLimit?: number | undefined;
    readonly strings?: MarkdownFieldStrings | undefined;
    /** Told about every change the person makes, with the plain text that belongs to it. */
    readonly onChange: (change: EditorChange) => void;
    /** Told when the caret leaves the text. */
    readonly onBlur?: (() => void) | undefined;
    /** Told when the field gains or loses its formatting, or nears a limit. */
    readonly onStatus?: ((status: FieldStatus) => void) | undefined;
    /** Opens a link whose address was checked. Without it, links open in a new tab. */
    readonly openLink?: LinkOpener | undefined;
}

const useStyles = makeStyles({
    /** One box around the buttons, the text and what is said about it. */
    root: {
        backgroundColor: tokens.colorNeutralBackground1,
        border: `1px solid ${tokens.colorNeutralStroke1}`,
        borderRadius: tokens.borderRadiusXLarge,
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        minWidth: 0,
        width: "100%",
    },
    writing: {
        ...shorthands.borderColor(tokens.colorBrandStroke1),
        boxShadow: `0 0 0 1px ${tokens.colorBrandStroke1}`,
        "@media (forced-colors: active)": {
            outlineColor: "Highlight",
            outlineStyle: "solid",
            outlineWidth: "2px",
        },
    },
    locked: {
        backgroundColor: tokens.colorNeutralBackground2,
    },
    editor: {
        minWidth: 0,
        width: "100%",
    },
    footer: {
        alignItems: "baseline",
        color: tokens.colorNeutralForeground3,
        display: "flex",
        flexWrap: "wrap",
    },
    /** Its room is there before somebody writes: a form must not move when they click into the field or out of it. */
    footerInUse: {
        minHeight: tokens.lineHeightBase200,
        paddingBlockEnd: "10px",
        // With the room of the line that is not there yet. One without a colour would be seen with forced colours.
        paddingBlockStart: "9px",
        paddingInline: tokens.spacingHorizontalL,
    },
    footerInSight: {
        borderTopColor: tokens.colorNeutralStroke3,
        borderTopStyle: "solid",
        borderTopWidth: "1px",
        paddingBlockStart: "8px",
    },
    whileWriting: {
        visibility: "hidden",
    },
    messages: {
        display: "flex",
        flexDirection: "column",
        minWidth: 0,
    },
    message: {
        color: tokens.colorNeutralForeground2,
    },
    /** The line for messages is there without any, so the gap is not one between all of them. */
    counter: {
        marginInlineStart: "auto",
        paddingInlineStart: tokens.spacingHorizontalL,
    },
    masked: {
        color: tokens.colorNeutralForeground3,
        display: "block",
        paddingBlock: TEXT_PADDING,
        paddingInline: tokens.spacingHorizontalL,
    },
    /** Read by a screen reader, seen by nobody. */
    srOnly: {
        clip: "rect(0 0 0 0)",
        clipPath: "inset(50%)",
        height: "1px",
        overflow: "hidden",
        position: "absolute",
        whiteSpace: "nowrap",
        width: "1px",
    },
});

/**
 * Gives every editor its own ids, so two fields on one form never describe
 * each other. `React.useId` does not exist in React 16, the version the Power
 * Apps platform library provides.
 */
let editorCount = 0;

/**
 * The Markdown editor of a field: CodeMirror, bound to React.
 *
 * It knows nothing of Dataverse. It is given content and told when that
 * content was replaced; from then on the document is its own, and every change
 * to it is reported with the plain text derived from it.
 *
 * Content that arrives while the person is typing is not taken at once when
 * its text is another one: it would move the text out from under their hands.
 * It waits until the caret leaves the field, and is dropped if they typed in the
 * meantime — they acted after it arrived. A locked field takes it at once.
 *
 * Content with the very text the field shows is taken at once, too, with the
 * caret where it was: only the formatting comes or changes. Content that is
 * what the field holds already changes nothing, and the history stays.
 */
export const MarkdownEditor: React.FC<MarkdownEditorProps> = (props) => {
    const styles = useStyles();
    const strings = props.strings ?? DEFAULT_MARKDOWN_FIELD_STRINGS;

    const idRef = React.useRef("");
    if (idRef.current === "") {
        editorCount += 1;
        idRef.current = `ayonto-editor-${editorCount.toString()}`;
    }
    const hintId = `${idRef.current}-keys`;

    const [formatting] = React.useState(props.formatting !== false);
    const mode = formatting ? props.mode : "edit";

    // The editor's own keys open links and tick tasks, and there are none without formatting.
    const keysHint = [formatting ? strings.keyboardHint : "", props.additionsHint ?? ""].filter((hint) => hint !== "").join(" ");

    const setup: EditorSetup = {
        content: props.content,
        formatting,
        mode,
        readOnly: props.readOnly,
        columnLimit: props.columnLimit ?? null,
        label: props.label,
        // Nobody is asked to write where nothing can be written.
        placeholder: props.readOnly || mode === "read" ? "" : strings.placeholder,
        describedBy: keysHint === "" ? null : hintId,
        strings: strings.preview,
        openLink: props.openLink ?? null,
    };

    const host = React.useRef<HTMLDivElement | null>(null);
    const view = React.useRef<EditorView | null>(null);
    /** What the view was last built from or brought in line with. */
    const shown = React.useRef<{ setup: EditorSetup; revision: number } | null>(null);
    /**
     * Builds a state for the newest content and shows it; set while a view
     * exists. Asked to leave a text that is being edited alone, it does nothing
     * when the new one is another, and says so.
     */
    const adopt = React.useRef<((leaveText: boolean) => boolean) | null>(null);
    const latest = React.useRef({ props, setup });
    latest.current = { props, setup };

    const [status, setStatus] = React.useState<FieldStatus>(NO_STATUS);
    const [notice, setNotice] = React.useState<EditorNotice | null>(null);
    const [tools, setTools] = React.useState<Tools>(NO_TOOLS);
    const shownTools = React.useRef<Tools>(NO_TOOLS);
    /** The link the fields below the buttons are open for. It is about the text as it is, and goes with the next change. */
    const [link, setLink] = React.useState<LinkDraft | null>(null);
    /** Whether somebody is in the field: in its text, on its buttons or in the fields for a link. */
    const [isInside, setInside] = React.useState(false);
    const [mentionsPeople, setMentionsPeople] = React.useState(false);
    const [takesImages, setTakesImages] = React.useState(false);
    const imagePicker = useImagePicker((files) => {
        const editor = view.current;
        if (editor !== null && !insertImages(editor, files)) {
            refuseImages(editor, files);
        }
    });

    const { masked } = props;

    React.useLayoutEffect(() => {
        const parent = host.current;
        if (masked || parent === null) {
            return undefined;
        }

        const report = (state: EditorState): void => {
            const next = statusOf(state);
            setStatus((previous) => (sameStatus(previous, next) ? previous : next));
            latest.current.props.onStatus?.(next);
        };
        const showTools = (state: EditorState): void => {
            const next = formatting ? toolsOf(state) : NO_TOOLS;
            if (!sameTools(shownTools.current, next)) {
                shownTools.current = next;
                setTools(next);
            }
        };

        const listeners = [
            latest.current.props.seat ?? [],
            // Called when the view is done with an update, so whoever is told
            // here may answer at once: with new content, with another mode.
            EditorView.updateListener.of((update) => {
                let told: EditorNotice | null = null;
                let asked: LinkDraft | null = null;
                for (const transaction of update.transactions) {
                    for (const effect of transaction.effects) {
                        if (effect.is(editorNotice)) {
                            told = effect.value;
                        } else if (effect.is(linkAsked)) {
                            asked = effect.value;
                        }
                    }
                }
                if (update.docChanged || asked !== null) {
                    setLink(asked);
                }
                if (update.transactions.length > 0) {
                    showTools(update.state);
                }
                if (update.docChanged || told !== null) {
                    // A notice is about one change and goes with the next one.
                    setNotice(told);
                }
                if (update.docChanged || update.transactions.some((transaction) => transaction.reconfigured)) {
                    report(update.state);
                }
                if (update.docChanged) {
                    // Content that was waiting for the caret to leave is no
                    // longer the newer of the two.
                    if (shown.current !== null) {
                        shown.current = { ...shown.current, revision: latest.current.props.revision };
                    }
                    // Last: what the caller does with it is the caller's, and
                    // must not keep the field from saying where it stands.
                    latest.current.props.onChange(changeOf(update.state.field(fieldReading)));
                }
            }),
        ];

        let { additions } = latest.current.props;
        /** Does something that asks the additions, and once more without them should they fail. */
        const orWithout = <Result,>(ask: () => Result, again: () => Result = ask): Result => {
            try {
                return ask();
            } catch (error) {
                if (additions === undefined) {
                    throw error;
                }
                additions = undefined;
                return again();
            }
        };
        const build = (current: EditorSetup): EditorState =>
            orWithout(() => createEditorState({ ...current, additions }, listeners));

        const editor = new EditorView({
            parent,
            state: build(latest.current.setup),
            dispatchTransactions(transactions, target) {
                const before = target.state;
                try {
                    applyUnlessLocked(transactions, target);
                } catch (error) {
                    // What the editor has, which is not always what the next state would be built with.
                    if (!hasAdditions(before) || target.state !== before) {
                        throw error;
                    }
                    additions = undefined;
                    target.update(withoutAdditions(before, transactions));
                }
            },
        });
        view.current = editor;
        shown.current = { setup: latest.current.setup, revision: latest.current.props.revision };
        adopt.current = (leaveText) => {
            const current = latest.current;
            const before = editor.state;
            const next = build(current.setup);
            if (isSameContent(before, next)) {
                // With whatever else is new, in one step: a lock that comes with
                // the content is in place when the additions hear of it.
                const effects = shown.current === null ? [] : reconfigure(shown.current.setup, current.setup);
                shown.current = { setup: current.setup, revision: current.props.revision };
                editor.dispatch({
                    effects: [contentTakenUp.of(null), ...effects],
                    // Nobody did anything that could be undone.
                    annotations: Transaction.addToHistory.of(false),
                });
                return false;
            }
            const sameText = isSameText(before, next);
            if (leaveText && (!sameText || editor.composing)) {
                return false;
            }
            const settled = (state: EditorState): EditorState =>
                state.update({
                    ...(sameText ? { selection: selectionIn(state, before) } : {}),
                    // The focus stays where it is, and the new state has to know of it.
                    effects: setFocused.of(editor.hasFocus),
                }).state;
            editor.setState(
                orWithout(
                    () => settled(next),
                    () => settled(build(current.setup)),
                ),
            );
            shown.current = { setup: current.setup, revision: current.props.revision };
            setNotice(null);
            setLink(null);
            report(editor.state);
            showTools(editor.state);
            return true;
        };
        report(editor.state);
        showTools(editor.state);

        return () => {
            // First, because an editor that is taken away gives up the focus on
            // its way out. Nobody left the field then, and there is no field
            // any more to take new content.
            view.current = null;
            shown.current = null;
            adopt.current = null;
            editor.destroy();
            setInside(false);
        };
    }, [masked]);

    // The focus leaves the text. React hands this from the inside out: whoever
    // listens around this editor hears of it when the content that waited is
    // in place, and asks the field what it holds after that. A listener of the
    // editor's own would come last, behind all of them.
    const root = React.useRef<HTMLDivElement | null>(null);
    const handleBlur = React.useCallback((event: React.FocusEvent<HTMLDivElement>): void => {
        const next = event.relatedTarget;
        // The buttons and the fields for a link belong to the text.
        if (shown.current === null || (next instanceof Node && root.current?.contains(next) === true)) {
            return;
        }
        setInside(false);
        if (shown.current.revision !== latest.current.props.revision) {
            adopt.current?.(false);
        }
        latest.current.props.onBlur?.();
    }, []);

    const handleFocus = React.useCallback((): void => {
        setInside(true);
    }, []);

    const currentEditor = React.useCallback(() => view.current, []);
    const showSigns = React.useCallback((shows: boolean): void => {
        latest.current.props.onShowSigns?.(shows);
    }, []);
    const closeLink = React.useCallback((): void => {
        setLink(null);
    }, []);

    // Brings the view in line with what was handed in. After every render:
    // what there is to compare is a handful of values.
    React.useEffect(() => {
        const editor = view.current;
        if (editor === null || shown.current === null) {
            return;
        }
        if (props.revision !== shown.current.revision) {
            // In a locked field nobody types, and nothing is moved out from
            // under their hands: what it shows is what the caller holds. The
            // lock may come with the content, in one and the same render.
            const locks = setup.readOnly || setup.mode === "read";
            const isWritten = editor.hasFocus || (link !== null && root.current?.contains(document.activeElement) === true);
            const isEdited = isWritten && !locks && !isLocked(editor.state);
            if (adopt.current?.(isEdited) === true) {
                return;
            }
        }
        const current = shown.current;
        // The content is not compared: it is taken up by its count alone.
        const next: EditorSetup = { ...setup, content: current.setup.content };
        const effects = reconfigure(current.setup, next);
        if (effects.length > 0) {
            editor.dispatch({ effects });
        }
        shown.current = { ...current, setup: next };
    });

    // Whether anybody can be mentioned changes with the connection, and is asked,
    // not told. Behind the one above, which may have unlocked the field just now.
    // With images it is the same.
    React.useEffect(() => {
        setMentionsPeople(view.current !== null && canMention(view.current.state));
        setTakesImages(view.current !== null && offersImages(view.current.state));
    });
    // Once there it stays: the window with the files can be open when the field is read again, and what is
    // chosen then gets an answer.
    const hasImagePicker = React.useRef(false);
    hasImagePicker.current ||= takesImages;

    const reason = status.plain;
    // Out of use while the field is still being read, so that nothing jumps.
    const hasToolbar =
        formatting && !masked && !props.readOnly && mode !== "read" && (reason === null || reason === "loading");
    React.useEffect(() => {
        if (!hasToolbar) {
            // Not to come back with the buttons, and take the focus from wherever it is by then.
            setLink(null);
        }
    }, [hasToolbar]);

    // A column the host will not let this user read shows nothing of its value:
    // not in the field, not in the page, not in any attribute. No editor exists
    // while the field is masked.
    if (masked) {
        return (
            <div className={mergeClasses(styles.root, styles.locked)}>
                <Text aria-label={props.label} className={styles.masked} role="img" size={300}>
                    {strings.maskedValue}
                </Text>
            </div>
        );
    }

    const rows = (props.minRows ?? DEFAULT_FIELD_ROWS).toString();
    const minHeight = `calc(${rows} * ${tokens.lineHeightBase300} + ${TEXT_PADDING} * 2)`;
    const plainNotices = status.dropped ? strings.droppedNotices : strings.plainNotices;
    const messages = [
        !formatting || reason === null || !isTold(reason) ? null : plainNotices[reason],
        reason === null && status.nearLimit ? strings.nearLimit : null,
        notice === null ? null : strings.notices[notice],
    ].filter((message): message is string => message !== null);
    const isLockedField = props.readOnly || mode === "read";
    const isWriting = isInside && !isLockedField;
    const writingHint = mode === "source" ? strings.signsHint : mentionsPeople ? strings.mentionHint : null;
    const lockHint = props.isLockTold === true ? null : strings.readOnlyHint;
    const hint = isLockedField ? lockHint : writingHint;
    const counter = isLockedField || status.remaining === null ? null : strings.charactersLeft(status.remaining);
    const hasFooter = hint !== null || counter !== null || messages.length > 0;
    const isInSight = isWriting || isLockedField || messages.length > 0;
    const atRest = !isWriting && !isLockedField && styles.whileWriting;

    return (
        <div
            className={mergeClasses(styles.root, isWriting && styles.writing, isLockedField && styles.locked)}
            onBlur={handleBlur}
            onFocus={handleFocus}
            ref={root}
        >
            {hasToolbar ? (
                <FormattingToolbar
                    canMention={mentionsPeople}
                    chooseImages={takesImages ? imagePicker.choose : null}
                    editor={currentEditor}
                    isWriting={isWriting}
                    link={link}
                    onLinkClosed={closeLink}
                    onShowSigns={showSigns}
                    showsSigns={mode === "source"}
                    strings={strings.toolbar}
                    tools={tools}
                />
            ) : null}
            {hasImagePicker.current ? imagePicker.input : null}
            <div className={styles.editor} data-ayonto-editor={mode} ref={host} style={{ minHeight }} />
            {keysHint === "" ? null : (
                <span className={styles.srOnly} id={hintId}>
                    {keysHint}
                </span>
            )}
            <div
                className={mergeClasses(
                    styles.footer,
                    hasFooter && styles.footerInUse,
                    hasFooter && isInSight && styles.footerInSight,
                )}
            >
                <div aria-live="polite" className={styles.messages} role="status">
                    {messages.map((message) => (
                        <Text className={styles.message} key={message} size={200}>
                            {message}
                        </Text>
                    ))}
                </div>
                {hint === null || messages.length > 0 ? null : (
                    <Text className={mergeClasses(atRest)} size={200}>
                        {hint}
                    </Text>
                )}
                {counter === null ? null : (
                    <Text className={mergeClasses(styles.counter, atRest)} size={200}>
                        {counter}
                    </Text>
                )}
            </div>
        </div>
    );
};
