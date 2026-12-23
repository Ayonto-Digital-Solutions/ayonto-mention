import * as React from "react";

import type { EditorContent } from "../editor/content";
import type { FieldSource } from "../editor/fieldView";
import { useFieldView } from "../hooks/useFieldView";
import { MarkdownField } from "./MarkdownField";
import type { MarkdownFieldProps } from "./MarkdownField";

export interface ConnectedFieldProps extends Omit<MarkdownFieldProps, "content" | "revision"> {
    /** Where the field gets its content; null for a field whose value may not be read. */
    readonly source: FieldSource | null;
}

const NO_CONTENT: EditorContent = { kind: "markdown", markdown: "" };

/** The field, showing what a source holds. What the form says about the field is added to it. */
export const ConnectedField: React.FC<ConnectedFieldProps> = ({ source, readOnly, notices, ...rest }) => {
    const view = useFieldView(source);
    return (
        <MarkdownField
            {...rest}
            content={view?.content ?? NO_CONTENT}
            notices={[...(notices ?? []), ...(view?.notices ?? [])]}
            readOnly={readOnly === true || view?.readOnly === true}
            revision={view?.revision ?? 0}
        />
    );
};
