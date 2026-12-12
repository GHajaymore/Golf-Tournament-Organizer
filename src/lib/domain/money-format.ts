/**
 * One way to write an amount, for a club anywhere.
 *
 * There were TWELVE of these — a `money()` in nearly every screen that shows
 * a number, each hard-coding a dollar sign and dividing by a hundred. A club
 * in Britain saw dollars on every one of them, and `Organization.currency`
 * was read by exactly one place in the whole app.
 *
 * That is the fault this codebase keeps paying for: one rule with many
 * readers. Money is the worst place for it, because a wrong symbol is not a
 * crash — it is a number somebody acts on.
 *
 * WHY Intl RATHER THAN A TABLE OF SYMBOLS. A hand-kept map gets the symbol
 * right and the DECIMALS wrong. Amounts are stored in minor units, and not
 * every currency has two of them: 100 stored is $1.00, and also ¥100. A club
 * in Tokyo reading every prize at a hundredth of its value would never
 * suspect the app; they would think they had typed it wrong. Intl knows how
 * many minor units a currency has, so this asks rather than assumes.
 */

import { plainFigure } from "./decimal-text";

/**
 * EVERY FIGURE THE PLATFORM WRITES FOR US IS IN LATIN DIGITS (2026-12-10).
 *
 * A club stored as `ar-SA` or `ar-EG` (not offered in the picker, but any tag
 * Intl supports may be saved) had its money written by Intl as "١٬٢٣٤٫٥٠ ر.س."
 * — Arabic-Indic digits on an English screen, next to Latin digits everywhere
 * the app writes its own. The screens are in English, so the digits are too:
 * every `Intl.NumberFormat` and `Intl.DateTimeFormat` handed a CLUB's tag is
 * handed its options through this, and `locale.ts` adds the Gregorian calendar
 * on top for a date (`platformOptions`). One place says "Latin digits".
 */
export function latinDigits<T extends Intl.NumberFormatOptions | Intl.DateTimeFormatOptions>(options: T): T & { numberingSystem: "latn" } {
  return { ...options, numberingSystem: "latn" };
}

/**
 * THE ONE SIGN, WHICHEVER ENGINE WROTE IT (2026-12-11). For a zh-CN club in won, Node writes the half-width
 * "₩" and Safari the full-width "￦" (U+FFE6) — server and browser text differ (a hydration mismatch).
 * Every text Intl gives back with a currency sign in this file goes through here, and the full-width won is
 * written as the ordinary won (U+20A9). The won ONLY: the yen is left as the platform writes it, because
 * Japan with yen is among the pairs e2e/formats-agree.spec.ts compares between server and browser (every
 * tag against every currency) and it was equal on every engine; only China with won differed.
 */
export function ordinaryWonSign(text: string): string {
  return text.replace(/￦/g, "₩");
}

/** The default, and what every existing row already means. */
export const DEFAULT_CURRENCY = "USD";

/**
 * The currencies offered in the picker.
 *
 * Deliberately a short list of the ones golf is actually organised in, rather
 * than every ISO code — a hundred-row dropdown is a worse answer to "which
 * currency is this club in" than eight. Anything else stored still FORMATS
 * correctly, because the formatter asks Intl rather than this list.
 */
export const CURRENCIES = [
  { code: "USD", label: "US dollar" },
  { code: "GBP", label: "Pound sterling" },
  { code: "EUR", label: "Euro" },
  { code: "CAD", label: "Canadian dollar" },
  { code: "AUD", label: "Australian dollar" },
  { code: "NZD", label: "New Zealand dollar" },
  { code: "ZAR", label: "South African rand" },
  { code: "JPY", label: "Japanese yen" },
  // Offered since 2026-10-11: "India" has been a date style here all along (`en-IN`),
  // and a club that can write its dates the Indian way could not choose its money.
  { code: "INR", label: "Indian rupee" },
  // Offered since 2026-12-11 (international readiness, S3), the same fault again: "Korea" was a date
  // style and the won was not a choice. The won, like the yen, has no minor unit (zero-decimal-currency
  // audit). Thailand and the UAE came with their date lines.
  { code: "KRW", label: "South Korean won" },
  { code: "THB", label: "Thai baht" },
  { code: "AED", label: "UAE dirham" },
] as const;

/**
 * The currency codes this runtime can actually write — 162 of them.
 *
 * Asked of `Intl.supportedValuesOf`, which IS the list, rather than inferred
 * from whether formatting produces a symbol. The inference was written first
 * and it was wrong: Intl writes the rand as "ZAR 1.00", because the rand has
 * no distinct symbol in this locale — so a symbol test rejected ZAR, a
 * currency the picker itself offers. Every currency written with its own code
 * (CHF, SEK, and a long tail) failed the same way.
 *
 * That is the shape of guard this codebase has been bitten by before: one
 * that refuses real data because the rule was a proxy for the question rather
 * than the question. Ask the list.
 */
const KNOWN_CODES: Set<string> = (() => {
  try {
    return new Set(Intl.supportedValuesOf("currency"));
  } catch {
    // A runtime without it: fall back to the offered list rather than to
    // nothing, so a club can still be set to one of the eight.
    return new Set(CURRENCIES.map((c) => c.code));
  }
})();

/**
 * Whether this is a currency code the app can actually format.
 *
 * Asked of Intl rather than of `CURRENCIES` above, and the difference matters
 * in both directions. The list is what the PICKER offers — eight, because a
 * hundred-row dropdown is a worse answer to "which currency is this club in".
 * What may be STORED is anything Intl can write, so a club that already has a
 * code from outside the list keeps it, and shortening the list later cannot
 * quietly invalidate somebody's setting.
 *
 * A `"use server"` export is a public HTTP endpoint, so this is what stands
 * between the column and whatever a caller posts.
 */
export function isCurrencyCode(v: string): boolean {
  const code = (v ?? "").trim().toUpperCase();
  // Intl accepts any three-letter string as a currency, so the shape alone
  // proves nothing: "ABC" formats happily as "ABC 1.00" and a typo would land
  // in the database looking deliberate.
  if (!/^[A-Z]{3}$/.test(code)) return false;
  return KNOWN_CODES.has(code);
}


/** How many minor units this currency divides into: 2 for most, 0 for yen. */
export function minorUnitDigits(currency: string): number {
  try {
    return (
      new Intl.NumberFormat("en-US", { style: "currency", currency }).resolvedOptions()
        .maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}

/**
 * An amount in minor units, written for a club's currency.
 *
 * An unrecognised or empty code falls back to the default rather than
 * throwing: a bad row must not take a money screen down, and showing the
 * number in dollars is recoverable where showing nothing is not.
 */
export function money(
  minorUnits: number,
  currency: string = DEFAULT_CURRENCY,
  /**
   * How to WRITE the number, which is a different question from which
   * currency it is in.
   *
   * This was pinned to "en-US", so a club set to EUR — already possible —
   * read "€1,234.00" where its members write "1.234,00 €". The currency was
   * the club's and the conventions were American, which is the half of
   * localisation that is easy to miss because the symbol looks right.
   *
   * Defaults to US English so nothing that exists today changes shape until a
   * club sets its locale. See domain/locale.ts for who decides.
   */
  locale: string = "en-US",
): string {
  const code = (currency || DEFAULT_CURRENCY).toUpperCase();
  const value = Number.isFinite(minorUnits) ? minorUnits : 0;
  try {
    const fmt = new Intl.NumberFormat(locale, latinDigits({ style: "currency", currency: code }));
    const digits = fmt.resolvedOptions().maximumFractionDigits ?? 2;
    return ordinaryWonSign(fmt.format(value / 10 ** digits));
  } catch {
    // Either the code or the locale was unusable. Falling back on both rather
    // than only the code: a bad locale must not take a money screen down.
    const fmt = new Intl.NumberFormat("en-US", { style: "currency", currency: DEFAULT_CURRENCY });
    return ordinaryWonSign(fmt.format(value / 100));
  }
}

/**
 * A WHOLE amount — a plan price — written for a currency: "£39", "$1,750".
 *
 * A sibling of `money` rather than a flag on it, because the input means
 * something different. `money` takes MINOR units and always prints them, which
 * is right for a prize of £12.50 and wrong for a price somebody set at £39:
 * "£39.00" reads like a computed figure. Same Intl call, and the same
 * fall-back to dollars on a code or locale Intl refuses.
 */
export function wholeMoney(
  amount: number,
  currency: string = DEFAULT_CURRENCY,
  locale: string = "en-US",
): string {
  const code = (currency || DEFAULT_CURRENCY).toUpperCase();
  const value = Number.isFinite(amount) ? amount : 0;
  // Both bounds: an older engine throws when only the maximum drops below the
  // currency's own two digits.
  const opts = { style: "currency", currency: code, minimumFractionDigits: 0, maximumFractionDigits: 0 } as const;
  try {
    return ordinaryWonSign(new Intl.NumberFormat(locale, latinDigits(opts)).format(value));
  } catch {
    return ordinaryWonSign(new Intl.NumberFormat("en-US", { ...opts, currency: DEFAULT_CURRENCY }).format(value));
  }
}

/**
 * What somebody typed, as minor units — the exact inverse of `money`.
 *
 * The formatter was made currency-aware and the PARSER was not, which left the
 * bug in the more dangerous half. Every input did `parseFloat(text) * 100`, so
 * a club in Tokyo entering a ¥500 buy-in stored 50,000 minor units and ran a
 * pot for ¥50,000. Reading a prize at a hundredth of its value is alarming and
 * obvious; charging a hundred times the stake is alarming and looks deliberate.
 *
 * Asks `minorUnitDigits` the same question `money` asks, so the two cannot
 * disagree: whatever this parses, that formats back to the same string.
 *
 * AND IN EVERY LANGUAGE THE FORMATTER WRITES IN (2026-10-13). That sentence was
 * true in English only. The formatter was given the club's locale and this was
 * not, so it threw away every comma as a thousands separator: a German,
 * French or Spanish club's stake, written "5,00" in its own box by this app,
 * was read back as 500.00 — and "1.234,56" as 1.23. The round-trip test above
 * this function's tests only ever formatted in en-US. Measured the night it was
 * found: 90 of 392 locale × currency × amount combinations read back wrong.
 *
 * Which mark is the decimal one is read off the TEXT, not asked of the
 * platform, so the server and every browser read a figure the same way:
 *
 *   both marks present          the LAST is the decimal: "1.234,56", "1,234.56"
 *   one mark, more than once    they group: "1.000.000", "1,00,000"
 *   one mark, once              three digits after it group ("1.234", "1,234" —
 *                               no money here has three decimals); anything
 *                               else is the decimal ("5,00", "10.5")
 *
 * The one case the text cannot settle is a currency that DOES have three
 * decimals (the Kuwaiti dinar); there, and only there, the club's locale is
 * asked which mark it writes a decimal with.
 *
 * THE FIGURE IS THE DIGITS AND THE MARKS BETWEEN THEM (2026-12-10). This kept
 * every point and comma anywhere in the text, and some currency symbols have
 * full stops in them: the dirham as an Arabic-language club writes it is
 * "د.إ.", so "0.01 د.إ." — which `money` above writes for one fils — was read
 * as "0.01.." (one mark, more than once: grouping) and came back as 1.00, a
 * hundred times the amount. So only the marks from the first digit to the last
 * are the figure's; one mark directly before the first digit is too (".5" is
 * half), unless a letter stands before it (the stop that ends "Rs." or "kr.")
 * or the digits carry a mark of their own (".0.01" is a symbol's stop, then 0.01).
 * A mark AFTER the last digit is dropped: "5." is five either way, and a stop
 * there is far more often a symbol's. And the text is first spelled in ASCII
 * digits by `plainFigure`, the one reader of typed digits, so "5٠" (a five,
 * then a zero from an Arabic keyboard) is fifty and not five.
 */
export function minorUnitsFrom(
  text: string,
  currency: string = DEFAULT_CURRENCY,
  locale: string = "en-US",
): number {
  const digits = minorUnitDigits(currency);
  // Digits, the two marks and a leading minus — a refund is negative, and
  // spaces, apostrophes and a currency symbol are things people paste. A
  // typographic minus is a minus (`plainFigure` spells it so).
  const raw = plainFigure(text);
  const first = raw.search(/[0-9]/);
  if (first < 0) return 0;
  let last = first;
  for (let i = raw.length - 1; i > first; i -= 1) {
    if (raw[i] >= "0" && raw[i] <= "9") {
      last = i;
      break;
    }
  }
  const between = raw.slice(first, last + 1).replace(/[^0-9.,]/g, "");
  const leadingMark =
    first > 0 &&
    (raw[first - 1] === "." || raw[first - 1] === ",") &&
    !/[.,]/.test(between) &&
    !/[\p{L}\p{M}]/u.test(raw[first - 2] ?? "");
  const start = leadingMark ? first - 1 : first;
  const negative = raw.slice(0, start).includes("-");
  const kept = leadingMark ? raw[first - 1] + between : between;
  const lastDot = kept.lastIndexOf(".");
  const lastComma = kept.lastIndexOf(",");
  let decimalAt = -1;
  if (lastDot >= 0 && lastComma >= 0) {
    decimalAt = Math.max(lastDot, lastComma);
  } else if (lastDot >= 0 || lastComma >= 0) {
    const at = Math.max(lastDot, lastComma);
    const mark = kept[at];
    const once = kept.indexOf(mark) === at;
    const after = kept.length - at - 1;
    if (once && after !== 3) decimalAt = at;
    else if (once && digits === 3 && mark === decimalMarkOf(locale, currency)) decimalAt = at;
  }
  const whole = (decimalAt >= 0 ? kept.slice(0, decimalAt) : kept).replace(/[.,]/g, "");
  const part = decimalAt >= 0 ? kept.slice(decimalAt + 1).replace(/[.,]/g, "") : "";
  if (!whole && !part) return 0;
  const n = Number(`${whole || "0"}.${part || "0"}`);
  if (!Number.isFinite(n)) return 0;
  return Math.round((negative ? -n : n) * 10 ** digits);
}

/**
 * WHAT TO SAY ABOUT A MONEY BOX BEFORE IT IS SENT, or null when it will do.
 *
 * `minorUnitsFrom` gives 0 for a box with no figure in it, and 0 for a figure
 * too long to be a number at all — never NaN, by design, so a caller that must
 * REFUSE has to ask (CLAUDE.md). Three boxes did not: a skins buy-in of "abc",
 * a cup's "Points to win" of "abc" and a buy-in of four hundred nines each
 * saved as nothing, and nothing was said (the text-box crawl, 2026-10-21).
 * `cents` is what the screen's own reader made of `text`; `maxCents` is the
 * ceiling its action holds the figure to.
 */
export function moneyBoxRefusal(text: string, cents: number, maxCents: number): string | null {
  // In ASCII digits, as the reader saw it: "١٢" is a figure here exactly when it is one there.
  const typed = plainFigure(text);
  if (!/\d/.test(typed)) return "Enter the amount as a figure, like 5 or 12.50 — or 0 for none.";
  if (!Number.isFinite(cents) || cents < 0) return "The amount can't be less than nothing.";
  // Past fifteen digits the figure is not a number JavaScript can hold, and the
  // reader has already made it 0: it is the largest figure, not the smallest.
  const significant = typed.replace(/\D/g, "").replace(/^0+/, "");
  if (cents > maxCents || significant.length > 15) return "That amount is too large to record.";
  return null;
}

/**
 * The mark a locale writes a decimal with — asked only for a three-decimal currency. Asked of the very
 * format `money` writes that currency with (2026-12-10): some locales write an AMOUNT with a different
 * mark from a plain number (en-FR writes "KWD 1.050" but 1,5), and the plain question read every one of
 * those dinars back a thousand times too large. In Latin digits, as `money` writes: an Arabic-digit
 * locale's own mark is U+066B, which the reader has already made a point.
 */
function decimalMarkOf(locale: string, currency: string): string {
  try {
    return new Intl.NumberFormat(locale, latinDigits({ style: "currency", currency })).formatToParts(1.5).find((p) => p.type === "decimal")?.value ?? ".";
  } catch {
    return ".";
  }
}

/**
 * Just the symbol, for a label or an input prefix.
 *
 * Derived from the code rather than stored beside it, so the two cannot
 * disagree — a club whose symbol said "£" and whose code said USD would round
 * its money to the wrong number of places while looking correct.
 */
export function currencySymbol(currency: string = DEFAULT_CURRENCY): string {
  const code = (currency || DEFAULT_CURRENCY).toUpperCase();
  try {
    const parts = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
    }).formatToParts(0);
    return ordinaryWonSign(parts.find((p) => p.type === "currency")?.value ?? code);
  } catch {
    return "$";
  }
}
