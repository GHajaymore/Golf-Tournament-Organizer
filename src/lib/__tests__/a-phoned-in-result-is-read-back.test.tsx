import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MatchKeeper } from "@/components/MatchKeeper";
import type { KeptMatch } from "@/lib/services/match-card";
import { marginToHoles } from "@/lib/domain/match";
import { NO_NINES, RESULT_ONLY_NO_CARD } from "@/lib/domain/result-only";

/**
 * A PHONED-IN RESULT IS STILL READ BACK (QS2 follow-up, 8 Dec 2026).
 *
 * QS2 made the match card start BLANK for a match that came in as a Final result,
 * because its stored holes are the result written out, not golf anybody played. But
 * the line that said the match was over lived on the hole-by-hole card, and the card
 * now opens on the Final result form — so a round-code player who saved "3&2" and
 * opened the card again was shown the form with nothing to say the result had been
 * recorded. CI caught it: `e2e/round-code-certify-and-result.spec.ts` ("after a reload
 * the card does not read the result back"), on all three projects.
 *
 * A Final result is a full and proper result of the match (Rule 3.2a), so it is read
 * back in golf's words where the player lands, and it is still never drawn as holes.
 * Worked here by another route than the screen's: the margin is the one the player
 * typed, the expected words are written out by hand.
 */

const THEA = "zz-Thea Brightwater";
const WREN = "zz-Wren Calloway";

function kept(holes: KeptMatch["holes"], resultOnly: KeptMatch["resultOnly"]): KeptMatch {
  return {
    id: "zz-match",
    aId: "zz-thea",
    bId: "zz-wren",
    aName: THEA,
    bName: WREN,
    aPlayers: [THEA],
    bPlayers: [WREN],
    aTeam: "",
    bTeam: "",
    aHandicap: 0,
    bHandicap: 0,
    holes,
    resultOnly,
  };
}

const ok = async () => ({ ok: true });

/** The screen's words, tags dropped and the one entity a result carries decoded. */
function wordsOf(match: KeptMatch): string {
  const html = renderToStaticMarkup(
    <MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null} match={match} holes={18} pars={new Array(18).fill(4)} saveHoles={ok} saveResult={ok} next={<a href="/me">zz-next</a>} />,
  );
  return html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
}

describe("a match that came in as a Final result", () => {
  // Wren is side B; "Wren won, 3&2": three up with two to play, sixteen holes.
  const phoned = marginToHoles("B", "3&2", 18);

  it("opens on the result, and says the match is over in golf's words", () => {
    const words = wordsOf(kept(phoned, NO_NINES));
    expect(words, "the Final result form is not what the card opens on").toContain("Save result");
    expect(words, "a phoned-in result is not read back").toMatch(/Match over: zz-Wren 3&2\. Nothing more to enter\./);
    expect(words, "what comes next is not offered beside the result").toContain("zz-next");
  });

  it("still draws no holes for it: the hole-by-hole card is not the screen it opens on", () => {
    const words = wordsOf(kept(phoned, NO_NINES));
    expect(words, "the invented holes are counted as played").not.toMatch(/16\/18 holes/);
    expect(words).not.toContain(RESULT_ONLY_NO_CARD);
  });

  it("a halved result reads as halved", () => {
    const words = wordsOf(kept(marginToHoles("H", "", 18), NO_NINES));
    expect(words).toMatch(/Match over: Halved\. Nothing more to enter\./);
  });

  it("the control: a match not started says nothing is over, and opens on the holes", () => {
    const words = wordsOf(kept(new Array(18).fill(null), null));
    expect(words).not.toContain("Match over");
    expect(words).toContain("0/18 holes");
  });

  it("the control: the same card TAPPED, not phoned in, is read back on the hole-by-hole card as before", () => {
    const words = wordsOf(kept(phoned, null));
    expect(words).toMatch(/Match over: zz-Wren 3&2\. Nothing more to enter\./);
    expect(words).toContain("16/18 holes");
  });
});
