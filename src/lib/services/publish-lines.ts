import "server-only";
import { holesPlayed } from "../domain/handicap";
import type { Stop } from "../domain/event-next";
import { publishLineFacts, type PublishRound } from "../domain/publish-line-facts";
import { publishLines, type PublishLineFacts, type PublishLines } from "../domain/publish-lines";
import { roundOrWeekLabel, roundWordFor } from "../domain/round-label";
import { held } from "../domain/rounds-rows";
import { parseTeeSheet } from "../domain/tee-sheet";
import type { TournamentFacts, TournamentStatus } from "../domain/tournament-status";
import { individualAllowanceFor, isSinglesMatchRound, teamAllowanceSet } from "../round-allowance";
import { isPlayingRound } from "../stage-types";
import { bestBallSheetFacts } from "./round-handicap";
import { termsFor } from "./round-terms";
import type { EventState } from "./tournament";

/**
 * THE NEW PUBLISH BOX'S LINES, WORKED ON THE SERVER, ONCE (K7, H2 step 2). Asked by the layout only while the new Home is shown and
 * the box is handed to somebody (an Organizer, publishing offered, not archived), so no screen of today's reads anything more.
 *
 * Built from what the layout already holds: the event's state (`loadEventState`), the machine's facts and status
 * (`tournamentStatusFor`) and the stops (`eventNextFor`). Each round is read as Rounds & formats reads it: its terms from the one
 * reader (`termsFor`), its allowance and whether the committee set it (`individualAllowanceFor`, `teamAllowanceSet`). THE ONLY
 * READS OF ITS OWN are a Best Ball round's sides (`bestBallSheetFacts`, as that page asks them; any other round asks nothing).
 *
 * The rule (`publishLines`) and the gathering (`publishLineFacts`) are pure and are never imported by a client file: what goes to
 * the browser is their answer.
 */
export async function publishLinesFor(a: {
  eventId: string;
  state: EventState;
  told: { facts: TournamentFacts; status: TournamentStatus };
  stops: readonly Pick<Stop, "key" | "href">[];
  launch: PublishLineFacts["launch"];
}): Promise<PublishLines> {
  const { state, told } = a;
  const weekly = told.status.family === "league";
  const rounds: PublishRound[] = [];
  for (const s of state.stages) {
    const bestBall = isPlayingRound(s.type) ? await bestBallSheetFacts(a.eventId, s) : null;
    rounds.push({
      id: s.id,
      label: held(roundOrWeekLabel(state.stages, s.id, weekly) || s.type),
      type: s.type,
      format: s.format,
      holes: holesPlayed(s.holes),
      scoringBasis: s.scoringBasis,
      ...termsFor(state, s, bestBall),
      // A round of singles matches says its allowance in the terms' own sentence, whatever format it is stored on.
      allowance: isSinglesMatchRound(s) ? null : individualAllowanceFor(s),
      team: teamAllowanceSet(s),
    });
  }
  // The first round the field plays, as the box's own "draw saved first" reads it (`publishSayingsFor`): one round, one answer.
  const r1 = told.facts.rounds.find((r) => r.playing) ?? null;
  const stage = r1 ? state.stages.find((s) => s.id === r1.id) : undefined;
  return publishLines(
    publishLineFacts({
      stops: a.stops,
      confirmed: state.confirmed.length,
      rounds,
      weekly,
      unit: roundWordFor(state.stages, weekly),
      firstId: r1?.id ?? state.stages[0]?.id ?? null,
      sheet: r1 && r1.teeSheetSaved !== null ? { groups: parseTeeSheet(stage?.teeSheet ?? "")?.groups ?? [] } : null,
      teesOwed: told.facts.teesOwed ?? null,
      launch: a.launch,
    }),
  );
}
