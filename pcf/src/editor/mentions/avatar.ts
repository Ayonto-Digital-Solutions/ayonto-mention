/**
 * The round sign of a person, with the first letters of the name, in front of
 * the name in the text and in the list of people.
 *
 * It is drawn from the name alone. A picture would have to be fetched for
 * everybody who is mentioned, and nothing about a person is asked for here that
 * the field does not need. The colour is the one that Fluent gives the name, so
 * a person has the same one as elsewhere in the app.
 */
import { tokens } from "@fluentui/react-components";

export const AVATAR = "cm-ay-avatar";

/** In the order of Fluent, which picks one of them by the name. */
const COLOURS: readonly (readonly [background: string, letters: string])[] = [
    [tokens.colorPaletteDarkRedBackground2, tokens.colorPaletteDarkRedForeground2],
    [tokens.colorPaletteCranberryBackground2, tokens.colorPaletteCranberryForeground2],
    [tokens.colorPaletteRedBackground2, tokens.colorPaletteRedForeground2],
    [tokens.colorPalettePumpkinBackground2, tokens.colorPalettePumpkinForeground2],
    [tokens.colorPalettePeachBackground2, tokens.colorPalettePeachForeground2],
    [tokens.colorPaletteMarigoldBackground2, tokens.colorPaletteMarigoldForeground2],
    [tokens.colorPaletteGoldBackground2, tokens.colorPaletteGoldForeground2],
    [tokens.colorPaletteBrassBackground2, tokens.colorPaletteBrassForeground2],
    [tokens.colorPaletteBrownBackground2, tokens.colorPaletteBrownForeground2],
    [tokens.colorPaletteForestBackground2, tokens.colorPaletteForestForeground2],
    [tokens.colorPaletteSeafoamBackground2, tokens.colorPaletteSeafoamForeground2],
    [tokens.colorPaletteDarkGreenBackground2, tokens.colorPaletteDarkGreenForeground2],
    [tokens.colorPaletteLightTealBackground2, tokens.colorPaletteLightTealForeground2],
    [tokens.colorPaletteTealBackground2, tokens.colorPaletteTealForeground2],
    [tokens.colorPaletteSteelBackground2, tokens.colorPaletteSteelForeground2],
    [tokens.colorPaletteBlueBackground2, tokens.colorPaletteBlueForeground2],
    [tokens.colorPaletteRoyalBlueBackground2, tokens.colorPaletteRoyalBlueForeground2],
    [tokens.colorPaletteCornflowerBackground2, tokens.colorPaletteCornflowerForeground2],
    [tokens.colorPaletteNavyBackground2, tokens.colorPaletteNavyForeground2],
    [tokens.colorPaletteLavenderBackground2, tokens.colorPaletteLavenderForeground2],
    [tokens.colorPalettePurpleBackground2, tokens.colorPalettePurpleForeground2],
    [tokens.colorPaletteGrapeBackground2, tokens.colorPaletteGrapeForeground2],
    [tokens.colorPaletteLilacBackground2, tokens.colorPaletteLilacForeground2],
    [tokens.colorPalettePinkBackground2, tokens.colorPalettePinkForeground2],
    [tokens.colorPaletteMagentaBackground2, tokens.colorPaletteMagentaForeground2],
    [tokens.colorPalettePlumBackground2, tokens.colorPalettePlumForeground2],
    [tokens.colorPaletteBeigeBackground2, tokens.colorPaletteBeigeForeground2],
    [tokens.colorPaletteMinkBackground2, tokens.colorPaletteMinkForeground2],
    [tokens.colorPalettePlatinumBackground2, tokens.colorPalettePlatinumForeground2],
    [tokens.colorPaletteAnchorBackground2, tokens.colorPaletteAnchorForeground2],
];

/** What stands for a name in Fluent's choice of a colour. */
function hashOf(name: string): number {
    let hash = 0;
    for (let at = name.length - 1; at >= 0; at--) {
        const code = name.charCodeAt(at);
        const shift = at % 8;
        hash ^= (code << shift) + (code >> (8 - shift));
    }
    return hash;
}

/** What is put in brackets behind a name: a company, a department, a second name. */
const IN_BRACKETS = /[([{][^)\]}]*[)\]}]/g;
/** A word, with the letter or digit it starts with. An accent can be a character of its own behind its letter. */
const WORD = /([\p{L}\p{N}]\p{M}*)[^\s,;/]*/gu;

function firstLetters(text: string): readonly string[] {
    return Array.from(text.matchAll(WORD), ([, letter = ""]) => letter);
}

/**
 * The first letters of the first and the last word, without what is put in
 * brackets behind a name. A name can be all in brackets, and it can have no
 * letter at all. The sign is never empty: it says "@" then, for which it stands.
 */
export function initialsOf(name: string): string {
    const outside = firstLetters(name.replace(IN_BRACKETS, " "));
    const letters = outside.length > 0 ? outside : firstLetters(name);
    const initials = letters.length > 1 ? [letters[0], letters[letters.length - 1]] : letters;
    return initials.join("").toLocaleUpperCase() || "@";
}

/**
 * The sign as an element. The letters are no text of it: they are not a part of
 * what is written, so they are neither read out nor copied.
 */
export function avatarOf(name: string): HTMLElement {
    const [background, letters] = COLOURS[hashOf(name) % COLOURS.length] ?? [];
    const avatar = document.createElement("span");
    avatar.className = AVATAR;
    avatar.setAttribute("data-initials", initialsOf(name));
    avatar.style.backgroundColor = background ?? "";
    avatar.style.color = letters ?? "";
    return avatar;
}
