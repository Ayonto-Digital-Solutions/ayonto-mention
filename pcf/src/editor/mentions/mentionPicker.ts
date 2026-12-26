/**
 * Mentions, as one addition to the editor: an "@" offers people, the one who is
 * picked stands in the text as "@Name", is followed there, opens on a click that
 * is meant to, and is deleted as a whole. A field with formatting and one without
 * work alike.
 */
import { Prec } from "@codemirror/state";
import type { Extension } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import type { Command, KeyBinding } from "@codemirror/view";

import type { MentionSetup } from "../../domain/mentionTypes";
import { namesApart } from "./apart";
import { besideSign, wordBeside } from "./caret";
import { closingSigns } from "./closing";
import { mentionConfig } from "./config";
import { wholeDeletion } from "./deletion";
import { peopleList } from "./list";
import { lookup } from "./lookup";
import { openAtCaret, opening } from "./open";
import { pickPerson } from "./pick";
import { dismiss, isShown, offered, picker, setActive } from "./pickerState";
import { isWritten, takeBack } from "./start";
import { mentionTheme } from "./theme";
import { tracking } from "./tracking";

/** Makes the next person the active one, going round at the ends. */
function move(by: 1 | -1): Command {
    return (view) => {
        const value = view.state.field(picker);
        const count = offered(value).length;
        if (value === null || count === 0) {
            return false;
        }
        view.dispatch({ effects: setActive.of((value.active + by + count) % count) });
        return true;
    };
}

const pickActive: Command = (view) => {
    const value = view.state.field(picker);
    return value !== null && pickPerson(view, value.active);
};

const close: Command = (view) => {
    if (!isShown(view.state.field(picker))) {
        return false;
    }
    if (!takeBack(view)) {
        view.dispatch({ effects: dismiss.of(null) });
    }
    return true;
};

/** While an input method is composing, its keys are its own. */
function unlessComposing(command: Command): Command {
    return (view) => !view.compositionStarted && command(view);
}

const keys: readonly KeyBinding[] = [
    { key: "ArrowDown", run: unlessComposing(move(1)) },
    { key: "ArrowUp", run: unlessComposing(move(-1)) },
    { key: "Enter", run: unlessComposing(pickActive) },
    { key: "Tab", run: unlessComposing(pickActive) },
    // The form around the field closes on Escape, too. One press closes one thing.
    { key: "Escape", run: unlessComposing(close), stopPropagation: true },
    { key: "Mod-Enter", run: unlessComposing(openAtCaret) },
    { key: "Mod-ArrowLeft", mac: "Alt-ArrowLeft", run: unlessComposing(wordBeside("left")) },
    { key: "Mod-ArrowRight", mac: "Alt-ArrowRight", run: unlessComposing(wordBeside("right")) },
];

let count = 0;

/** Builds the addition for one editor. What it is given is read as `MentionSetup` says. */
export function mentionPicker(setup: MentionSetup): Extension {
    count++;
    return [
        mentionConfig.of({ setup, listId: `ayonto-people-${count.toString()}`, lane: { last: Promise.resolve() } }),
        tracking,
        opening,
        besideSign,
        wholeDeletion,
        closingSigns,
        namesApart,
        picker,
        isWritten,
        lookup,
        peopleList,
        Prec.highest(keymap.of([...keys])),
        mentionTheme,
    ];
}
