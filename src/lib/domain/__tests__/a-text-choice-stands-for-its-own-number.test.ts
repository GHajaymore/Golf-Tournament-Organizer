import { describe, it, expect } from "vitest";
import { textChoiceAfter, textChoiceGivenBackOn, textChoiceStands, type ContactWriter, type MemberContact } from "@/lib/domain/sms";

/**
 * "ALSO TEXT ME" STANDS FOR THE NUMBER IT WAS TICKED FOR (22 Dec 2026).
 *
 * The rule in `domain/sms.ts`, worked case by case from what the member chose and
 * what the save leaves, not from the code: a choice is kept while the save leaves
 * the same number (however it is written) and does not replace the email; a first
 * number the member gives at their own door keeps a choice made while none was held.
 * Everything else asks again. Each door is pressed against real rows in
 * `a-members-text-choice-follows-their-number.audit.test.ts`.
 */

const row = (phone: string, email = "zz-pat@example.invalid"): MemberContact => ({ phone, email });

const cases: { what: string; held: MemberContact; next: MemberContact; writer: ContactWriter; stands: boolean }[] = [
  { what: "nothing changed", held: row("07700 900123"), next: row("07700 900123"), writer: "staff", stands: true },
  { what: "the same number with the country code", held: row("07700 900123"), next: row("+44 7700 900123"), writer: "staff", stands: true },
  { what: "the same number with dashes", held: row("+1 555 0100 123"), next: row("1-555-0100-123"), writer: "staff", stands: true },
  { what: "the same short text, too short to compare by digits", held: row("12345"), next: row("12345"), writer: "staff", stands: true },
  { what: "no number before or after", held: row(""), next: row(""), writer: "staff", stands: true },
  { what: "another number, by staff", held: row("07700 900123"), next: row("07700 900456"), writer: "staff", stands: false },
  { what: "another number, by the member", held: row("07700 900123"), next: row("07700 900456"), writer: "the person", stands: false },
  { what: "the number cleared, by staff", held: row("07700 900123"), next: row(""), writer: "staff", stands: false },
  { what: "the number cleared, by the member", held: row("07700 900123"), next: row(""), writer: "the person", stands: false },
  { what: "a first number, by staff", held: row(""), next: row("07700 900123"), writer: "staff", stands: false },
  { what: "a first number, by the member at their own door", held: row(""), next: row("07700 900123"), writer: "the person", stands: true },
  {
    what: "the email replaced, same number",
    held: row("07700 900123", "zz-pat@example.invalid"),
    next: row("07700 900123", "zz-sam@example.invalid"),
    writer: "staff",
    stands: false,
  },
  {
    what: "the email replaced at the member's own door",
    held: row("", "zz-pat@example.invalid"),
    next: row("07700 900123", "zz-sam@example.invalid"),
    writer: "the person",
    stands: false,
  },
  {
    what: "the same email in capitals",
    held: row("07700 900123", "zz-pat@example.invalid"),
    next: row("07700 900123", "ZZ-Pat@Example.invalid"),
    writer: "staff",
    stands: true,
  },
  { what: "a first email", held: row("07700 900123", ""), next: row("07700 900123", "zz-pat@example.invalid"), writer: "staff", stands: true },
  { what: "the email cleared", held: row("07700 900123", "zz-pat@example.invalid"), next: row("07700 900123", ""), writer: "staff", stands: true },
  {
    what: "a first email and another number",
    held: row("07700 900123", ""),
    next: row("07700 900456", "zz-pat@example.invalid"),
    writer: "staff",
    stands: false,
  },
];

describe("whether a member's text choice stands after a save", () => {
  for (const c of cases) {
    it(`${c.what}: ${c.stands ? "kept" : "asked again"}`, () => {
      expect(textChoiceStands(c.held, c.next, c.writer)).toBe(c.stands);
    });
  }
});

describe("what a save writes to the choice", () => {
  it("off, when a member who chose texts is left on another number", () => {
    expect(textChoiceAfter({ ...row("07700 900123"), smsOptIn: true }, row("07700 900456"), "staff")).toBe(false);
  });

  it("nothing at all when the choice stands, so the member's own later press is never written over", () => {
    expect(textChoiceAfter({ ...row("07700 900123"), smsOptIn: true }, row("+44 7700 900123"), "staff")).toBeUndefined();
  });

  it("nothing at all for a member who never chose texts: a save never turns them on", () => {
    for (const c of cases) expect(textChoiceAfter({ ...c.held, smsOptIn: false }, c.next, c.writer), c.what).toBeUndefined();
  });
});

describe("the row a choice is given back on, after a save of several writes", () => {
  const ticked = new Date("2026-11-02T10:00:00.000Z");

  it("is the number and email the save left, still off, with both dates as the save found them", () => {
    const end = row("07700 900123", "zz-pat@example.invalid");
    expect(textChoiceGivenBackOn({ smsOptInAt: ticked, smsOptOutAt: null }, end)).toEqual({
      phone: "07700 900123",
      email: "zz-pat@example.invalid",
      smsOptIn: false,
      smsOptInAt: ticked,
      smsOptOutAt: null,
    });
  });

  it("names the number and email exactly as stored, so a number or email saved meanwhile is never matched", () => {
    const pinned = textChoiceGivenBackOn({ smsOptInAt: ticked, smsOptOutAt: null }, row("+44 7700 900123", "zz-pat@example.invalid"));
    expect(pinned.phone).toBe("+44 7700 900123");
    expect(pinned.email).toBe("zz-pat@example.invalid");
  });
});
