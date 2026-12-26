import * as React from "react";
import { Button, makeStyles, mergeClasses, tokens } from "@fluentui/react-components";

import { barLook, keepFocus } from "./toolbarLook";

/** Between a menu and its button, and between a menu and the edge of the window. */
const GAP = 6;

const useStyles = makeStyles({
    menu: {
        backgroundColor: tokens.colorNeutralBackground1,
        border: `1px solid ${tokens.colorNeutralStroke1}`,
        borderRadius: tokens.borderRadiusLarge,
        boxShadow: tokens.shadow16,
        boxSizing: "border-box",
        color: tokens.colorNeutralForeground1,
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr)",
        maxWidth: `calc(100vw - ${(2 * GAP).toString()}px)`,
        overflowY: "auto",
        padding: "6px",
        position: "fixed",
        width: "max-content",
        // Where the list of people is drawn, too.
        zIndex: 500,
    },
    twoColumns: {
        gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
        // One that is left over has the whole row.
        "& > :last-child:nth-child(odd)": {
            gridColumnEnd: "-1",
            gridColumnStart: "1",
        },
    },
    item: {
        columnGap: "12px",
        fontWeight: tokens.fontWeightRegular,
        justifyContent: "flex-start",
        maxWidth: "none",
        minHeight: "36px",
        minWidth: 0,
        paddingBlock: "4px",
        paddingInline: "10px",
        textAlign: "start",
        "& > svg": {
            flexShrink: 0,
        },
    },
    itemForFingers: {
        minHeight: "44px",
    },
    on: barLook.on,
});

/**
 * Puts a menu under its button, or above it where there is more room, and
 * inside of the window. Its place is measured from the window, because the form
 * may cut off whatever reaches out of the field. Something around the field can
 * change what `fixed` is measured from, so where the menu landed is looked at.
 */
function placeAt(menu: HTMLElement, group: HTMLElement): void {
    const { style } = menu;
    style.left = "0px";
    style.top = "0px";
    style.maxHeight = "none";
    const { documentElement } = menu.ownerDocument;
    const from = group.getBoundingClientRect();
    const size = menu.getBoundingClientRect();
    const below = documentElement.clientHeight - from.bottom - 2 * GAP;
    const above = from.top - 2 * GAP;
    const isBelow = size.height <= below || below >= above;
    const height = Math.min(size.height, Math.max(isBelow ? below : above, 0));
    const left = Math.max(GAP, Math.min(from.left, documentElement.clientWidth - size.width - GAP));
    const top = isBelow ? from.bottom + GAP : from.top - GAP - height;
    if (height < size.height) {
        style.maxHeight = `${height.toString()}px`;
    }
    style.left = `${(left - size.left).toString()}px`;
    style.top = `${(top - size.top).toString()}px`;
}

export interface ToolbarMenuProps {
    readonly label: string;
    /** What the menu and its button stand in. */
    readonly group: React.RefObject<HTMLElement>;
    readonly twoColumns?: boolean;
    /** Told when the menu is to close; true when Escape did it. */
    readonly onClose: (byEscape: boolean) => void;
}

/**
 * A list of buttons under one of the toolbar.
 *
 * It is a part of the field and not a layer above the page: one of those would
 * take the focus, and leaving the field is when Power Apps takes its value.
 * With the mouse the focus stays in the text, so Escape has to be heard there,
 * and going on writing closes the menu.
 */
export const ToolbarMenu: React.FC<ToolbarMenuProps> = ({ label, group, twoColumns, onClose, children }) => {
    const styles = useStyles();
    const root = React.useRef<HTMLDivElement | null>(null);
    const close = React.useRef(onClose);
    close.current = onClose;

    React.useLayoutEffect(() => {
        const menu = root.current;
        const page = menu?.ownerDocument;
        const view = page?.defaultView;
        if (menu === null || page === undefined || view === null || view === undefined) {
            return undefined;
        }
        const isOwn = (target: EventTarget | null): boolean =>
            target instanceof Node && group.current?.contains(target) === true;
        const place = (event?: Event): void => {
            // The menu can be scrolled itself.
            if (group.current !== null && !(event !== undefined && isOwn(event.target))) {
                placeAt(menu, group.current);
            }
        };
        const press = (event: Event): void => {
            if (!isOwn(event.target)) {
                close.current(false);
            }
        };
        const leave = (event: Event): void => {
            if (event.target instanceof Element && event.target.closest('[role="toolbar"]') === null) {
                close.current(false);
            }
        };
        const key = (event: KeyboardEvent): void => {
            if (event.isComposing) {
                return;
            }
            if (event.key === "Escape") {
                // Not the dialog the form may stand in.
                event.stopPropagation();
                event.preventDefault();
                close.current(true);
            } else {
                leave(event);
            }
        };
        place();
        // On the way down: what is below may keep an event to itself.
        page.addEventListener("mousedown", press, true);
        page.addEventListener("keydown", key, true);
        page.addEventListener("focusin", leave);
        view.addEventListener("scroll", place, true);
        view.addEventListener("resize", place);
        return () => {
            page.removeEventListener("mousedown", press, true);
            page.removeEventListener("keydown", key, true);
            page.removeEventListener("focusin", leave);
            view.removeEventListener("scroll", place, true);
            view.removeEventListener("resize", place);
        };
    }, [group]);

    return (
        <div
            aria-label={label}
            className={mergeClasses(styles.menu, twoColumns === true && styles.twoColumns)}
            ref={root}
            role="group"
        >
            {children}
        </div>
    );
};

export interface MenuItemProps {
    readonly name: string;
    readonly icon?: React.ReactElement;
    /** Whether what the item does is on. Left out for one that only does something. */
    readonly pressed?: boolean | undefined;
    readonly disabled?: boolean | undefined;
    readonly forFingers: boolean;
    readonly onClick: () => void;
}

/** One line of a menu. What it shows is its name, unless it is given something that shows it better. */
export const MenuItem: React.FC<MenuItemProps> = ({ name, icon, pressed, disabled, forFingers, onClick, children }) => {
    const styles = useStyles();
    return (
        <Button
            appearance="subtle"
            className={mergeClasses(styles.item, forFingers && styles.itemForFingers, pressed === true && styles.on)}
            disabled={disabled === true}
            onClick={onClick}
            onMouseDown={keepFocus}
            {...(pressed === undefined ? {} : { "aria-pressed": pressed })}
        >
            {icon}
            {children ?? name}
        </Button>
    );
};
