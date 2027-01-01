import Link from "@/components/RoomLink";
import { screenName } from "@/lib/nav";
import { cupBoard, TEAM_SESSION, type CupBoardResult } from "@/lib/services/cup";
import { CupScoreboard } from "@/components/CupScoreboard";
import { scoringMismatch } from "@/lib/domain/scoring-mismatch";
import { isHeadToHead, isPlayingRound } from "@/lib/stage-types";
import { boardIsStableford, boardKindOf, boardWaitsFor, computeHighlights, onARoundBesideTheCup, ownResultHeading, overallIsMatchPoints, resultsSheetRows, shownRoundOf, standingRows, settingsOf, withBoardRound } from "@/lib/services/tournament";
import { cupRounds, leaderboardRounds } from "@/lib/domain/leaderboard-rounds";
import { OVERALL_VIEW } from "@/lib/domain/overall-rounds";
import { RoundPicker } from "@/components/RoundPicker";
import { canSeeLeaderboard } from "@/lib/tournament-settings";
import { redirect } from "next/navigation";
import { entitlementForEvent } from "@/lib/services/entitlements";
import { prisma } from "@/lib/db";
import { METERED_TIER } from "@/lib/plans";
import { CommentaryPanel } from "@/components/CommentaryPanel";
import { LeaderboardBoard } from "@/components/LeaderboardBoard";
import { LiveRefresh } from "@/components/LiveRefresh";
import { BoardWaits } from "@/components/BoardWaits";
import { eventNextFor } from "@/lib/services/event-next";
import { TeamLeaderboard } from "@/components/TeamLeaderboard";
import { OwnResultHeading, TotalNote } from "@/components/TotalNote";
import { weekBasis } from "@/lib/domain/week-basis";
import { SkinsLeaderboard, NassauLeaderboard, ModifiedStablefordLeaderboard } from "@/components/PointsLeaderboard";
import { skinsBoard, nassauBoard, modifiedStablefordOn } from "@/lib/services/points-standings";
import { isMatch } from "@/lib/tournament-shape";
import { boardIntro, boardFootnote, boardShowsHighlights, boardShowsCommentary } from "@/lib/domain/board-copy";
import { unitIsNet } from "@/lib/domain/ranked-score";
import { ManualRoundBoard } from "@/components/ManualRoundBoard";
import { teamStandings, teamMatchBoard } from "@/lib/services/teams";
import { eventPairTotals } from "@/lib/services/pair-totals";
import { totalNoteOf } from "@/lib/services/side-finish";
import { TeamMatchLeaderboard } from "@/components/TeamMatchLeaderboard";
import { isLeaguePointsSystem } from "@/lib/domain/league-meeting";
import { boardFactsOf, defaultBoardIs } from "@/lib/domain/default-board-is";
import { BracketClient } from "@/components/BracketClient";
import { isBracketMode, drawBrackets, type BracketMode } from "@/lib/domain";
import type { ReactNode } from "react";
import type { Session } from "@/lib/auth";
import type { EventState } from "@/lib/services/tournament";
import { bracketDraws } from "@/lib/domain/my-tie";
import { drawsSeeded, flightsDrawWords } from "@/lib/domain/draw-seeding";
import { whoHasLeft } from "@/lib/domain/flight-of-one";
import { holesPlayed } from "@/lib/domain/handicap";

/**
 * WHAT THE REDESIGNED BOARD DRAWS IN PLACE OF TWO OF THE DEFAULT BOARD'S BRANCHES (R11), handed in by `leaderboard/views/page.tsx`
 * and by nothing else. They are PASSED, not imported, so this module, which `/leaderboard` mounts with the redesign off, carries none
 * of the redesign's client code: a phone on one bar of signal downloads the board it always did (`weight.spec.ts`).
 */
export interface RedesignBoards {
  /** The preview's own query, kept across a round change so the tabs do not vanish with it. */
  carry?: string;
  cup: (result: Extract<CupBoardResult, { ok: true }>) => ReactNode;
  bracket: () => Promise<ReactNode>;
}

function ago(d: Date): string {
  const s = Math.floor((Date.now() - new Date(d).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/**
 * THE DEFAULT BOARD: what `/leaderboard` has always drawn, branch by branch. Lifted whole (R11) so the page can draw its tabs above it
 * while the redesign shows the leaderboard; with the redesign off it is the whole page, as it was.
 */
export async function defaultBoard(session: Session, loaded: EventState, params: { round?: string }, redesign?: RedesignBoards) {
  const previewCarry = redesign?.carry;
  /**
   * WHICH ROUND — the picked one, or the board's own (Ajay, 2026-09-26).
   *
   * A hand-scored LAST round made this whole screen that round: the seeded
   * Festival of Formats could not show rounds 1–10 from the console at all.
   * `?round=` now points the board at any playing round, through the same
   * `RoundPicker` Side games uses; with none given, nothing changes.
   */
  const state = withBoardRound(loaded, params.round);
  /**
   * A TEAM CUP'S LEADERBOARD IS THE CUP — the same board `/live` and the
   * player's Board tab show. This screen showed a cup session's pairs as a
   * round-robin table ("P W L ½ · PTS"), which ranks nothing a cup is decided
   * on, so the organizer and the members were reading two different boards.
   * A medal beside it is its own competition: the board opens on it while it is
   * played, and goes back to the cup (ruling 5 of RD-08, 14 Dec 2026).
   */
  const cupResult = state.stages.some((s) => s.type === TEAM_SESSION) ? await cupBoard(loaded.event.id) : null;
  // WHICH BOARD OPENS is `defaultBoardIs`'s to say (B150 D4), not this page's: the cup, then the draw, then the table.
  const opens = defaultBoardIs(boardFactsOf({ stages: state.stages, viewedStageType: state.boardStage?.type, roundPicked: state.roundPicked === true, weekReady: false, cupReady: cupResult?.ok === true }));
  const choices = cupResult?.ok ? cupRounds(loaded.stages) : leaderboardRounds(loaded.stages, loaded.overallRounds, overallIsMatchPoints(loaded));
  const picker =
    choices.length > 0 ? (
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
        <span className="text-muted" style={{ fontSize: 13 }}>
          Showing
        </span>
        <RoundPicker
          rounds={choices}
          activeStageId={opens === "cup" ? OVERALL_VIEW : shownRoundOf(state)}
          label="Which round the leaderboard shows"
          // The redesign's preview survives a round change, or the tabs vanish with it (the board asks nothing of `?view=` here).
          carry={previewCarry}
          style={{ minWidth: 0, maxWidth: "100%" }}
        />
      </div>
    ) : null;
  // A round being played that is not in the total opens on its own table, and says so (`withBoardRound`).
  // No way to a cup that is not set up yet (`cupBoard` has no answer for it).
  const besideTheCup = onARoundBesideTheCup(state);
  const ownResult = <OwnResultHeading heading={ownResultHeading(state)} press={cupResult?.ok === true || !besideTheCup} carry={previewCarry} cup={besideTheCup} />;
  const totalNote = await totalNoteOf(state);
  const withPicker = (board: React.ReactNode) => (
    <>
      {picker}
      {ownResult}
      {board}
      <TotalNote note={totalNote} />
    </>
  );
  const { event } = state;

  // A blind event hides standings from players until the organizer publishes.
  if (!canSeeLeaderboard(settingsOf(event), session.viewRole)) redirect("/dashboard");

  // A team round ranks sides, not players. In a scramble nobody has an
  // individual score to rank at all, and in a four-ball an individual score is
  // only half the story — so this is a different board, not a column change.
  const activeStage = state.boardStage;

  // `boardKind` holds the order these are checked in — manual first, before
  // teams and before any engine — because Reports and /live have to make the
  // same decision and used not to. See lib/formats.ts.
  /**
   * THE ROUND, not only the format. `boardKind` asks the format alone, so a
   * team format on a Round Robin reached the team STROKE board and the match
   * results were thrown away — see `boardKindForRound`, which `boardKindOf` asks.
   */
  const kind = boardKindOf(state);

  /**
   * NO ROUNDS, NO BOARD.
   *
   * With nothing added to Rounds & formats this printed "Overall standings ·
   * stroke play (gross / net / to-par)" over a row of dashes for every entrant
   * — found 2026-09-26 on the seeded club's Captain's Day, eighteen entered and
   * no format chosen. "Stroke play" was a default, not a fact, and the table
   * answered a question the tournament has not asked yet. The heading stays
   * (every screen has one); the sentence says what is missing and where.
   */
  if (!state.stages.some((s) => isPlayingRound(s.type))) {
    const isStaffViewer = session.viewRole === "admin" || session.viewRole === "assistant";
    return (
      <>
        <div className="page-kicker">Overview</div>
        <h1 className="page-title">Leaderboard</h1>
        <div className="card elev-sm" style={{ marginTop: 16 }}>
          <span className="card-title" style={{ fontSize: 15 }}>No rounds yet</span>
          <p className="text-muted" style={{ fontSize: 13, margin: "6px 0 0", lineHeight: 1.6 }}>
            There is nothing to rank until this tournament has a round and somebody plays it.
            {isStaffViewer && (
              <>
                {" "}Add the first on <Link href="/stages">{screenName("/stages")}</Link>.
              </>
            )}
          </p>
        </div>
      </>
    );
  }

  if (opens === "cup" && cupResult?.ok) {
    return (
      <>
        <div className="page-kicker">Overview</div>
        <h1 className="page-title">Leaderboard</h1>
        <div style={{ marginTop: 16 }}>
          {/* A medal beside the cup is one press away; a cup of sessions alone has nothing to pick. */}
          {picker}
          {/* The redesigned board draws the cup as the Team cup screen does: the score, the report, and the staff's Print… link. */}
          {redesign ? redesign.cup(cupResult) : <CupScoreboard board={cupResult.board} />}
        </div>
      </>
    );
  }

  /**
   * A STRAIGHT KNOCKOUT'S STANDINGS ARE ITS DRAW.
   *
   * With the bracket as the first round there is no round of matches or
   * cards to rank, so the match-points table below printed every player on
   * 0 played and 0 points — found 2026-09-26 with a semi-final already decided
   * on the bracket — under "advancing rows reflect the qualification cutoff",
   * for a draw nobody qualified for. Who is still in, and who plays whom, IS
   * the leaderboard of a knockout; this shows it, read-only.
   */
  if (opens === "bracket" && activeStage) {
    // The redesigned board draws it as the Bracket view does: the staff's way to Score entry, the audit, the play-off note.
    if (redesign) return withPicker(await redesign.bracket());
    const mode: BracketMode = isBracketMode(event.bracketMode) ? event.bracketMode : "split";
    const { mainLabel, secondLabel } = drawBrackets([], mode);
    const results: Record<string, string> = {};
    for (const w of await prisma.bracketWinner.findMany({ where: { eventId: session.eventId } })) {
      if (w.result) results[w.key] = w.result;
    }
    return withPicker(
      <BracketClient
        winners={state.brackets.winners}
        consolation={state.brackets.consolation}
        draws={state.brackets.draws}
        mainLabel={mainLabel}
        secondLabel={secondLabel}
        results={results}
        seeded={drawsSeeded({ stages: state.stages, roundsWithResults: state.roundsWithResults, mode, criterion: state.flights?.plan.criterion ?? null, draws: bracketDraws(state.brackets) })}
        readOnly
        straight
        madeOn={state.flights ? flightsDrawWords(state, state.flights.plan.criterion) : undefined}
        byNumber={mode === "split"}
        hasLeft={whoHasLeft(bracketDraws(state.brackets), state.players)}
        awaitingFlights={mode === "flights" && !state.flights}
      />,
    );
  }

  if (kind === "manual") {
    return withPicker(<ManualRoundBoard format={activeStage!.format} />);
  }

  // Its scores cannot be worked out: the words, and no table of any kind. A board of players has its own page round them, below.
  const waits = boardWaitsFor(state);
  if (waits && kind !== "standard") {
    return withPicker(
      <>
        <div className="page-kicker">Overview</div>
        <h1 className="page-title" style={{ marginBottom: 16 }}>Leaderboard</h1>
        <BoardWaits words={waits} />
      </>,
    );
  }

  if (kind === "team-match" && activeStage) {
    const rows = await teamMatchBoard(
      session.eventId,
      activeStage.id,
      activeStage.format,
      activeStage.handicapAllowance,
      holesPlayed(activeStage.holes),
      activeStage.allowanceWeights,
    );
    const ev = await prisma.event.findUnique({
      where: { id: session.eventId },
      select: { leaguePoints: true },
    });
    return withPicker(
      <TeamMatchLeaderboard
        format={activeStage.format}
        rows={rows}
        system={isLeaguePointsSystem(ev?.leaguePoints) ? ev.leaguePoints : "match"}
      />,
    );
  }

  if (kind === "team" && activeStage) {
    // The card THIS ROUND is played on, narrowed to the nine actually played
    // and re-ranked to 1..9. `strokeCourseFor` walks round → event and is what
    // the individual board on this same screen reads, so the team branch and
    // the stroke branch can no longer price one round two ways.
    const course = state.strokeCourseFor(activeStage.id);
    const standings = await teamStandings(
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
    return withPicker(
      <TeamLeaderboard
        format={activeStage.format}
        basis={weekBasis(activeStage.scoringBasis, activeStage.format)}
        rows={standings}
        roundClosed={activeStage.closedAt != null}
        totals={await eventPairTotals(state)}
      />,
    );
  }

  // Formats that read an ordinary card a different way. Each one already has
  // its scores where the standard boards keep them — a skins game is a stroke
  // card, a Nassau is a match card — so these only change the reading.
  if (activeStage) {
    const holes = holesPlayed(activeStage.holes);
    const c = state.strokeCourseFor(activeStage.id);

    if (kind === "skins") {
      const net = activeStage.scoringBasis !== "gross";
      const board = await skinsBoard(
        session.eventId, activeStage.id, holes, net, c.holeDifficulty,
      );
      return withPicker(<SkinsLeaderboard board={board} net={net} roundClosed={activeStage.closedAt != null} />);
    }
    if (kind === "nassau") {
      return withPicker(
        <NassauLeaderboard
          rows={await nassauBoard(session.eventId, activeStage.id)}
          roundClosed={activeStage.closedAt != null}
          // A Final result whose nines wait: the same form, on Score entry (QS2).
          addNines={{ href: (matchId) => `/entry?m=${encodeURIComponent(matchId)}` }}
        />,
      );
    }
    if (kind === "modified-stableford") return withPicker(<ModifiedStablefordLeaderboard rows={await modifiedStablefordOn(state)} />);
  }

  /**
   * THE ORGANIZER'S BOARD IS THE RESULTS SHEET (day-of field changes, PR B): a
   * player withdrawn before teeing off is listed DNS beneath WD — staff only;
   * an organizer previewing as a player sees the player's board.
   */
  const isStaff = session.viewRole === "admin" || session.viewRole === "assistant";
  const rows = isStaff ? resultsSheetRows(state) : standingRows(state);
  /**
   * Whether the event's Scoring can rank what its rounds produce.
   *
   * Only the rounds the field PLAYS. Every stage type is one now — the
   * "Qualification Stage", which was a cut rather than a round and would have
   * reported a mismatch on a tournament with nothing wrong with it, was
   * removed on 2026-09-11. The filter stays because the DISTINCTION is the
   * point: a type that is not played must never be scored against.
   */
  const mismatch = scoringMismatch(
    state.event.format,
    state.stages
      .filter((s) => isPlayingRound(s.type))
      .map((s) => ({ type: s.type, headToHead: isHeadToHead(s.type) })),
  );
  const highlights = computeHighlights(state);
  /**
   * A quick round rather than a tournament. Same question `/entry` and
   * `/dashboard` already ask, under the same name.
   *
   * The TABLE is identical either way and deliberately so — where you stand is
   * exactly what a golfer wants afterwards, which is why `nav.ts` keeps this
   * screen for a casual round. What changes is the sentences around it: see
   * `board-copy.ts` for the four that were not true of a fourball.
   */
  const casualRound = isMatch(state.event.shape);
  const boardCopy = {
    // The ROUND this board is showing, not the event around it — the
    // footnote describes what is on screen. `stableford` is the TABLE's unit.
    isStroke: state.boardIsStroke,
    stableford: boardIsStableford(state),
    casual: casualRound,
    // Net to par on a net board — the board's own caption decides, as it
    // does for the column itself (`toParOnBasis` via `unitIsNet`).
    netToPar: unitIsNet(state.strokeUnitLabel),
    // What the board can truthfully say about flights and a cut — see
    // `BoardCopyInput`. One flight is no flights; no lit row is no line.
    flighted: state.groups.length > 1,
    advancing: rows.some((r) => r.advancing),
  };
  const commentary = await prisma.commentary.findMany({
    where: { eventId: session.eventId },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  const commentaryItems = commentary.map((c) => ({
    id: c.id,
    author: c.author,
    text: c.text,
    source: c.source,
    when: ago(c.createdAt),
  }));

  // "Live" only on a day of play, the status card's phase (request-cached with the layout's ask). A casual round has no phase and keeps its word.
  const boardNext = await eventNextFor(event.id, state.today);
  // The room says the heading and how old the board is itself, and nothing that comes and goes stands over its board.
  const heading = redesign ? null : (
      <div
        style={{
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "space-between",
          // Wraps on a phone. The freshness label replaced a short "Updating
          // live" tag and is longer than it, so on a 393px screen the pair no
          // longer fits one line — and a space-between row that cannot wrap
          // does not shrink, it overflows. `layout.spec` measured 402px in a
          // 393px viewport.
          flexWrap: "wrap",
          gap: 8,
          marginBottom: 20,
        }}
      >
        <div>
          <div className="page-kicker">Overview</div>
          <h1 className="page-title">Leaderboard</h1>
          <p className="text-muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
            {boardIntro(boardCopy)}
          </p>
        </div>
        {/* This was a STATIC badge reading "Updating live", on a page that did
            not update. `LiveRefresh` was mounted on the public spectator board
            and nowhere else, so the console screen actually called "Live
            leaderboard" changed only when somebody reloaded it — and said
            otherwise, in the interface, in an accent colour.

            The same component now, so the claim and the polling are the same
            code: it refreshes every 30s while the tab is visible, wakes on
            focus and on reconnect, and reports the age of what is on screen
            from a timestamp the SERVER stamped — so the label ageing IS the
            failure showing through, rather than a client clock ticking
            cheerfully over a dead connection. */}
        {/* `status === "completed"` is the committee's own word, the same one
            `/live` calls `declaredFinal`. Weaker than the public board's
            `allIn` — it will not notice a round that is finished but not yet
            closed — and never wrong in the other direction, which is the half
            that matters for a label claiming to be live. */}
        <LiveRefresh renderedAt={new Date().toISOString()} compact final={event.status === "completed"} playDay={!boardNext || boardNext.phase === "live"} waiting={!!boardNext && boardNext.phase === "upcoming"} />
      </div>
  );
  const said = (
    <>
      {boardShowsHighlights(casualRound) && highlights.length > 0 && (
        <div style={{ marginBottom: 16 }}>
          <span className="card-kicker" style={{ display: "block", marginBottom: 8 }}>Tournament highlights</span>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 12 }}>
            {highlights.map((h, i) => (
              <div key={i} className="card elev-sm" style={{ gap: 4 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 18 }}>{h.icon}</span>
                  <span className="card-kicker">{h.title}</span>
                </div>
                <div style={{ fontSize: 13 }}>{h.text}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* WHY THE BOARD IS EMPTY, on the screen where somebody is looking at it
          being empty.

          Staff only, and deliberately: the remedy is a setting on Tournament
          details, so telling a player about it is telling them about a screen
          they cannot open. What a player sees is unchanged — which is still
          wrong, and the fix for them is the organizer acting on this.

          See `scoringMismatch` for the tournament this was measured on: four
          cards returned, and a match-points table of zeroes above them. */}
      {isStaff && mismatch && (
        <div
          style={{
            display: "flex",
            gap: 8,
            alignItems: "flex-start",
            padding: "10px 12px",
            borderRadius: 10,
            marginBottom: 12,
            background: "var(--color-danger-bg)",
            border: "1px solid color-mix(in srgb, var(--color-danger) 40%, transparent)",
          }}
        >
          <p style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
            {/* Not "Nothing here can be ranked" — the board below ranks each
                round by its own format; see `scoringMismatch`. */}
            <b>The Scoring setting does not match the rounds.</b> {mismatch.message}{" "}
            <Link href="/event" style={{ color: "var(--color-accent-200)" }}>
              Event details
            </Link>
          </p>
        </div>
      )}
    </>
  );
  return (
    <>
      {picker}
      {ownResult}
      {heading}
      {!redesign && said}
      {waits ? <BoardWaits words={waits} /> : (
      <div className="card elev-sm">
        <LeaderboardBoard isStroke={state.boardIsStroke} isStableford={boardIsStableford(state)} rows={rows} isStaff={isStaff} sheet={redesign !== undefined} rankedOn={state.strokeRankingBasis === "gross" ? "gross" : "net"} />
        <TotalNote note={totalNote} />
        <p className="text-muted" style={{ fontSize: 13, marginTop: 8 }}>
          {redesign && `${boardIntro(boardCopy)} `}
          {boardFootnote(boardCopy)}
        </p>
        {/* A match that came in as a Final result: the hole step not used on a
            tied group, and the per-hole points it does not carry (QS3). */}
        {!state.boardIsStroke &&
          state.standingsNotes.map((note) => (
            <p key={note} className="text-muted" style={{ fontSize: 13, marginTop: 6 }}>
              {note}
            </p>
          ))}
      </div>
      )}
      {redesign && <div style={{ marginTop: 16 }}>{said}</div>}

      {boardShowsCommentary(casualRound) && (
        <div style={{ marginTop: 16 }}>
          <CommentaryPanel
            items={commentaryItems}
            canPost={isStaff}
            aiAvailable={(await entitlementForEvent(session.eventId, "aiAssist")).allowed}
            meteredTier={METERED_TIER}
          />
        </div>
      )}
    </>
  );
}
