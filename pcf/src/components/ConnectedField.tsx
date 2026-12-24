import * as React from "react";
import type { Extension } from "@codemirror/state";

import type { EditorContent } from "../editor/content";
import type { FieldSource } from "../editor/fieldView";
import { useEditorBuild } from "../hooks/useEditorBuild";
import { useFieldView } from "../hooks/useFieldView";
import { MarkdownField } from "./MarkdownField";
import type { MarkdownFieldProps } from "./MarkdownField";

export interface ConnectedFieldProps extends Omit<MarkdownFieldProps, "additions" | "content" | "formatting" | "revision"> {
    /** Where the field gets its content; null for a field whose value may not be read. */
    readonly source: FieldSource | null;
}

const NO_CONTENT: EditorContent = { kind: "markdown", markdown: "" };

interface FieldWithEditorProps extends Omit<MarkdownFieldProps, "additions"> {
    /** How the editor is found again, see `useEditorBuild`. */
    readonly seat: Extension;
}

/** The field with one editor. What is added to that is made once, with it. */
const FieldWithEditor: React.FC<FieldWithEditorProps> = ({ seat, ...rest }) => {
    const [additions] = React.useState(() => [seat]);
    return <MarkdownField {...rest} additions={additions} />;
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

    return (
        <FieldWithEditor
            {...rest}
            key={key}
            content={view?.content ?? NO_CONTENT}
            formatting={formatting}
            notices={[...(notices ?? []), ...(view?.notices ?? [])]}
            onBlur={handleBlur}
            readOnly={readOnly === true || view?.readOnly === true}
            revision={view?.revision ?? 0}
            seat={seat}
        />
    );
};
