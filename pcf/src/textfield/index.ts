/**
 * The connection of a text field to the tool table, as the editor sees it.
 * The interface, the states and the flow are described in
 * `../services/text/README.md`.
 */
export { NewRecordTexts } from "./newRecord";
export type { FirstSave, UnclearSave } from "./newRecord";
export { DRAFT_DELAY_MILLISECONDS, TextFieldController } from "./textFieldController";
export type { TextCore, TextFieldControllerOptions } from "./textFieldController";
export type {
    TextFieldEdit,
    TextFieldHint,
    TextFieldInput,
    TextFieldSaved,
    TextFieldSnapshot,
    TextFieldState,
} from "./types";
export type { TextWebApi } from "../services/text/webApi";
