import { FORMAT_NAMES } from "@/lib/formats";
import { hasKnockoutStage, isPlayingRound } from "@/lib/stage-types";
import { roundLabels } from "./bracket";
import { parseFlightPlan } from "./bracket-flights";
import { isCupSession } from "./cup-lineup";
import { flightLabel } from "./flight-label";
import { leagueOf } from "./league-of";
import type { PrizeNames } from "./prize-line";
import { roundOrWeekLabel, type NumberedStage } from "./round-label";
import { nameKey } from "./tournament-name";

/**
 * EVERY NAME A TOURNAMENT HAS, for a prize line to be read against (QA ruling, 20 Dec 2026).
 *
 * `prize-line.ts` reads the line; this says what there is to find in it. One answer, built from the stored rows, so the prize
 * pages (`prizeFieldFor`) and the presses that award a prize (`prizeNamesNow`) cannot differ on whose prize a line is.
 *
 * Apart from `prize-line.ts` because it needs the catalogue of formats, which the browser never loads for a prize list.
 */
export interface PrizeNameRows {
  event: { name: string; playKind: string; leaguePoints: string; attendanceMode: string; bracketMode: string; bracketDraw: string };
  /** The field's own flights, in their places. */
  groups: ReadonlyArray<{ name: string }>;
  stages: ReadonlyArray<NumberedStage & { description?: string | null }>;
  /** The names of the sides of its rounds. */
  sides: readonly string[];
}

/**
 * THE WHOLE FIELD BY ANOTHER WORD (Q13 to Q16): the field, how it is entered, and what is played. A prize named for one opens on
 * the finishing order, as it always did. Skins, a Nassau and a round scored by hand are left out, for no finishing order decides
 * them. Alone or two together ("Team Stableford", "Pairs Better Ball"); a flight really called by one is the flight, asked first.
 */
const THE_FIELD = ["Overall", "Field", "Whole field", "Tournament", "Event", "Competition", "Club", "Club Championship", "Cup", "League", "Season"];
const HOW_ENTERED = ["Team", "Teams", "Individual", "Individuals", "Singles", "Doubles", "Pair", "Pairs", "Side", "Sides"];
/** Words to recognise in what somebody typed, whatever its capitals. Never shown, so in no club's own spelling. */
const ALSO_PLAYED = ["chapman", "pinehurst", "fourball", "better ball", "greensome", "medal"];
const NO_ORDER_DECIDES = ["Skins", "Nassau", "Other (scored by hand)"];
export const WHOLE_FIELD_WORDS: readonly string[] = [...THE_FIELD, ...HOW_ENTERED, ...FORMAT_NAMES.filter((f) => !NO_ORDER_DECIDES.includes(f)), ...ALSO_PLAYED];

/** What a knockout calls its rounds, a big draw's and one with a preliminary round, and one tie of either. */
const KNOCKOUT_ROUNDS: readonly string[] = [...new Set([...roundLabels(128, 128), ...roundLabels(8, 5), "Semi-final", "Quarter-final"])];
/** A knockout with a plate has two draws, which are not flights. */
const PLATE_DRAWS = ["Main draw", "Main", "Plate", "Consolation"];

export function prizeNamesOf({ event, groups, stages, sides }: PrizeNameRows): PrizeNames {
  const ofTheField = groups.map((g, i) => flightLabel(g.name, i));
  const knockout = hasKnockoutStage(stages);
  const halves = knockout && event.bracketMode === "split" && groups.length < 2 ? ["Flight A", "Flight B"] : [];
  const plan = event.bracketMode === "flights" ? parseFlightPlan(event.bracketDraw) : null;
  const ofTheDraw = plan?.brackets.map((b) => b.name) ?? halves;
  const playing = stages.filter((s) => isPlayingRound(s.type));
  return {
    // A name the field and the draw share is listed once, as the draw's.
    flights: [...ofTheDraw, ...ofTheField.filter((l) => !ofTheDraw.some((d) => nameKey(d) === nameKey(l)))],
    rounds: [...playing.map((s) => roundOrWeekLabel(stages, s.id, leagueOf(event))), ...(knockout ? KNOCKOUT_ROUNDS : [])],
    others: [...sides, ...playing.map((s) => s.description ?? ""), ...(knockout && event.bracketMode === "plate" ? PLATE_DRAWS : [])].filter((n) => n.trim() !== ""),
    whole: WHOLE_FIELD_WORDS,
    tournament: event.name ?? "",
    isCup: stages.some(isCupSession),
  };
}
