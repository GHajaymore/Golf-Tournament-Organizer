import Link from "@/components/RoomLink";
import { screenMetadata } from "@/lib/screen-metadata";
import { requireScreen } from "@/lib/page-helpers";
import { prisma } from "@/lib/db";
import { cupBoard, type CupBoard } from "@/lib/services/cup";
import { CupView } from "@/components/boards/CupView";
import { CupLineup, CupSettingsMoved } from "@/components/CupLineup";
import { CupTeams, CreateCupTeams } from "@/components/CupTeams";
import { CupOtherPoints } from "@/components/CupOtherPoints";
import { ScopeLockBanner } from "@/components/ScopeLockBanner";
import { completionLockFor, screenLocksFor, tournamentStatusNow } from "@/lib/services/tournament-status";
import { cupLineupPlace, cupSettingsPlace } from "@/lib/domain/draw-sections";
import { screensShownFor, keepingPreview } from "@/lib/services/screens-shown";
import type { ScopeLock } from "@/lib/domain/tournament-status";
import { headers } from "next/headers";
import { cupLineupPropsFor } from "@/lib/services/cup-teams";
import { PLAYER_TABS, cupTeamsHome, playerTabHref } from "@/lib/domain/players-tabs";

export const metadata = screenMetadata("/cup");

/**
 * THE TEAM CUP (2026-09-28): the score everybody is watching, and — for staff —
 * the lineup of every session.
 *
 * The two teams are the tournament's two flights; each session is a round of
 * type "Team session". Both are set up where they always are (Flights, Rounds &
 * formats), and this screen says so when either is missing rather than
 * inventing a second place to do it.
 */
export default async function CupPage() {
  const session = await requireScreen("cup");
  const isStaff = session.viewRole === "admin" || session.viewRole === "assistant";
  // Staff see the draft lineups they are building; everyone else the cup as
  // announced — the same board the players and the public link read.
  const result = await cupBoard(session.eventId, { staff: isStaff });
  /**
   * WHAT THE MACHINE LOCKS HERE (PR L): the teams are the `cup` scope (making them, a team's name, who is on it) and the
   * points to win and the holder are the `rounds` scope — the two `actions/cup.ts` asks. The lineup, the captain and the
   * points are the day's work and are never behind either while the cup is live; once it is COMPLETED they are (B56), so
   * the cup scope is read again COMPLETION-ONLY, the reading the lineup's and the points' actions ask (`refuseIfCompleted`).
   */
  const locks = isStaff ? await screenLocksFor(session.eventId, ["cup", "rounds"]) : { locks: [], correction: null };
  const teamsLocked = locks.locks.some((l) => l.scope === "cup");
  const settingsLocked = locks.locks.some((l) => l.scope === "rounds");
  const dayLock = isStaff ? await completionLockFor(session.eventId, "cup") : null;
  // Which screens are shown to this request, asked once: Rounds & formats then holds the cup's points to win and holder
  // (R4d), and Players then holds the cup's teams on its Cup teams tab (R6).
  const shown = await screensShownFor(session);
  // THE CUP'S TEAMS HAVE ONE HOME (R6): here, or on Players' Cup teams tab while Players is shown (`cupTeamsHome`).
  const playersShown = shown.has("players");
  const teamsHere = cupTeamsHome(playersShown) === "cup";
  const teamsTabHref = playerTabHref(PLAYER_TABS.find((t) => t.key === "cup")!, (await headers()).get("x-search") ?? "");
  // THE LINEUPS HAVE ONE HOME (R9c): a session's own round on Tee times & draw while that screen is shown and builds the cup
  // (`cupLineupPlace`, the one answer both pages ask), here otherwise. The sessions' board is read for staff only.
  const told = isStaff ? await tournamentStatusNow(session.eventId) : null;
  const lineupMoved =
    !!told &&
    cupLineupPlace({ type: "Team Session", format: "", hasSavedSheet: false }, told.status.family, shown.has("teeTimes")) === "teeTimes";

  return (
    <>
      <div style={{ marginBottom: 20 }}>
        <div className="page-kicker">Manage</div>
        <h1 className="page-title">Team cup</h1>
        <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 13, maxWidth: "62ch" }}>
          Two teams, sessions of matches, a point for every match and a half each for a halve.
        </p>
      </div>

      {isStaff && <ScopeLockBanner locks={locks.locks} correction={locks.correction} isAdmin={session.viewRole === "admin"} />}

      {!result.ok && result.reason === "teams" && isStaff && (await flightCount(session.eventId)) === 0 ? (
        // No flights at all: make the two teams right here, by name (on Players' Cup teams tab while that is shown).
        teamsHere ? (
          <CreateCupTeams locked={teamsLocked} />
        ) : (
          <div className="card elev-sm" style={{ maxWidth: "62ch" }}>
            <p style={{ margin: 0, lineHeight: 1.6 }}>
              The cup&rsquo;s two teams are made on <Link href={teamsTabHref}>Players &rarr; Cup teams</Link>.
            </p>
          </div>
        )
      ) : (
        <>
          <CupView result={result} staff={isStaff} />
          {result.ok && isStaff && <StaffLineup eventId={session.eventId} board={result.board} teamsHere={teamsHere} teamsTabHref={teamsTabHref} teamsLocked={teamsLocked} settingsLocked={settingsLocked} settingsHere={!told || cupSettingsPlace(told.status.family, shown.has("rounds")) === "cup"} settingsLock={locks.locks.find((l) => l.scope === "rounds") ?? null} dayLock={dayLock} lineupMoved={lineupMoved} />}
        </>
      )}
    </>
  );
}

/** Every flight the event has — none means the cup's teams can be made here. */
async function flightCount(eventId: string): Promise<number> {
  return prisma.group.count({ where: { eventId, stageId: null, isCarrier: false } });
}

async function StaffLineup({
  eventId,
  board,
  teamsHere,
  teamsTabHref,
  teamsLocked,
  settingsLocked,
  settingsLock,
  settingsHere,
  dayLock,
  lineupMoved,
}: {
  eventId: string;
  board: CupBoard;
  teamsHere: boolean;
  teamsTabHref: string;
  teamsLocked: boolean;
  settingsLocked: boolean;
  settingsLock: ScopeLock | null;
  settingsHere: boolean;
  /** The cup is completed: the lineup and the points are final (B56). */
  dayLock: ScopeLock | null;
  /** The lineups are drawn on Tee times & draw (R9c: `cupLineupPlace`), so this page says where instead of drawing them. */
  lineupMoved: boolean;
}) {
  const { lineup, cupTeams } = await cupLineupPropsFor(eventId, board);
  return (
    <>
    {teamsHere ? (
      <CupTeams
        teams={cupTeams.teams}
        unplaced={cupTeams.unplaced}
        inLineup={board.sessions.flatMap((s) => s.matches.flatMap((m) => m.playerIds))}
        locked={teamsLocked}
      />
    ) : (
      <p className="text-muted" style={{ fontSize: 13, margin: "0 0 12px" }}>
        Who is on each team is kept on <Link href={teamsTabHref}>Players &rarr; Cup teams</Link>.
      </p>
    )}
    <section aria-labelledby="lineups" style={{ marginTop: 8 }}>
      <h2 id="lineups" className="card-title" style={{ fontSize: 18, margin: "0 0 10px" }}>
        Lineups
      </h2>
      {lineupMoved ? (
        <div style={{ display: "grid", gap: 8 }}>
          {board.sessions[0] ? (
            <p data-cup-lineup-moved="" className="text-muted" style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
              Each session&rsquo;s lineup is set on{" "}
              <Link href={await keepingPreview(`/foursomes?round=${board.sessions[0].id}`)} style={{ display: "inline-block", minHeight: 48 }}>
                Tee times &amp; draw
              </Link>
              , one session at a time.
            </p>
          ) : (
            <p data-cup-lineup-moved="" className="text-muted" style={{ margin: 0, fontSize: 14, lineHeight: 1.5 }}>
              Add a session on <Link href={await keepingPreview("/stages")}>Rounds &amp; formats</Link>, then set its lineup on Tee times &amp; draw.
            </p>
          )}
          {!settingsHere && <CupSettingsMoved />}
        </div>
      ) : (
        <CupLineup {...lineup} locked={settingsLocked} lockWhy={settingsLock} dayLock={dayLock} settingsHere={settingsHere} />
      )}
    </section>
    <CupOtherPoints
      teams={[
        { id: board.teams[0].id, name: board.teams[0].name },
        { id: board.teams[1].id, name: board.teams[1].name },
      ]}
      points={board.outside}
      locked={dayLock !== null}
      lockWhy={dayLock}
    />
    </>
  );
}
