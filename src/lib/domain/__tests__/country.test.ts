import { describe, expect, it } from "vitest";
import { countryCode } from "../country";
import { defaultPaper } from "../print-kit";
import { clubDistanceUnit } from "../distance-unit";

/** The names a club secretary types into the free-text country box (design F18, 10 Dec 2026). */
const TYPED: ReadonlyArray<[string, string]> = [
  ["South Korea", "KR"],
  ["Korea", "KR"],
  ["Korea, Republic of", "KR"],
  ["Sweden", "SE"],
  ["Spain", "ES"],
  ["Thailand", "TH"],
  ["United Arab Emirates", "AE"],
  ["UAE", "AE"],
  ["Canada", "CA"],
  ["Japan", "JP"],
  ["India", "IN"],
  ["Mexico", "MX"],
  ["China", "CN"],
  ["Switzerland", "CH"],
  ["Norway", "NO"],
  ["Denmark", "DK"],
];

describe("a country typed by name becomes its code", () => {
  it.each(TYPED)("%s is %s", (name, code) => {
    expect(countryCode(name)).toBe(code);
  });

  it("is read without regard to case or the spaces around it", () => {
    expect(countryCode("  south korea ")).toBe("KR");
    expect(countryCode("uae")).toBe("AE");
  });

  it("CONTROL: a name nobody has mapped comes back unchanged, never guessed at", () => {
    expect(countryCode("Atlantis")).toBe("Atlantis");
    expect(countryCode("South Atlantis")).toBe("South Atlantis");
  });

  it("a club typing South Korea or Sweden is given metres, not yards", () => {
    expect(clubDistanceUnit("South Korea")).toBe("metres");
    expect(clubDistanceUnit("Sweden")).toBe("metres");
    expect(clubDistanceUnit("Switzerland")).toBe("metres");
    expect(clubDistanceUnit("Norway")).toBe("metres");
    expect(clubDistanceUnit("Denmark")).toBe("metres");
    expect(clubDistanceUnit("China")).toBe("metres");
  });

  it("CONTROL: yard countries typed by name stay in yards", () => {
    for (const c of ["Japan", "India", "Mexico", "Thailand", "United Arab Emirates", "Canada"]) {
      expect(clubDistanceUnit(c), c).toBe("yards");
    }
    expect(clubDistanceUnit("Atlantis")).toBe("yards");
  });

  it("Mexico typed by name is printed on Letter (MX is a Letter country; it was A4 while the name was unmapped)", () => {
    expect(defaultPaper("Mexico")).toBe("letter");
    expect(defaultPaper("Sweden")).toBe("a4");
    expect(defaultPaper("South Korea")).toBe("a4");
  });
});
