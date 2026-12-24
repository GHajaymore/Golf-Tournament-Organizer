import { describe, expect, it } from "vitest";
import { BELOW_ZERO, PERCENT_WHOLE, THIRD_DECIMAL_PLACE, percentBox, percentOffWords } from "../percent-split";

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
});
