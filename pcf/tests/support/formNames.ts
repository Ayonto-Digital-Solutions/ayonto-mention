/**
 * Makes the forms of a parsed document answer the way a browser's forms do.
 *
 * In a browser a `form` hands out its controls under their names — `name` or
 * `id` — in place of whatever the property of that name would have been. With
 * `<input name="previousSibling">` in it, the form's previous sibling is that
 * input; with two controls of one name it is a list of the two. A control
 * belongs to the form it names in its `form` attribute, wherever it stands.
 * Measured in Chrome 159 on a document from `DOMParser`: the previous sibling,
 * the next element sibling, the last child, the child nodes, the node type,
 * the local name, `getAttribute` and `hasAttribute` of a form were all its
 * controls.
 *
 * The DOM of the test environment does not do this. There a form's previous
 * sibling is its previous sibling, whatever its controls are called, and code
 * that asks a form directly passes every test. So a test of what pasted markup
 * can do through those names has to put them there. This does: every name
 * becomes a property of the form itself, in front of the one it inherits.
 *
 * The document gets the same treatment for the forms and images that carry a
 * `name`. A page's document answers like that; Chrome's does not when it
 * belongs to no window, and nothing says every browser agrees.
 */

/**
 * More questions than reading any of the test documents asks of its forms. A
 * walk that follows the answers round in a circle runs into this, so it ends
 * in an error and not in a test that never comes back.
 */
export const QUESTIONS_AT_MOST = 10000;

/** Thrown when the forms of a document were asked more often than `QUESTIONS_AT_MOST`. */
export class AskedInCircles extends Error {}

export interface Names {
    /** Every name a form or the document was asked for, in the order of the asking. */
    readonly asked: string[];
    /** Every name that was put on a form or on the document. */
    readonly given: string[];
}

export function noNames(): Names {
    return { asked: [], given: [] };
}

/** The elements a form lists as its controls, and the images it also answers for. */
const LISTED = "button, fieldset, input, object, output, select, textarea, img";

/** The form a control belongs to: the one its `form` attribute names, or else the one around it. */
function ownerOf(control: Element): Element | null {
    const named = control.getAttribute("form");
    if (named === null) {
        return control.closest("form");
    }
    const owner = control.ownerDocument.getElementById(named);
    return owner?.localName === "form" ? owner : null;
}

function namesOf(element: Element): string[] {
    return [element.getAttribute("id"), element.getAttribute("name")].filter(
        (name): name is string => name !== null && name !== ""
    );
}

function answer(owner: object, name: string, value: unknown, names: Names): void {
    Object.defineProperty(owner, name, {
        configurable: true,
        get: (): unknown => {
            names.asked.push(name);
            if (names.asked.length > QUESTIONS_AT_MOST) {
                throw new AskedInCircles(`Asked for "${name}" and the like more than ${QUESTIONS_AT_MOST} times.`);
            }
            return value;
        },
    });
    names.given.push(name);
}

/**
 * Puts the names on every form of `document` and on the document itself.
 *
 * @param names Where the questions and the names are noted. Pass the same one
 *   for several documents to collect them.
 */
export function answerByName(document: Document, names: Names = noNames()): Names {
    // Everything is looked up before the first name is put in place: from then
    // on the document cannot be searched any more. The search asks the elements
    // it passes for their attributes, and a form may answer with a control.
    const controls = new Map<Element, Map<string, Element[]>>();
    const ofTheDocument = Array.from(document.querySelectorAll("form[name], img[name]")).map(
        (element) => [element.getAttribute("name") ?? "", element] as const
    );
    for (const control of Array.from(document.querySelectorAll(LISTED))) {
        const owner = ownerOf(control);
        if (owner !== null) {
            const byName = controls.get(owner) ?? new Map<string, Element[]>();
            controls.set(owner, byName);
            for (const name of namesOf(control)) {
                byName.set(name, [...(byName.get(name) ?? []), control]);
            }
        }
    }
    for (const [form, byName] of controls) {
        for (const [name, found] of byName) {
            // One control, or a list of all that share the name: what the browser hands out.
            answer(form, name, found.length === 1 ? found[0] : Object.freeze(found), names);
        }
    }
    for (const [name, element] of ofTheDocument) {
        answer(document, name, element, names);
    }
    return names;
}

/**
 * Lets every document `DOMParser` gives out from now on answer by name, until
 * the mocks are restored.
 */
export function parseIntoNamedForms(names: Names): void {
    const parse = Reflect.get(DOMParser.prototype, "parseFromString");
    jest.spyOn(DOMParser.prototype, "parseFromString").mockImplementation(function (
        this: DOMParser,
        ...given: Parameters<DOMParser["parseFromString"]>
    ): Document {
        const parsed = parse.apply(this, given);
        answerByName(parsed, names);
        return parsed;
    });
}
