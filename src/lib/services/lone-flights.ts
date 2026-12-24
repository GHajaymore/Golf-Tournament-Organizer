import { isBracketMode, knockoutProgress, playersInDraw, type BracketMode } from "@/lib/domain/bracket";
import { inFlights, loneFlightIn, whoHasLeft, type LoneChoices, type LoneFlight } from "@/lib/domain/flight-of-one";
import { bracketDraws } from "@/lib/domain/my-tie";
import type { EventState } from "./tournament";

/**
 * THE FLIGHTS OF ONE IN A TOURNAMENT'S DRAW, with what the committee may do about each (ruling of 24 Dec 2026): the one answer for the
 * panel, the Bracket, the close that left her alone, the press that records her and the finish report. A plate and the only bracket
 * are never flights, and a tournament with one player in its whole draw has no flights to speak of.
 */
export function loneFlightsOf(state: EventState): Array<{ lone: LoneFlight; choices: LoneChoices }> {
  const mode: BracketMode = isBracketMode(state.event.bracketMode) ? state.event.bracketMode : "split";
  const draws = bracketDraws(state.brackets);
  if (!inFlights(mode) || draws.reduce((n, d) => n + playersInDraw(d.view), 0) < 2) return [];
  const hasLeft = whoHasLeft(draws, state.players);
  const alone = draws.flatMap((d) => loneFlightIn(d, hasLeft) ?? []);
  // The first result fixes who is in which flight, a flight of one's among them, so from then a move is no longer one of the choices.
  const fixed = knockoutProgress(...draws.map((d) => d.view)).decided > 0 || alone.some((lone) => lone.recorded);
  const choices: LoneChoices = fixed ? "record" : mode === "split" ? "one-bracket" : "move";
  return alone.map((lone) => ({ lone, choices }));
}
