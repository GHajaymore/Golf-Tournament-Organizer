/**
 * THE PLATFORM'S OWN HALF OF WRITING A DATE OR A TIME (26 Dec 2026): what it is always asked for, its spaces made plain, and
 * a clock time as it writes one. Moved out of `locale.ts`, whole, so a screen that needs only this is not sent the table of
 * date words. `locale.ts` passes on `plainSpaces` and `platformOptions`.
 *
 * A SCREEN ASKS `formatClock` (`locale.ts`), which reads the table first. `platformClock` is for a line whose shape the table
 * does not hold: there `formatClock` comes here for every club, so the same characters are written either way.
 */

import { latinDigits } from "./locale-base";

/**
 * Intl's output with its typographic spaces made plain.
 *
 * THE SERVER AND THE BROWSER DO NOT FORMAT A DATE IN THE SAME BYTES. Node and
 * Chrome ship different ICU/CLDR data, and the newer one puts THIN spaces
 * (U+2009) around a range dash and a NARROW no-break space (U+202F) before
 * "AM"/"PM". Measured 2026-09-25 on the Tournament details screen's formatting
 * preview: the server wrote 14 U+2009 U+2013 U+2009 16 May 2026, Chrome wrote
 * the same with ordinary spaces. They look identical, and React compares bytes
 * — so every client component that formats a date while rendering threw a
 * hydration mismatch (production React error #418, which the CI logs are full
 * of) and threw its server HTML away to re-render on the client.
 *
 * Flattening both to an ordinary space here, at the one place dates are
 * formatted, makes the two sides agree whatever ICU each ships.
 */
export function plainSpaces(text: string): string {
  return text.replace(/[\u2009\u202F]/g, " ");
}

/**
 * WHAT THE PLATFORM IS ALWAYS ASKED FOR: THE GREGORIAN YEAR, IN LATIN DIGITS (2026-12-10).
 *
 * Every date here that the table (`date-words.ts`) does not hold is written by
 * Intl in the club's tag, and some tags carry their own calendar and digits:
 * `th-TH` counts years in the Buddhist era, so 14 May 2026 came out
 * "14 พ.ค. 2569", and `ar-SA` writes "١٤ مايو ٢٠٢٦". Neither is offered in the
 * picker, and either can be stored. A Thai club would then read 2569 on every
 * screen while every date box beside it (a Gregorian control) offered 2026:
 * two year systems on one screen is the off-by-543 confusion itself, so the
 * Buddhist year is deliberately NOT written. The month words stay the
 * language's own; the year and the digits are the ones the rest of the app
 * writes. Every `Intl.DateTimeFormat` handed a club's tag takes its options
 * through this (`the-platform-writes-gregorian-latin.test.ts` sweeps for one
 * that does not), and money takes the digits half (`latinDigits`).
 */
export function platformOptions(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormatOptions {
  return { ...latinDigits(options), calendar: "gregory" };
}

/**
 * A TIME OF DAY, WRITTEN THE SAME ON THE SERVER AND IN THE BROWSER (2026-10-12).
 *
 * A screen drawn on both sides is written twice — by Node, then by the browser
 * — and React compares the two. For a date both read the same tables. For the
 * words "AM" and "PM" they need not: the first CI run of `formats-agree.spec`
 * (Node 20 on Linux, against Chromium) wrote a Korean club's "Recent changes"
 * as "5월 14일 PM 01:05" on the server and "5월 14일 오후 01:05" in the browser.
 * Same day, same minute, a different word, because the two carry different
 * editions of the locale data. Every local run had passed: this machine's Node
 * is newer and agrees with the browser. A difference like that is a hydration
 * mismatch waiting for a server and a browser of different vintages, and
 * production's server is not chosen by this repository.
 *
 * So the day-period word is not left to either engine where they are known to
 * differ: it is taken from a table here, and everything else about the time —
 * the order, the digits, the separators — still comes from `Intl`, which both
 * sides agree on. Every caller that writes a clock time comes through this, and
 * the spec formats through it on both sides, so the next language whose engines
 * part company fails that spec and gets a line in the table.
 */
const OWN_DAY_PERIODS: Record<string, readonly [string, string]> = {
  // 오전 / 오후 — written as escapes so no editor or shell can re-encode them.
  ko: ["\uC624\uC804", "\uC624\uD6C4"],
};

export function platformClock(at: Date, locale: string | undefined, options: Intl.DateTimeFormatOptions): string {
  const format = new Intl.DateTimeFormat(locale, platformOptions(options));
  const own = OWN_DAY_PERIODS[format.resolvedOptions().locale.split("-")[0]];
  if (!own) return plainSpaces(format.format(at));
  const parts = format.formatToParts(at);
  if (!parts.some((p) => p.type === "dayPeriod")) return plainSpaces(format.format(at));
  // Which half of the day, asked in a form no locale data can vary: the hour on a 24-hour clock, in digits.
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: options.timeZone }).format(at));
  return plainSpaces(parts.map((p) => (p.type === "dayPeriod" ? own[hour < 12 ? 0 : 1] : p.value)).join(""));
}
