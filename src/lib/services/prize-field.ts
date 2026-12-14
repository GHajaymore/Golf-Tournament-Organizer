import "server-only";
import { usesStandardBoard } from "@/lib/formats";
import { flightStandings } from "@/lib/services/me";
import { holdsPosition } from "@/lib/domain/shared-position";
import { decidedBy, flightFinals, resultView, standingRows, titleMatch, type EventState } from "@/lib/services/tournament";
import { prizeAwardRefusal, prizeAwardWhenOf, type PrizeAwardWhen } from "@/lib/domain/prize-award";
import { tournamentStatusNow } from "@/lib/services/tournament-status";


/**
 * THE FIELD A PRIZE IS AWARDED FROM, in the orders the winner picker opens on (moved out of `prizes/page.tsx` in R8b so
 * that Prizes & side games and Winners & money read ONE answer, never two). The winner picker is drawn on one of them
 * at a time (`moneyPartOf`), and both must offer the same people in the same order.
 *
 * You award a prize by result, so the winner belongs at the top of the list, not wherever the alphabet puts them. This
 * reuses the board's OWN ranking (`standingRows`), so the order agrees with the leaderboard the club is looking at.
 * Everyone unranked, a card that stopped short or nobody in a manual round (where `standingRows` returns `[]`), falls to
 * the bottom in name order, so the picker still lists the whole field and never loses a name.
 *
 * ONLY ON THE ORDINARY BOARD: `standingRows` reads the INDIVIDUAL stroke standing, which is the wrong order for a team,
 * match, skins or Nassau round, so `usesStandardBoard` gates it. Off the standard board the whole field falls back to
 * name order, the right neutral for a prize a side wins.
 */
export interface PrizeFieldEntry {
  id: string;
  name: string;
  place: number | null;
}

export interface PrizeField {
  /** The whole confirmed field, finishing order first. */
  players: PrizeFieldEntry[];
  /** Each flight's own finishing order, only with two or more flights (one flight's order IS the overall order). */
  flights: Array<{ label: string; players: PrizeFieldEntry[] }>;
  /** The field by gross and by net for prizes named for one (2026-10-08); null where the board has no strokes. */
  byScore: { gross: PrizeFieldEntry[] | null; net: PrizeFieldEntry[] | null };
  /**
   * Why no prize can be awarded yet, in words (`prizeAwardRefusal`), or null once play is over. While it is set nobody holds a
   * place in any of the orders above (the live board would label the current leader "1." and invite the award), and the
   * winner picker is drawn disabled with this beside it.
   */
  awardRefusal: string | null;
}

export function prizeFieldFor(state: EventState, when: PrizeAwardWhen): PrizeField {
  const awardRefusal = prizeAwardRefusal(when);
  const field = fieldFor(state);
  // Nobody has a place in the event while no round of its total has a card (`overallRounds`' `soFar`), or where its rounds make
  // no total (`decidedBy`).
  const noPlaces = awardRefusal !== null || resultView(state).tableIs === "so-far";
  const nobody = decidedBy(state) === "nothing";
  if (!noPlaces && !nobody) return { ...field, awardRefusal };
  // Nobody is first where the final named nobody. A flight's prize is still the rounds' or its own final's, and the prizes for
  // the best gross and net are the rounds': no final was played for them.
  const flightsStand = !noPlaces && (titleMatch(state) !== null || flightFinals(state).size > 0);
  return { ...unplaced(field), ...(flightsStand ? { flights: field.flights, byScore: field.byScore } : {}), awardRefusal };
}

/** The same field with nobody placed, in name order: no result is final to order by. */
function unplaced(f: Omit<PrizeField, "awardRefusal">): Omit<PrizeField, "awardRefusal"> {
  const bare = (list: PrizeFieldEntry[]) =>
    list.map((p) => ({ ...p, place: null })).sort((a, b) => a.name.localeCompare(b.name));
  return {
    players: bare(f.players),
    flights: f.flights.map((fl) => ({ label: fl.label, players: bare(fl.players) })),
    byScore: { gross: f.byScore.gross && bare(f.byScore.gross), net: f.byScore.net && bare(f.byScore.net) },
  };
}

function fieldFor(board: EventState): Omit<PrizeField, "awardRefusal"> {
  // The places are the EVENT's, whatever round the board is on (`resultView`): a skins night or a medal that stands alone gives
  // nobody a place in the event, and where matches decide one that ends on a scramble they are the match table's. A player with
  // no result in that table has no place in it (`holdsPosition`, as the board says).
  const state = resultView(board);
  const prizeRank = usesStandardBoard(state.activeStage?.format)
    ? new Map(standingRows(state).filter(holdsPosition).map((r) => [r.id, r.rank]))
    : new Map<string, number>();
  const nameById = new Map(state.confirmed.map((p) => [p.id, p.name]));
  const flights =
    state.groups.length > 1
      ? flightStandings(state).map((f) => ({
          label: f.label,
          players: [...f.rows]
            .sort((a, b) => (a.rank > 0 && b.rank > 0 ? a.rank - b.rank : a.rank > 0 ? -1 : b.rank > 0 ? 1 : 0))
            .map((r) => ({ id: r.id, name: nameById.get(r.id) ?? "—", place: r.rank > 0 ? r.rank : null })),
        }))
      : [];
  // Placed as the board places, by the board's own sort and countback on that basis (`strokeStandingsOn`): a tie for Best
  // gross in a net medal is broken on the gross cards' last nine, six, three and one, as a committee breaks it.
  const standings = usesStandardBoard(state.activeStage?.format) && state.boardIsStroke ? state.strokeStandings : [];
  const scoreOrder = (basis: "gross" | "net"): PrizeFieldEntry[] | null => {
    if (standings.length === 0) return null;
    return state.strokeStandingsOn(basis).map((s) => ({ id: s.player.id, name: s.player.name, place: s.ranked ? s.rank : null }));
  };
  const players = [...state.confirmed]
    .map((p) => ({ id: p.id, name: p.name, place: prizeRank.get(p.id) ?? null }))
    .sort((a, b) => {
      if (a.place !== null && b.place !== null) return a.place - b.place;
      if (a.place !== null) return -1;
      if (b.place !== null) return 1;
      return a.name.localeCompare(b.name);
    });
  return { players, flights, byScore: { gross: scoreOrder("gross"), net: scoreOrder("net") } };
}

/**
 * WHERE THE TOURNAMENT IS, as `prizeFieldFor` asks it (the step and family the machine reports on the club's own day), so
 * that Prizes & side games and Winners & money draw the same answer the `setPrizeWinner` sink gives. Unreadable is "setting
 * up", which refuses: an award is never made on a tournament nobody can read.
 */
export async function prizeAwardWhenNow(eventId: string): Promise<PrizeAwardWhen> {
  const told = await tournamentStatusNow(eventId);
  return told ? prizeAwardWhenOf(told) : { step: "setting-up" };
}
