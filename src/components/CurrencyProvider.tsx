"use client";
import { useMemo } from "react";
import {
  money as formatMoney,
  minorUnitsFrom as parseMoney,
  currencySymbol,
} from "@/lib/domain/money-format";
import { useFormatting } from "./ClubFormatting";

// The club's answer itself, and the provider that holds it, are in `ClubFormatting.tsx`: a player's card reads the club's locale and
// writes no money, and one file for both sent it the whole money writer (26 Dec 2026). One context, so both files read the same club.
export { CurrencyProvider, useFormatting } from "./ClubFormatting";

/**
 * The club's way of writing an amount in minor units.
 *
 * `money` prefixes the symbol; `plain` is the same number without one, for
 * the places that put the symbol in a label or an input prefix instead —
 * both from the same formatter, so a currency with no minor unit rounds the
 * same way in both.
 */
export function useMoney() {
  const { currency, locale } = useFormatting();
  return useMemo(
    () => ({
      currency,
      locale,
      symbol: currencySymbol(currency),
      money: (minorUnits: number) => formatMoney(minorUnits, currency, locale),
      /** The digits only — no symbol — for an input or a column that labels itself. */
      plain: (minorUnits: number) =>
        formatMoney(minorUnits, currency, locale).replace(/[^\d.,-]/g, "").trim(),
      /**
       * What somebody typed, as minor units. The inverse of `money`, and the
       * half that was missed: every input multiplied by a hundred, so a ¥500
       * buy-in became ¥50,000.
       */
      parse: (text: string) => parseMoney(text, currency, locale),
    }),
    [currency, locale],
  );
}
