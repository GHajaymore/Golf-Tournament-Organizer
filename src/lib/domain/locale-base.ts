/**
 * WHAT IS ASSUMED BEFORE A CLUB HAS SAID, AND THE DIGITS EVERY FIGURE IS WRITTEN IN (26 Dec 2026).
 *
 * A leaf: it imports nothing. A client file's imports are the browser's downloads, and My card was sent the date words of
 * seventeen languages and places and the whole money writer for these two names and one line. `locale.ts` and
 * `money-format.ts` pass them on, so read them from there as before; a file that wants nothing else of either reads them here.
 */

/**
 * US English, because it is what every existing row was rendered as.
 *
 * A default of "the server's locale" would make the same tournament render
 * differently depending on which machine answered the request, which is the
 * viewer-locale fault one level further from anybody noticing.
 */
export const DEFAULT_LOCALE = "en-US";

/** The default, and what every existing row already means. */
export const DEFAULT_CURRENCY = "USD";

/**
 * EVERY FIGURE THE PLATFORM WRITES FOR US IS IN LATIN DIGITS (2026-12-10).
 *
 * A club stored as `ar-SA` or `ar-EG` (not offered in the picker, but any tag
 * Intl supports may be saved) had its money written by Intl as "١٬٢٣٤٫٥٠ ر.س."
 * — Arabic-Indic digits on an English screen, next to Latin digits everywhere
 * the app writes its own. The screens are in English, so the digits are too:
 * every `Intl.NumberFormat` and `Intl.DateTimeFormat` handed a CLUB's tag is
 * handed its options through this, and `platform-clock.ts` adds the Gregorian calendar
 * on top for a date (`platformOptions`). One place says "Latin digits".
 */
export function latinDigits<T extends Intl.NumberFormatOptions | Intl.DateTimeFormatOptions>(options: T): T & { numberingSystem: "latn" } {
  return { ...options, numberingSystem: "latn" };
}
