/**
 * The limits the editor itself sets. The length limit of a field is not one of
 * them: it belongs to the plain text rules (`MAX_TEXT_LENGTH`).
 */

/**
 * The longest HTML from the clipboard that is turned into Markdown, in UTF-16
 * units. Longer HTML is not looked at; the clipboard's plain text is pasted
 * instead, and the editor says so.
 *
 * The conversion grows with the size of its input: the most expensive form
 * known takes 1.6 s for 141 KB, an ordinary document of 245 KB takes 0.3 s.
 * Nobody waits longer than that for a paste.
 */
export const MAX_PASTE_HTML_LENGTH = 256_000;

/**
 * From this share of the length limit on, the editor says that the field is
 * close to losing its formatting — before it does.
 */
export const LENGTH_WARNING_SHARE = 0.9;
