/**
 * The list of people under the "@".
 *
 * The focus stays in the text. What the arrow keys choose is told to a screen
 * reader by the text field itself, which names the active one of the list. How
 * many there are, that there is nobody, and why somebody was not written are
 * read out once (see `lookup.ts` and `pick.ts`); here they are only shown.
 *
 * Names come from the directory of the environment and are text wherever they
 * are put.
 */
import type { EditorState, Extension } from "@codemirror/state";
import { EditorView, showTooltip } from "@codemirror/view";
import type { Tooltip, TooltipView } from "@codemirror/view";

import type { MentionStrings } from "../../domain/mentionTypes";
import type { UserSuggestion } from "../../domain/userSearch";
import { avatarOf } from "./avatar";
import { mentionConfig } from "./config";
import type { MentionConfig } from "./config";
import { pickPerson } from "./pick";
import { isShown, offered, picker } from "./pickerState";
import type { Picker } from "./pickerState";

function optionId(listId: string, index: number): string {
    return `${listId}-${index.toString()}`;
}

function span(className: string, text = ""): HTMLElement {
    const element = document.createElement("span");
    element.className = className;
    element.textContent = text;
    return element;
}

/** What tells two people of one name apart. */
function detailsOf({ jobTitle, email }: UserSuggestion): string {
    return [jobTitle, email].filter((detail) => detail !== undefined && detail !== "").join(" · ");
}

function optionFor(view: EditorView, user: UserSuggestion, id: string, index: number): HTMLElement {
    const option = span("cm-ay-person");
    option.id = id;
    option.setAttribute("role", "option");
    const avatar = avatarOf(user.name);
    avatar.setAttribute("aria-hidden", "true");
    const text = span("cm-ay-person-text");
    text.append(span("cm-ay-person-name", user.name));
    const details = detailsOf(user);
    if (details !== "") {
        text.append(span("cm-ay-person-details", details));
    }
    option.append(avatar, text);
    option.addEventListener("mousedown", (event) => {
        if (event.button === 0) {
            pickPerson(view, index);
        }
    });
    return option;
}

/** The line under the people, or in place of them. */
function statusOf({ query, answer, refusal }: Picker, strings: MentionStrings): string {
    if (refusal !== null) {
        return strings.refusals[refusal];
    }
    if (query === "") {
        return strings.who;
    }
    if (answer === null) {
        return strings.searching;
    }
    if (answer.kind === "failed") {
        return strings.searchFailed;
    }
    if (answer.users.length === 0) {
        return strings.noMatches;
    }
    return answer.hasMore ? strings.moreMatches : "";
}

/** Scrolls the list, and never the page around it. */
function reveal(list: HTMLElement, option: HTMLElement): void {
    const top = option.offsetTop - list.offsetTop;
    if (top < list.scrollTop) {
        list.scrollTop = top;
    } else if (top + option.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = top + option.offsetHeight - list.clientHeight;
    }
}

function createList(view: EditorView): TooltipView {
    const dom = span("cm-ay-people");
    const list = span("cm-ay-people-list");
    const status = span("cm-ay-people-status");
    // Pressing anywhere in here leaves the focus, and with it the list, where it is.
    dom.addEventListener("mousedown", (event) => {
        event.preventDefault();
    });

    let shown: readonly UserSuggestion[] = [];
    let options: readonly HTMLElement[] = [];

    const show = (state: EditorState): void => {
        const config = state.facet(mentionConfig);
        const value = state.field(picker);
        if (config === null || value === null) {
            return;
        }
        const { strings } = config.setup;
        const users = offered(value);
        if (users !== shown) {
            shown = users;
            options = users.map((user, index) => optionFor(view, user, optionId(config.listId, index), index));
            list.replaceChildren(...options);
            list.scrollTop = 0;
        }
        list.id = config.listId;
        list.setAttribute("role", "listbox");
        list.setAttribute("aria-label", strings.people);
        options.forEach((option, index) => {
            option.setAttribute("aria-selected", (index === value.active).toString());
        });
        status.textContent = statusOf(value, strings);
        // A list without anybody in it is none, and an empty line says nothing.
        // Neither is taken out and put back: the text field names one of the list.
        if (options.length === 0) {
            list.remove();
        } else if (list.parentNode === null) {
            dom.prepend(list);
        }
        if (status.textContent === "") {
            status.remove();
        } else if (status.parentNode === null) {
            dom.append(status);
        }
        const active = options[value.active];
        if (active !== undefined) {
            reveal(list, active);
        }
    };
    show(view.state);

    return {
        dom,
        mount: () => {
            show(view.state);
        },
        update: (update) => {
            if (update.state.field(picker) !== update.startState.field(picker)) {
                show(update.state);
            }
        },
    };
}

function tooltipFor(state: EditorState): Tooltip | null {
    const value = state.field(picker);
    return value !== null && isShown(value) ? { pos: value.at, create: createList } : null;
}

/** What the text field says about the list while people are offered. */
function attributesFor(state: EditorState, config: MentionConfig | null): Record<string, string> {
    const value = state.field(picker);
    if (config === null || value === null || offered(value).length === 0) {
        return {};
    }
    return {
        "aria-autocomplete": "list",
        "aria-haspopup": "listbox",
        "aria-controls": config.listId,
        "aria-activedescendant": optionId(config.listId, value.active),
    };
}

export const peopleList: Extension = [
    showTooltip.compute([picker], tooltipFor),
    EditorView.contentAttributes.compute([picker, mentionConfig], (state) =>
        attributesFor(state, state.facet(mentionConfig)),
    ),
];
