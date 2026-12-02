import "server-only";
import { prisma } from "../db";
import { playedOnBy } from "./courses";
import type { EventState } from "./tournament";
import { launchDialogOf, lockFactsOf, type NextAction, type TournamentFacts, type TournamentStatus } from "../domain/tournament-status";
import { launchListsOf, type LaunchLists } from "../domain/launch-lists";
import { overallResultLabel } from "../domain/overall-result";
import { isPlayingRound } from "../stage-types";
import type { LaunchCheck } from "../domain/launch-check";
import type { TournamentSettings } from "../tournament-settings";

/** What the shell's Launch is drawn from: the machine's own action, the dialog's summary, its warnings and its three lists. */
export interface LaunchShell {
  action: NextAction;
  summary: {
    name: string;
    dates: string;
    course: string;
    overall: string;
    players: number;
    flights: number;
    rounds: number;
  };
  launchOpen: Pick<LaunchCheck, "warnings" | "stepsOpen" | "steps">;
  lists: LaunchLists;
}

/**
 * THE SHELL'S LAUNCH, built from what the layout already holds: the machine's status (`tournamentStatusFor`, cached for the
 * request), the event's state (`loadEventState`, the same one the dashboard reads) and its settings. The only query of its own is the
 * venue names, asked only when the event names no course of its own (as the dashboard asks it).
 */
export async function launchShellFor(a: {
  event: { id: string; name: string; dates: string; course: string; format: string };
  state: EventState;
  told: { facts: TournamentFacts; status: TournamentStatus };
  settings: Pick<TournamentSettings, "leaderboardVisibility">;
}): Promise<LaunchShell | null> {
  const { event, state, told, settings } = a;
  const action = told.status.nextAction;
  if (!action || action.kind !== "launch") return null;
  const venues = event.course.trim()
    ? []
    : (await prisma.course.findMany({ where: { ...playedOnBy(event.id) }, select: { name: true }, orderBy: { name: "asc" } })).map((c) => c.name);
  return {
    action,
    summary: {
      name: event.name,
      dates: event.dates,
      course: event.course || venues.join(" · "),
      overall: overallResultLabel(
        event.format,
        state.stages.filter((s) => isPlayingRound(s.type)).map((s) => s.format),
      ),
      players: state.confirmed.length,
      // The dashboard's own count: a knockout divided into flights is in the flights of its bracket.
      flights: state.brackets.draws ? state.brackets.draws.length : state.groups.length,
      rounds: state.stages.length,
    },
    launchOpen: launchDialogOf(told.status, false),
    lists: launchListsOf(launchDialogOf(told.status, false), lockFactsOf(told.facts), {
      leaderboardVisibility: settings.leaderboardVisibility,
      teeSheetPublished: told.facts.rounds.some((r) => r.teeSheetPublished),
    }),
  };
}
