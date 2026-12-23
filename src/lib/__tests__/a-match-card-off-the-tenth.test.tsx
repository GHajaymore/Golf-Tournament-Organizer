import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MatchKeeper } from "@/components/MatchKeeper";
import { MatchFollow } from "@/components/PlayGroupKeeping";
import type { KeptMatch } from "@/lib/services/match-card";
import type { HoleResult } from "@/lib/domain/types";

/**
 * THE CARD OF A MATCH SENT OFF THE 10TH (12 Dec 2026), as the phone keeping it and the phone following it draw it.
 *
 * By hand, Rule 3.2a(3). Thea wins 10 to 14 and the rest to the 5th are halved: fourteen holes played, five up, four to
 * play, 5&4 on the 5th green. After the 18th only: nine played, five up, nine to play, and the 1st comes next. It is not
 * a hole anybody skipped.
 */
const THEA = "zz-Thea Brightwater";
const WREN = "zz-Wren Calloway";
const card = (s: string): HoleResult[] => [...s].map((c) => (c === "." ? null : (c as HoleResult)));
const AT_THE_TURN = card("........." + "AAAAA" + "HHHH");
const WON = card("HHHHH...." + "AAAAA" + "HHHH");

const kept = (holes: HoleResult[], startHole?: number): KeptMatch => ({
  id: "zz-match", aId: "zz-thea", bId: "zz-wren", aName: THEA, bName: WREN, aPlayers: [THEA], bPlayers: [WREN],
  aTeam: "", bTeam: "", aHandicap: 0, bHandicap: 0, holes, resultOnly: null, startHole,
});
const ok = async () => ({ ok: true });
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const keeper = (m: KeptMatch) =>
  words(renderToStaticMarkup(<MatchKeeper sides={{ ids: ["", ""], names: ["", ""] }} drawnAgain={false} kept={null} match={m} holes={18} pars={new Array(18).fill(4)} saveHoles={ok} saveResult={ok} next={<a href="/me">zz-next</a>} />));
const follow = (m: KeptMatch) => words(renderToStaticMarkup(<MatchFollow match={m} holes={18} />));

describe("a match card off the 10th", () => {
  it("opens on the 10th with nothing on it, and on the 1st at the turn", () => {
    const on = (m: KeptMatch) => keeper(m).match(/Hole (\d+)/)?.[1];
    expect(on(kept(card(".".repeat(18)), 10))).toBe("10");
    expect(on(kept(AT_THE_TURN, 10))).toBe("1");
    expect(on(kept(card(".".repeat(18))))).toBe("1");
  });

  it("at the turn names no hole as left out, and says how it stands", () => {
    expect(keeper(kept(AT_THE_TURN, 10))).not.toContain("No result yet");
    // CONTROL: told nothing of the start, it asks for nine holes nobody has reached.
    expect(keeper(kept(AT_THE_TURN))).toContain("No result yet on holes 1, 2, 3, 4, 5, 6, 7, 8, 9.");
  });

  it("is over on the 5th green, for the phone keeping it and the phone following it", () => {
    expect(keeper(kept(WON, 10))).toMatch(/Match over: zz-Thea 5&4\. Nothing more to enter\./);
    expect(keeper(kept(WON, 10))).toContain("zz-next");
    expect(follow(kept(WON, 10))).toContain("5&4");
    // CONTROL
    expect(keeper(kept(WON))).not.toContain("Match over");
    expect(follow(kept(WON))).not.toContain("5&4");
  });
});
