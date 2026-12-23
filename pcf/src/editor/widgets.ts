/**
 * What the preview draws in place of markup: a bullet for a list marker, a box
 * for a task, a line for a rule, a word for an image.
 *
 * Everything here is built from elements and text nodes. No markup is ever
 * parsed from a string, so nothing a document holds can become an element, and
 * no element is created that would fetch anything.
 */
import { WidgetType } from "@codemirror/view";
import type { EditorView } from "@codemirror/view";

/**
 * A drawing that stands for characters of the text, and nothing more.
 *
 * What happens on it is the editor's to handle, as on the characters. By
 * default an editor does not look at events on a widget. Inside a link that
 * would leave a click to the browser, which follows whatever address stands on
 * the page, past the check and past the one place that opens links.
 */
abstract class DrawingWidget extends WidgetType {
    public override ignoreEvent(): boolean {
        return false;
    }
}

function span(className: string, text: string): HTMLElement {
    const element = document.createElement("span");
    element.className = className;
    element.textContent = text;
    return element;
}

/** The bullet of a list item, as the plain text shows it. */
export class BulletWidget extends DrawingWidget {
    public constructor(private readonly nested: boolean) {
        super();
    }

    public override eq(other: BulletWidget): boolean {
        return other.nested === this.nested;
    }

    public toDOM(): HTMLElement {
        return span("cm-ay-bullet", this.nested ? "◦" : "•");
    }
}

/** A horizontal rule. */
export class RuleWidget extends DrawingWidget {
    public override eq(): boolean {
        return true;
    }

    public toDOM(): HTMLElement {
        const rule = span("cm-ay-rule", "");
        rule.setAttribute("role", "separator");
        return rule;
    }
}

/** The character a character reference stands for. */
export class CharacterWidget extends DrawingWidget {
    public constructor(private readonly character: string) {
        super();
    }

    public override eq(other: CharacterWidget): boolean {
        return other.character === this.character;
    }

    public toDOM(): HTMLElement {
        return span("cm-ay-entity", this.character);
    }
}

/**
 * A pipe that is escaped in a table cell. Two characters wide, like the
 * backslash and the pipe it stands for, so the columns of the table stay put.
 */
export class PipeWidget extends DrawingWidget {
    public override eq(): boolean {
        return true;
    }

    public toDOM(): HTMLElement {
        return span("cm-ay-pipe", "|");
    }
}

/** The word a hint block starts with. */
export class HintLabelWidget extends DrawingWidget {
    public constructor(private readonly label: string) {
        super();
    }

    public override eq(other: HintLabelWidget): boolean {
        return other.label === this.label;
    }

    public toDOM(): HTMLElement {
        return span("cm-ay-hint-label", this.label);
    }
}

/**
 * Stands for an image. Images are not loaded: there is no `img` element here
 * and no address, only the words that say an image belongs in this place.
 */
export class ImageWidget extends DrawingWidget {
    public constructor(private readonly label: string) {
        super();
    }

    public override eq(other: ImageWidget): boolean {
        return other.label === this.label;
    }

    public toDOM(): HTMLElement {
        const placeholder = span("cm-ay-image", this.label);
        placeholder.setAttribute("role", "img");
        placeholder.setAttribute("aria-label", this.label);
        return placeholder;
    }
}

/**
 * The box of a task.
 *
 * Ticking it changes the document, so it asks the editor to; the box itself
 * never changes on a click. What it shows always comes from the document.
 */
export class TaskWidget extends WidgetType {
    public constructor(
        private readonly checked: boolean,
        private readonly enabled: boolean,
        private readonly label: string,
        private readonly toggle: (view: EditorView, box: HTMLElement) => void,
    ) {
        super();
    }

    public override eq(other: TaskWidget): boolean {
        return other.checked === this.checked && other.enabled === this.enabled && other.label === this.label;
    }

    public toDOM(view: EditorView): HTMLElement {
        const box = document.createElement("input");
        box.type = "checkbox";
        box.className = "cm-ay-task";
        box.checked = this.checked;
        box.disabled = !this.enabled;
        box.setAttribute("aria-label", this.label);
        // The caret stays where it is: the box is not part of the text.
        box.tabIndex = -1;
        box.addEventListener("mousedown", (event) => {
            event.preventDefault();
        });
        box.addEventListener("click", (event) => {
            event.preventDefault();
            this.toggle(view, box);
        });
        return box;
    }

    /** The editor leaves the box alone; the listeners above are all that act on it. */
    public override ignoreEvent(): boolean {
        return true;
    }
}
