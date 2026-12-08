import { describe, it, expect } from "vitest";
import { readSource } from "./source";

/**
 * THE SKINS POT ASKS ONE RULE FOR "IN THE FIELD", AND THE CARD WORKS OUT NOBODY'S STATUS (B59 N3).
 *
 * Who is in the pot's field is `outOfThePotsField`, whose card counts is
 * `aLeaversCardCounts`, and the word beside a paid name is `whyNotPlaying`, all in
 * `domain/left-the-field.ts`. The QA gate on #1461 found two copies left: the
 * pot service spelled `status === "confirmed"` out (for who is offered the pot,
 * the field's par and who holds it open), and the skins card fell back to its own
 * "(withdrawn)" / "(disqualified)" words, so a view without the pot's words would
 * have called a waitlisted payer withdrawn. Both are refused here: a new status
 * is then decided in one file and nowhere else.
 */

/**
 * An ENTRY's status compared by hand: `status === "confirmed"`, `p.status !== "waitlisted"` … The
 * tournament's own (`event.status !== "completed"`) is another question and is let through.
 */
const STATUS_COMPARED = /(?<!event\.)\bstatus\s*[!=]==?\s*["'`]/;
/** A status word written by hand where a name is drawn. */
const STATUS_WORD = /["'`]\((withdrawn|disqualified|waitlisted)\)/;

describe("the skins pot's field rule is asked, never spelled out", () => {
  it("CONTROL: the sweeps recognise the copies they replaced, and not the rule being asked", () => {
    expect(STATUS_COMPARED.test('const inField = players.filter((p) => p.status === "confirmed");')).toBe(true);
    expect(STATUS_COMPARED.test('inPot.some((p) => p.status === "confirmed" && !x)')).toBe(true);
    expect(STATUS_COMPARED.test("const inField = players.filter((p) => !outOfThePotsField(p.status));")).toBe(false);
    expect(STATUS_COMPARED.test('    event.status !== "completed" &&'), "the tournament's status is not this question").toBe(false);
    expect(STATUS_WORD.test('(disqualified.has(id) ? "(disqualified)" : "(withdrawn)")')).toBe(true);
    expect(STATUS_WORD.test("return left.has(id) ? `${n} ${leftWords[id]}` : n;")).toBe(false);
  });

  it("the pot service compares no status by hand: it asks outOfThePotsField / aLeaversCardCounts", () => {
    const src = readSource("src", "lib", "services", "skins-pot.ts");
    const strays = src.split("\n").filter((l) => STATUS_COMPARED.test(l));
    expect(strays, "ask outOfThePotsField(status) — the pot's one answer to 'in the field'").toEqual([]);
  });

  it("the skins card holds no status word and compares no status: the pot sends leftWords", () => {
    const src = readSource("src", "components", "SkinsPotClient.tsx");
    const strays = src.split("\n").filter((l) => STATUS_WORD.test(l) || STATUS_COMPARED.test(l));
    expect(strays, "draw the word from view.leftWords (whyNotPlaying), never a fallback of the card's own").toEqual([]);
  });
});
