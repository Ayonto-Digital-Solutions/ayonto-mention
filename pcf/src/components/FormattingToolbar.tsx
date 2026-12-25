import * as React from "react";
import {
    Button,
    Field,
    Input,
    Toolbar,
    ToolbarButton,
    ToolbarDivider,
    buttonClassNames,
    makeStyles,
    mergeClasses,
    tokens,
    useId,
} from "@fluentui/react-components";
import { redo, undo } from "@codemirror/commands";
import type { Command, EditorView } from "@codemirror/view";

import type { BlockCommand, HeadingLevel } from "../editor/formatting/blocks";
import type { InlineKind } from "../editor/formatting/inline";
import type { ListKind } from "../editor/formatting/lines";
import { addressOf } from "../editor/formatting/link";
import type { LinkDraft } from "../editor/formatting/link";
import { finishLink, insertRule, openLinkFields, removeLink, toggleBlock, toggleInline } from "../editor/formatting/tools";
import type { Tools } from "../editor/formatting/tools";
import type { ToolbarStrings } from "../editor/strings";
import { ICONS } from "./toolbarIcons";

export interface FormattingToolbarProps {
    readonly tools: Tools;
    readonly strings: ToolbarStrings;
    /** The link being written, or null while none is. */
    readonly link: LinkDraft | null;
    readonly onLinkClosed: () => void;
    /** The editor the buttons are for, or null while there is none. */
    readonly editor: () => EditorView | null;
}

const ICON = `& .${buttonClassNames.icon}`;

const useStyles = makeStyles({
    bar: {
        columnGap: "2px",
        flexWrap: "wrap",
        paddingBlock: tokens.spacingVerticalXXS,
        paddingInline: 0,
        rowGap: "2px",
    },
    button: {
        flexShrink: 0,
        height: "28px",
        justifyContent: "center",
        maxWidth: "none",
        minWidth: "28px",
        paddingBlock: 0,
        paddingInline: "4px",
        // Under the mouse Fluent gives an icon the colour of a pressed one. A button
        // that was just pressed to end something would still look as if it held.
        ":hover": { [ICON]: { color: tokens.colorNeutralForeground2Hover } },
        ":hover:active,:active:focus-visible": { [ICON]: { color: tokens.colorNeutralForeground2Pressed } },
    },
    pressed: {
        backgroundColor: tokens.colorBrandBackground2,
        color: tokens.colorBrandForeground2,
        ":hover": {
            backgroundColor: tokens.colorBrandBackground2Hover,
            [ICON]: { color: tokens.colorBrandForeground2Hover },
        },
        ":hover:active,:active:focus-visible": {
            backgroundColor: tokens.colorBrandBackground2Pressed,
            [ICON]: { color: tokens.colorBrandForeground2Pressed },
        },
        "@media (forced-colors: active)": {
            outlineColor: "Highlight",
            outlineStyle: "solid",
            outlineWidth: "2px",
        },
    },
    divider: {
        flexGrow: 0,
        height: "20px",
        paddingInline: "2px",
    },
    /** Letters stand for what they do: a bold one for bold. */
    letter: {
        fontFamily: tokens.fontFamilyBase,
        fontSize: tokens.fontSizeBase300,
        lineHeight: "20px",
        minWidth: "20px",
        textAlign: "center",
    },
    bold: {
        fontWeight: tokens.fontWeightBold,
    },
    italic: {
        fontFamily: "Georgia, 'Times New Roman', serif",
        fontStyle: "italic",
    },
    heading: {
        fontSize: tokens.fontSizeBase200,
        fontWeight: tokens.fontWeightSemibold,
    },
    link: {
        alignItems: "end",
        columnGap: tokens.spacingHorizontalS,
        display: "flex",
        flexWrap: "wrap",
        paddingBottom: tokens.spacingVerticalS,
        rowGap: tokens.spacingVerticalXS,
    },
    linkField: {
        flexBasis: "180px",
        flexGrow: 1,
        minWidth: 0,
    },
    /** In a line of its own, so that the fields stay where they are. */
    linkRefused: {
        color: tokens.colorPaletteRedForeground1,
        flexBasis: "100%",
        fontSize: tokens.fontSizeBase200,
        lineHeight: tokens.lineHeightBase200,
    },
    linkButtons: {
        columnGap: tokens.spacingHorizontalXS,
        display: "flex",
        flexWrap: "wrap",
        rowGap: tokens.spacingVerticalXS,
    },
});

const LEVELS: readonly HeadingLevel[] = [1, 2, 3];
const DRAWN: readonly Exclude<InlineKind, "strong" | "emphasis">[] = ["strikethrough", "highlight", "code"];
const LISTS: readonly ListKind[] = ["bullet", "ordered", "task"];

const IS_MAC = /Mac|iPhone|iPad/.test(window.navigator.platform);

/** A press on a button leaves the caret and the selection in the text. */
function keepFocus(event: React.MouseEvent): void {
    event.preventDefault();
}

/**
 * The buttons above the text.
 *
 * They act on the editor's own selection and give the focus back to it, so that
 * writing goes on where it stopped. Everything stays inside of the field: a menu
 * or a dialog of its own would take the focus out of it, and leaving the field is
 * when Power Apps takes its value.
 */
export const FormattingToolbar: React.FC<FormattingToolbarProps> = ({ tools, strings, link, onLinkClosed, editor }) => {
    const styles = useStyles();

    const run = (command: Command) => (): void => {
        const view = editor();
        if (view !== null) {
            command(view);
            view.focus();
        }
    };

    const button = (
        key: string,
        name: string,
        content: React.ReactElement,
        command: Command,
        state: { readonly pressed?: boolean; readonly disabled?: boolean; readonly shortcut?: string } = {},
    ): React.ReactElement => {
        const keys = state.shortcut === undefined ? "" : ` (${IS_MAC ? "⌘" : `${strings.controlKey}+`}${state.shortcut})`;
        const pressed = tools.enabled && state.pressed === true;
        return (
            <ToolbarButton
                appearance="subtle"
                aria-label={`${name}${keys}`}
                className={mergeClasses(styles.button, pressed && styles.pressed)}
                disabled={!tools.enabled || state.disabled === true}
                icon={content}
                key={key}
                onClick={run(command)}
                onMouseDown={keepFocus}
                title={`${name}${keys}`}
                {...(state.pressed === undefined ? {} : { "aria-pressed": pressed })}
            />
        );
    };
    const linkName = `${tools.link ? strings.linkEdit : strings.link} (${IS_MAC ? "⌘" : `${strings.controlKey}+`}K)`;
    const letter = (text: string, className: string): React.ReactElement => (
        <span aria-hidden="true" className={mergeClasses(styles.letter, className)}>
            {text}
        </span>
    );
    const block = (command: BlockCommand, key: string, name: string, icon: React.ReactElement, pressed: boolean) =>
        button(key, name, icon, toggleBlock(command), { pressed });
    const divider = (key: string): React.ReactElement => <ToolbarDivider className={styles.divider} key={key} />;

    return (
        <div>
            <Toolbar aria-label={strings.label} className={styles.bar} size="small">
                {LEVELS.map((level) =>
                    block(
                        { block: "heading", level },
                        `h${level.toString()}`,
                        strings.heading(level),
                        letter(`H${level.toString()}`, styles.heading),
                        tools.heading === level,
                    ),
                )}
                {divider("inline")}
                {button("strong", strings.inline.strong, letter(strings.boldLetter, styles.bold), toggleInline("strong"), {
                    pressed: tools.inline.has("strong"),
                    shortcut: "B",
                })}
                {button(
                    "emphasis",
                    strings.inline.emphasis,
                    letter(strings.italicLetter, styles.italic),
                    toggleInline("emphasis"),
                    { pressed: tools.inline.has("emphasis"), shortcut: "I" },
                )}
                {DRAWN.map((kind) =>
                    button(kind, strings.inline[kind], ICONS[kind], toggleInline(kind), { pressed: tools.inline.has(kind) }),
                )}
                {divider("blocks")}
                {LISTS.map((kind) =>
                    block({ block: "list", kind }, kind, strings.lists[kind], ICONS[kind], tools.list === kind),
                )}
                {block({ block: "quote" }, "quote", strings.quote, ICONS.quote, tools.quote)}
                {divider("insert")}
                <ToolbarButton
                    appearance="subtle"
                    aria-expanded={link !== null}
                    aria-label={linkName}
                    className={mergeClasses(styles.button, tools.enabled && tools.link && styles.pressed)}
                    disabled={!tools.enabled}
                    icon={ICONS.link}
                    onClick={() => {
                        const view = editor();
                        if (link !== null) {
                            onLinkClosed();
                            view?.focus();
                        } else if (view !== null) {
                            openLinkFields(view);
                        }
                    }}
                    onMouseDown={keepFocus}
                    title={linkName}
                />
                {button("rule", strings.rule, ICONS.rule, insertRule)}
                {divider("history")}
                {button("undo", strings.undo, ICONS.undo, undo, { disabled: !tools.canUndo })}
                {button("redo", strings.redo, ICONS.redo, redo, { disabled: !tools.canRedo })}
            </Toolbar>
            {link === null || !tools.enabled ? null : (
                <LinkFields
                    draft={link}
                    editor={editor}
                    key={`${link.from.toString()}-${link.to.toString()}`}
                    onClosed={onLinkClosed}
                    strings={strings}
                />
            )}
        </div>
    );
};

interface LinkFieldsProps {
    readonly draft: LinkDraft;
    readonly strings: ToolbarStrings;
    readonly editor: () => EditorView | null;
    readonly onClosed: () => void;
}

/** The two fields a link is written in, right below the buttons. */
const LinkFields: React.FC<LinkFieldsProps> = ({ draft, strings, editor, onClosed }) => {
    const styles = useStyles();
    const [text, setText] = React.useState(draft.text);
    const [address, setAddress] = React.useState(draft.address);
    const [refused, setRefused] = React.useState(false);
    const root = React.useRef<HTMLDivElement | null>(null);
    const refusedId = useId("link-refused");
    // The text is there when some was selected: then the address is what is missing.
    const [firstField] = React.useState(draft.text === "" ? 0 : 1);

    // Asked for once more while they are open, the fields take the focus once more.
    React.useEffect(() => {
        const field = root.current?.querySelectorAll("input")[firstField];
        field?.focus();
        field?.select();
    }, [draft, firstField]);

    // When something else takes the fields away, whoever was in them is in the text again.
    React.useLayoutEffect(() => {
        const row = root.current;
        return () => {
            if (row?.contains(row.ownerDocument.activeElement) === true) {
                editor()?.focus();
            }
        };
    }, [editor]);

    const close = (act?: (view: EditorView) => void): void => {
        const view = editor();
        onClosed();
        if (view !== null) {
            act?.(view);
            view.focus();
        }
    };
    const apply = (): void => {
        const view = editor();
        if (view === null) {
            return;
        }
        if (addressOf(address) === null) {
            setRefused(true);
        } else if (finishLink(view, draft, text, address)) {
            close();
        }
    };
    const handleKey = (event: KeyboardEvent): void => {
        if (event.isComposing) {
            // The key is the input method's.
            return;
        }
        if (event.key === "Escape") {
            // Not the dialog the form may stand in.
            event.stopPropagation();
            event.preventDefault();
            close();
        } else if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
            event.stopPropagation();
            event.preventDefault();
            apply();
        }
    };
    const latestKey = React.useRef(handleKey);
    latestKey.current = handleKey;
    // Not through React: up to version 16 it hears of a key at the document, when
    // a dialog around the form has already closed on it.
    React.useEffect(() => {
        const row = root.current;
        const listen = (event: KeyboardEvent): void => {
            latestKey.current(event);
        };
        row?.addEventListener("keydown", listen);
        return () => {
            row?.removeEventListener("keydown", listen);
        };
    }, []);

    return (
        <div aria-label={strings.link} className={styles.link} ref={root} role="group">
            <Field className={styles.linkField} label={strings.linkText} size="small">
                <Input
                    onChange={(_event, data) => {
                        setText(data.value);
                    }}
                    value={text}
                />
            </Field>
            <Field className={styles.linkField} label={strings.linkAddress} size="small">
                <Input
                    {...(refused ? { "aria-describedby": refusedId, "aria-invalid": true } : {})}
                    inputMode="url"
                    onChange={(_event, data) => {
                        setAddress(data.value);
                        setRefused(false);
                    }}
                    placeholder="https://"
                    value={address}
                />
            </Field>
            <div className={styles.linkButtons}>
                <Button appearance="primary" onClick={apply} size="small">
                    {strings.linkApply}
                </Button>
                {draft.isLink ? (
                    <Button
                        onClick={() => {
                            close((view) => removeLink(view, draft));
                        }}
                        size="small"
                    >
                        {strings.linkRemove}
                    </Button>
                ) : null}
                <Button
                    appearance="subtle"
                    onClick={() => {
                        close();
                    }}
                    size="small"
                >
                    {strings.linkCancel}
                </Button>
            </div>
            {refused ? (
                <div className={styles.linkRefused} id={refusedId} role="alert">
                    {strings.linkRefused}
                </div>
            ) : null}
        </div>
    );
};
