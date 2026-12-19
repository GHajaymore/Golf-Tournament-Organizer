import { matchStrokesPerHole } from "@/lib/domain/team";

/** One row under a side match's holes: a player, and the shots their ball receives on each hole. */
export interface SideShotRow {
  name: string;
  perHole: number[];
  playerId?: string;
}

/**
 * WHO RECEIVES A SHOT WHERE, in a match between two sides (8 Dec 2026).
 *
 * Two shapes, because a side is two different things:
 *
 * - `own`: every partner plays their own ball (four-ball). Each ball is priced
 *   alone and every ball plays off the LOWEST of the four (Appendix C).
 * - `side`: the side plays ONE ball (foursomes, greensomes, Chapman, a
 *   scramble). The side has one playing handicap — the partners' unrounded
 *   course handicaps combined at the format's allowance and rounded once,
 *   which is `sideHandicapFromPartners` and never this file's business — and
 *   the higher SIDE receives the difference off the lower side. No partner
 *   receives a shot of their own, so every partner's row carries the side's.
 *
 * The tap card priced a foursomes side as four separate balls until this: 50%
 * of each partner alone, off the lowest single player. Off the whites a side of
 * 12 against a side of 25 named Birch, on the side that receives nothing, and
 * gave the receiving side's S.I. 10-13 to nobody
 * (`casual-round-strokes-by-hand.audit.test.ts`).
 *
 * The figures handed in are PLAYING handicaps, already whole; the dealing is
 * `matchStrokesPerHole`, the one definition the engine and the printed card use.
 */
export function sideMatchShots(
  input:
    | { ball: "own"; players: ReadonlyArray<{ playerId: string; name: string; playing: number }>; strokeIndex: number[] }
    | {
        ball: "side";
        sides: ReadonlyArray<{ playing: number; members: ReadonlyArray<{ playerId: string; name: string }> }>;
        strokeIndex: number[];
      },
): SideShotRow[] {
  const index = input.strokeIndex;
  if (input.ball === "own") {
    const low = input.players.length ? Math.min(...input.players.map((p) => p.playing)) : 0;
    return input.players.map((p) => ({ name: p.name, playerId: p.playerId, perHole: matchStrokesPerHole(p.playing, low, index) }));
  }
  const low = input.sides.length ? Math.min(...input.sides.map((s) => s.playing)) : 0;
  return input.sides.flatMap((s) => {
    const perHole = matchStrokesPerHole(s.playing, low, index);
    return s.members.map((m) => ({ name: m.name, playerId: m.playerId, perHole: [...perHole] }));
  });
}
