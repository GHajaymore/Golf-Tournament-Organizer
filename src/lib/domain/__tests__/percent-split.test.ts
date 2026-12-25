import { describe, expect, it } from "vitest";
import { BELOW_ZERO, PERCENT_WHOLE, THIRD_DECIMAL_PLACE, percentBox, percentOffWords, percentText, wasSplitByPercent } from "../percent-split";

/**
 * D19-BILL-SPLIT (Golf Product Lead, Q5 of 22 Dec 2026): a percentage box is read as typed, in hundredths, at most 2
 * places, a third refused in words and never rounded, below 0 refused, a comma the decimal point; the total's line in the
 * member's own number style. Worked by hand: 50.4% is 5040 hundredths, 12,5% is 1250, 33.33% is 3333.
 */
describe("a percentage box, as typed", () => {
  it("reads hundredths, never rounding", () => {
    expect(percentBox("50.4")).toEqual({ kind: "hundredths", value: 5040 });
    expect(percentBox("49.6")).toEqual({ kind: "hundredths", value: 4960 });
    expect(percentBox("12,5")).toEqual({ kind: "hundredths", value: 1250 });
    expect(percentBox("33.33")).toEqual({ kind: "hundredths", value: 3333 });
    expect(percentBox("100")).toEqual({ kind: "hundredths", value: PERCENT_WHOLE });
    expect(percentBox(".5")).toEqual({ kind: "hundredths", value: 50 });
    // A nought past the second place changes nothing, so it is not a third place.
    expect(percentBox("33.330")).toEqual({ kind: "hundredths", value: 3333 });
    // Empty and 0 are on the trip, not on this bill.
    expect(percentBox("")).toEqual({ kind: "hundredths", value: 0 });
    expect(percentBox("0")).toEqual({ kind: "hundredths", value: 0 });
    expect(percentBox("-0")).toEqual({ kind: "hundredths", value: 0 });
  });

  it("refuses a third decimal place and a figure below 0, in the ruled words", () => {
    expect(percentBox("33.333")).toEqual({ kind: "refused", says: THIRD_DECIMAL_PLACE });
    expect(percentBox("33,334")).toEqual({ kind: "refused", says: THIRD_DECIMAL_PLACE });
    expect(percentBox("-5")).toEqual({ kind: "refused", says: BELOW_ZERO });
    expect(THIRD_DECIMAL_PLACE).toBe("Use up to 2 decimal places, like 33.33.");
    expect(BELOW_ZERO).toBe("A percentage can’t be below 0.");
    // CONTROL: words are not a figure.
    expect(percentBox("half")).toEqual({ kind: "unreadable" });
  });

  it("says how far the split is from 100% in the member's own number style, no trailing noughts", () => {
    expect(percentOffWords(40, "en-US")).toBe("0.4% still to allocate");
    expect(percentOffWords(-40, "en-US")).toBe("0.4% over 100");
    expect(percentOffWords(1000, "en-US")).toBe("10% still to allocate");
    expect(percentOffWords(1, "en-US")).toBe("0.01% still to allocate");
    expect(percentOffWords(40, "de-DE")).toBe("0,4% still to allocate");
    expect(percentOffWords(0, "en-US")).toBe("");
  });

  it("is written back into its box as it was typed, and read again as the same hundredths", () => {
    expect(percentText(5040, "en-US")).toBe("50.4");
    expect(percentText(3333, "en-US")).toBe("33.33");
    expect(percentText(5, "en-US")).toBe("0.05");
    expect(percentText(0, "en-US")).toBe("0");
    expect(percentText(PERCENT_WHOLE, "en-US")).toBe("100");
    expect(percentText(5040, "de-DE")).toBe("50,4");
    // 7 shares no factor with 10,000, so the walk meets every pair of last digits.
    for (const locale of ["en-US", "de-DE", "fr-FR", "ja-JP", "ar-EG"]) {
      for (let h = 0; h <= PERCENT_WHOLE; h += 7) expect(percentBox(percentText(h, locale)), `${h} in ${locale}`).toEqual({ kind: "hundredths", value: h });
    }
  });
});

/** Which stored weights were typed by percent. Worked by hand: hundredths of a percent come to 100 x 100 = 10,000. */
describe("a bill split by percent is known by what is stored", () => {
  it.each([
    ["50.4 / 49.6", [5040, 4960]],
    ["33.34 / 33.33 / 33.33", [3334, 3333, 3333]],
    ["50 / 50, which is not an even split's 1 and 1", [5000, 5000]],
    ["100 / 0", [10000, 0]],
  ])("%s", (_typed, weights) => {
    expect(wasSplitByPercent(weights)).toBe(true);
  });

  it.each([
    ["an even split", [1, 1, 1]],
    ["shares, 2 : 2 : 1", [2, 2, 1]],
    ["whole percents from before 22 Dec 2026, 60 and 40, which are also 60 and 40 shares", [60, 40]],
    ["the last person taken out of 50 / 30 / 20", [5000, 3000]],
    ["nobody", [] as number[]],
  ])("and not %s", (_what, weights) => {
    expect(wasSplitByPercent(weights)).toBe(false);
  });
});
