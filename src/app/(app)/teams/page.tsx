import { screenMetadata } from "@/lib/screen-metadata";
import { requireScreen } from "@/lib/page-helpers";
import { ScopeLockBanner } from "@/components/ScopeLockBanner";
import { NeedsStrokesNote } from "@/components/NeedsStrokesNote";
import { needsStrokesNoteFor } from "@/lib/services/committee-figure";
import { bestBallSheetFacts } from "@/lib/services/round-handicap";
import { bestBallAllowanceSaid } from "@/lib/round-allowance";
import { roundSplitShares } from "@/lib/round-allowance-words";
import { sideReworkLinesFor } from "@/lib/services/side-rework-lines";
import { screenName } from "@/lib/nav";
import { LeagueSection } from "@/components/LeagueSection";
import { isLeaguePointsSystem } from "@/lib/domain/league-meeting";
import { isCupSession } from "@/lib/domain/cup-lineup";
import { roundLabelWith } from "@/lib/domain/round-label";
import { prisma } from "@/lib/db";
import { TeamsClient } from "@/components/TeamsClient";
import { teamsForStage, unassignedPlayers, teamProblems, effectiveAllowance, effectiveCountBest, recommendedAllowance } from "@/lib/services/teams";
import { TEAM_FORMAT_NAMES, findFormat, sideSizeRange } from "@/lib/formats";
import { holesPlayed } from "@/lib/domain/handicap";
import { generatesPairings } from "@/lib/stage-types";
import { SetupFlowFooter } from "@/components/SetupFlowRail";
import { setupRailFor, scopeLockFor, completionLockFor, tournamentStatusNow } from "@/lib/services/tournament-status";
import { screensShownFor, keepingPreview } from "@/lib/services/screens-shown";
import { drawControlsOf, matchGeneratorPlace, leagueDrawPlace } from "@/lib/domain/draw-sections";
import { playersRoomFor } from "@/lib/services/players-room";
import { PLAYER_TABS, cupTeamsHome, playerTabHref } from "@/lib/domain/players-tabs";
import { PlayersTabs } from "@/components/players/PlayersTabs";
import { CupTeamsTab } from "@/components/players/CupTeamsTab";
import Link from "@/components/RoomLink";

/**
 * Drawing sides for the team formats.
 *
 * Scoped to a round rather than the tournament, because a round is what has a
 * format — a multi-day member-guest can play four-ball on Saturday and
 * foursomes on Sunday off the same pairings, and a society can redraw weekly.
 */
export const metadata = screenMetadata("/teams");

export default async function TeamsPage({
  searchParams,
}: {
  searchParams: Promise<{ round?: string; tab?: string }>;
}) {
  const session = await requireScreen("teams");
  const params = await searchParams;
  const room = await playersRoomFor(session);

  // THE CUP TEAMS TAB (R6): while Players is shown and the tournament has a cup, `?tab=cup` is where the cup's two
  // teams are made and filled (`cupTeamsHome`); the cup page stops drawing them by the same answer.
  if (room && params.tab === "cup" && room.tabs.some((t) => t.key === "cup") && cupTeamsHome(room !== null) === "players") {
    const cupFlow = await setupRailFor(session.eventId);
    const flightsTab = PLAYER_TABS.find((t) => t.key === "flights")!;
    return (
      <>
        <PlayersTabs tabs={room.tabs} active="cup" search={room.search} />
        <p className="kicker">Players</p>
        <h1 className="page-title">Cup teams</h1>
        <CupTeamsTab eventId={session.eventId} isAdmin={session.viewRole === "admin"} flightsHref={playerTabHref(flightsTab, room.search)} />
        <SetupFlowFooter flow={cupFlow} href="/teams" />
      </>
    );
  }

  const stages = await prisma.stage.findMany({
    where: { eventId: session.eventId },
    orderBy: { position: "asc" },
    select: { id: true, position: true, type: true, format: true, description: true, handicapAllowance: true, allowanceWeights: true, countBest: true, holes: true, cutEnabled: true },
  });

  const teamStages = stages.filter((s) => TEAM_FORMAT_NAMES.includes(s.format));
  const active = teamStages.find((s) => s.id === params.round) ?? teamStages[0] ?? null;

  if (!active) {
    return (
      <>
        {room && <PlayersTabs tabs={room.tabs} active="teams" search={room.search} />}
        <p className="kicker">Set up</p>
        <h1 className="page-title">Teams &amp; pairs</h1>
        <div className="card elev-sm" style={{ marginTop: 16 }}>
          <span className="card-title" style={{ fontSize: 15 }}>No team rounds yet</span>
          <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
            Sides are drawn per round, so this fills in once a round is set to a team format —
            four-ball, best ball, foursomes, a scramble or a shamble. Set one on{" "}
            <Link href="/stages">{screenName("/stages")}</Link>.
          </p>
        </div>
      </>
    );
  }

  // The round's sides as drawn, off the round's tees: no one match is priced here.
  const teams = await teamsForStage(session.eventId, active.id, active.format, active.handicapAllowance, holesPlayed(active.holes), active.allowanceWeights, null);
  const leagueEvent = await prisma.event.findUnique({ where: { id: session.eventId }, select: { leaguePoints: true } });
  const matchCount = await prisma.match.count({ where: { eventId: session.eventId, stageId: active.id } });
  const unassigned = await unassignedPlayers(session.eventId, teams);
  const format = findFormat(active.format);
  const range = sideSizeRange(active.format);
  // A setup step in a team event (2026-09-26) — so it carries the same rail and
  // "next" footer as every other step, rather than being the one screen in the
  // guide that does not say where it sits.
  const flow = await setupRailFor(session.eventId);
  // The machine's lock on the sides (PR 5a) — the one every action here asks
  // (`refuseIfLocked(…, "sides", …)`), from the same request-cached facts as the
  // rail, so the banner and the refusal are one answer.
  //
  // A LEAGUE'S WHOLE PAGE IS UNDER ONE LOCK, READ COMPLETION-ONLY (B115b): its sides have one door, the League section
  // (nominate, withdraw, settings, the play-off decision, the draw), and those are open all season and refused only once
  // the tournament is completed. So the banner, the side cards and the League section take the one value, and a live
  // league shows no "is live" banner over controls that work. Every other tournament keeps the blanket lock.
  const isLeague = isLeaguePointsSystem(leagueEvent?.leaguePoints);
  // The League section's controls (settings, nominate, withdraw, the play-off decision, the draw) are completion-only even
  // before a league is switched on, because `setLeagueSettings` is what switches it on.
  const completedLock = await completionLockFor(session.eventId, "sides");
  const sidesLock = isLeague ? completedLock : await scopeLockFor(session.eventId, "sides");
  const locked = sidesLock !== null;
  // WHERE "GENERATE MATCHES" IS DRAWN (R9b): on Tee times & draw while that screen is shown and builds this round.
  const told = await tournamentStatusNow(session.eventId);
  const teeTimesShown = (await screensShownFor(session)).has("teeTimes");
  const roundForPlace = { type: active.type, format: active.format, hasSavedSheet: false };
  const matchesHere = !!told && matchGeneratorPlace(roundForPlace, told.status.family, teeTimesShown) === "teeTimes";
  // A later round of sides is drawn by its own press (H7 F1): `drawControlsOf`, the one answer to which draw a round has.
  const step = told?.status.step ?? "setting-up";
  const drawnAsNextRound =
    generatesPairings(active.type) &&
    !drawControlsOf(active, { launched: step !== "setting-up", isFirst: stages[0]?.id === active.id, completed: step === "completed", league: isLeague }).teamMatches;
  // An interclub league's "Draw this week" (B110): the same screen, asked of its own place function.
  const leagueDrawMoved = !!told && leagueDrawPlace(roundForPlace, told.status.family, teeTimesShown) === "teeTimes";
  // Where the moved controls went: a preview viewer lands on the redesigned screen, not today's (B114).
  const teeTimesHref = await keepingPreview(`/foursomes?round=${active.id}`);
  // A Best Ball side that keeps a figure other than its shape's: its line, and the committee's press where it would be
  // taken (F-1515-2). Only staff may press: the Organizer or an assistant, who may change the allowance.
  // Each side's figure as its rows carry it: the header says those, never the round's one figure.
  const bestBallSheet = await bestBallSheetFacts(session.eventId, active);
  const reworks = await sideReworkLinesFor(session.eventId, active.id, session.viewRole === "admin" || session.viewRole === "assistant");

  return (
    <>
      {room && <PlayersTabs tabs={room.tabs} active="teams" search={room.search} />}
      <p className="kicker">Set up</p>
      <h1 className="page-title">Teams &amp; pairs</h1>
      {/* A cup session's pairs are not changed here at all, so a lock whose way out is a correction is not offered over them. */}
      <ScopeLockBanner locks={sidesLock && !isCupSession(active) ? [sidesLock] : []} isAdmin={session.viewRole === "admin"} />
      {/* A side's handicap is made from its players' (lane N): one with no index in a round scored net is
          said here, as on Entries; the link only for somebody who may give strokes. */}
      <NeedsStrokesNote note={await needsStrokesNoteFor(session.eventId, session.viewRole === "admin" || session.viewRole === "assistant")} />
      <TeamsClient
        locked={locked}
        rounds={teamStages.map((s) => ({
          id: s.id,
          // `stages`, not `teamStages` — the number is where a round sits in the
          // TOURNAMENT, and this list is a subset of it. `s.position + 1` was
          // the other way of getting that wrong: it counts the cut as a round.
          label: roundLabelWith(stages, s.id, s.format, " — "),
          format: s.format,
        }))}
        activeRoundId={active.id}
        format={{
          name: format.name,
          desc: format.desc,
          min: range.min,
          max: range.max,
          sharesOneCard: format.ball === "single",
          allowance: effectiveAllowance(active.format, active.handicapAllowance, active.type),
          recommendedAllowance: recommendedAllowance(active.format, active.type),
          allowanceOverridden: active.handicapAllowance > 0,
          allowanceIsConvention: !!format.allowanceIsConvention,
          bestBall: bestBallAllowanceSaid(active, bestBallSheet),
          // Only formats scored by a per-player split (greensomes' 60/40) get
          // the split control at all; for everything else it would be a
          // control with nothing behind it.
          recommendedShares: format.weightsBySideSize?.[format.sideSize] ?? null,
          // The split the round plays, the one the allowance door names (`roundSplitShares`).
          shares: roundSplitShares(active),
          sharesOverridden: active.allowanceWeights.length === format.sideSize,
          // Only formats that aggregate separate balls have a "how many
          // count" question at all — a scramble already plays one ball.
          countBest: format.engine === "team-aggregate" ? effectiveCountBest(active.format, active.countBest) : null,
          countBestOverridden: active.countBest > 0,
          maxCountBest: range.max,
        }}
        teams={teams}
        problems={teamProblems(
          teams,
          active.format,
          // One ball a side (a scramble, foursomes) counts its one score, whatever count was stored before.
          format.engine === "team-aggregate" ? effectiveCountBest(active.format, active.countBest) : 1,
        )}
        unassigned={unassigned}
        matchCount={matchCount}
        drawsMatches={generatesPairings(active.type)}
        drawnAsNextRound={drawnAsNextRound}
        forTheCut={active.cutEnabled}
        matchesHere={matchesHere}
        teeTimesHref={teeTimesHref}
        league={isLeague}
        cup={isCupSession(active)}
        reworks={reworks}
      />

      {/**
       * THE LEAGUE, WHEN THERE IS ONE — on the screen that already owns sides.
       *
       * An interclub league has a level above the side that plays: club teams
       * holding a roster, each nominating pairs for the week. Everything about
       * it belongs beside the sides rather than on a screen of its own, which
       * would ask an organizer to hold two ideas of what a "team" is.
       *
       * Renders nothing unless the tournament has flights, and nothing but the
       * organizer's switch until the league is turned on, so every
       * ordinary four-ball event sees exactly what it saw before.
       */}
      <LeagueSection eventId={session.eventId} stageId={active.id} canEdit={session.viewRole === "admin"} drawMoved={leagueDrawMoved} lock={completedLock} />
      <SetupFlowFooter flow={flow} href="/teams" />
    </>
  );
}
