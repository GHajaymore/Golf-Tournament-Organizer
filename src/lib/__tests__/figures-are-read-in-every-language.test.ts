import { describe, it, expect } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { money, minorUnitsFrom, moneyBoxRefusal, CURRENCIES } from "@/lib/domain/money-format";
import { stakeMinorUnits } from "@/lib/domain/local-currency";
import { LOCALES } from "@/lib/domain/locale";
import { DATE_WORD_TAGS } from "@/lib/domain/date-words";
import { decimalPoint, readDecimal } from "@/lib/domain/decimal-text";
import { readHandicapIndex } from "@/lib/domain/handicap-label";
import { parseHandicapInput } from "@/lib/domain/registration-intake";
import { parseHandicap } from "@/lib/domain/quick-match";
import { readSource, WHOLE_TREE_SWEEP_TIMEOUT } from "./source";

/**
 * WHAT THE APP WRITES IN A CLUB'S LANGUAGE, IT READS BACK IN THAT LANGUAGE.
 *
 * Found 2026-10-13 by the first browser test to start a side bet. The stake
 * box is filled by the formatter, in the club's locale, and read by the parser
 * — which knew the club's currency and not its locale. So for a German, French
 * or Spanish club:
 *
 *   the box shows   5,00          and it was read as   500.00
 *   the box shows   1.234,56      and it was read as   1.23
 *
 * A stake a hundred times what was typed, on the skins pot, every side bet,
 * every shared cost and every line of the kitty. Measured before the fix: 90
 * of 392 locale × currency × amount combinations read back wrong.
 *
 * `one-currency.test.ts` has held "the parser is the exact inverse of the
 * formatter, in every currency offered" for months — and formatted in en-US
 * every time. The rule ranged over two axes and the test walked one. This
 * walks both, from the app's own lists, so a language or a currency added
 * later is covered the day it is added.
 */

/** The digits a money box is filled with — `plain` in `CurrencyProvider`, spelled the same way. */
const inTheBox = (cents: number, currency: string, locale: string) => money(cents, currency, locale).replace(/[^\d.,-]/g, "").trim();
/**
 * The places asked for on 2026-12-10 (Canada's French, the UAE, Thailand) and an Arabic tag that writes its
 * own digits. None is offered in the picker yet, and any of them can be stored (`saveOrganizationLocale` takes
 * any tag Intl knows), so they are walked here by name rather than from `LOCALES`.
 */
const STORABLE_TAGS = ["ar-AE", "ar-SA", "th-TH", "fr-CA", "en-AE"];
const TAGS = [...new Set([...LOCALES.map((l) => l.tag), ...DATE_WORD_TAGS, ...STORABLE_TAGS])];
/** The money of those places, and the dinar (three decimals): stored codes format, so they must read back too. */
const STORABLE_CODES = ["AED", "SAR", "THB", "KRW", "KWD", "DKK"];
const CODES = [...new Set([...CURRENCIES.map((c) => c.code as string), ...STORABLE_CODES])];
const AMOUNTS = [0, 1, 99, 500, 1050, 12_345, 123_456, 999_999, 100_000_000];

describe("an amount written for a club is read back as that amount", () => {
  it("in every language and currency a club can choose", () => {
    const wrong: string[] = [];
    let checked = 0;
    for (const locale of TAGS) {
      for (const code of CODES) {
        for (const amount of AMOUNTS) {
          checked += 1;
          for (const written of [inTheBox(amount, code, locale), money(amount, code, locale)]) {
            const back = minorUnitsFrom(written, code, locale);
            if (back !== amount) wrong.push(`${locale} ${code}: wrote "${written}" for ${amount}, read ${back}`);
          }
        }
      }
    }
    // CONTROL: the lists are not empty, and the comma-decimal languages are among them.
    expect(checked).toBeGreaterThanOrEqual(15 * 15 * AMOUNTS.length);
    expect(TAGS).toEqual(expect.arrayContaining(["de-DE", "fr-FR", "es-ES", "en-IN", "ja-JP", ...STORABLE_TAGS]));
    expect(inTheBox(1050, "EUR", "de-DE"), "CONTROL: German no longer writes a decimal comma, so this test proves nothing").toBe("10,50");
    expect(wrong.slice(0, 20), `${wrong.length} of ${checked * 2} read back wrong`).toEqual([]);
  });

  it("a negative amount keeps its sign in every language", () => {
    for (const locale of TAGS) {
      for (const code of CODES) {
        const written = money(-4050, code, locale);
        expect(minorUnitsFrom(written, code, locale), `${locale} ${code} "${written}"`).toBe(-4050);
      }
    }
  });
});

describe("an amount somebody types is read the way they meant it", () => {
  const cases: Array<[string, string, number]> = [
    // typed, currency, minor units
    ["5,00", "EUR", 500],
    ["10,5", "EUR", 1050],
    ["1.234,56", "EUR", 123_456],
    ["1 234,56", "EUR", 123_456],
    ["1.000.000,00", "EUR", 100_000_000],
    ["5.00", "EUR", 500],
    ["10.5", "USD", 1050],
    ["1,234.56", "USD", 123_456],
    ["1,234", "USD", 123_400],
    ["1.234", "EUR", 123_400],
    ["1,00,000.00", "INR", 10_000_000],
    ["12,34,567", "INR", 123_456_700],
    ["1,050", "JPY", 1050],
    ["1.050", "JPY", 1050],
    ["500", "JPY", 500],
    ["5.", "USD", 500],
    [".5", "USD", 50],
    [",5", "EUR", 50],
    ["$1,234.56", "USD", 123_456],
    ["1’234.50", "USD", 123_450],
    ["-40,50", "EUR", -4050],
  ];
  it.each(cases)("%s in %s", (typed, currency, cents) => {
    // The same whichever language the club is set to: the text decides, so a
    // server and every browser read one figure one way.
    for (const locale of TAGS) expect(minorUnitsFrom(typed, currency, locale), `${typed} under ${locale}`).toBe(cents);
  });

  it("gives zero for nothing, in every language, rather than NaN", () => {
    for (const locale of TAGS) {
      for (const junk of ["", "   ", "abc", "€", ".", ",", "-", "ten"]) {
        expect(minorUnitsFrom(junk, "EUR", locale), `${JSON.stringify(junk)} under ${locale}`).toBe(0);
      }
    }
  });

  it("a currency with three decimals asks the club which mark is the decimal one", () => {
    // The one figure the text cannot settle: 1.500 dinar is one and a half in English and
    // fifteen hundred in German.
    expect(minorUnitsFrom("1.500", "KWD", "en-US")).toBe(1500);
    expect(minorUnitsFrom("1.500", "KWD", "de-DE")).toBe(1_500_000);
    expect(minorUnitsFrom("1,500", "KWD", "de-DE")).toBe(1500);
    // Asked of the AMOUNT's mark, not a plain number's: English as written in France sets 1,5 for a
    // number and "KWD 1.050" for an amount. 1.050 dinar is 1,050 fils.
    expect(new Intl.NumberFormat("en-FR").format(1.5), "CONTROL: en-FR no longer parts its two marks").toBe("1,5");
    expect(minorUnitsFrom(money(1050, "KWD", "en-FR"), "KWD", "en-FR")).toBe(1050);
    // An Arabic keyboard's one and a half dinar: a one, the Arabic decimal mark, five, nought, nought.
    expect(minorUnitsFrom("١٫٥٠٠", "KWD", "ar-SA")).toBe(1500);
  });

  it("every money box is handed the club's language as well as its currency", () => {
    const provider = readSource("src/components/CurrencyProvider.tsx");
    expect(provider).toContain("parseMoney(text, currency, locale)");
    expect(provider).not.toContain("parseMoney(text, currency)");
    // And the one amount the SERVER reads from text — a line of the kitty.
    expect(readSource("src/app/actions/money-setup.ts")).toContain("minorUnitsFrom((input.amount ?? \"\").toString(), currency, locale)");
  });
});

/**
 * A FIGURE TYPED IN ANOTHER SCRIPT'S DIGITS IS THE SAME FIGURE (2026-12-10).
 *
 * Found by the international-readiness design (F1-F3): a phone set to Arabic, Persian or Thai types its
 * own digits, and the money reader threw them away. Arabic-Indic 12.50 read as nothing; "5" and then an
 * Arabic zero read as 5.00 and was NOT refused, because the box held a digit. And a club stored as
 * `ar-AE` read its own amounts back a hundred times too large: the dirham is written "د.إ.", and its
 * stops were taken for the figure's.
 *
 * Each text below is BUILT from the figure meant, a digit at a time from the zero of its script's block
 * (Unicode's own table, U+0660 and so on), not copied from what the code makes of it.
 */
const inScript = (zero: number, ascii: string) => ascii.replace(/[0-9]/g, (d) => String.fromCodePoint(zero + Number(d)));
const ARABIC = 0x0660;
const PERSIAN = 0x06f0;
const THAI = 0x0e50;
const DEVANAGARI = 0x0966;
const FULL_WIDTH = 0xff10;

describe("an amount typed in another script's digits is read as that amount", () => {
  const cases: Array<[string, string, string, number]> = [
    // what, typed, currency, minor units
    ["Arabic-Indic 12.50 with the Arabic decimal mark", inScript(ARABIC, "12") + "\u066B" + inScript(ARABIC, "50"), "AED", 1250],
    ["Arabic-Indic 1,234.50 with both Arabic marks", inScript(ARABIC, "1") + "\u066C" + inScript(ARABIC, "234") + "\u066B" + inScript(ARABIC, "50"), "SAR", 123_450],
    ["Arabic-Indic 12.50 with a Latin point", inScript(ARABIC, "12.50"), "AED", 1250],
    ["Persian 12", inScript(PERSIAN, "12"), "USD", 1200],
    ["Thai 12.50", inScript(THAI, "12.50"), "THB", 1250],
    ["Devanagari 1,250", inScript(DEVANAGARI, "1,250"), "INR", 125_000],
    ["full-width 500 yen", inScript(FULL_WIDTH, "500"), "JPY", 500],
    // Fifty: a five from one keyboard and a nought from the other. Read as 5.00 before, and not refused.
    ["a Latin five and an Arabic nought", "5" + inScript(ARABIC, "0"), "USD", 5000],
    ["an Arabic five and a Latin nought", inScript(ARABIC, "5") + "0", "USD", 5000],
    ["a refund in Arabic-Indic digits", "-" + inScript(ARABIC, "40") + "\u066B" + inScript(ARABIC, "50"), "AED", -4050],
  ];
  it.each(cases)("%s", (_what, typed, currency, cents) => {
    for (const locale of TAGS) expect(minorUnitsFrom(typed, currency, locale), `${JSON.stringify(typed)} under ${locale}`).toBe(cents);
  });

  it("a money box does not refuse a figure the reader reads", () => {
    const typed = inScript(ARABIC, "12");
    const cents = minorUnitsFrom(typed, "AED", "ar-AE");
    expect(cents).toBe(1200);
    expect(moneyBoxRefusal(typed, cents, 1_000_000)).toBeNull();
    expect(moneyBoxRefusal(inScript(THAI, "9".repeat(16)), 0, 1_000_000)).toMatch(/too large/);
    // CONTROL: a box with no figure in any script is still refused, in words.
    expect(moneyBoxRefusal("abc", 0, 1_000_000)).toMatch(/as a figure/);
    expect(moneyBoxRefusal("\u216B", 0, 1_000_000), "a Roman twelve is not a figure").toMatch(/as a figure/);
  });
});

describe("a currency symbol with a full stop in it is not part of the figure", () => {
  it("an Arabic-language club reads its own dirhams back as written", () => {
    // CONTROL: the trap is live in this ICU. ar-AE writes the dirham with two stops in it.
    const fils = money(1, "AED", "ar-AE");
    expect(fils).toContain("0.01");
    expect(fils.split("0.01")[1], "ar-AE no longer writes a stop in the dirham, so this proves nothing").toMatch(/\..*\./);
    // One fils is one fils, written whole and as the box is filled with it ("0.01..").
    expect(minorUnitsFrom(fils, "AED", "ar-AE")).toBe(1);
    expect(minorUnitsFrom(inTheBox(1, "AED", "ar-AE"), "AED", "ar-AE")).toBe(1);
    expect(minorUnitsFrom(money(123_450, "AED", "ar-AE"), "AED", "ar-AE")).toBe(123_450);
  });

  const cases: Array<[string, string, number]> = [
    ["0.01 \u062F.\u0625.", "AED", 1],
    ["5,00 kr.", "DKK", 500],
    ["Rs.5", "INR", 500],
    ["Rs. 1,234.50", "INR", 123_450],
    ["kr.5", "DKK", 500],
    // The box's own leftovers: a symbol's stop stripped of its letters, then the figure.
    [".0.01", "LKR", 1],
    ["0.01..", "AED", 1],
  ];
  it.each(cases)("%s in %s", (typed, currency, cents) => {
    for (const locale of TAGS) expect(minorUnitsFrom(typed, currency, locale), `${typed} under ${locale}`).toBe(cents);
  });

  it("CONTROL: a mark that IS the figure's, before or after its digits, still counts", () => {
    expect(minorUnitsFrom("$.50", "USD")).toBe(50);
    expect(minorUnitsFrom("\u20AC ,5", "EUR")).toBe(50);
    expect(minorUnitsFrom("5.", "USD")).toBe(500);
    expect(minorUnitsFrom("-.5", "USD")).toBe(-50);
  });
});

describe("there is one reader of a typed amount", () => {
  it("and one reader of typed digits: the money reader spells its text through `plainFigure`", () => {
    const src = readSource("src/lib/domain/money-format.ts");
    const body = (name: string) => {
      const at = src.indexOf(`export function ${name}(`);
      expect(at, `${name} is not in money-format.ts`).toBeGreaterThan(0);
      const next = src.indexOf("\nexport ", at + 10);
      return src.slice(at, next < 0 ? undefined : next);
    };
    expect(body("minorUnitsFrom")).toContain("plainFigure(text)");
    expect(body("moneyBoxRefusal")).toContain("plainFigure(text)");
    // Its own minus handling went with it: a typographic minus is `plainFigure`'s to spell.
    expect(body("minorUnitsFrom")).not.toContain("0x2212");
  });

  it("nothing else in the app folds another script's digits for itself", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    // A second folder of digits is a second answer to "is this a figure": the money box once had
    // none while the decimal boxes had Japanese, and "5" with an Arabic nought meant two things.
    const FOLDS = [/\\p\{Nd\}/, /\\u(FF10|0660|06F0|0E50|0966)/i, /0xfee0/i];
    const own: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== "__tests__" && entry.name !== "node_modules") walk(path);
        } else if (/\.tsx?$/.test(entry.name)) {
          const file = path.split("\\").join("/");
          if (file === "src/lib/domain/decimal-text.ts") continue;
          const src = readSource(path);
          if (FOLDS.some((f) => f.test(src))) own.push(file);
        }
      }
    };
    walk("src");
    expect(own).toEqual([]);
    // CONTROL: the patterns find the one folder there is.
    const owner = readSource("src/lib/domain/decimal-text.ts");
    expect(FOLDS.some((f) => f.test(owner))).toBe(true);
  });

  it("a casual round's stake goes through it — 2,50 a hole is not 250.00", () => {
    // A casual round takes its currency from where it is set up, so in the eurozone this box is
    // typed on a keypad whose decimal key is a comma.
    expect(stakeMinorUnits("2,50", "EUR")).toBe(250);
    expect(stakeMinorUnits("2.50", "EUR")).toBe(250);
    expect(stakeMinorUnits("1.000,50", "EUR")).toBe(100_050);
    expect(stakeMinorUnits("5", "USD")).toBe(500);
    expect(stakeMinorUnits("500", "JPY")).toBe(500);
    // CONTROL: what it refused before, it still refuses.
    for (const not of ["-3", "−3", "", "abc", "0", "0,00"]) expect(stakeMinorUnits(not, "EUR"), JSON.stringify(not)).toBe(0);
  });

  it("nothing in the app strips a typed figure down to digits and a point for itself", { timeout: WHOLE_TREE_SWEEP_TIMEOUT }, () => {
    // The spelling both hand-rolled readers shared: every comma thrown away. A reader written
    // later with the same idea is refused here and sent to `minorUnitsFrom` or `decimalPoint`.
    const own: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== "__tests__" && entry.name !== "node_modules") walk(path);
        } else if (/\.tsx?$/.test(entry.name)) {
          const src = readSource(path);
          // The STRIPPING spelling: a class used to find something (a 9 not inside a number, in
          // `parseHandicapType`) reads no figure and is not this.
          if (src.includes("replace(/[^0-9.]/") || src.includes("replace(/[^\\d.]/")) own.push(path.split("\\").join("/"));
        }
      }
    };
    walk("src");
    expect(own).toEqual([]);
    // CONTROL: the sweep reads real files, and finds the one reader that keeps BOTH marks.
    expect(readSource("src/lib/domain/money-format.ts")).toContain("replace(/[^0-9.,]/");
  });

  it("the casual round's handicap box and the cup's points box read a decimal comma", () => {
    // Through the one reader of a typed figure since 2026-10-13, which reads the
    // comma for every box (`a-typed-figure-is-read-one-way.test.ts`): each of the
    // two had its own `Number(decimalPoint(…))`, which is what this used to pin.
    expect(readSource("src/components/CasualRoundPanel.tsx")).toContain("readHandicapIndex(e.target.value)");
    expect(readSource("src/components/CupTile.tsx")).toContain("readDecimal(target.replace(");
    expect(readHandicapIndex("12,4")).toEqual({ kind: "index", value: 12.4 });
    expect(readDecimal("14,5")).toEqual({ kind: "number", value: 14.5 });
  });
});

describe("a handicap or a rating typed with a decimal comma is the same figure", () => {
  it("one comma between digits is a decimal mark, and nothing else is touched", () => {
    expect(decimalPoint("12,4")).toBe("12.4");
    expect(decimalPoint("+2,4")).toBe("+2.4");
    expect(decimalPoint(" 71,3 ")).toBe("71.3");
    expect(decimalPoint(",5")).toBe(".5");
    // Handed back as they came, for the reader to refuse.
    for (const left of ["12.4", "1,2,3", "12,4abc", "12,", "abc", "", "1.234,5"]) expect(decimalPoint(left), left).toBe(left);
    expect(decimalPoint(null)).toBe("");
  });

  it("the entry form and the roster take 12,4 as 12.4 — and a plus handicap still counts the right way", () => {
    expect(parseHandicapInput("12,4")).toEqual({ ok: true, value: 12.4, source: "manual" });
    expect(parseHandicapInput("+2,4")).toEqual({ ok: true, value: -2.4, source: "manual" });
    // CONTROL: nonsense is still refused, in words.
    expect(parseHandicapInput("1,2,3").ok).toBe(false);
    expect(parseHandicapInput("12,4abc").ok).toBe(false);
    expect(parseHandicapInput("99,9").ok).toBe(false);
  });

  it("a casual round no longer puts a player who typed 12,4 on scratch", () => {
    expect(parseHandicap("12,4")).toBe(12.4);
    expect(parseHandicap("+2,4")).toBe(-2.4);
    expect(parseHandicap("12.4")).toBe(12.4);
    expect(parseHandicap("")).toBe(0);
  });

  it("both course-rating boxes read a comma, so 71,3 is not stored as 71", () => {
    expect(readSource("src/components/TeeEditor.tsx")).not.toMatch(/parseFloat\(draft\.courseRating\)/);
    expect(readSource("src/components/VenuePrompt.tsx")).not.toMatch(/parseFloat\(cr\)/);
    expect(parseFloat(decimalPoint("71,3"))).toBe(71.3);
  });
});
