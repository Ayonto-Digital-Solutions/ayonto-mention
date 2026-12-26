import * as React from "react";
import {
    Toolbar,
    ToolbarButton,
    makeStyles,
    mergeClasses,
    tokens,
    typographyStyles,
} from "@fluentui/react-components";
import { redo, undo } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";

import type { HeadingLevel } from "../editor/formatting/blocks";
import type { InlineKind } from "../editor/formatting/inline";
import type { ListKind } from "../editor/formatting/lines";
import type { LinkDraft } from "../editor/formatting/link";
import { insertRule, openLinkFields, setTextStyle, toggleBlock, toggleInline } from "../editor/formatting/tools";
import type { Tools } from "../editor/formatting/tools";
import { startMention } from "../editor/mentions/start";
import type { ToolbarStrings } from "../editor/strings";
import { useBarRoom } from "../hooks/useBarRoom";
import { LinkFields } from "./LinkFields";
import { MenuItem, ToolbarMenu } from "./ToolbarMenu";
import { ICONS } from "./toolbarIcons";
import { barLook, keepFocus } from "./toolbarLook";

export interface FormattingToolbarProps {
    readonly tools: Tools;
    readonly strings: ToolbarStrings;
    /** The link being written, or null while none is. */
    readonly link: LinkDraft | null;
    readonly onLinkClosed: () => void;
    /** Whether somebody can be mentioned in this field now. */
    readonly canMention: boolean;
    /** Lets somebody choose images for the text, or null where none can be added now. */
    readonly chooseImages: (() => void) | null;
    /** Whether the text is shown with the signs it is written with. */
    readonly showsSigns: boolean;
    readonly onShowSigns: (shows: boolean) => void;
    /** Whether somebody is in the field. Until then the buttons keep in the background. */
    readonly isWriting: boolean;
    /** The editor the buttons are for, or null while there is none. */
    readonly editor: () => EditorView | null;
}

const useStyles = makeStyles({
    bar: {
        alignItems: "center",
        backgroundColor: tokens.colorNeutralBackground2,
        borderBottom: `1px solid ${tokens.colorNeutralStroke3}`,
        // Inside of the box around the field, whose line is one pixel wide.
        borderRadius: `calc(${tokens.borderRadiusXLarge} - 1px) calc(${tokens.borderRadiusXLarge} - 1px) 0 0`,
        columnGap: "6px",
        flexWrap: "wrap",
        padding: "6px",
        rowGap: "6px",
    },
    barWriting: {
        backgroundColor: tokens.colorNeutralBackground4,
        borderBottomColor: tokens.colorNeutralStroke2,
    },
    group: {
        borderRadius: tokens.borderRadiusLarge,
        columnGap: "2px",
        display: "flex",
        flexShrink: 0,
        padding: "2px",
    },
    groupWriting: {
        backgroundColor: tokens.colorNeutralBackground1,
    },
    end: {
        columnGap: "6px",
        display: "flex",
        marginInlineStart: "auto",
    },
    button: {
        color: tokens.colorNeutralForeground3,
        flexShrink: 0,
        fontWeight: tokens.fontWeightRegular,
        height: "32px",
        justifyContent: "center",
        maxWidth: "none",
        minWidth: "32px",
        // A button of Fluent cuts off what reaches out of it, and the words below do.
        overflow: "visible",
        paddingBlock: 0,
        paddingInline: 0,
        position: "relative",
        whiteSpace: "nowrap",
        // What the button does, in words, at once and for the keyboard, too.
        "::after": {
            backgroundColor: tokens.colorNeutralBackgroundInverted,
            borderRadius: tokens.borderRadiusMedium,
            color: tokens.colorNeutralForegroundInverted,
            content: "attr(data-tip)",
            // Not there at all while nobody asks: hidden words would still widen what the field stands in.
            display: "none",
            fontFamily: tokens.fontFamilyBase,
            fontSize: tokens.fontSizeBase200,
            fontStyle: "normal",
            fontWeight: tokens.fontWeightRegular,
            left: "50%",
            lineHeight: tokens.lineHeightBase200,
            paddingBlock: "4px",
            paddingInline: "8px",
            pointerEvents: "none",
            position: "absolute",
            top: "calc(100% + 8px)",
            transform: "translateX(-50%)",
            zIndex: 400,
        },
        ":focus-visible::after": { display: "block" },
        "@media (hover: hover)": { ":hover::after": { display: "block" } },
    },
    buttonWriting: {
        color: tokens.colorNeutralForeground2,
    },
    forFingers: {
        height: "44px",
        minWidth: "44px",
    },
    /** Its words would reach out of the field on one side. */
    tipToStart: { "::after": { left: "auto", right: 0, transform: "none" } },
    tipToEnd: { "::after": { left: 0, transform: "none" } },
    withMenuOpen: { "::after": { content: "none" } },
    plain: barLook.plain,
    pressed: barLook.on,
    /** Letters stand for what they do: a bold one for bold. */
    letter: {
        fontFamily: tokens.fontFamilyBase,
        fontSize: "15px",
        lineHeight: "20px",
        minWidth: "20px",
        textAlign: "center",
    },
    bold: {
        fontWeight: tokens.fontWeightBold,
    },
    italic: {
        fontFamily: "Georgia, 'Times New Roman', serif",
        fontSize: "16px",
        fontStyle: "italic",
    },
    style: {
        columnGap: "2px",
        paddingInlineEnd: "6px",
        paddingInlineStart: "10px",
    },
    styleName: {
        minWidth: "118px",
        textAlign: "start",
    },
    short: {
        fontWeight: tokens.fontWeightSemibold,
    },
    mention: {
        columnGap: "5px",
        fontWeight: tokens.fontWeightSemibold,
    },
    mentionWriting: {
        color: tokens.colorBrandForegroundLink,
        ":hover": { color: tokens.colorBrandForegroundLinkHover },
        ":hover:active,:active:focus-visible": { color: tokens.colorBrandForegroundLinkPressed },
    },
    mentionNamed: {
        paddingInline: "10px",
    },
    at: {
        fontSize: "16px",
        lineHeight: "20px",
    },
    text0: typographyStyles.body1,
    text1: typographyStyles.subtitle1,
    text2: typographyStyles.subtitle2,
    text3: typographyStyles.body1Strong,
});

const LEVELS: readonly (0 | HeadingLevel)[] = [0, 1, 2, 3];
const LISTS: readonly ListKind[] = ["bullet", "ordered", "task"];

const IS_MAC = /Mac|iPhone|iPad/.test(window.navigator.platform);

type Menu = "style" | "more";

/** Something the toolbar does: a button of the bar, or a line under "More". */
interface Entry {
    readonly name: string;
    /** What a button of the bar says of itself, where its name alone is too little. */
    readonly hint?: string;
    readonly icon: React.ReactElement;
    readonly onClick: () => void;
    /** Whether it is on. Left out where it only does something. */
    readonly pressed?: boolean;
    /** Whether what it opens is open. Left out where it opens nothing. */
    readonly expanded?: boolean;
    readonly disabled?: boolean;
    /** The keys that do the same. */
    readonly keys?: string;
}

/**
 * The buttons above the text.
 *
 * They act on the editor's own selection and give the focus back to it, so that
 * writing goes on where it stopped. Everything stays inside of the field: a menu
 * or a dialog of its own would take the focus out of it, and leaving the field is
 * when Power Apps takes its value.
 *
 * How many of them there are depends on how wide the field is, and not on the
 * window: a form has columns. What has no room is under "More", by its name.
 */
export const FormattingToolbar: React.FC<FormattingToolbarProps> = (props) => {
    const { tools, strings, link, onLinkClosed, chooseImages, showsSigns, onShowSigns, isWriting, editor } = props;
    const styles = useStyles();
    const root = React.useRef<HTMLDivElement | null>(null);
    const { room, forFingers } = useBarRoom(root, chooseImages === null ? 0 : 1);

    const [menu, setMenu] = React.useState<Menu | null>(null);
    const styleGroup = React.useRef<HTMLDivElement>(null);
    const moreGroup = React.useRef<HTMLDivElement>(null);
    const canOpen = isWriting && tools.enabled;
    React.useEffect(() => {
        if (!canOpen) {
            setMenu(null);
        }
    }, [canOpen]);

    const hasFocus = (): boolean => root.current?.contains(root.current.ownerDocument.activeElement) === true;
    // When the buttons are taken away or go out of use, whoever was on one of them is in the text again. The browser
    // would let go of the focus without a word, and the field would never hear that it was left.
    React.useLayoutEffect(() => {
        if (!tools.enabled && hasFocus()) {
            editor()?.focus();
        }
    }, [editor, tools.enabled]);
    React.useLayoutEffect(() => {
        const bar = root.current;
        return () => {
            if (bar?.contains(bar.ownerDocument.activeElement) === true) {
                editor()?.focus();
            }
        };
    }, [editor]);
    const toggleMenu = (which: Menu) => (): void => {
        if (!hasFocus()) {
            // The menu is about the text: whoever chooses from it is in the field.
            editor()?.focus();
        }
        setMenu((open) => (open === which ? null : which));
    };
    const closeMenu = (byEscape: boolean): void => {
        if (byEscape && hasFocus()) {
            (menu === "style" ? styleGroup : moreGroup).current?.querySelector("button")?.focus();
        }
        setMenu(null);
    };
    /** What a button does. It ends in the text, unless the fields for a link were opened. */
    const act = (does: (view: EditorView) => void, staysInText = true) => (): void => {
        setMenu(null);
        const view = editor();
        if (view !== null) {
            does(view);
            if (staysInText) {
                view.focus();
            }
        }
    };

    /** What is on at the caret. While nobody is in the text, nothing is shown to be. */
    const isOn = (on: boolean): { readonly pressed: boolean } => ({ pressed: canOpen && on });
    const letter = (text: string, className: string): React.ReactElement => (
        <span aria-hidden="true" className={mergeClasses(styles.letter, className)}>
            {text}
        </span>
    );
    const inline = (kind: InlineKind, icon: React.ReactElement, keys?: string): Entry => ({
        name: strings.inline[kind],
        icon,
        onClick: act(toggleInline(kind)),
        ...isOn(tools.inline.has(kind)),
        ...(keys === undefined ? {} : { keys }),
    });
    const list = (kind: ListKind): Entry => ({
        name: strings.lists[kind],
        icon: ICONS[kind],
        onClick: act(toggleBlock({ block: "list", kind })),
        ...isOn(tools.list === kind),
    });
    const highlight = inline("highlight", ICONS.highlight);
    const linkEntry: Entry = {
        name: tools.link ? strings.linkEdit : strings.link,
        icon: ICONS.link,
        onClick: link === null ? act(openLinkFields, false) : act(onLinkClosed),
        expanded: link !== null,
        keys: withControl("K", strings),
    };
    const imageEntries: readonly Entry[] = chooseImages === null ? [] : [{ name: strings.image, hint: strings.imageHint, icon: ICONS.image, onClick: act(chooseImages) }];
    const undoEntry: Entry = {
        name: strings.undo,
        icon: ICONS.undo,
        onClick: act(undo),
        disabled: !tools.canUndo,
        keys: withControl("Z", strings),
    };
    const redoEntry: Entry = {
        name: strings.redo,
        icon: ICONS.redo,
        onClick: act(redo),
        disabled: !tools.canRedo,
        keys: IS_MAC ? "⇧⌘Z" : withControl("Y", strings),
    };
    const signs: Entry = {
        name: strings.showSigns,
        icon: ICONS.signs,
        onClick: act(() => {
            onShowSigns(!showsSigns);
        }),
        pressed: tools.enabled && showsSigns,
    };
    const isPhone = room === "phone";
    const more: readonly Entry[] = [
        ...(isPhone ? [highlight, list("ordered"), list("task"), linkEntry, ...imageEntries] : []),
        inline("strikethrough", ICONS.strikethrough),
        {
            name: strings.quote,
            icon: ICONS.quote,
            onClick: act(toggleBlock({ block: "quote" })),
            ...isOn(tools.quote),
        },
        { name: strings.rule, icon: ICONS.rule, onClick: act(insertRule) },
        inline("code", ICONS.code),
        ...(room === "wide" ? [] : [undoEntry, redoEntry]),
        ...(isPhone && !showsSigns ? [signs] : []),
    ];

    const look = (...classes: (string | false)[]): string =>
        mergeClasses(
            styles.button,
            styles.plain,
            isWriting && styles.buttonWriting,
            forFingers && styles.forFingers,
            ...classes,
        );
    const button = ({ name, hint, icon, onClick, pressed, expanded, disabled, keys }: Entry, tip?: string): React.ReactElement => {
        const label = hint ?? (keys === undefined ? name : `${name} (${keys})`);
        return (
            <ToolbarButton
                appearance="subtle"
                aria-label={label}
                className={look(
                    tip ?? false,
                    (pressed === true || expanded === true) && styles.pressed,
                )}
                data-tip={label}
                disabled={!tools.enabled || disabled === true}
                icon={icon}
                key={name}
                onClick={onClick}
                onMouseDown={keepFocus}
                {...(pressed === undefined ? {} : { "aria-pressed": pressed })}
                {...(expanded === undefined ? {} : { "aria-expanded": expanded })}
            />
        );
    };
    const group = (label: string, content: React.ReactNode, ref?: React.Ref<HTMLDivElement>): React.ReactElement => (
        <div
            aria-label={label}
            className={mergeClasses(styles.group, isWriting && styles.groupWriting)}
            ref={ref ?? null}
            role="group"
        >
            {content}
        </div>
    );

    // Deeper headings can be brought along by a text that is pasted. They look like the small one.
    const level = LEVELS[Math.min(tools.heading, 3)] ?? 0;
    const looks = [styles.text0, styles.text1, styles.text2, styles.text3];

    return (
        <div ref={root}>
            <Toolbar aria-label={strings.label} className={mergeClasses(styles.bar, isWriting && styles.barWriting)} size="small">
                {group(
                    strings.textStyle,
                    <>
                        <ToolbarButton
                            appearance="subtle"
                            aria-expanded={menu === "style"}
                            aria-label={`${strings.textStyle}: ${strings.textStyles[level]}`}
                            className={look(styles.style, styles.tipToEnd, menu === "style" && styles.withMenuOpen)}
                            data-tip={strings.textStyleHint}
                            disabled={!tools.enabled}
                            onClick={toggleMenu("style")}
                            onMouseDown={keepFocus}
                        >
                            {room === "wide" ? (
                                <span className={styles.styleName}>{strings.textStyles[level]}</span>
                            ) : (
                                <span aria-hidden="true" className={styles.short}>
                                    Aa
                                </span>
                            )}
                            {ICONS.open}
                        </ToolbarButton>
                        {menu === "style" ? (
                            <ToolbarMenu group={styleGroup} label={strings.textStyle} onClose={closeMenu}>
                                {LEVELS.map((one) => (
                                    <MenuItem
                                        forFingers={forFingers}
                                        key={one}
                                        name={strings.textStyles[one]}
                                        onClick={act(setTextStyle(one))}
                                        pressed={one === level}
                                    >
                                        <span className={looks[one]}>{strings.textStyles[one]}</span>
                                    </MenuItem>
                                ))}
                            </ToolbarMenu>
                        ) : null}
                    </>,
                    styleGroup,
                )}
                {group(
                    strings.groups.font,
                    <>
                        {button(inline("strong", letter(strings.boldLetter, styles.bold), withControl("B", strings)))}
                        {button(inline("emphasis", letter(strings.italicLetter, styles.italic), withControl("I", strings)))}
                        {isPhone ? null : button(highlight)}
                    </>,
                )}
                {group(strings.groups.lists, (isPhone ? LISTS.slice(0, 1) : LISTS).map((kind) => button(list(kind))))}
                {isPhone && !props.canMention
                    ? null
                    : group(
                          strings.groups.insert,
                          <>
                              {props.canMention ? (
                                  <ToolbarButton
                                      appearance="subtle"
                                      aria-label={strings.mentionHint}
                                      className={look(
                                          styles.mention,
                                          isWriting && styles.mentionWriting,
                                          room === "wide" && styles.mentionNamed,
                                      )}
                                      data-tip={strings.mentionHint}
                                      disabled={!tools.enabled}
                                      onClick={act(startMention)}
                                      onMouseDown={keepFocus}
                                  >
                                      <span aria-hidden="true" className={styles.at}>
                                          @
                                      </span>
                                      {room === "wide" ? strings.mention : null}
                                  </ToolbarButton>
                              ) : null}
                              {isPhone ? null : button(linkEntry)}
                              {isPhone ? null : imageEntries.map((entry) => button(entry, room === "wide" ? undefined : styles.tipToStart))}
                          </>,
                      )}
                {group(
                    strings.more,
                    <>
                        <ToolbarButton
                            appearance="subtle"
                            aria-expanded={menu === "more"}
                            aria-label={strings.more}
                            className={look(menu === "more" && styles.withMenuOpen)}
                            data-tip={strings.more}
                            disabled={!tools.enabled}
                            icon={ICONS.more}
                            onClick={toggleMenu("more")}
                            onMouseDown={keepFocus}
                        />
                        {menu === "more" ? (
                            <ToolbarMenu group={moreGroup} label={strings.more} onClose={closeMenu} twoColumns={isPhone}>
                                {more.map(({ keys: _keys, expanded: _expanded, hint: _hint, ...entry }) => (
                                    <MenuItem {...entry} forFingers={forFingers} key={entry.name} />
                                ))}
                            </ToolbarMenu>
                        ) : null}
                    </>,
                    moreGroup,
                )}
                <div className={styles.end}>
                    {room === "wide"
                        ? group(
                              strings.groups.history,
                              <>
                                  {button(undoEntry, styles.tipToStart)}
                                  {button(redoEntry, styles.tipToStart)}
                              </>,
                          )
                        : null}
                    {/* The way back from the signs is always in sight. */}
                    {isPhone && !showsSigns ? null : group(strings.showSigns, button(signs, styles.tipToStart))}
                </div>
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

function withControl(key: string, strings: ToolbarStrings): string {
    return IS_MAC ? `⌘${key}` : `${strings.controlKey}+${key}`;
}
