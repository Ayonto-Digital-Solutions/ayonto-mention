import * as React from "react";
import { Button, Field, Input, makeStyles, tokens, useId } from "@fluentui/react-components";
import type { EditorView } from "@codemirror/view";

import { addressOf } from "../editor/formatting/link";
import type { LinkDraft } from "../editor/formatting/link";
import { finishLink, removeLink } from "../editor/formatting/tools";
import type { ToolbarStrings } from "../editor/strings";

const useStyles = makeStyles({
    link: {
        alignItems: "end",
        columnGap: tokens.spacingHorizontalS,
        display: "flex",
        flexWrap: "wrap",
        borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
        paddingBlock: tokens.spacingVerticalM,
        paddingInline: tokens.spacingHorizontalL,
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

export interface LinkFieldsProps {
    readonly draft: LinkDraft;
    readonly strings: ToolbarStrings;
    readonly editor: () => EditorView | null;
    readonly onClosed: () => void;
}

/** The two fields a link is written in, right below the buttons. */
export const LinkFields: React.FC<LinkFieldsProps> = ({ draft, strings, editor, onClosed }) => {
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
