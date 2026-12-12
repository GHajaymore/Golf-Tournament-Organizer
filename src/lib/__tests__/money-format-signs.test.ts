import { afterEach, describe, expect, it, vi } from "vitest";
import { ordinaryWonSign, money, wholeMoney, currencySymbol } from "@/lib/domain/money-format";

/**
 * One won sign, whichever engine wrote it (2026-12-11). Safari writes the full-width won (U+FFE6) where
 * Node writes U+20A9; text that differs between server and browser is a hydration mismatch. The
 * expectations are spelled from code points, not from the helper. The yen is left as the platform writes it.
 */
const FULL_WON = "￦";
const WON = "₩";

/** An Intl.NumberFormat that writes as Safari does: the real one's text, with the ordinary won made full-width. */
function asSafari() {
  const Real = Intl.NumberFormat;
  const widen = (s: string) => s.replace(/₩/g, FULL_WON);
  class Safari extends Real {
    format = (n: number | bigint) => widen(new Real(this.resolvedOptions().locale, this.resolvedOptions() as Intl.NumberFormatOptions).format(n));
    formatToParts = (n?: number | bigint) =>
      new Real(this.resolvedOptions().locale, this.resolvedOptions() as Intl.NumberFormatOptions)
        .formatToParts(n)
        .map((p) => (p.type === "currency" ? { ...p, value: widen(p.value) } : p));
  }
  vi.stubGlobal("Intl", { ...Intl, NumberFormat: Safari });
}

afterEach(() => vi.unstubAllGlobals());

describe("the full-width won is written as the ordinary won", () => {
  it("the helper maps U+FFE6 and nothing else", () => {
    expect(ordinaryWonSign(`${FULL_WON}1,234`)).toBe(`${WON}1,234`);
    expect(ordinaryWonSign("￥ ￡ ￠ CA$ 12 000 €")).toBe("￥ ￡ ￠ CA$ 12 000 €");
    expect(ordinaryWonSign("")).toBe("");
  });

  it("a Safari that writes the full-width won gives the ordinary won: an amount, a whole amount, the symbol", () => {
    asSafari();
    // Prove the stub itself writes the full-width sign, so the assertions below can fail.
    expect(new Intl.NumberFormat("zh-CN", { style: "currency", currency: "KRW" }).format(5000)).toContain(FULL_WON);
    expect(money(5000, "KRW", "zh-CN")).toBe(`${WON}5,000`);
    expect(wholeMoney(5000, "KRW", "zh-CN")).toBe(`${WON}5,000`);
    expect(currencySymbol("KRW")).toBe(WON);
  });

  it("controls: Japan's yen, other currencies, digits and spacing are untouched", () => {
    const before = [money(1234, "JPY", "ja-JP"), wholeMoney(1234, "JPY", "ja-JP"), currencySymbol("JPY")];
    asSafari();
    expect([money(1234, "JPY", "ja-JP"), wholeMoney(1234, "JPY", "ja-JP"), currencySymbol("JPY")]).toEqual(before);
    expect(money(2250, "USD")).toBe("$22.50");
    expect(money(2250, "GBP")).toBe("£22.50");
    expect(money(2250, "EUR")).toBe("€22.50");
    expect(money(123456, "EUR", "de-DE")).toBe("1.234,56 €");
    expect(wholeMoney(1750, "USD")).toBe("$1,750");
    expect(currencySymbol("THB")).toBe("THB");
    expect(money(2250, "THB", "th-TH")).toMatch(/^(฿|THB) ?22\.50$/);
    expect(currencySymbol("AED")).toBe("AED");
  });
});
