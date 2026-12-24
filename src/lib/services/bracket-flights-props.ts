import { flightKind } from "@/lib/domain/bracket";
import { dividedAgainAs, FLIGHT_CRITERIA, FLIGHTS_SEEDED_BY_QUALIFYING, proposeShapes, type FlightEntrant } from "@/lib/domain/bracket-flights";
import { qualifyingPlayed } from "@/lib/domain/draw-seeding";
import { flightLabel } from "@/lib/domain/flight-label";
import { indexLabel } from "@/lib/domain/handicap-label";
import { isFinished } from "@/lib/domain/lifecycle-state";
import { entryIndex } from "@/lib/domain/lower-index";
import { isStraightKnockout } from "@/lib/stage-types";
import type { ScopeLock } from "@/lib/domain/tournament-status";
import { loneFlightsOf } from "./lone-flights";
import type { EventState } from "./tournament";

/**
 * The field as the dividing rules see it: who, their handicap if they have one, and the flight they are already in. One reader for
 * the press that divides, for what the panel offers and for the close that names the press, so the three cannot differ.
 */
export function flightEntrants(state: EventState): FlightEntrant[] {
  const flightNames = new Map(state.groups.map((g, i) => [g.id, flightLabel(g.name, i)]));
  const rows = new Map(state.players.map((p) => [p.id, p]));
  // A draw fed by a qualifying round is already in qualifying order; a straight knockout has no such order.
  const qualified = !isStraightKnockout(state.stages);
  return state.qualifiers.map((q, i) => {
    const row = rows.get(q.id);
    return {
      id: q.id,
      name: q.name,
      handicapIndex: row ? entryIndex(row) : null,
      flight: row?.groupId ? (flightNames.get(row.groupId) ?? null) : null,
      qualifyingRank: qualified ? i + 1 : null,
    };
  });
}

/**
 * WHAT THE FLIGHTS PANEL OF A KNOCKOUT IS HANDED (R9c): ONE reader, so the Bracket page and Tee times & draw cannot offer
 * different criteria, say different reasons or show a different division. `BracketFlights` draws it and sends the
 * organizer's choice back; every figure here is the server's.
 *
 * Which criteria this tournament can use is decided here, where the field is known, and each one that cannot be used says
 * why in the place it would be chosen: "by qualifying score" with no qualifying round, "by your flights" with none made or
 * with somebody in none.
 */
export function bracketFlightsPropsOf(state: EventState, who: { isAdmin: boolean; /** An assistant records results, and so a flight of one's winner; left out, only an organizer does. */ isStaff?: boolean; drawLock: ScopeLock | null }) {
  const straight = isStraightKnockout(state.stages);
  const playerRow = new Map(state.players.map((p) => [p.id, p]));
  const flightless = state.qualifiers.filter((q) => !playerRow.get(q.id)?.groupId).length;
  // A qualifying round has placed the field, and not one scored by hand (which gives handicap order): G3's words.
  const seededByTheMedal = !straight && qualifyingPlayed(state.stages, state.roundsWithResults) && !state.scoredByHand?.decides;
  const criteria = FLIGHT_CRITERIA.map((c) => ({
    ...c,
    blurb: c.key === "flights" && seededByTheMedal ? FLIGHTS_SEEDED_BY_QUALIFYING : c.blurb,
    unavailable:
      c.key === "qualifying" && straight
        ? "This knockout has no qualifying round before it."
        : c.key === "flights" && state.groups.length === 0
          ? "This tournament has no flights yet. Make them on the Flights screen first."
          : c.key === "flights" && flightless > 0
            ? `${flightless} of the field ${flightless === 1 ? "is" : "are"} in no flight yet.`
            : "",
  }));
  // A flight of one, by the tie she stands in (24 Dec 2026). A flight that has gone keeps its place in this list, and is not drawn.
  const alone = new Map(loneFlightsOf(state).map((f) => [f.lone.key, f]));
  const flights = state.flights
    ? state.flights.plan.brackets.map((b, i) => {
        const only = alone.get(`${flightKind(i)}-0-0`);
        return {
          name: b.name,
          size: b.size,
          byes: b.byes,
          rounds: b.rounds,
          players: (only ? [only.lone.playerId] : b.playerIds).map((id) => {
            const row = playerRow.get(id);
            return { id, name: row?.name ?? "A player who has left", index: row ? indexLabel(row) : "" };
          }),
          // Its note and its press, for the flights the server would record a winner of and for no other.
          ...(only ? { key: only.lone.key, recorded: only.lone.recorded, left: only.lone.left, choices: only.choices } : {}),
        };
      })
    : null;
  // She had no opponent to go through, so she is told of in her own flight's words and never among these.
  const aloneIds = new Set([...alone.values()].map((f) => f.lone.playerId));
  return {
    fieldSize: state.qualifiers.length,
    criteria,
    shapes: proposeShapes(state.qualifiers.length),
    criterion: state.flights?.plan.criterion ?? null,
    // How the flights are made again after a cut made again (F2): the press the panel offers, and the one its words name.
    again: state.flights ? dividedAgainAs(state.flights.plan, flightEntrants(state)) : null,
    flights,
    unplaced: (state.flights?.unplaced ?? []).map((p) => ({ id: p.id, name: p.name })),
    // After a cut, somebody in no flight made it as it now stands: the cut was made again since the field was divided (G4).
    madeTheCut: !!state.cutMadeBeforeTheKnockout,
    // Who that cut, made again, took out of a flight, and whether the players have already seen the draw (G4).
    cutOut: (state.flights?.cutOut ?? []).map((f) => ({ flight: f.flight, names: f.ids.map((id) => state.players.find((p) => p.id === id)?.name ?? "A player") })),
    published: !!state.flights?.published,
    departed: (state.flights?.departedIds ?? []).filter((id) => !aloneIds.has(id)).map((id) => state.players.find((p) => p.id === id)?.name ?? "A player"),
    lockBy: who.drawLock?.by === "results" || who.drawLock?.by === "completed" ? who.drawLock.by : null,
    readOnly: !who.isAdmin,
    staff: who.isStaff ?? who.isAdmin,
    finished: isFinished(state.event.status),
  };
}
