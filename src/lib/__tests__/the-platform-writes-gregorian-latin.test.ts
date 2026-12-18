import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { money, wholeMoney, minorUnitsFrom, minorUnitDigits, CURRENCIES } from "@/lib/domain/money-format";
import { formatClock, formatDay, formatDayAt, formatDayRange, formatMonth, formatMonthDayAt, LOCALES } from "@/lib/domain/locale";
import { dateWordsFor } from "@/lib/domain/date-words";
import { readSource } from "./source";

/**
 * THE PLATFORM ALWAYS WRITES A GREGORIAN YEAR IN LATIN DIGITS (2026-12-10).
 *
 * The app formats in the CLUB's tag. For a tag the date table holds, it writes the date itself; for any
 * other it asks Intl, and Intl answers in that tag's own calendar and digits. A club stored as `th-TH`
 * (storable, not yet offered) read 14 May 2026 as "14 พ.ค. 2569", the Buddhist year, beside date boxes
 * that are Gregorian controls: the off-by-543 confusion on one screen. A club stored as `ar-SA` read its
 * dates and its money in Arabic-Indic digits on English screens. Decision 3 of the international-
 * readiness design: the platform is always asked for `calendar: "gregory"` and `numberingSystem: "latn"`.
 *
 * Every expectation is worked from the calendar, not from the code: 2026 in the Buddhist era is
 * 2026 + 543 = 2569, and a Latin figure is made of U+0030-U+0039 only.
 */

const DAY = "2026-05-14";
const AT = new Date(Date.UTC(2026, 4, 14, 13, 5));
const BUDDHIST_YEAR = String(2026 + 543);
/** Any decimal digit that is not ASCII's. */
const OTHER_DIGITS = /(?![0-9])\p{Nd}/u;

describe("a stored tag the table does not hold", () => {
  it("CONTROL: these tags really are written by the platform, and the platform really writes the trap", () => {
    // `th-TH` has its own line since S3 (2026-12-11), read as Gregorian; the bare language `th` has none, so
    // it is the Thai tag that still reaches the platform.
    for (const tag of ["th", "ar-SA", "ar-EG", "fa-IR"]) expect(dateWordsFor(tag), `${tag} has a line in the table now`).toBeNull();
    const bare = new Intl.DateTimeFormat("th", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }).format(AT);
    expect(bare, "th no longer counts in the Buddhist era here, so this proves nothing").toContain(BUDDHIST_YEAR);
    expect(OTHER_DIGITS.test(new Intl.NumberFormat("ar-SA").format(12)), "ar-SA no longer writes its own digits").toBe(true);
  });

  it("a Thai club's day is in 2026, never 2569", () => {
    // `th-TH` from the table (offered since S3), `th` from the platform: both Gregorian.
    for (const tag of ["th-TH", "th"]) {
      for (const text of [formatDay(DAY, tag), formatDayAt(AT, tag, "UTC"), formatDayRange(DAY, "2026-05-16", tag), formatDayRange("2026-12-30", "2027-01-02", tag)]) {
        expect(text, tag).toMatch(/2026/);
        expect(text, tag).not.toContain(BUDDHIST_YEAR);
        expect(text, tag).not.toContain(String(2027 + 543));
      }
      // The day is still the 14th: only the year's count changed, not the day.
      expect(formatDay(DAY, tag), tag).toMatch(/\b14\b/);
    }
  });

  it("an Arabic-digit club's dates, times and money are in Latin digits", () => {
    for (const tag of ["ar-SA", "ar-EG", "fa-IR"]) {
      const written = [
        formatDay(DAY, tag),
        formatDayAt(AT, tag, "UTC"),
        formatMonthDayAt(AT, tag, "UTC"),
        formatDayRange(DAY, "2026-05-16", tag),
        formatMonth(DAY, tag),
        formatClock(AT, tag, { hour: "numeric", minute: "2-digit", timeZone: "UTC" }),
        money(123_450, "SAR", tag),
        money(-4050, "AED", tag),
        wholeMoney(1750, "SAR", tag),
      ];
      for (const text of written) expect(OTHER_DIGITS.test(text), `${tag}: ${JSON.stringify(text)}`).toBe(false);
      expect(formatDay(DAY, tag), tag).toMatch(/14.*2026|2026.*14/);
      // The Persian club's year is Gregorian too, not the solar Hijri 1405.
      expect(formatDay(DAY, tag), tag).not.toMatch(/1405|1447/);
    }
    // 1,234.50 riyals: the Latin figure, with its grouping, and read back as written.
    expect(money(123_450, "SAR", "ar-SA")).toContain("1,234.50");
    expect(minorUnitsFrom(money(123_450, "SAR", "ar-SA"), "SAR", "ar-SA")).toBe(123_450);
  });

  it("a Japanese club stored with its imperial calendar reads the Gregorian year", () => {
    // 2026 is Reiwa 8. A tag carrying `-u-ca-japanese` is storable and goes to the platform.
    expect(dateWordsFor("ja-JP-u-ca-japanese")).toBeNull();
    expect(formatDay(DAY, "ja-JP-u-ca-japanese")).toMatch(/2026/);
  });
});

describe("what is offered today writes exactly what it wrote before", () => {
  it("every offered tag's money is the platform's own bytes: Latin digits were already its default", () => {
    let compared = 0;
    for (const { tag } of LOCALES) {
      for (const { code } of CURRENCIES) {
        const minor = 123_456;
        const before = new Intl.NumberFormat(tag, { style: "currency", currency: code }).format(minor / 10 ** minorUnitDigits(code));
        expect(money(minor, code, tag), `${tag} ${code}`).toBe(before);
        expect(wholeMoney(1750, code, tag), `${tag} ${code}`).toBe(
          new Intl.NumberFormat(tag, { style: "currency", currency: code, minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(1750),
        );
        compared += 1;
      }
    }
    expect(compared).toBe(LOCALES.length * CURRENCIES.length);
  });

  it("every offered tag's day is the table's, untouched by the platform's options", () => {
    for (const { tag } of LOCALES) expect(dateWordsFor(tag), `${tag} is offered and has no line in the table`).not.toBeNull();
  });
});

describe("no club's tag reaches the platform without being asked for Gregorian and Latin", () => {
  /**
   * Every `new Intl.DateTimeFormat(` / `new Intl.NumberFormat(` in the domain, with what its options must
   * pass through. A first argument of the literal "en-US" is exempt: that is the app asking in a fixed
   * tag for figures it reads back itself (a zone's hour, a currency's minor units), never a club's tag.
   */
  const ASK = /new Intl\.(DateTimeFormat|NumberFormat)\(\s*/g;
  const unwrapped = (src: string): string[] => {
    const found: string[] = [];
    for (const m of src.matchAll(ASK)) {
      const rest = src.slice((m.index ?? 0) + m[0].length);
      const first = rest.slice(0, rest.search(/[,)]/)).trim();
      if (first === '"en-US"') continue;
      const helper = m[1] === "DateTimeFormat" ? "platformOptions(" : "latinDigits(";
      const second = rest.slice(rest.search(/[,)]/));
      if (!second.replace(/^,\s*/, "").startsWith(helper)) found.push(`${m[1]}(${first}${second.slice(0, 60).replace(/\s+/g, " ")}`);
    }
    return found;
  };

  /**
   * Files in the domain that hand a club's tag to the platform and do not yet ask through the helpers. The
   * slice that brought the helpers was held to three files; each of these is owed, and goes when it is moved.
   */
  const OWED: Record<string, string> = {
    "src/lib/domain/club-clock.ts": "the wall clock on Club settings for a tag the table does not hold (clubClockInWords)",
    "src/lib/domain/figure-working.ts": "twoPlaces: a handicap figure in a working, written in the club's tag",
    "src/lib/domain/round-dates.ts": "shortDate for a tag the table does not hold",
  };

  it("CONTROL: the sweep tells a wrapped ask from a bare one", () => {
    expect(unwrapped('new Intl.DateTimeFormat(locale, { month: "short" })')).toHaveLength(1);
    expect(unwrapped('new Intl.DateTimeFormat(locale, platformOptions({ month: "short" }))')).toEqual([]);
    expect(unwrapped("new Intl.NumberFormat(locale).format(1)")).toHaveLength(1);
    expect(unwrapped('new Intl.NumberFormat(locale, latinDigits({ style: "currency", currency }))')).toEqual([]);
    expect(unwrapped('new Intl.NumberFormat("en-US", { style: "currency", currency })')).toEqual([]);
    // And it reads the real owners and finds their asks.
    expect(readSource("src/lib/domain/locale.ts").match(ASK)?.length ?? 0).toBeGreaterThanOrEqual(7);
    expect(readSource("src/lib/domain/money-format.ts").match(ASK)?.length ?? 0).toBeGreaterThanOrEqual(4);
  });

  it("every ask in the domain goes through the helpers, or is on the owed list", () => {
    const bare: string[] = [];
    const stillOwed = new Set<string>();
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== "__tests__") walk(path);
        } else if (/\.tsx?$/.test(entry.name)) {
          const file = path.split("\\").join("/");
          const found = unwrapped(readSource(path));
          if (found.length === 0) continue;
          if (OWED[file]) stillOwed.add(file);
          else bare.push(...found.map((f) => `${file}: ${f}`));
        }
      }
    };
    walk("src/lib/domain");
    expect(bare, "ask through platformOptions (a date) or latinDigits (a figure)").toEqual([]);
    // A file moved to the helpers comes off the list, or the list hides the next one.
    expect(Object.keys(OWED).filter((f) => !stillOwed.has(f))).toEqual([]);
  });
});
