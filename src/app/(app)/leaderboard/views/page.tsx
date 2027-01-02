import { screenMetadata } from "@/lib/screen-metadata";
import { screenName } from "@/lib/nav";
import { bracketScreenName } from "@/lib/domain/bracket-name";
import Link from "@/components/RoomLink";
import { requireState } from "@/lib/page-helpers";
import { cupBoard } from "@/lib/services/cup";
import { canSeeLeaderboard } from "@/lib/tournament-settings";
import { redirect } from "next/navigation";
import { settingsOf, withBoardRound } from "@/lib/services/tournament";
import type { ReactNode } from "react";
import type { Session } from "@/lib/auth";
import type { EventState } from "@/lib/services/tournament";
import { screensShownFor, keepingPreview, previewModeNow } from "@/lib/services/screens-shown";
import { previewQuery } from "@/lib/console-url";
import { weekViewFor } from "@/lib/services/week-view";
import { bracketViewFor } from "@/lib/services/bracket-view";
import { OVERALL_VIEW } from "@/lib/domain/overall-rounds";
import { BracketView } from "@/components/boards/BracketView";
import { CupView } from "@/components/boards/CupView";
import { WeekView } from "@/components/boards/WeekView";
import { tournamentStatusFor } from "@/lib/services/tournament-status";
import { knockoutSetupPlace } from "@/lib/domain/draw-sections";
import { BOARD_VIEW_LABEL, boardFactsOf, boardViews, navFlagsOf, viewAsked, type BoardView } from "@/lib/domain/board-views";
import { LiveRefresh } from "@/components/LiveRefresh";
import { BoardRoom, boardDock } from "@/components/boards/BoardRoom";
import { eventNextFor } from "@/lib/services/event-next";
import { defaultBoard } from "../default-board";

export const metadata = screenMetadata("/leaderboard");

/**
 * THE REDESIGNED LEADERBOARD'S OWN ROUTE (R11). `/leaderboard` is answered here, by a rewrite in `next.config.mjs`, ONLY when the
 * request asks for the building redesign (`?stepper=1&build=1`); every other request is answered by `leaderboard/page.tsx`, which
 * imports none of this. The split is the weight: a page's client chunks are those of everything it imports, a dynamic import
 * included, so the boards below (the bracket, the week, the cup's report) would be downloaded by a player reading the plain board
 * on one bar of signal (`weight.spec.ts`). The address a person sees is `/leaderboard` either way.
 */

/**
 * THE BRACKET AS THE BOARD DRAWS IT (R11): one body for the Bracket view and for a straight knockout's default board, so there is
 * ONE copy. The draw is read-only for everybody. Staff are given the way to where results are entered ("Record a result") and the
 * qualification audit their Bracket door used to open; a player's loader is asked with `isStaff: false`, so the audit is never theirs.
 * The play-off note names the screen the play-off is made on, as `/bracket` works it out (`knockoutSetupPlace`).
 */
async function bracketBoard(session: Session, loaded: EventState): Promise<ReactNode> {
  const isStaff = session.viewRole === "admin" || session.viewRole === "assistant";
  const view = await bracketViewFor(loaded, { isStaff });
  const shown = await screensShownFor(session);
  const told = view.koStage && isStaff ? await tournamentStatusFor(loaded.event.id, loaded.today) : null;
  const playOffOnTeeTimes =
    !!view.koStage &&
    !!told &&
    knockoutSetupPlace({ type: view.koStage.type, format: view.koStage.format, hasSavedSheet: false }, told.status.family, shown.has("teeTimes")) === "teeTimes";
  return (
    <>
      {isStaff && view.koStage && (
        <p style={{ margin: "0 0 12px" }}>
          <Link
            href={await keepingPreview(`/entry?round=${view.koStage.id}`)}
            className="btn btn-secondary"
            style={{ minHeight: 48, display: "inline-flex", alignItems: "center" }}
          >
            Record a result
          </Link>
        </p>
      )}
      <BracketView view={view} readOnly isStaff={isStaff} setupMoved={false} playOffOnTeeTimes={playOffOnTeeTimes} />
    </>
  );
}

/**
 * THE BOARD, AND THE BOARDS BESIDE IT (R11). While the redesign shows the leaderboard, `?view=` asks for the bracket or the
 * week, and tabs above the board name the views this event has (`boardViews`, the one place that decides). Where the redesign does
 * not show the leaderboard (production), the page is the default board alone and `?view=` is not read.
 */
export default async function LeaderboardViewsPage({
  searchParams,
}: {
  searchParams: Promise<{ round?: string; view?: string }>;
}) {
  const { session, state: loaded } = await requireState();
  const params = await searchParams;
  const shown = await screensShownFor(session);
  const mode = await previewModeNow();
  if (!shown.has("leaderboard")) return defaultBoard(session, loaded, params);

  // A blind event hides every board from players until the organizer publishes, views included.
  if (!canSeeLeaderboard(settingsOf(loaded.event), session.viewRole)) redirect(await keepingPreview("/dashboard"));
  const isStaff = session.viewRole === "admin" || session.viewRole === "assistant";
  const flags = navFlagsOf(loaded.stages.map((s) => s.type));
  const week = flags.hasWeeks ? await weekViewFor(loaded.event.id, params.round) : null;
  const cup = flags.hasCup ? await cupBoard(loaded.event.id) : null;
  // The round the board shows: the picked one, or the board's own (the same `withBoardRound` the default board reads).
  const onShow = withBoardRound(loaded, params.round);
  const views = boardViews(
    boardFactsOf({
      stages: loaded.stages,
      viewedStageType: onShow.boardStage?.type,
      roundPicked: onShow.roundPicked === true,
      weekReady: week !== null,
      cupReady: cup?.ok === true,
    }),
  );
  const asked = viewAsked(params.view, views);

  let body: ReactNode;
  if (asked === "bracket") {
    body = await bracketBoard(session, loaded);
  } else if (asked === "week" && week) {
    body = <WeekView eventId={loaded.event.id} view={week} canManageMoney={isStaff} carry={["view=week", mode ? previewQuery(mode) : ""].filter(Boolean).join("&")} />;
  } else {
    // The Team cup tab, there while the board is on a round beside the cup, is the cup whatever round that is.
    body = await defaultBoard(session, loaded, asked === "cup" ? { round: OVERALL_VIEW } : params, {
      carry: mode ? previewQuery(mode) : undefined,
      // The redesigned board draws the cup as the Team cup screen does: the score, the report, and the staff's Print… link.
      cup: (result) => <CupView result={result} staff={isStaff} />,
      bracket: () => bracketBoard(session, loaded),
    });
  }

  const tabs = await Promise.all(
    views.map(async (v: BoardView) => {
      const q = new URLSearchParams();
      if (v !== "board") q.set("view", v);
      if (params.round && (v === "board" || v === "week")) q.set("round", params.round);
      const query = q.toString();
      return { view: v, href: await keepingPreview(`/leaderboard${query ? `?${query}` : ""}`) };
    }),
  );

  const next = await eventNextFor(loaded.event.id, loaded.today);
  return (
    <div data-leaderboard-screen="" style={{ minWidth: 0, margin: "0 -14px", padding: "0 14px" }}>
      <BoardRoom
        kicker={asked === "week" ? "League" : "Play"}
        title={asked === "bracket" ? bracketScreenName(true) : asked === "week" && week ? [week.label, week.date].filter(Boolean).join(", ") : screenName("/leaderboard")}
        dock={await boardDock(session, next)}
      >
        {/* How old the board is, whichever board it is. Nothing over the board comes, goes or grows while it is read. */}
        <div className="b-fresh">
          <LiveRefresh renderedAt={new Date().toISOString()} compact final={loaded.event.status === "completed"} playDay={!next || next.phase === "live"} waiting={next?.phase === "upcoming"} />
        </div>
        {tabs.length > 1 && (
          <nav aria-label="Boards">
            {tabs.map((t) => (
              <Link key={t.view} href={t.href} data-board-view={t.view} aria-current={t.view === asked ? "page" : undefined} className="btn btn-secondary">
                {BOARD_VIEW_LABEL[t.view]}
              </Link>
            ))}
          </nav>
        )}
        {body}
      </BoardRoom>
    </div>
  );
}
