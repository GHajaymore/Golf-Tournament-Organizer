import { describe, it, expect } from "vitest";
import { money, minorUnitDigits, minorUnitsFrom } from "@/lib/domain/money-format";
import { formatDay, formatClock, firstDayOfWeek } from "@/lib/domain/locale";
import { clubWallClock } from "@/lib/domain/club-clock";
import { readSource } from "./source";

/**
 * THE FOUR NEW TEST PLACES (Canada, New Zealand, South Korea, Germany) AND THE THREE FOR RUNS BY HAND (Spain, Thailand,
 * the UAE) — `scripts/seed-club.mjs` `PLACES`, 2026-12-11.
 *
 * Each expectation below is written out from how that country writes things (its date order, its clock, its money, its
 * week), NOT taken from a run of the app, so a place that reads wrong is the app's fault and not the test's. The seeded
 * club is put in a place by its `locale` and `currency`; the zones that readers sit in are checked for the days their
 * clocks change in 2026, counted in UTC by hand.
 */

type Place = { city: string; country: string; currency: string; currencySymbol: string; locale: string };

function seededPlaces(): Record<string, Place> {
  const block = readSource("scripts/seed-club.mjs").match(/const PLACES = \{([\s\S]*?)\n\};/);
  expect(block, "the PLACES table was not found in the seed").not.toBeNull();
  const out: Record<string, Place> = {};
  for (const m of block![1].matchAll(/^\s*([a-z]{2}): \{([^}]*)\}/gm)) {
    const fields = Object.fromEntries([...m[2].matchAll(/(\w+): "([^"]*)"/g)].map((f) => [f[1], f[2]]));
    out[m[1]] = fields as Place;
  }
  return out;
}

/** 14 May 2026 at 13:05 UTC, and what each place writes for it. Month words are the language's, the year is Gregorian. */
const WRITES: Record<string, { day: string; clock: string; amount: string; week: 0 | 1 }> = {
  // Canada, English: month first; a twelve-hour clock with "p.m."; the dollar is "$"; the week starts on Sunday.
  ca: { day: "May 14, 2026", clock: "1:05 p.m.", amount: "$1,234.50", week: 0 },
  // New Zealand: day first; "pm"; "$"; Monday.
  nz: { day: "14 May 2026", clock: "1:05 pm", amount: "$1,234.50", week: 1 },
  // South Korea: year first with 년 월 일; 오후 before the time; the won has no minor unit, so 123,450 is 123,450 won; Sunday.
  kr: { day: "2026년 5월 14일", clock: "오후 1:05", amount: "₩123,450", week: 0 },
  // Germany: day first, a dot after it, the German month; 24-hour; symbol AFTER the figure, a point for thousands, a comma for decimals; Monday.
  de: { day: "14. Mai 2026", clock: "13:05", amount: "1.234,50 €", week: 1 },
  // Spain: day first, lower-case Spanish month; 24-hour; no grouping under five digits; Monday.
  es: { day: "14 may 2026", clock: "13:05", amount: "1234,50 €", week: 1 },
  // Thailand: Thai month word, GREGORIAN year (never 2569); 24-hour; the baht sign first; Sunday.
  th: { day: "14 พ.ค. 2026", clock: "13:05", amount: "฿1,234.50", week: 0 },
  // UAE in English: day first; "PM"; "AED " before the figure; Monday (weekend Saturday-Sunday since 2022).
  ae: { day: "14 May 2026", clock: "1:05 PM", amount: "AED 1,234.50", week: 1 },
};

const NEW_FOUR = ["ca", "nz", "kr", "de"];
const BY_HAND = ["es", "th", "ae"];

describe("the seeded club can be put in each new place", () => {
  const places = seededPlaces();

  it("the table holds the four new test countries and the three for runs by hand, and keeps the six it had", () => {
    for (const code of [...NEW_FOUR, ...BY_HAND, "gb", "us", "in", "ie", "za", "au", "jp"]) {
      expect(places[code], `${code} is not in PLACES`).toBeDefined();
    }
  });

  it("each place has the country, currency and locale of its own country (and a town that is invented, so not a real club's)", () => {
    const expected: Record<string, [string, string, string]> = {
      ca: ["CA", "CAD", "en-CA"],
      nz: ["NZ", "NZD", "en-NZ"],
      kr: ["KR", "KRW", "ko-KR"],
      de: ["DE", "EUR", "de-DE"],
      es: ["ES", "EUR", "es-ES"],
      th: ["TH", "THB", "th-TH"],
      ae: ["AE", "AED", "en-AE"],
    };
    for (const [code, [country, currency, locale]] of Object.entries(expected)) {
      const p = places[code];
      expect([p.country, p.currency, p.locale], code).toEqual([country, currency, locale]);
      expect(p.city.length, `${code} needs a town`).toBeGreaterThan(2);
    }
  });

  it("the seed writes no phone number, postcode or address for a place, so there is no shape to keep and no real number to leak", () => {
    const block = readSource("scripts/seed-club.mjs").match(/const PLACES = \{([\s\S]*?)\n\};/)![1];
    expect(block).not.toMatch(/phone|postcode|postalCode|zip/i);
    // CONTROL: the same reader does see a field that is there.
    expect(block).toMatch(/currencySymbol/);
  });

  for (const code of [...NEW_FOUR, ...BY_HAND]) {
    describe(`${code}`, () => {
      const at = new Date(Date.UTC(2026, 4, 14, 13, 5));
      const want = WRITES[code];

      it("writes its dates in its own order, with the Gregorian year", () => {
        const p = places[code];
        expect(formatDay("2026-05-14", p.locale)).toBe(want.day);
        expect(formatDay("2026-05-14", p.locale)).not.toContain("2569");
      });

      it("writes its clock the way its country does", () => {
        expect(formatClock(at, places[code].locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC" })).toBe(want.clock);
      });

      it("writes its money in its own currency, and what is written is read back as the same amount", () => {
        const p = places[code];
        const written = money(123450, p.currency, p.locale);
        expect(written).toBe(want.amount);
        expect(written).toContain(p.currencySymbol);
        expect(minorUnitsFrom(written, p.currency, p.locale)).toBe(123450);
      });

      it("starts its week where its country does", () => {
        expect(firstDayOfWeek(places[code].locale)).toBe(want.week);
      });
    });
  }

  it("the won has no minor unit and the others have two: 5 is five won and five cents", () => {
    expect(minorUnitDigits("KRW")).toBe(0);
    expect(money(5, "KRW", "ko-KR")).toBe("₩5");
    expect(minorUnitsFrom("50,000", "KRW", "ko-KR")).toBe(50000);
    for (const cur of ["CAD", "NZD", "EUR", "THB", "AED"]) expect(minorUnitDigits(cur), cur).toBe(2);
    expect(money(5, "EUR", "de-DE")).toBe("0,05 €");
  });
});

describe("the clocks of the zones the new places will be read from change on the days the law says (2026)", () => {
  // Counted by hand in UTC. minutes = minutes since midnight on the zone's own wall clock.
  const wall = (zone: string, iso: string) => clubWallClock(zone, new Date(iso));

  it("Toronto springs forward on Sunday 8 March at 02:00 (07:00 UTC) and falls back on Sunday 1 November at 02:00 (06:00 UTC)", () => {
    expect(wall("America/Toronto", "2026-03-08T06:59:59Z")).toEqual({ day: "2026-03-08", minutes: 1 * 60 + 59 });
    expect(wall("America/Toronto", "2026-03-08T07:00:00Z")).toEqual({ day: "2026-03-08", minutes: 3 * 60 });
    expect(wall("America/Toronto", "2026-11-01T05:59:59Z")).toEqual({ day: "2026-11-01", minutes: 1 * 60 + 59 });
    expect(wall("America/Toronto", "2026-11-01T06:00:00Z")).toEqual({ day: "2026-11-01", minutes: 1 * 60 });
  });

  it("Auckland springs forward on Sunday 27 September at 02:00 and falls back on Sunday 5 April at 03:00, the southern way round", () => {
    // 27 Sep 02:00 NZST (UTC+12) is 26 Sep 14:00 UTC; 5 Apr 03:00 NZDT (UTC+13) is 4 Apr 14:00 UTC.
    expect(wall("Pacific/Auckland", "2026-09-26T13:59:59Z")).toEqual({ day: "2026-09-27", minutes: 1 * 60 + 59 });
    expect(wall("Pacific/Auckland", "2026-09-26T14:00:00Z")).toEqual({ day: "2026-09-27", minutes: 3 * 60 });
    expect(wall("Pacific/Auckland", "2026-04-04T13:59:59Z")).toEqual({ day: "2026-04-05", minutes: 2 * 60 + 59 });
    expect(wall("Pacific/Auckland", "2026-04-04T14:00:00Z")).toEqual({ day: "2026-04-05", minutes: 2 * 60 });
  });

  it("Berlin and Madrid change together, on the last Sunday of March and of October at 01:00 UTC", () => {
    for (const zone of ["Europe/Berlin", "Europe/Madrid"]) {
      expect(wall(zone, "2026-03-29T00:59:59Z"), zone).toEqual({ day: "2026-03-29", minutes: 1 * 60 + 59 });
      expect(wall(zone, "2026-03-29T01:00:00Z"), zone).toEqual({ day: "2026-03-29", minutes: 3 * 60 });
      expect(wall(zone, "2026-10-25T00:59:59Z"), zone).toEqual({ day: "2026-10-25", minutes: 2 * 60 + 59 });
      expect(wall(zone, "2026-10-25T01:00:00Z"), zone).toEqual({ day: "2026-10-25", minutes: 2 * 60 });
    }
  });

  it("Seoul never changes: nine hours ahead of UTC in January and in July", () => {
    expect(wall("Asia/Seoul", "2026-01-15T00:00:00Z")).toEqual({ day: "2026-01-15", minutes: 9 * 60 });
    expect(wall("Asia/Seoul", "2026-07-15T00:00:00Z")).toEqual({ day: "2026-07-15", minutes: 9 * 60 });
  });

  it("a CONTROL: a wrong zone is told apart (Auckland is not Berlin in the same minute)", () => {
    expect(wall("Pacific/Auckland", "2026-09-26T14:00:00Z")).not.toEqual(wall("Europe/Berlin", "2026-09-26T14:00:00Z"));
  });
});
