import "server-only";
import { usesStandardBoard } from "@/lib/formats";
import { flightStandings } from "@/lib/services/me";
import { holdsPosition } from "@/lib/domain/shared-position";
import { decidedBy, flightFinals, notWorkedOutIn, resultView, standingRows, titleMatch, waitingRound, type EventState } from "@/lib/services/tournament";
import { nobodyPlacedWords } from "@/lib/domain/board-without-an-index";
import type { PrizeWaits } from "@/lib/domain/prize-line";
import { prizeAwardRefusal, prizeAwardWhenOf, type PrizeAwardWhen } from "@/lib/domain/prize-award";
import { tournamentStatusNow } from "@/lib/services/tournament-status";
import { finishingPositions, flightDrawPlaces } from "@/lib/services/finish-order";
import { hasKnockoutStage, isPlayingRound } from "@/lib/stage-types";
import { ranksPlayersAlone } from "@/lib/domain/overall-rounds";
import { roundOrWeekLabel } from "@/lib/domain/round-label";
import { leagueOf } from "@/lib/domain/league-of";
import type { PrizeNames } from "@/lib/domain/prize-line";
import { prizeNamesOf } from "@/lib/domain/prize-names";
import { nameKey } from "@/lib/domain/tournament-name";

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
 * A KNOCKOUT'S PLACES ARE ITS DRAW'S (H12-1, 18 Dec 2026): the list read the round BEFORE the knockout, so "Winner" opened on the
 * medal's leader who had lost in the semi-final, and on "T1, tied" for the whole field of a straight knockout. They are
 * `finishingPositions`, the one answer the honours board and the season read. In a knockout played in flights each flight is a
 * draw of its own, so its places are that draw's (`flightDrawPlaces`) and its "Winner" line opens on its own champion.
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
  /**
   * Each flight's own finishing order, only with two or more flights (one flight's order IS the overall order). A knockout's
   * flights come first, then the field's own; where the two go by one name it is the knockout's, which is the one that was won.
   */
  flights: Array<{ label: string; players: PrizeFieldEntry[] }>;
  /** The field by gross and by net for prizes named for one (2026-10-08); null where the board has no strokes. */
  byScore: { gross: PrizeFieldEntry[] | null; net: PrizeFieldEntry[] | null };
  /**
   * Each round's own result, for a prize named for a round ("Round 1 — Best gross"); empty for an event of one round. Only the
   * rounds each player is ranked alone in (`ranksPlayersAlone`). Which of these lists a line opens on is `prizeOrder`'s.
   */
  rounds: Array<{ label: string; players: PrizeFieldEntry[]; byScore: { gross: PrizeFieldEntry[] | null; net: PrizeFieldEntry[] | null }; waits: PrizeWaits }>;
  /**
   * Why a list above gives nobody a place although play is over: the course has no stroke index on its card. Staff may still name the
   * winner they worked out by hand, so the picker stays open. Nothing in it while `awardRefusal` is set.
   */
  waits: PrizeWaits;
  /**
   * Why no prize can be awarded yet, in words (`prizeAwardRefusal`), or null once play is over. While it is set nobody holds a
   * place in any of the orders above (the live board would label the current leader "1." and invite the award), and the
   * winner picker is drawn disabled with this beside it.
   */
  awardRefusal: string | null;
  /** Every name the event has, so that a line named for anything else, a flight there is not or a sponsor, is told apart (`nameNotHere`). */
  names: PrizeNames;
}

const NO_WAIT: PrizeWaits = { nobody: null, net: null };

export function prizeFieldFor(state: EventState, when: PrizeAwardWhen): PrizeField {
  const awardRefusal = prizeAwardRefusal(when);
  const drawn = flightDrawPlaces(state);
  const field = fieldFor(state, drawn);
  const rounds = roundsOf(state, awardRefusal === null);
  const waits = awardRefusal === null ? eventWaits(state) : NO_WAIT;
  const names = prizeNamesOf({ event: state.event, groups: state.groups, stages: state.stages, sides: state.sideNames ?? [] });
  // Nobody has a place in the event while no round of its total has a card (`overallRounds`' `soFar`), or where its rounds make
  // no total (`decidedBy`).
  const noPlaces = awardRefusal !== null || resultView(state).tableIs === "so-far";
  const nobody = decidedBy(state) === "nothing";
  if (!noPlaces && !nobody) return { ...field, rounds, waits, awardRefusal, names };
  // Nobody is first where the final named nobody. A flight's prize is still the rounds' or its own final's, and the prizes for
  // the best gross and net are the rounds': no final was played for them.
  const flightsStand = !noPlaces && (titleMatch(state) !== null || flightFinals(state).size > 0);
  // A knockout's places are its draw's, which no table of the rounds before it can take away.
  const drawStands = awardRefusal === null && hasKnockoutStage(state.stages);
  const base = unplaced(field);
  return {
    players: drawStands ? field.players : base.players,
    // The knockout's own flights are the first of them (`fieldFor`).
    flights: field.flights.map((f, i) => (flightsStand || (drawStands && i < drawn.length) ? f : base.flights[i])),
    byScore: flightsStand ? field.byScore : base.byScore,
    rounds,
    waits,
    awardRefusal,
    names,
  };
}

/** Why nobody has a place in the event, or in its order by net, where that is a card with no stroke index. */
function eventWaits(state: EventState): PrizeWaits {
  const { rounds, nobodyIsPlaced } = notWorkedOutIn(state);
  return { nobody: nobodyIsPlaced && rounds[0] ? nobodyPlacedWords(rounds[0].course) : null, net: resultView(state).netWaits ?? null };
}

/** Everything but the rounds' own lists, the refusal, what waits and the names: what the EVENT's result orders. */
type EventOrders = Omit<PrizeField, "awardRefusal" | "rounds" | "waits" | "names">;

/** A table's rows as the picker lists them: a row the table gives no place holds none here. */
const asEntries = (rows: EventState["strokeStandings"]): PrizeFieldEntry[] =>
  rows.map((s) => ({ id: s.player.id, name: s.player.name, place: s.ranked ? s.rank : null }));

const bare = (list: PrizeFieldEntry[]): PrizeFieldEntry[] =>
  list.map((p) => ({ ...p, place: null })).sort((a, b) => a.name.localeCompare(b.name));

/** Each round's own table (`tableOfRound`), named as the event names its rounds. Nobody is placed while prizes wait. */
function roundsOf(state: EventState, placed: boolean): PrizeField["rounds"] {
  const playing = state.stages.filter((s) => isPlayingRound(s.type));
  if (playing.length < 2) return [];
  const listed = (rows: EventState["strokeStandings"]) => (placed ? asEntries(rows) : bare(asEntries(rows)));
  return playing.filter(ranksPlayersAlone).flatMap((stage) => {
    const table = state.tableOfRound(stage.id);
    if (!table) return [];
    const onScore = (basis: "gross" | "net") => (usesStandardBoard(stage.format) ? listed(table.strokeStandingsOn(basis)) : null);
    const waiting = placed ? waitingRound(state, stage) : null;
    return [{
      waits: { nobody: waiting && nobodyPlacedWords(waiting.course), net: placed ? (table.netWaits ?? null) : null },
      label: roundOrWeekLabel(state.stages, stage.id, leagueOf(state.event)),
      players: listed(table.strokeStandings),
      byScore: { gross: onScore("gross"), net: onScore("net") },
    }];
  });
}

/** The same field with nobody placed, in name order: no result is final to order by. */
function unplaced(f: EventOrders): EventOrders {
  return {
    players: bare(f.players),
    flights: f.flights.map((fl) => ({ label: fl.label, players: bare(fl.players) })),
    byScore: { gross: f.byScore.gross && bare(f.byScore.gross), net: f.byScore.net && bare(f.byScore.net) },
  };
}

function fieldFor(board: EventState, drawn: ReturnType<typeof flightDrawPlaces>): EventOrders {
  // The places are the EVENT's, whatever round the board is on (`resultView`): a skins night or a medal that stands alone gives
  // nobody a place in the event, and where matches decide one that ends on a scramble they are the match table's. A player with
  // no result in that table has no place in it (`holdsPosition`, as the board says).
  const state = resultView(board);
  const prizeRank = hasKnockoutStage(board.stages)
    ? new Map(finishingPositions(board).map((p) => [p.playerId, p.rank]))
    : usesStandardBoard(state.activeStage?.format)
      ? new Map(standingRows(state).filter(holdsPosition).map((r) => [r.id, r.rank]))
      : new Map<string, number>();
  const nameById = new Map(state.confirmed.map((p) => [p.id, p.name]));
  const drawnLabels = new Set(drawn.map((d) => nameKey(d.label)));
  const ofTheField =
    state.groups.length > 1
      ? flightStandings(state).map((f) => ({
          label: f.label,
          players: [...f.rows]
            .sort((a, b) => (a.rank > 0 && b.rank > 0 ? a.rank - b.rank : a.rank > 0 ? -1 : b.rank > 0 ? 1 : 0))
            .map((r) => ({ id: r.id, name: nameById.get(r.id) ?? "—", place: r.rank > 0 ? r.rank : null })),
        }))
      : [];
  const flights = [
    ...drawn.map((d) => ({ label: d.label, players: d.players.filter((p) => nameById.has(p.id)) })),
    ...ofTheField.filter((f) => !drawnLabels.has(nameKey(f.label))),
  ];
  // Placed as the board places, by the board's own sort and countback on that basis (`strokeStandingsOn`): a tie for Best
  // gross in a net medal is broken on the gross cards' last nine, six, three and one, as a committee breaks it.
  const standings = usesStandardBoard(state.activeStage?.format) && state.boardIsStroke ? state.strokeStandings : [];
  const scoreOrder = (basis: "gross" | "net"): PrizeFieldEntry[] | null => {
    if (standings.length === 0) return null;
    return asEntries(state.strokeStandingsOn(basis));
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
