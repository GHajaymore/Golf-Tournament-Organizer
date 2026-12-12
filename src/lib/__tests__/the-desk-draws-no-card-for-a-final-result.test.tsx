import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * THE DESK DRAWS NO CARD FOR A FINAL RESULT (Golf Pro SHOULD 1 on #1659, 9 Dec 2026).
 *
 * A match entered as a Final result stores the result written out: "2 UP" is sixteen halves and wins on the 17th and
 * 18th. The player's card (`MatchKeeper`) has opened blank on such a match since QS2; the organizer's desk
 * (`ScoreEntryClient`) still drew those invented holes in its hole-by-hole grid, pressed, and a secretary correcting
 * one hole saved the other seventeen as a real card. The mark then lapsed (the card had changed), and the Nassau,
 * fewest holes lost and toughest-N read holes nobody played. Now the grid is blank and says why; the result itself
 * still reads at the top ("Final"), and the first tap starts a real card from nothing (`cardToTapFrom`).
 *
 * Invented players: zz-Ann (A), zz-Bea (B).
 */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/",
  redirect: vi.fn(),
  notFound: vi.fn(),
}));
function actionModule() {
  return new Proxy(
    {},
    { get: (_t, key) => (typeof key === "string" && key !== "then" ? async () => ({ ok: true }) : undefined) },
  ) as Record<string, unknown>;
}
vi.mock("@/app/actions/tournament", actionModule);
vi.mock("@/app/actions/courses", actionModule);

import { ScoreEntryClient, type EntryMatch } from "@/components/ScoreEntryClient";
import { marginToHoles } from "@/lib/domain/match";
import { NO_NINES, RESULT_ONLY_NO_CARD, cardToTapFrom } from "@/lib/domain/result-only";

const phonedCard = marginToHoles("A", "2 UP", 18);
const match = (resultOnly: EntryMatch["resultOnly"]): EntryMatch => ({
  id: "zz-m1",
  aId: "zz-a",
  bId: "zz-b",
  aName: "zz-Ann Vale",
  bName: "zz-Bea Holt",
  aHandicap: 8,
  bHandicap: 12,
  groupName: "Flight 1",
  round: 1,
  label: "Flight 1 · Round 1",
  holes: phonedCard,
  status: "pending",
  aStrokes: new Array(18).fill(null),
  bStrokes: new Array(18).fill(null),
  resultOnly,
});
const pars = new Array(18).fill(4);
const si = Array.from({ length: 18 }, (_, i) => i + 1);
const desk = (m: EntryMatch, casual = false) =>
  renderToStaticMarkup(
    <ScoreEntryClient matches={[m]} format="Match Play" isStaff pars={pars} strokeIndex={si} scoreInput="hole-results" casual={casual} />,
  );
// A HOLE pressed: the picker names its hole ("Hole 7 halved"); the entry-mode switch is pressed too and is not a hole.
const pressed = (html: string) => (html.match(/aria-pressed="true"[^>]*aria-label="Hole [0-9]+/g) ?? []).length;

describe("the desk's hole card for a match entered as a Final result", () => {
  it("is blank, says it is a final result only, and still reads the result as final", () => {
    const html = desk(match(NO_NINES));
    expect(html).toContain(RESULT_ONLY_NO_CARD);
    expect(pressed(html), "no hole drawn as won or halved").toBe(0);
    expect(html).toContain("Final");
    expect(html).toMatch(/Holes won — [^<]* 0 · [^<]* 0/);
  });

  it("the casual one-hole card is blank too", () => {
    const html = desk(match(NO_NINES), true);
    expect(pressed(html)).toBe(0);
  });

  it("the control: the same card TAPPED (no mark) is drawn hole by hole, eighteen holes pressed", () => {
    const html = desk(match(null));
    expect(html).not.toContain(RESULT_ONLY_NO_CARD);
    expect(pressed(html)).toBe(18);
  });

  it("a tap starts from a blank card of the round's length, never from the result written out", () => {
    expect(cardToTapFrom(phonedCard, true)).toEqual(new Array(18).fill(null));
    expect(cardToTapFrom(marginToHoles("A", "2&1", 9), true)).toEqual(new Array(9).fill(null));
    expect(cardToTapFrom(phonedCard, false)).toBe(phonedCard);
  });
});
