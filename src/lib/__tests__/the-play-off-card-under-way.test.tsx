import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { buildBracket } from "@/lib/domain/bracket";
import { laterTieHold, thirdPlaceCard, thirdPlaceFrom, THIRD_PLACE_KEY } from "@/lib/domain/knockout-ties";
import type { Player } from "@/lib/domain/types";

vi.mock("@/app/actions/tournament", () => ({ recordTieResult: vi.fn(), approveBracketReport: vi.fn(), rejectBracketReport: vi.fn(), keepMyMatchResult: vi.fn(), clearMatch: vi.fn() }));
vi.mock("@/app/actions/knockout-results", () => ({ undoTieResult: vi.fn() }));

const { KnockoutTies } = await import("@/components/KnockoutTies");

/**
 * THE PLAY-OFF FOR THIRD, SIGNED OFF OR UNDER WAY (QA's missing tests 3 and 4, 20 Dec 2026).
 *
 * Signed off: a result the committee has confirmed is something on the play-off, whatever else is written there, so the two
 * semi-finals that made it are held. Under way: one player's score is in and nobody has won, so the card says that and offers
 * Change result. It does not offer the two names, because a press on one would put a result over a score already there.
 */

const EMPTY = JSON.stringify(new Array(18).fill(null));
const ONE_STROKE = JSON.stringify([4, ...new Array(17).fill(null)]);
const NAMES: Record<string, string> = { p2: "Xan Madeup", p4: "Yara Madeup" };
const nameOf = (id: string) => NAMES[id] ?? id;

/** The play-off as it is stored, with nothing on it: the two beaten semi-finalists, seeds 4 and 2. */
const playoff = (over: object = {}) => [{ id: "m", round: 0, playerAId: "p4", playerBId: "p2", holes: EMPTY, scoreStatus: "pending", ...over }];

describe("a play-off signed off, with nothing else on it", () => {
  const players: Player[] = Array.from({ length: 4 }, (_, i) => ({ id: `p${i + 1}`, name: `Invented ${i + 1}`, handicap: i, seed: i + 1 }));
  // Seed 1 beat seed 4, and seed 3 beat seed 2.
  const draws = [{ label: "", view: buildBracket("winners", players, { "winners-0-0": "p1", "winners-0-1": "p3" }) }];
  const holdOn = (key: string, row: ReturnType<typeof playoff>) => laterTieHold(draws, key, { plate: false, thirdPlace: thirdPlaceFrom(row, false, []) });

  it.each(["winners-0-0", "winners-0-1"])("holds the semi-final %s, and names the play-off", (key) => {
    expect(holdOn(key, playoff()), "CONTROL: the same play-off, not signed off, holds nothing").toBeNull();
    const held = holdOn(key, playoff({ scoreStatus: "confirmed" }));
    expect(held).toMatchObject({ heldBy: THIRD_PLACE_KEY, undoes: 1 });
    expect(held?.said).toContain("Play-off for third: Invented 4 v Invented 2");
  });
});

describe("the play-off's card on Score entry", () => {
  /** The card as Score entry draws it from what is stored. */
  const drawn = (strokes: string) => {
    const html = renderToStaticMarkup(<KnockoutTies ties={[]} waiting={0} thirdPlace={thirdPlaceCard(playoff(), nameOf, false, [{ matchId: "m", strokes }])} />);
    const card = html.slice(html.indexOf(`id="tie-${THIRD_PLACE_KEY}"`));
    return { card, buttons: [...card.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((b) => b[1]) };
  };

  it("under way, with one player's 4 on the 1st: says scores are in, and Change result is its one button", () => {
    const { card, buttons } = drawn(ONE_STROKE);
    expect(card).toContain("Yara Madeup v Xan Madeup");
    expect(card).toContain("Scores are in; not finished yet.");
    expect(card).toContain('aria-label="Change result, play-off for third"');
    expect(buttons).toEqual(["Change result"]);
    expect(card, "no box for a margin either: there is no result to enter over the score").not.toContain("<input");
  });

  it("CONTROL: a card opened and left blank is still to play, and offers the two names and no Change result", () => {
    const { card, buttons } = drawn(EMPTY);
    expect(buttons).toEqual(["Yara Madeup won", "Xan Madeup won"]);
    expect(card).not.toContain("Scores are in");
    expect(card).toContain('aria-label="Margin, Yara Madeup v Xan Madeup"');
  });
});
