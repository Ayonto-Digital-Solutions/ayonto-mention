/** What the buttons of the toolbar and of its menus have in common. */
import type * as React from "react";
import { buttonClassNames, tokens } from "@fluentui/react-components";
import type { GriffelStyle } from "@fluentui/react-components";

const ICON = `& .${buttonClassNames.icon}`;

const on: GriffelStyle = {
    backgroundColor: tokens.colorBrandBackground2Hover,
    color: tokens.colorBrandForeground2Hover,
    ":hover": {
        backgroundColor: tokens.colorBrandBackground2Pressed,
        color: tokens.colorBrandForeground2Pressed,
        [ICON]: { color: tokens.colorBrandForeground2Pressed },
    },
    ":hover:active,:active:focus-visible": {
        backgroundColor: tokens.colorBrandBackground2Pressed,
        color: tokens.colorBrandForeground2Pressed,
        [ICON]: { color: tokens.colorBrandForeground2Pressed },
    },
    "@media (forced-colors: active)": {
        outlineColor: "Highlight",
        outlineStyle: "solid",
        outlineWidth: "2px",
    },
};

const plain: GriffelStyle = {
    // Under the mouse Fluent gives an icon the colour of a pressed one. A button
    // that was just pressed to end something would still look as if it held.
    ":hover": { [ICON]: { color: tokens.colorNeutralForeground2Hover } },
    ":hover:active,:active:focus-visible": { [ICON]: { color: tokens.colorNeutralForeground2Pressed } },
};

export const barLook = { on, plain } as const;

/** A press on a button leaves the caret and the selection in the text. */
export function keepFocus(event: React.MouseEvent): void {
    event.preventDefault();
}
