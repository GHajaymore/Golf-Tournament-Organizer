import { Icon } from "@/components/Icon";
import { WayForward } from "@/components/WayForward";
import { CommentaryFeed } from "@/components/CommentaryFeed";
import { MoreInfo } from "@/components/MoreInfo";
import Link from "next/link";
import { isMatch } from "@/lib/tournament-shape";
import { screenMetadata } from "@/lib/screen-metadata";
import { redirect } from "next/navigation";
import { requirePlayingViewer } from "@/lib/page-helpers";
import { boardIsStableford, boardKindOf, boardWaitsFor, loadEventState, onARoundBesideTheCup, ownResultHeading, overallIsMatchPoints, shownRoundOf, standingRows, settingsOf, cutLineNote, withBoardRound } from "@/lib/services/tournament";
import { cupRounds, leaderboardRounds } from "@/lib/domain/leaderboard-rounds";
import { boardFactsOf, defaultBoardIs } from "@/lib/domain/default-board-is";
import { RoundPicker } from "@/components/RoundPicker";
import { canSeeLeaderboard, isLeaderboardPublic } from "@/lib/tournament-settings";
import { PlayerLeaderboard } from "@/components/PlayerLeaderboard";
import { teamMatchBoard } from "@/lib/services/teams";
import { TeamMatchLeaderboard, TEAM_MATCH_BOARD_NOTE } from "@/components/TeamMatchLeaderboard";
import { isLeaguePointsSystem } from "@/lib/domain/league-meeting";
import { roundKicker, roundLabel } from "@/lib/domain/round-label";
import { holesPlayed } from "@/lib/domain/handicap";
import { resultLinesFor } from "@/lib/services/tournament-result";
import { teamStandings } from "@/lib/services/teams";
import { PairTotalsTable, TeamStandingsTable, teamBoardNote } from "@/components/TeamLeaderboard";
import { eventPairTotals } from "@/lib/services/pair-totals";
import { totalNoteOf } from "@/lib/services/side-finish";
import {
  SkinsStandingsTable,
  NassauMatches,
  ModifiedStablefordTable,
  SKINS_NOTE,
  NASSAU_NOTE,
  MOD_STABLEFORD_NOTE,
} from "@/components/PointsLeaderboard";
import { skinsBoard, nassauBoard, modifiedStablefordOn } from "@/lib/services/points-standings";
import { OwnResultHeading, TotalNote } from "@/components/TotalNote";
import { OVERALL_VIEW } from "@/lib/domain/overall-rounds";
import { weekBasis } from "@/lib/domain/week-basis";
import { ResultLines } from "@/components/ResultLines";
import { TheDraw } from "@/components/TheDraw";
import { isKnockoutRound } from "@/lib/stage-types";
import { drawnDraws } from "@/lib/domain/my-tie";
import { seededDraws } from "@/lib/domain/draw-seeding";
import { parsePlayBy, roundPlayBy, myTieCard } from "@/lib/domain/knockout-play-by";
import { formattingForEvent } from "@/lib/services/organization";
import { MyKnockoutTie } from "@/components/MyKnockoutTie";
import { isNetBasis } from "@/lib/domain/match-entry";
import { bracketResults } from "@/lib/services/bracket-results";
import { golfRegisterForEvent } from "@/lib/services/organization";
import { golfTermsFor } from "@/lib/domain/golf-terms";
import { cupBoard } from "@/lib/services/cup";
import { CupScoreboard } from "@/components/CupScoreboard";
import { PlayerPrizes } from "@/components/PlayerPrizes";
import { BoardWaits } from "@/components/BoardWaits";
import { prizesForEntrant } from "@/lib/services/player-prizes";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { playerFrameShown } from "@/lib/domain/console-merges";
import { PLAYER_BOARD_CSS } from "@/components/player-board-sheet";

export const metadata = screenMetadata("/me/board");

/**
 * The board, as a player reads it.
 *
 * The same PlayerLeaderboard the public share link renders — one component,
 * so a player checking the app and a spectator following the link cannot be
 * shown different standings.
 *
 * The tournament's own visibility setting still applies. A club that has not
 * published the leaderboard has not published it to its players either, and
 * hiding the tab while leaving the route open would be theatre.
 */
export default async function PlayBoardPage({
  searchParams,
}: {
  searchParams: Promise<{ round?: string }>;
}) {
  const session = await requirePlayingViewer();
  const loaded = await loadEventState(session.eventId);
  if (!loaded) redirect("/");
  /**
   * WHICH ROUND — the picked one, or the board's own. The console leaderboard's
   * picker (Ajay, 2026-09-26), on the player's Board too (2026-09-27): a member
   * of a finished festival whose last round was hand-scored could not see any
   * of the ten rounds before it. `withBoardRound` ignores an id that is not one
   * of this tournament's playing rounds.
   */
  const { round } = await searchParams;
  const state = withBoardRound(loaded, round);
  // The club's own golf words — organizer or organiser (`golf-terms.ts`).
  const register = await golfRegisterForEvent(session.eventId);
  const terms = golfTermsFor(register);
  // What the committee has said, under the heading of every state this screen has: an update is for the
  // field whether or not there is a board to rank yet. See `CommentaryFeed`.
  // The new frame (page 88): the layout's one switch, read here too. Off, everything below is today's markup.
  const calm = playerFrameShown((await headers()).get("x-search") ?? "");
  const said = <CommentaryFeed eventId={session.eventId} organizer={terms.organizer} calm={calm} />;
  /**
   * A TEAM CUP'S BOARD IS THE CUP (2026-09-28): the running score and every
   * session's matches, the same component the console and /live show. The
   * individual rankings underneath a cup are not a competition anybody on the
   * trip is playing. A medal beside it is, and this tab opens on it while it is
   * played (ruling 5 of RD-08, 14 Dec 2026): `defaultBoardIs` says which.
   */
  const cup = await cupBoard(session.eventId);
  const opens = defaultBoardIs(
    boardFactsOf({ stages: loaded.stages, viewedStageType: state.boardStage?.type, roundPicked: state.roundPicked === true, weekReady: false, cupReady: cup.ok }),
  );
  const choices = cup.ok ? cupRounds(loaded.stages) : leaderboardRounds(loaded.stages, loaded.overallRounds, overallIsMatchPoints(loaded));
  const roundPicker =
    choices.length > 1 ? (
      <div className={calm ? "pb-round" : undefined} style={{ display: "flex", alignItems: "center", gap: 8, margin: "0 0 14px", flexWrap: "wrap" }}>
        <span style={{ fontSize: 13, color: "var(--color-neutral-400)" }}>Showing</span>
        <RoundPicker
          rounds={choices}
          activeStageId={opens === "cup" ? OVERALL_VIEW : shownRoundOf(state)}
          label="Which round the board shows"
          style={{ minWidth: 0, maxWidth: "100%" }}
        />
      </div>
    ) : null;
  // And over a round being played that is not in the total, which this tab opens on: what it is, and the total one press away.
  const picker = (
    <>
      {roundPicker}
      {/* No way to a cup that is not set up yet (`cupBoard` has no answer for it). */}
      <OwnResultHeading heading={ownResultHeading(state)} press={cup.ok || !onARoundBesideTheCup(state)} cup={onARoundBesideTheCup(state)} />
    </>
  );
  /**
   * IN THE NEW FRAME, ONE BAND AND ONE ORDER FOR EVERY WAY OUT OF THIS PAGE (page 88, section 2): the round small, "Board", and Rules
   * at the right; then the round's row; then what was said, in its box. The results sheet stands after the board, so its arrival at
   * the finish moves no row. Off, each way out draws its own heading, as today.
   */
  const head = (today: ReactNode, rounds: ReactNode = null, kicker = "") =>
    calm ? (
      <>
        <style dangerouslySetInnerHTML={{ __html: PLAYER_BOARD_CSS }} />
        <div className="pb-band">
          <div>
            {kicker && <small>{kicker}</small>}
            <h1>Board</h1>
          </div>
          <Link href="/me/rules">
            <Icon name="book-open" /> Rules
          </Link>
        </div>
        {rounds}
        {said}
      </>
    ) : (
      today
    );
  const frame = calm ? "pb" : undefined;

  if (!canSeeLeaderboard(settingsOf(state.event), session.viewRole)) {
    return (
      <div className={frame}>
        {head(<><h1 style={{ fontFamily: "var(--font-heading)", fontSize: 22, margin: 0 }}>Board</h1>{said}</>)}
        <p style={{ marginTop: 10, fontSize: 14.5, lineHeight: 1.6, color: "var(--color-neutral-400)" }}>
          The {terms.organizer} hasn&rsquo;t published standings for this tournament yet.
        </p>
        <WayForward
          links={[
            { href: "/me", label: "Back to today", icon: "flag" },
            { href: "/me/card", label: "My card", icon: "cards" },
          ]}
        />
      </div>
    );
  }

  if (opens === "cup" && cup.ok) {
    return (
      <div className={frame}>
        {head(<><h1 style={{ fontFamily: "var(--font-heading)", fontSize: 22, margin: "0 0 10px" }}>Board</h1>{said}{roundPicker}</>, roundPicker)}
        <CupScoreboard board={cup.board} />
        {/* My matches, not "My card": a cup files no card of a player's own. */}
        {/* And once it is decided, the whole cup on one page — the report the
            public board links to, so only where the board is public. */}
        <WayForward
          links={[
            { href: "/me", label: "My matches", icon: "sword" },
            ...(cup.board.verdict.kind !== "open" && isLeaderboardPublic(settingsOf(state.event))
              ? [{ href: `/live/${state.event.shareToken}/report`, label: "Final report", icon: "trophy" }]
              : []),
          ]}
        />
      </div>
    );
  }

  /**
   * WHAT IS BEING PLAYED FOR (Ajay, 2026-10-05: "players can see the prizes
   * only for the tournament/round they are playing"). `prizesForEntrant`
   * returns the list to somebody confirmed in this field and [] to anybody
   * else. Read after the published-standings check above: a winner's name is a
   * result, and a club that has not published its standings has not published
   * who won.
   */
  const prizes = await prizesForEntrant(session.eventId, session.email);

  // A FINISHED TOURNAMENT'S REPORT (2026-10-19): the page its public board
  // links to — so only where the board is public. A casual round has none.
  const reportHref =
    state.event.status === "completed" && !isMatch(state.event.shape) && isLeaderboardPublic(settingsOf(state.event))
      ? `/live/${state.event.shareToken}/report`
      : "";
  const reportLink = reportHref ? (
    <p className={calm ? "pb-sheet" : undefined} style={{ margin: "0 0 14px" }}>
      <Link
        href={reportHref}
        style={{ fontWeight: 600, minHeight: 44, display: "inline-flex", alignItems: "center", color: "var(--color-accent-200)" }}
      >
        Read the final report
      </Link>
    </p>
  ) : null;

  // The round this board shows, and whether IT is stroke-scored — both
  // from the state, which is where the four screens that used to work this
  // out for themselves now agree. See `boardIsStroke`.
  const stage = state.boardStage;
  const holes = holesPlayed(stage?.holes);

  /**
   * NO ROUND, SO NO BOARD — asked before the format, because `boardKind`
   * answers "standard" for a round that does not exist and this screen then
   * ranked the whole field on nothing: every member listed, "not started"
   * across, under "Ranked by net strokes". A member of a tournament their club
   * has only just opened reads that as a competition already under way.
   *
   * The organizer's half of this is #518, on the dashboard's progress tile.
   */
  if (!stage) {
    return (
      <div className={frame}>
        {head(<><h1 style={{ fontFamily: "var(--font-heading)", fontSize: 22, margin: 0 }}>Board</h1>{said}</>)}
        <MoreInfo short="No round yet, so nothing to rank." style={{ marginTop: 10 }}>
          There&rsquo;s no round to play in this tournament yet, so there&rsquo;s nothing to rank.
          The board appears here as soon as there is one.
        </MoreInfo>
        <WayForward
          links={[
            { href: "/me", label: "Back to today", icon: "flag" },
            { href: "/me/events", label: "What my club has on", icon: "calendar-dots" },
          ]}
        />
      </div>
    );
  }

  // The same branch the console leaderboard, Reports and /live make (D8). A
  // player looking at their own board is the last person who should be shown a
  // ranking the app cannot actually compute for this round — they will read it
  // as where they stand.
  // THE ROUND, not only the format (J23): `boardKind` alone sent a four-ball
  // MATCH (a round robin) to the stroke standings table, which the console
  // leaderboard, Reports and /live do not.
  const kind = boardKindOf(state);
  // The round this board shows, as a label: small in the new frame's band, and over the heading of today's board.
  const kicker = shownRoundOf(state) === OVERALL_VIEW ? "Overall" : roundKicker(stage?.description, roundLabel(state.stages, stage?.id ?? "") || stage?.type || "Standings");
  // Its scores cannot be worked out: the words where the table would be, whichever kind of table it is.
  const waits = boardWaitsFor(state);
  if (kind !== "standard") {
    /**
     * A TEAM ROUND HAS A BOARD; IT IS JUST NOT A BOARD OF PLAYERS.
     *
     * This screen used to say "Ask your organizer for the team board" and then
     * print the round's winning side four lines below it, out of
     * `ResultLines` — one screen telling a member to go and ask a human for an
     * answer it was already showing them. Read off the seeded club's foursomes
     * on 2026-09-20.
     *
     * So it shows the sides, through the table the organizer's leaderboard and
     * the public board both render. `canSeeLeaderboard` above still decides
     * whether standings are published at all; this branch is about the format,
     * and a club that has published its standings has published these.
     */
    // The ROUND's card, from the state — `strokeCourseFor` is the resolver
    // every screen that scores a card here goes through, so a round played at
    // another venue or over the back nine is priced off its own card rather
    // than off the tournament's.
    const roundCard = stage ? state.strokeCourseFor(stage.id) : null;
    /**
     * AND THE THREE THAT ARE NOT TEAM ROUNDS AND NOT SCORED BY HAND.
     *
     * Skins, Nassau and Modified Stableford each have a board the organizer
     * can see, and this screen told the player "Ask your organizer for the
     * current standings" — the same dead end the team branch above had until
     * 2026-09-20, for the same reason: the refusal was written when there was
     * nothing to show, and stayed after there was.
     */
    const points =
      stage && roundCard && !waits
        ? kind === "skins"
          ? {
              kind,
              net: stage.scoringBasis !== "gross",
              board: await skinsBoard(
                state.event.id,
                stage.id,
                holes,
                stage.scoringBasis !== "gross",
                roundCard.holeDifficulty,
              ),
            }
          : kind === "nassau"
            ? { kind, rows: await nassauBoard(state.event.id, stage.id) }
            : kind === "modified-stableford"
              ? {
                  kind,
                  rows: await modifiedStablefordOn(state),
                }
              : null
        : null;
    const sides =
      kind === "team" && stage && roundCard && !waits
        ? await teamStandings(
            state.event.id,
            stage.id,
            stage.format,
            roundCard.pars,
            roundCard.holeDifficulty,
            stage.scoringBasis,
            stage.handicapAllowance,
            stage.allowanceWeights,
            stage.countBest,
          )
        : null;
    // Whose own match may offer "Add the nines" (QS2): the viewer's row, found as
    // `me` is below, by the guest pass's entry or the registration email.
    const ownId = state.players.find((p) =>
      session.guest ? p.id === session.guest.playerId : !!session.email.trim() && p.email.trim().toLowerCase() === session.email.trim().toLowerCase(),
    )?.id;
    // A round robin of team matches is decided on the matches, not the cards:
    // the same table the console leaderboard and /live draw.
    const matchRows =
      kind === "team-match" && stage
        ? await teamMatchBoard(
            state.event.id,
            stage.id,
            stage.format,
            stage.handicapAllowance,
            holes,
            stage.allowanceWeights,
          )
        : null;
    // The pairs' total over the event's team rounds — the board the organizer
    // and the public link show above the round, so a member reads it too.
    const pairs = sides ? await eventPairTotals(state) : null;
    return (
      <div className={frame}>
        {head(<><h1 style={{ fontFamily: "var(--font-heading)", fontSize: 22, margin: "0 0 10px" }}>Board</h1>{said}{reportLink}{picker}</>, picker, kicker)}
        {kind === "manual" ? (
          // No "when it's settled": also shown on a finished tournament.
          <MoreInfo short="Scored by hand — no board for this round." style={{ marginTop: 10 }}>
            This round is scored by hand, so there is no board for it here — the committee works out the result.
          </MoreInfo>
        ) : waits ? (
          <BoardWaits words={waits} />
        ) : (
        <p style={{ marginTop: 10, fontSize: 14.5, lineHeight: 1.6, color: "var(--color-neutral-400)" }}>
          {kind === "team-match"
            ? TEAM_MATCH_BOARD_NOTE
            : kind === "team"
              ? `This round ranks sides rather than players. ${teamBoardNote(
                  stage?.format ?? "",
                  sides?.length ?? 0,
                  weekBasis(stage?.scoringBasis, stage?.format),
                )}`
              : points?.kind === "skins"
                ? SKINS_NOTE(points.net)
                : points?.kind === "nassau"
                  ? NASSAU_NOTE
                  : points?.kind === "modified-stableford"
                    ? MOD_STABLEFORD_NOTE
                    : `This round is scored a different way. Ask your ${terms.organizer} for the current standings.`}
        </p>
        )}
        {points && (
          <div style={{ marginTop: 14 }}>
            {points.kind === "skins" ? (
              <SkinsStandingsTable board={points.board} roundClosed={stage?.closedAt != null} />
            ) : points.kind === "nassau" ? (
              <NassauMatches
                rows={points.rows}
                roundClosed={stage?.closedAt != null}
                playerWords
                // Their own match only: the same Final result form (QS2).
                addNines={ownId ? { href: (matchId) => `/me/match?m=${encodeURIComponent(matchId)}`, onlyFor: ownId } : undefined}
              />
            ) : (
              <ModifiedStablefordTable rows={points.rows} />
            )}
          </div>
        )}
        {matchRows && (
          <div style={{ marginTop: 14 }}>
            <TeamMatchLeaderboard
              format={stage?.format ?? ""}
              rows={matchRows}
              system={isLeaguePointsSystem(state.event.leaguePoints) ? state.event.leaguePoints : "match"}
            />
          </div>
        )}
        {sides && (
          <div style={{ marginTop: 14 }}>
            {pairs && <PairTotalsTable totals={pairs} />}
            <TeamStandingsTable
              basis={weekBasis(stage?.scoringBasis, stage?.format)}
              rows={sides}
              roundClosed={stage?.closedAt != null}
            />
          </div>
        )}
        <TotalNote note={await totalNoteOf(state)} />
        {/* THE RESULT STILL BELONGS HERE (2026-09-19). A team round or a round
            scored by hand has no player ranking — which is why this branch
            exists — and that is exactly the day whose result a member cannot
            work out for themselves. Walked on the seeded club's foursomes:
            the board refused, the card refused, and nothing anywhere said who
            had won.

            Not in the branch above it: a club that has not PUBLISHED its
            standings has not published them, and listing each round's winner
            underneath would be the app overruling that. This branch is about
            the format, not about what the club has chosen to show. */}
        <ResultLines lines={await resultLinesFor(state)} kind={state.event.playKind} register={register} />
        {calm && reportLink}
        <PlayerPrizes prizes={prizes} />
        <WayForward
          links={[
            { href: "/me", label: "Back to today", icon: "flag" },
            { href: "/me/card", label: "My card", icon: "cards" },
          ]}
        />
      </div>
    );
  }

  /**
   * THE DRAW, WHICH NO SCREEN A MEMBER COULD OPEN USED TO SHOW.
   *
   * A knockout's results live on the bracket, and the bracket was console
   * only: the seeded Summer Knockout's player board printed the qualifying
   * match points and "Round 2 · Not settled yet" with a semi-final to play,
   * and nothing anywhere in the player app said who was still in. Walked as a
   * player on 2026-09-26.
   *
   * After the standings when there was a qualifying round, since those are
   * how the draw was seeded; INSTEAD of them when the knockout is the first
   * round, where the match-points table ranks everybody on nothing — the fault
   * #633 fixed on the console leaderboard.
   */
  // Which row is theirs, by the registration email — the same linkage every
  // score guard uses, rather than matching on a name two people can share.
  const me = state.players.find(
    // A guest by the pass's own entry, never by an address: "" would match every
    // entry made without one (the byAddress("") hazard, J39/J40).
    (p) => (session.guest ? p.id === session.guest.playerId : !!session.email.trim() && p.email.trim().toLowerCase() === session.email.trim().toLowerCase()),
  );

  const knockoutAt = state.stages.findIndex((s) => isKnockoutRound(s.type));
  const koStage = knockoutAt >= 0 ? state.stages[knockoutAt] : null;
  const playByDates = parsePlayBy(koStage?.knockoutPlayBy);
  const { locale } = await formattingForEvent(state.event.id);
  const draws = (knockoutAt >= 0 ? seededDraws(state, drawnDraws(state.brackets)) : []).map((d) => ({
    ...d,
    playBy: roundPlayBy(d.view, playByDates, state.today, locale),
  }));
  const straightKnockout = knockoutAt === 0 && isKnockoutRound(stage.type);
  const knockoutResults = draws.length > 0 ? await bracketResults(state.event.id) : {};
  /*
   * THE PLAYER OPENS ON THEIR OWN TIE (the panel, 2026-10-23): who they play,
   * the strokes, the play-by date and where a win takes them — then the draw,
   * opened on the section that holds them, with "You" beside their name.
   */
  const tieCard =
    me && koStage
      ? myTieCard({
          draws,
          playerId: me.id,
          results: knockoutResults,
          dates: playByDates,
          today: state.today,
          locale,
          net: isNetBasis(koStage.scoringBasis),
          playing: (id) => state.strokeHandicapFor(id, koStage.id),
        })
      : null;
  const drawSection =
    draws.length > 0 ? (
      <>
        {tieCard && <MyKnockoutTie {...tieCard} />}
        <TheDraw draws={draws} results={knockoutResults} me={me?.id ?? ""} printTitle={state.event.name} locale={locale} />
      </>
    ) : null;

  const rows = standingRows(state);
  // The day's own result, round by round — see services/tournament-result.ts.
  const lines = await resultLinesFor(state);

  return (
    <div className={frame}>
      {head(<>
      <div
        style={{
          // 13px, the label floor (2026-10-06); it was 11.
          fontSize: 13,
          fontWeight: 700,
          letterSpacing: "0.09em",
          textTransform: "uppercase",
          color: "var(--color-neutral-400)",
        }}
      >
        {/* A LABEL SLOT, so it takes the description only where that reads as
            a label. Demo Cup's is a whole sentence and arrived here upper-cased
            across two lines above a heading saying "Board". See roundKicker. */}
        {kicker}
      </div>
      {/* "Board", the word on the tab the player just tapped.
          This screen called itself "Board" in both of its refusal states and
          "Leaderboard" here, so the same page had two names depending on what
          it could show. Its sibling tabs both use their tab's own word — "My
          card", "Rules" — so this was also the one breaking the app's own
          convention. The kicker above already names the round, which is the
          part a player actually needs. */}
      {/* The heading, and Rules beside it — Rules left the tab bar for Events
          (2026-09-19), and "how are ties broken?" is a question the board
          raises. */}
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, margin: "6px 0 18px" }}>
        <h1 style={{ fontFamily: "var(--font-heading)", fontSize: 24, margin: 0 }}>Board</h1>
        <Link
          href="/me/rules"
          style={{ fontSize: 13, fontWeight: 600, color: "var(--color-accent-200)", display: "inline-flex", alignItems: "center", gap: 4, minHeight: 44 }}
        >
          <Icon name="book-open" /> Rules
        </Link>
      </div>
      {said}
      {reportLink}

      {picker}
      </>, picker, kicker)}

      {/* WHAT HAPPENED, ROUND BY ROUND (2026-09-19). A day with more than one
          round is more than one result — a team nine, a pairs match and a
          medal — and until now a member had to visit each board and remember.
          Headed with whatever the club called this one: "Outing result",
          "League result". Only where there is more than one round, because on
          a single-round medal the board below IS the result. */}
      <ResultLines lines={lines} kind={state.event.playKind} register={register} />

      {straightKnockout ? (
        drawSection ?? (
          <p style={{ marginTop: 10, fontSize: 14.5, lineHeight: 1.6, color: "var(--color-neutral-400)" }}>
            The draw appears here as soon as your {terms.organizer} makes it.
          </p>
        )
      ) : (
        <>
          {waits ? (
            <BoardWaits words={waits} />
          ) : (
          <PlayerLeaderboard
            // A round picked is another board: in the new frame it is drawn afresh, never held under a working left open.
            key={calm ? shownRoundOf(state) : undefined}
            calm={calm}
            isStroke={state.boardIsStroke}
            isStableford={boardIsStableford(state)}
            rows={rows}
            holes={holes}
            youId={me?.id ?? ""}
            // What the column actually measures, from the same place the board
            // totals it — the state now says, rather than the screen assuming.
            unit={state.boardIsStroke ? state.strokeUnitLabel : "match points"}
            // Why the cut line falls where it does. The player on the wrong side
            // of it is the one person who most needs that sentence, and it was
            // rendered only on the organizer's console.
            cutNote={cutLineNote(state) ?? ""}
          />
          )}
          <TotalNote note={await totalNoteOf(state)} />
          {drawSection}
        </>
      )}
      {calm && reportLink}
      <PlayerPrizes prizes={prizes} />
    </div>
  );
}

