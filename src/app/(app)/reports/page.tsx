import { screenMetadataForEvent } from "@/lib/screen-metadata";
import { screenName } from "@/lib/nav";
import { hasKnockoutStage } from "@/lib/stage-types";
import Link from "@/components/RoomLink";
import { requireScreen } from "@/lib/page-helpers";
import { contestBoard } from "@/lib/services/contest-board";
import { boardIsStableford, boardKindOf, boardWaitsFor, loadEventState, overallIsMatchPoints, resultsSheetRows, shownRoundOf, withBoardRound } from "@/lib/services/tournament";
import { leaderboardRounds } from "@/lib/domain/leaderboard-rounds";
import { RoundPicker } from "@/components/RoundPicker";
import { isMatch } from "@/lib/tournament-shape";
import { redirect } from "next/navigation";
import { ReportsClient } from "@/components/ReportsClient";
import { StatCard } from "@/components/PageHeader";
import { brandForEvent, formattingForEvent } from "@/lib/services/organization";
import { prisma } from "@/lib/db";
import { golfRegister, golfTermsFor } from "@/lib/domain/golf-terms";
import { recentChanges } from "@/lib/services/recent-changes";
import { RecentChanges } from "@/components/RecentChanges";
import { ManualRoundNotice } from "@/components/ManualRoundBoard";
import { TeamStandingsTable, teamBoardNote } from "@/components/TeamLeaderboard";
import { weekBasis, isStablefordRound } from "@/lib/domain/week-basis";
import { sideFigureCell } from "@/lib/domain/side-figure";
import {
  SkinsStandingsTable,
  NassauMatches,
  ModifiedStablefordTable,
  SKINS_NOTE,
  NASSAU_NOTE,
  MOD_STABLEFORD_NOTE,
} from "@/components/PointsLeaderboard";
// The snapshot card has its own title — see EmbeddedBoard.
import { EmbeddedBoard } from "@/components/EmbeddedBoard";
import { skinsBoard, nassauBoard, modifiedStablefordOn } from "@/lib/services/points-standings";
import { teamStandings, teamMatchBoard } from "@/lib/services/teams";
import { totalNoteOf } from "@/lib/services/side-finish";
import { TeamMatchLeaderboard } from "@/components/TeamMatchLeaderboard";
import { isLeaguePointsSystem } from "@/lib/domain/league-meeting";
import { toParText } from "@/lib/domain";
import { holesPlayed } from "@/lib/domain/handicap";
import { snapshotStanding, cardsIn } from "@/lib/domain/lifecycle-state";
import { attendanceReport, attendanceCsvRows } from "@/lib/services/attendance-report";
import { AttendanceReport } from "@/components/AttendanceReport";
import { cupResult, TEAM_SESSION } from "@/lib/services/cup";
import { cupPoints, cupResultNote, cupResultCell } from "@/lib/domain/cup";
import { legWords, legIsOpen, balanceWords } from "@/lib/domain/nassau";
import { Icon } from "@/components/Icon";
import { screensShownFor } from "@/lib/services/screens-shown";
import { tournamentStatusFor } from "@/lib/services/tournament-status";
import { ReleaseResults } from "@/components/results/ReleaseResults";
import { BoardWaits } from "@/components/BoardWaits";
import { releaseView } from "@/lib/domain/release-results";
import { BoardRoom, boardDock } from "@/components/boards/BoardRoom";
import { CardFacts } from "@/components/card/CardFacts";
import { Customise } from "@/components/room/Customise";
import { archiveRefusalFor } from "@/lib/services/club-archive";
import { eventNextFor } from "@/lib/services/event-next";

/**
 * D8 of the 2026-08-12 audit. This page called `standingRows` unconditionally
 * while the leaderboard had four branches ahead of that same call, so the two
 * screens contradicted each other — and this is the one whose output gets
 * printed and pinned up. A team round exported the whole field at gross 0
 * through 0. A *manual* round printed a branded "Final standings snapshot"
 * with an Advancing column, for a format the leaderboard explicitly refuses to
 * score.
 *
 * The branch now comes from `boardKind`, which both screens share.
 */
export const generateMetadata = () => screenMetadataForEvent("/reports");

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ round?: string }>;
}) {
  const session = await requireScreen("reports");
  const loaded = await loadEventState(session.eventId);
  if (!loaded) redirect("/");
  /**
   * WHICH ROUND THE SHEET IS FOR — the picked one, or the board's own (Ajay,
   * 2026-09-28: "add to Reports; keep the dashboard on the current round").
   *
   * A committee exporting Round 1's results after Round 2 has started had no
   * way to: this printed and exported the board's round only. The same
   * `withBoardRound` and `RoundPicker` the console leaderboard uses, so the
   * sheet and the board cannot mean different rounds by the same picker.
   */
  const { round } = await searchParams;
  const state = withBoardRound(loaded, round);
  const choices = leaderboardRounds(loaded.stages, loaded.overallRounds, overallIsMatchPoints(loaded));
  const brand = await brandForEvent(session.eventId);
  // The club's golf words, for the Print kit row: a {cart} is a buggy in Britain.
  const clubOf = await prisma.event.findUnique({ where: { id: session.eventId }, select: { organization: { select: { country: true, golfTerms: true } } } });
  const golf = golfTermsFor(golfRegister(clubOf?.organization?.country, clubOf?.organization?.golfTerms));

  const { event } = state;
  // The results sheet: the board, with DNS beneath WD for who withdrew before teeing off (PR B).
  const rows = resultsSheetRows(state);
  /**
   * THE ROUND ON SCREEN, not the event around it.
   *
   * Reports renders the SAME `LeaderboardTable` the console leaderboard does,
   * off the same `standingRows`. The leaderboard was moved onto `boardIsStroke`
   * when a stroke round inside a match event was found showing a player who had
   * shot 75 a row reading "0-0-0"; this screen was not, so the two printed the
   * same round differently — and this one also writes the CSV, where the column
   * set follows the same flag. Whoever reads the export to award a prize was
   * reading a different board from the one on the wall.
   *
   * The fifth board, found on 2026-09-12 by sweeping the readers of
   * `state.isStroke` after the fourth one shipped a blank score to production.
   */
  const isStroke = state.boardIsStroke;

  // `boardStage` rather than this screen's own `activeStage ?? stages[0]`,
  // which is the expression four boards each wrote for themselves and is
  // exactly how they came to disagree about which round was on screen.
  const activeStage = state.boardStage;
  // The ROUND, not only the format — the same branch the two boards make, so
  // a sheet a committee files cannot rank a round of matches on stroke totals
  // while the leaderboard ranks it on the matches.
  const kind = boardKindOf(state);
  const holes = holesPlayed(activeStage?.holes);
  // The card THIS ROUND is played on, narrowed to the nine actually played and
  // re-ranked — Reports has to agree with the leaderboard about which holes a
  // stroke lands on, and with the player's own card about what par is.
  const course = state.strokeCourseFor(activeStage?.id ?? "");

  /**
   * WHETHER THIS SHEET MAY CALL ITSELF FINAL.
   *
   * It always did — "Final standings snapshot" was a constant. Read off the
   * demo tournament: a DRAFT, seven of thirty-three cards in, and twenty-six
   * rows of dashes, under the word Final. See `snapshotStanding`, and note
   * that this is the screen whose own comment calls itself "the one whose
   * output gets printed and pinned up".
   *
   * The NOTE applies to every board below, not just the two whose titles come
   * from here: a skins sheet printed mid-round is exactly as provisional, and
   * naming it "Skins — net" says nothing about that either way.
   */
  // A casual round's card is in once every hole is on it — see `cardsIn`.
  const casual = isMatch(event.shape);
  const cardsDone = cardsIn(state.boardProgress, casual);
  const standing = snapshotStanding({
    status: event.status,
    done: cardsDone,
    total: state.boardProgress.total,
    unit: state.boardProgress.unit,
    /* A tournament with NO round has the same two zeroes as a round nobody
       has returned a card for, and they are not the same thing. This screen
       said "Nothing returned for this round yet" on a tournament whose Rounds
       screen was still asking for a first one. */
    hasRound: !!activeStage,
    // A round the committee has closed is not still coming in.
    roundClosed: state.boardStage?.closedAt != null,
    casual,
  });

  let board: React.ReactNode = null;
  let snapshotTitle = standing.title;
  let extraCsv: { label: string; desc: string; filename: string; rows: string[][] }[] = [];

  /**
   * WHO TURNED OUT — Ajay, 2026-09-21: "build the report of opt in/out."
   *
   * Read unconditionally rather than inside one of the format branches below,
   * because attendance has nothing to do with how a round is scored. A league
   * that scores by hand still has members who came and members who did not,
   * and that is the club most likely to want the spreadsheet.
   *
   * `attendanceReport` answers "this tournament does not track it" as a state
   * rather than an empty grid, so there is nothing to branch on here.
   */
  const attendance = await attendanceReport(state);

  /**
   * A TEAM CUP IS DECIDED BY ITS OWN RESULT (2026-10-30) — `cupResult`, the
   * one reader the honours board and the season table ask too. Its matches are
   * on cup sessions, which `standingRows` does not read, so this sheet printed
   * a completed cup's whole field at P0 W0 ½0 L0 under "Final standings".
   */
  const cup = state.stages.some((s) => s.type === TEAM_SESSION) ? await cupResult(session.eventId) : null;

  const waits = cup ? null : boardWaitsFor(state);

  if (cup) {
    const final = event.status === "completed" && cup.outcome !== "open";
    snapshotTitle = cup.outcome === "not-played" ? "Not played" : final ? "Final result" : "The cup so far";
    board = (
      <EmbeddedBoard note={cupResultNote(cup)}>
        <div style={{ overflowX: "auto" }}>
          <table className="table">
            <thead>
              <tr>
                <th>Team</th>
                <th style={{ textAlign: "right" }}>Points</th>
              </tr>
            </thead>
            <tbody>
              {cup.teams.map((t, i) => (
                <tr key={t.id}>
                  <td>
                    {t.name}
                    {cup.champion === (i === 0 ? "A" : "B") && <b> · won the cup</b>}
                  </td>
                  <td style={{ textAlign: "right" }}>{cupPoints(t.points)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </EmbeddedBoard>
    );
    extraCsv = [
      {
        label: "Cup result",
        desc: "Both teams and their points.",
        filename: `${event.name}-cup-result.csv`,
        rows: [
          ["Team", "Points", "Result"],
          ...cup.teams.map((t) => [t.name, cupPoints(t.points), cupResultCell(cup)]),
        ],
      },
    ];
  } else if (waits) {
    // The words on the sheet, and no export: a file of scores nobody could be given strokes for reads as a result.
    board = <BoardWaits words={waits} />;
  } else if (kind === "team-match" && activeStage) {
    const sides = await teamMatchBoard(
      session.eventId,
      activeStage.id,
      activeStage.format,
      activeStage.handicapAllowance,
      holes,
      activeStage.allowanceWeights,
    );
    const system = isLeaguePointsSystem(event.leaguePoints) ? event.leaguePoints : "match";
    snapshotTitle = snapshotStanding({
      status: event.status,
      done: state.boardProgress.certified,
      total: state.boardProgress.total,
      unit: state.boardProgress.unit,
      noun: "team standings",
    }).title;
    board = <TeamMatchLeaderboard format={activeStage.format} rows={sides} system={system} />;
    extraCsv = [
      {
        label: "Team match standings",
        desc: "Every side, ranked on its matches.",
        filename: `${event.name}-team-match-standings.csv`,
        rows: [
          ["Rank", "Team", "Players", "Played", "Won", "Lost", "Halved", "Holes +/-", "Points"],
          ...sides.map((s) => [
            s.played > 0 ? String(s.rank) : "—",
            s.name,
            s.members.join(" / "),
            String(s.played),
            String(s.wins),
            String(s.losses),
            String(s.halved),
            String(s.holesDiff),
            String(s.points),
          ]),
        ],
      },
    ];
  } else if (kind === "team" && activeStage) {
    const teams = await teamStandings(
      session.eventId,
      activeStage.id,
      activeStage.format,
      course.pars,
      course.holeDifficulty,
      activeStage.scoringBasis,
      activeStage.handicapAllowance,
      activeStage.allowanceWeights,
      activeStage.countBest,
    );
    const stableford = isStablefordRound(activeStage.scoringBasis, activeStage.format);
    // The same rule, with the noun a team round needs — "Final standings" is
    // wrong about a side the same way "Final" is wrong about the day.
    snapshotTitle = snapshotStanding({
      status: event.status,
      done: state.boardProgress.certified,
      total: state.boardProgress.total,
      unit: state.boardProgress.unit,
      noun: "team standings",
    }).title;
    const basis = weekBasis(activeStage.scoringBasis, activeStage.format);
    board = (
      <EmbeddedBoard note={teamBoardNote(activeStage.format, teams.length, basis)}>
        <TeamStandingsTable basis={basis} rows={teams} roundClosed={activeStage.closedAt != null} />
      </EmbeddedBoard>
    );
    extraCsv = [
      {
        label: "Team standings",
        desc: "Every side, ranked, with its players and score.",
        filename: `${event.name}-team-standings.csv`,
        rows: [
          ["Rank", "Team", "Players", "Playing handicap", "Thru", "Gross", stableford ? "Points" : "Net", "To par"],
          /* The board's places, not the list index (2026-10-09, grid cell
             T51): a side with no card took 2nd at gross 0, net 0, to par E,
             and two sides level were 1st and 2nd. No card, no place, no
             figures — blanks, as the board prints dashes. */
          ...((places) =>
            teams.map((t, i) => [
              places[i] != null ? String(places[i]) : "",
              t.name,
              t.members.join(" / "),
              // A Best Ball side has no combined handicap (GPL 8(e)): the cell is empty.
              sideFigureCell(activeStage.format, t.playingHandicap),
              String(t.played),
              t.played > 0 && t.grossKnown !== false ? String(t.gross) : "",
              t.played > 0 && (stableford ? t.pointsKnown : t.netKnown) !== false ? String(stableford ? t.points : t.net) : "",
              t.played > 0 && t.parKnown !== false ? toParText(t.toPar) : "",
            ]))(teams.map((t) => t.place)),
        ],
      },
    ];
  } else if (kind === "skins" && activeStage) {
    const net = activeStage.scoringBasis !== "gross";
    const skins = await skinsBoard(session.eventId, activeStage.id, holes, net, course.holeDifficulty);
    snapshotTitle = `Skins — ${net ? "net" : "gross"}`;
    board = (
      <EmbeddedBoard note={SKINS_NOTE(net)}>
        <SkinsStandingsTable board={skins} roundClosed={activeStage.closedAt != null} />
      </EmbeddedBoard>
    );
    extraCsv = [
      {
        label: "Skins results",
        desc: "Which hole each skin was won on, and by whom.",
        filename: `${event.name}-skins.csv`,
        rows: [
          ["Hole", "Winner", "Score", "Skins", "Carried"],
          ...skins.outcome.holes.map((h) => [
            String(h.hole),
            h.playerId ? (skins.nameById[h.playerId] ?? "") : "",
            h.score === null ? "" : String(h.score),
            String(h.value),
            h.carried ? "yes" : "",
          ]),
        ],
      },
    ];
  } else if (kind === "nassau" && activeStage) {
    const nassau = await nassauBoard(session.eventId, activeStage.id);
    snapshotTitle = "Nassau results";
    board = (
      <EmbeddedBoard note={NASSAU_NOTE}>
        <NassauMatches rows={nassau} roundClosed={activeStage.closedAt != null} />
      </EmbeddedBoard>
    );
    extraCsv = [
      {
        label: "Nassau results",
        desc: "Front, back and overall for every match.",
        filename: `${event.name}-nassau.csv`,
        rows: [
          ["Match", "Front", "Back", "Overall", "Balance (legs up)"],
          ...nassau.map((r) => {
            const seg = (key: "front" | "back" | "overall") => {
              const s = r.outcome.segments.find((x) => x.key === key);
              // A nine-hole round has one segment, so the other two are absent
              // rather than empty — an en dash, not a blank that reads as "0".
              if (!s) return "—";
              // The board's own words (`legWords`): who won it and by what.
              // "in play" is said only of a leg still being played.
              const words = legWords(s, r.aName, r.bName, r.completed);
              return legIsOpen(s) && !r.completed ? `in play: ${words}` : words;
            };
            return [
              `${r.aName} v ${r.bName}`,
              seg("front"),
              seg("back"),
              seg("overall"),
              balanceWords(r.outcome.balance, r.aName, r.bName) || "Level",
            ];
          }),
        ],
      },
    ];
  } else if (kind === "modified-stableford" && activeStage) {
    const mod = await modifiedStablefordOn(state);
    snapshotTitle = "Modified Stableford standings";
    board = (
      <EmbeddedBoard note={MOD_STABLEFORD_NOTE}>
        <ModifiedStablefordTable rows={mod} />
      </EmbeddedBoard>
    );
    extraCsv = [
      {
        label: "Modified Stableford",
        desc: state.tableIs === "overall" && state.strokeRounds.length > 1 ? "Every player, ranked on the total of the rounds." : "Every player, ranked on this round's points table.",
        filename: `${event.name}-modified-stableford.csv`,
        rows: [
          ["Rank", "Player", "Handicap", "Thru", "Gross", "Points"],
          // The board's places (`ModifiedStablefordTable`), not the index:
          // ties shared, and no place or figures for a player with no card —
          // a no-show exported 4th at gross 0 (grid cell T52, 2026-10-09).
          ...((places) =>
            mod.map((r, i) => [
              places[i] != null ? String(places[i]) : "",
              r.name,
              String(r.handicap),
              String(r.played),
              r.played > 0 ? String(r.gross) : "",
              r.played > 0 ? String(r.points) : "",
            ]))(mod.map((r) => r.place)),
        ],
      },
    ];
  }

  /**
   * THE ONE VERB FOR RELEASING (R12), drawn only while Results is shown (`screensShownFor`; "building", so a build preview
   * only). `releaseView` chooses the words from the state machine's own answer, on the club's day; the press stays the
   * machine's (`nextAction`). Today's screen draws nothing new.
   */
  const inRoom = (await screensShownFor(session)).has("results");
  const releasing =
    !casual && inRoom
      ? await (async () => {
          const told = await tournamentStatusFor(session.eventId, loaded.today);
          // A lapsed club's event reads and exports; nobody reopens it.
          const mayReopen = session.viewRole === "admin" && (await archiveRefusalFor(session.eventId)) === null;
          return told ? releaseView(told.status.step, told.status.nextAction, told.status.chipDetail, mayReopen) : null;
        })()
      : null;

  /* The whole tournament on one page to send round — the same report
     the public board links to once the tournament is finished. */
  const onePage = (
    <div style={{ margin: "12px 0 0", display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
      {/* A BUTTON THAT SAYS WHAT IT DOES (Ajay, 2026-10-26: "Final report"
          in plain text was easy to miss). The primary act on this screen
          once the tournament is over, worded as the lifecycle bar words it. */}
      <Link href="/reports/final" className="btn btn-primary" style={{ minHeight: 44, display: "inline-flex", alignItems: "center", gap: 6 }}>
        <Icon name="trophy" />
        {state.event.status === "completed" ? "Open the final report" : "The results so far"}
      </Link>
      {/* What it holds, in one line, so the report is found here rather
          than mistaken for the snapshot below (2026-10-21). */}
      {!casual && (
        <span className="text-muted" style={{ fontSize: 13, maxWidth: "52ch" }}>
          The tournament on one page: the result, how it was won, the highlights, the money and what&rsquo;s next.
        </span>
      )}
    </div>
  );
  const picker = choices.length > 1 && (
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
      <span className="text-muted" style={{ fontSize: 13 }}>
        Showing
      </span>
      <RoundPicker
        rounds={choices}
        activeStageId={shownRoundOf(state)}
        label="Which round the report and its exports are for"
        style={{ minWidth: 0, maxWidth: "100%" }}
      />
    </div>
  );
  const facts = [
    { label: "Players", value: state.confirmed.length, icon: "ph ph-users-three" },
    {
      /**
       * One fact, counted once. This was a ternary on the event's format
       * over two hand-built numbers; `boardProgress` already knows both the
       * count and what it is counting.
       */
      label:
        state.boardProgress.unit === "cards"
          ? "Cards in"
          : // A team round returns SIDES, and this tile sits above the
            // sheet that gets printed and pinned up — the one that read
            // "Cards in 0/16" over eight finished foursomes, counting a
            // table the round never writes to against a field of players
            // nobody was asking about.
            state.boardProgress.unit === "sides"
            ? "Sides in"
            : // And a KNOCKOUT is counted in ties. This printed "Matches
              // complete 0/0" over the seeded club's bracket with five
              // ties decided — the same number the dashboard was printing
              // until the rule moved into `boardProgress`, which is why
              // this screen now gets it without knowing what a bracket is.
              state.boardProgress.unit === "ties"
              ? "Ties decided"
              : // And a round the app does not score counts nothing: this
                // tile printed "Cards in 0/16" directly above the notice
                // that says the committee works the result out.
                state.boardProgress.unit === "manual"
                ? "Scored by hand"
                : "Matches complete",
      value:
        // "0/0" under "Scored by hand" is the fraction again, one word
        // later. There is no count to print for a round nothing counts.
        state.boardProgress.unit === "manual"
          ? "—"
          : `${cardsDone}/${state.boardProgress.total}`,
      icon: "ph ph-check-circle",
    },
    // A casual round has no flights and nobody advances to anything.
    ...(casual
      ? []
      : [
          { label: "Flights", value: state.groups.length, icon: "ph ph-squares-four" },
          { label: "Advancing", value: state.advancingCount, icon: "ph ph-flag-checkered" },
        ]),
  ];
  const sheets = (
    <>
      {kind === "manual" && (
        <div style={{ marginBottom: 16 }}>
          <ManualRoundNotice format={activeStage!.format} />
        </div>
      )}
      <ReportsClient
        sheet={inRoom}
        rows={rows}
        isStroke={isStroke}
        isStableford={boardIsStableford(state)}
        eventName={event.name}
        brand={brand}
        scored={kind !== "manual"}
        /* The same rule the sidebar applies to the Bracket link, asked of the
           same two stage types — a medal that ends at the last round has no
           bracket to print. */
        hasBracket={hasKnockoutStage(state.stages)}
        qualifying={state.qualifying}
        /**
         * Whether a tee sheet has been SAVED for any round, because that is
         * what the printable cards are built from.
         *
         * "Scorecards — Open printable scorecards for the field" sends an
         * organizer to /scorecard, which redirects to the Tee sheet, where
         * `TeeSheetPrint` renders nothing at all until a sheet is saved. On
         * Demo Cup — four rounds, none drawn — that is a link promising
         * printed cards and delivering a pairing screen with no mention of
         * them. Read on 2026-09-11.
         *
         * Any round rather than the active one: the cards are printed per
         * round from the sheet screen, and an organizer who has drawn round 1
         * and is looking at round 2 has not lost the ability to print.
         */
        cartWord={golf.cart}
        hasTeeSheet={state.stages.some((s) => {
          try {
            return ((JSON.parse(s.teeSheet || "{}") as { groups?: unknown[] }).groups ?? []).length > 0;
          } catch {
            return false;
          }
        })}
        snapshotTitle={snapshotTitle}
        snapshotNote={standing.note}
        totalNote={await totalNoteOf(state)}
        casual={casual}
        rankedOn={state.strokeRankingBasis === "gross" ? "gross" : "net"}
        // The round's closest to the pin and long drive, from the reader the public board uses.
        contests={await contestBoard(event.id, activeStage?.id ?? null)}
        board={board}
        extraCsv={extraCsv}
        waits={waits !== null}
        /* Offered only where there is something to export — a tournament that
           does not track attendance has no sheet, and a download that comes
           back with one header row teaches an organizer the button is broken. */
        plainCsv={
          attendance.tracked
            ? {
                label: "Who turned out",
                desc: "Every player against every round, in or out, with the season totals.",
                filename: `${event.name}-attendance.csv`,
                rows: attendanceCsvRows(attendance),
              }
            : null
        }
      />
    </>
  );
  // A casual round has no weekly sign-up to report on.
  const turnedOut = !casual && <AttendanceReport report={attendance} />;
  // THE RECORD, last — the tournament's audit log on screen (Ajay, 2026-09-27). Money, results, rounds, cuts and the field, newest first.
  const record = (
    <RecentChanges
      title="Recent changes"
      empty="Nothing recorded yet. Entries, withdrawals, results confirmed, rounds closed and money in or out appear here as they happen."
      rows={await recentChanges(session.eventId, { take: 50 })}
      locale={(await formattingForEvent(session.eventId)).locale}
    />
  );

  // THE RESULTS ROOM (page 79, part 4): one column, the sheet before its exports, the two long lists shut, and the event's one job in the Dock.
  if (inRoom) {
    return (
      <BoardRoom kicker={event.name} title={screenName("/reports")} dock={await boardDock(session, await eventNextFor(session.eventId, loaded.today))}>
        {releasing && <ReleaseResults view={releasing} />}
        {onePage}
        {picker}
        <CardFacts facts={facts} />
        {sheets}
        {turnedOut && (
          <Customise title="Who turned out" holds={attendance.tracked ? "Every round of the season" : "Weekly sign-up is not used"} opened="Every round of the season" changed={0} rows={[]}>
            {turnedOut}
          </Customise>
        )}
        <Customise title="Recent changes" holds="The last 50, newest first" opened="The last 50, newest first" changed={0} rows={[]}>
          {record}
        </Customise>
      </BoardRoom>
    );
  }

  return (
    <>
      <div style={{ marginBottom: 20 }}>
        <div className="page-kicker">Finish</div>
        <h1 className="page-title">Results</h1>
        <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
          Download standings and results, or print a snapshot.
        </p>
        {onePage}
        {picker}
      </div>
      <div className="stat-grid" style={{ marginBottom: 16 }}>
        {facts.map((f) => (
          <StatCard key={f.label} {...f} />
        ))}
      </div>
      {sheets}
      {/* BELOW the exports, because it is the long one. An organizer opening
          Reports wants the standings sheet first; the attendance grid is what
          they scroll to in September. */}
      {turnedOut && <div style={{ marginTop: 16 }}>{turnedOut}</div>}
      <div style={{ marginTop: 16 }}>{record}</div>
    </>
  );
}
