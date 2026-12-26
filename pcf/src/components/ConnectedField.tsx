import * as React from "react";
import type { Extension } from "@codemirror/state";

import type { MentionSetup } from "../domain/mentionTypes";
import type { EditorContent } from "../editor/content";
import { noticesFor } from "../editor/fieldView";
import type { FieldSource } from "../editor/fieldView";
import { images as imagesIn } from "../editor/images/images";
import type { ImageSetup } from "../editor/images/images";
import { mentionPicker } from "../editor/mentions/mentionPicker";
import { useEditorBuild } from "../hooks/useEditorBuild";
import { useFieldView } from "../hooks/useFieldView";
import { MarkdownField } from "./MarkdownField";
import type { MarkdownFieldProps } from "./MarkdownField";

export interface ConnectedFieldProps
    extends Omit<MarkdownFieldProps, "additions" | "additionsHint" | "content" | "formatting" | "notTold" | "revision" | "seat"> {
    /** Where the field gets its content; null for a field whose value may not be read. */
    readonly source: FieldSource | null;
    /**
     * What the picker of people is built from, read with every editor that is
     * built. Null where nobody can be looked up. Whether anybody can be
     * mentioned right now is asked of the setup, and not said by leaving it out.
     */
    readonly mentions: MentionSetup | null;
    /**
     * What showing and adding images is built from, read as the one above. Null
     * where the host cannot keep any. A field without formatting has none.
     */
    readonly images: ImageSetup | null;
}

const NO_CONTENT: EditorContent = { kind: "markdown", markdown: "" };

/** The picker for one editor. A field that cannot have one is a field without mentions, and nothing else. */
function pickerFrom(setup: MentionSetup | null): readonly Extension[] {
    try {
        return setup === null ? [] : [mentionPicker(setup)];
    } catch {
        return [];
    }
}

/** The images for one editor. A field that cannot have them shows their names, as every other image. */
function imagesFrom(setup: ImageSetup | null): readonly Extension[] {
    try {
        return setup === null ? [] : [imagesIn(setup)];
    } catch {
        return [];
    }
}

/** What is said of the keys of the picker: nothing where nobody can be mentioned, or be opened, or where that fails. */
function keysOf(setup: MentionSetup | null): string | null {
    try {
        return setup !== null && setup.open !== null && setup.enabled() ? setup.strings.openPersonKeys : null;
    } catch {
        return null;
    }
}

interface FieldWithEditorProps extends Omit<MarkdownFieldProps, "additions" | "additionsHint"> {
    readonly mentions: MentionSetup | null;
    readonly images: ImageSetup | null;
}

/** The field with one editor. What is added to that is made once, with it. */
const FieldWithEditor: React.FC<FieldWithEditorProps> = ({ mentions, images, ...rest }) => {
    const [additions] = React.useState(() => [
        ...pickerFrom(mentions),
        ...imagesFrom(rest.formatting === false ? null : images),
    ]);
    return <MarkdownField {...rest} additions={additions} additionsHint={keysOf(mentions)} />;
};

/** The field, showing what a source holds. What the form says about the field is added to it. */
export const ConnectedField: React.FC<ConnectedFieldProps> = ({ source, readOnly, notices, onBlur, ...rest }) => {
    const view = useFieldView(source);
    const { key, formatting, seat } = useEditorBuild(view);

    // Another editor may have waited for the person to leave the text.
    const [, lookAgain] = React.useReducer((count: number) => count + 1, 0);
    const handleBlur = React.useCallback(() => {
        onBlur?.();
        lookAgain();
    }, [onBlur]);

    const isLocked = readOnly === true || view?.readOnly === true;
    return (
        <FieldWithEditor
            {...rest}
            key={key}
            content={view?.content ?? NO_CONTENT}
            formatting={formatting}
            notices={noticesFor([...(notices ?? []), ...(view?.notices ?? [])], isLocked || rest.masked === true)}
            notTold={view?.notTold}
            onBlur={handleBlur}
            readOnly={isLocked}
            revision={view?.revision ?? 0}
            seat={seat}
        />
    );
};
