import { screenMetadata } from "@/lib/screen-metadata";
import { requireScreen } from "@/lib/page-helpers";
import { scopeLockFor, tournamentStatusFor } from "@/lib/services/tournament-status";
import { screensShownFor, keepingPreview } from "@/lib/services/screens-shown";
import { bracketFlightsPropsOf } from "@/lib/services/bracket-flights-props";
import { bracketViewFor } from "@/lib/services/bracket-view";
import { knockoutSetupPlace } from "@/lib/domain/draw-sections";
import { loadEventState, settingsOf } from "@/lib/services/tournament";
import { canSeeLeaderboard } from "@/lib/tournament-settings";
import { prisma } from "@/lib/db";
import { redirect } from "next/navigation";
import Link from "@/components/RoomLink";
import { bracketScreenName } from "@/lib/domain/bracket-name";
import { stageTypeInfo, hasKnockoutStage } from "@/lib/stage-types";
import { BracketModePicker } from "@/components/BracketModePicker";
import { BracketFlights } from "@/components/BracketFlights";
import { ScopeLockBanner } from "@/components/ScopeLockBanner";
import { BracketView } from "@/components/boards/BracketView";
import { BracketReports, type BracketReportRow } from "@/components/BracketReports";
import { HoldsTheLastAnswer } from "@/components/ReportAnswered";
import { DisqualifiedInDrawAdvice } from "@/components/DisqualifiedInDrawAdvice";
import { DrawNotChecked } from "@/components/DrawNotChecked";
import { disqualifiedInDraw, otherResultsReported } from "@/lib/services/knockout-result";
import { drawMayBeChecked } from "@/lib/domain/bracket";
import { openTieReport } from "@/lib/domain/my-tie";
import { toPlay, playByFormRounds } from "@/lib/domain/knockout-play-by";
import { KnockoutToPlay } from "@/components/KnockoutToPlay";
import { KnockoutPlayByForm } from "@/components/KnockoutPlayByForm";

export const metadata = screenMetadata("/bracket");

export default async function BracketPage() {
  const session = await requireScreen("bracket");
  const state = await loadEventState(session.eventId);
  if (!state) redirect("/");

  // Seeding is a direct read on the standings, so a blind event hides the
  // bracket from players for the same reason it hides the leaderboard.
  if (!canSeeLeaderboard(settingsOf(state.event), session.viewRole)) redirect(await keepingPreview("/dashboard"));

  /**
   * NO KNOCKOUT ROUND, NO BRACKET — AND THE SCREEN SAYS SO.
   *
   * The menu has withheld this screen from such a tournament since it existed
   * (`nav.ts`), but a typed address or an old bookmark still opened it — and
   * it drew one: a 36-hole stroke-play championship got "Seeded from
   * qualification", an empty Final, and "0 players qualify for the knockout
   * round" about a round it does not have (found by the control crawler,
   * 2026-10-10).
   *
   * It says what is missing and where to add it, the way the Team cup screen
   * does for a tournament with no sessions. For one night it sent the visitor
   * to the dashboard instead; a bookmark that lands somewhere else without a
   * word is its own small confusion, and the layout sweeps — which measure
   * every route for a heading, its icons and sideways scroll — had nothing
   * left to measure here.
   */
  if (!hasKnockoutStage(state.stages)) {
    const staff = session.viewRole === "admin" || session.viewRole === "assistant";
    return (
      <>
        <div style={{ marginBottom: 20 }}>
          <div className="page-kicker">Manage</div>
          <h1 className="page-title">{bracketScreenName(!staff)}</h1>
        </div>
        <div className="card elev-sm" style={{ maxWidth: "62ch" }}>
          <p style={{ margin: 0, lineHeight: 1.6 }}>
            This tournament has no knockout round, so there is no bracket to draw.
            {staff ? (
              <>
                {" "}Add a round of type <strong>{stageTypeInfo("Bracket Stage").label}</strong> on{" "}
                <Link href="/stages">Rounds &amp; formats</Link> and the draw appears here.
              </>
            ) : (
              " Its results are on the leaderboard."
            )}
          </p>
        </div>
      </>
    );
  }

  const isStaff = session.viewRole === "admin" || session.viewRole === "assistant";
  // The ARRANGEMENT redraws who plays whom, and `setBracketMode` is organizer
  // only — offered to an assistant it was a Change button that always failed.
  // Entering results stays open to staff.
  const isAdmin = session.viewRole === "admin";
  const drawLock = await scopeLockFor(session.eventId, "draw");

  // THE READ HALF (R11): the draw, the play-off for third, the audit — `bracketViewFor`, one loader for this screen and
  // the board's Bracket view. The staff's writes below stay on this screen.
  const view = await bracketViewFor(state, { isStaff });
  const { mode, secondLabel, koStage, playByDates, ties: draws } = view;

  // Results the players in a tie have reported, for staff to approve. Named
  // off the draw on screen, so the list and the bracket cannot disagree about
  // who is in the tie; a report for a tie the draw no longer holds is left out
  // here and set aside by `approveBracketReport` if anybody reaches it.
  const filed = isStaff ? await prisma.bracketReport.findMany({ where: { eventId: session.eventId }, orderBy: { createdAt: "asc" } }) : [];
  // Where the other player says that the other one won: one read more, and only while a report waits.
  const others = await otherResultsReported(session.eventId, state.timeZone, state.players, filed);
  const reports: BracketReportRow[] = filed
    .map((r): BracketReportRow | null => {
      const open = openTieReport(draws, r);
      return open ? { key: r.key, ...open, winnerId: r.winnerId, result: r.result, reportedBy: r.reportedBy, reportedById: r.reportedById, other: others.get(r.key) } : null;
    })
    .filter((r): r is BracketReportRow => r !== null);

  // The latest score the draw was not asked about (`Stage.drawOwedAt`), or null: nothing is asked of a completed tournament's draw,
  // nor of one there is nothing to check in (`drawMayBeChecked`).
  const marks = state.stages.flatMap((s) => (s.drawOwedAt ? [new Date(s.drawOwedAt).toISOString()] : []));
  const owed = state.event.status !== "completed" && drawMayBeChecked(state.event, state.stages) ? (marks.sort().at(-1) ?? null) : null;

  /**
   * WHERE THE KNOCKOUT'S SET-UP IS DRAWN (R9c): the flights, the play-by dates and the note about the play-off for third
   * are Tee times & draw's while that screen is shown and builds the round (`knockoutSetupPlace`, the one answer both
   * pages ask), and staff are told where they went. A player keeps the read-only flights here. The division itself is
   * `bracketFlightsPropsOf`'s, the one reader for both.
   */
  const shown = await screensShownFor(session);
  const told = koStage && isStaff ? await tournamentStatusFor(session.eventId, state.today) : null;
  const setupMoved =
    isStaff &&
    !!koStage &&
    !!told &&
    knockoutSetupPlace({ type: koStage.type, format: koStage.format, hasSavedSheet: false }, told.status.family, shown.has("teeTimes")) === "teeTimes";
  /**
   * "TO PLAY" (the panel, 2026-10-23): the list the secretary opens on.
   */
  const ready = toPlay(draws, playByDates, state.today, view.locale);
  const toPlayPanel =
    isStaff && koStage ? (
      <>
        <KnockoutToPlay
          waiting={ready.waiting}
          groups={ready.rounds.map((g) => ({
            draw: draws.length > 1 ? g.draw : "",
            round: g.round,
            playBy: g.playBy,
            ties: g.ties.map((m) => ({ key: m.key, a: { id: m.a.playerId!, name: m.a.name }, b: { id: m.b.playerId!, name: m.b.name } })),
          }))}
        />
        {!setupMoved && <KnockoutPlayByForm stageId={koStage.id} rounds={playByFormRounds(draws, state.brackets.winners)} dates={playByDates} />}
      </>
    ) : undefined;

  const screen = (
    <BracketView
      view={view}
      readOnly={!isStaff}
      isStaff={isStaff}
      setupMoved={setupMoved}
      toPlay={toPlayPanel}
      lead={
        <>
          {/* The Committee's alone: a player is told nothing of a check the draw is owed. */}
          {isStaff && <DrawNotChecked owed={owed} />}
          {/* The rounds' lock (PR 5b) — the one `setBracketMode` asks (`refuseIfLocked(…, "rounds")`), and the one
              the same picker on Rounds & formats draws. Never the draw's: a knockout in flights keeps that open while live. */}
          <BracketModePicker mode={mode} secondLabel={secondLabel} readOnly={!isAdmin} locked={(await scopeLockFor(session.eventId, "rounds")) !== null} />
          <BracketReports rows={reports} />
          {/* A player disqualified since the draw was made: the two answers, and the press that says which (G1 addendum). */}
          {isStaff && <DisqualifiedInDrawAdvice rows={await disqualifiedInDraw(session.eventId)} card />}
          {/* THE DRAW'S LOCK, SAID WITH ITS WAY OUT (J13 finding 2). Open after launch, shut at the first result: the
              machine's own `locks.draw` answer (`scopeLockFor`), never worked out here. The flights panel keeps its
              sentence beside the control it greys; this is the way out. */}
          {mode === "flights" && !setupMoved && <ScopeLockBanner locks={drawLock ? [drawLock] : []} isAdmin={isAdmin} />}
          {mode === "flights" && !setupMoved && <BracketFlights {...bracketFlightsPropsOf(state, { isAdmin, isStaff, drawLock })} />}
        </>
      }
    />
  );
  // One place for what the last press here was told of a player's report, round the set-up, the reports, To play and the draw.
  return <HoldsTheLastAnswer>{screen}</HoldsTheLastAnswer>;
}
