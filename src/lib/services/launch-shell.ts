import "server-only";
import { cache } from "react";
import { prisma } from "../db";
import { screenName } from "../nav";
import { parseTeeSheet, undrawnOn } from "../domain/tee-sheet";
import { leftOffWarning, publishToPlayers } from "../domain/publish-to-players";
import { sheetFieldFor } from "./sheet-field";
import { playedOnBy } from "./courses";
import type { EventState } from "./tournament";
import { launchDialogOf, lockFactsOf, tournamentStatus, type NextAction, type TournamentFacts, type TournamentStatus } from "../domain/tournament-status";
import { launchListsOf, type LaunchLists } from "../domain/launch-lists";
import { overallResultLabel } from "../domain/overall-result";
import { isPlayingRound } from "../stage-types";
import type { LaunchCheck } from "../domain/launch-check";
import type { TournamentSettings } from "../tournament-settings";

/** What the dialog says: its warnings and its three lists. */
export interface PublishSayings {
  launchOpen: Pick<LaunchCheck, "warnings" | "stepsOpen" | "steps">;
  lists: LaunchLists;
}

/**
 * ROUND 1, WHERE THE DRAW ON THE TEE TIMES SCREEN IS PUBLISHED WITH THE PRESS: the dialog's words as they will stand once that
 * draw is saved. Null where Round 1 has no sheet question, its sheet is already out, or the tournament is.
 */
export type PublishDrawn = (PublishSayings & { stageId: string }) | null;

/** What the shell's Launch is drawn from: the machine's own action, the dialog's summary, its warnings and its three lists. */
export interface LaunchShell extends PublishSayings {
  action: NextAction;
  drawn: PublishDrawn;
  summary: {
    /** The tournament the dialog is about: the press sends it, so a stale tab publishes nothing (`adminForPress`). */
    eventId: string;
    name: string;
    dates: string;
    course: string;
    overall: string;
    players: number;
    flights: number;
    rounds: number;
  };
}

/** Entered players whom a saved sheet not yet shown gives no tee time, by round; read once a request (both mounts ask it). */
const leftOffSheets = cache(async (eventId: string): Promise<Map<string, string[]>> => {
  const out = new Map<string, string[]>();
  const stages = await prisma.stage.findMany({
    where: { eventId, teeSheetPublished: false, NOT: { teeSheet: "" } },
    select: { id: true, teeSheet: true },
  });
  for (const stage of stages) {
    const sheet = parseTeeSheet(stage.teeSheet ?? "");
    if (!sheet) continue;
    const ids = undrawnOn(sheet, [...(await sheetFieldFor(eventId, stage.id)).ids]);
    if (ids.length === 0) continue;
    const players = await prisma.player.findMany({ where: { eventId, id: { in: ids } }, select: { name: true }, orderBy: { name: "asc" } });
    out.set(stage.id, players.map((p) => p.name));
  }
  return out;
});

/**
 * WHAT THE PUBLISH DIALOG SAYS, for both its mounts (the shell's press and the dashboard's card): the machine's warnings, with
 * the entered players a sheet going out leaves with no time NAMED first; and the three lists, the second from the publish rule's
 * own lines (`publishToPlayers(...).tells`). `drawn` is the same answer asked of the facts as they will stand once the draw on
 * the Tee times screen is saved, so the words are true of what that press does.
 */
export async function publishSayingsFor(a: {
  eventId: string;
  told: { facts: TournamentFacts; status: TournamentStatus };
  settings: Pick<TournamentSettings, "leaderboardVisibility">;
}): Promise<PublishSayings & { drawn: PublishDrawn }> {
  const { facts } = a.told;
  const left = await leftOffSheets(a.eventId);
  const say = (f: TournamentFacts, status: TournamentStatus, drawnId: string | null): PublishSayings => {
    const answer = publishToPlayers({ status: f.status, launchRefusal: status.refusals.launch, rounds: f.rounds });
    const off = answer.ok
      ? leftOffWarning(
          // The draw on the screen is made from today's field, so it leaves nobody off.
          answer.publishSheets.filter((s) => s.id !== drawnId).map((s) => ({ label: s.label, names: left.get(s.id) ?? [] })),
          screenName("/foursomes"),
        )
      : null;
    const check = launchDialogOf(status, false);
    const launchOpen = off ? { ...check, warnings: [off, ...check.warnings] } : check;
    return {
      launchOpen,
      lists: launchListsOf(launchOpen, lockFactsOf(f), { leaderboardVisibility: a.settings.leaderboardVisibility, tells: answer.ok ? answer.tells : [] }),
    };
  };
  const r1 = facts.rounds.find((r) => r.playing);
  let drawn: PublishDrawn = null;
  if (r1 && r1.teeSheetSaved !== null && !r1.teeSheetPublished) {
    const after: TournamentFacts = { ...facts, rounds: facts.rounds.map((r) => (r.id === r1.id ? { ...r, teeSheetSaved: true } : r)) };
    drawn = { stageId: r1.id, ...say(after, tournamentStatus(after), r1.id) };
  }
  return { ...say(facts, a.told.status, null), drawn };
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
      eventId: event.id,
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
    ...(await publishSayingsFor({ eventId: event.id, told, settings })),
  };
}
