/**
 * The limits the editor itself sets. The length limit of a field is not one of
 * them: it belongs to the plain text rules (`MAX_TEXT_LENGTH`). Nor are those of
 * a paste: they belong to the conversion (`readPaste`).
 */

/**
 * From this share of the length limit on, the editor says that the field is
 * close to losing its formatting — before it does.
 */
export const LENGTH_WARNING_SHARE = 0.9;
