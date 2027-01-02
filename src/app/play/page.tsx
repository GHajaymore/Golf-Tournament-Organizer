import { COURSE_REF } from "@/lib/services/course-resolution";
import { prisma } from "@/lib/db";
import { cardKey, numberOfANewCard } from "@/lib/domain/save-order";
import { sideNamesOf } from "@/lib/services/side-names";
import { getPlaySession, type PlaySession } from "@/lib/play-auth";
import { NOT_IN_THIS_ROUND, playEndedWords } from "@/lib/play-ended";
import { playStatusForScreen } from "@/lib/services/play-status-screen";
import { PlaySuspendedBanner } from "@/components/PlaySuspendedBanner";
import { SuspensionAlarm } from "@/components/SuspensionAlarm";
import { settingsOf, loadEventState } from "@/lib/services/tournament";
import { allowsAutoConfirm, isLeaderboardPublic, mayOpenBoard } from "@/lib/tournament-settings";
import { playerEntryRefusal, roundScoring, ORGANIZER_KEEPS_THIS_ROUND } from "@/lib/domain/round-scoring";
import { keeperFor, groupTitleFor } from "@/lib/services/group-keeping";
import { effectiveScoreStatus } from "@/lib/services/tournament";
import { matchIsOver } from "@/lib/domain/match";
import { standingInWords } from "@/lib/domain/match-started-from";
import { sidesAgree, matchSidesOf, endCheckRule } from "@/lib/services/attestation";
import type { GroupKeepingView, EndCheckView } from "@/components/PlayGroupKeeping";
import type { GroupPartner } from "@/components/GroupScoring";
import { courseForRound, cardForStage } from "@/lib/services/course-resolution";
import { firstHoleOf } from "@/lib/domain/hole-number";
import { brandForEvent, formattingForEvent, golfTermsForEvent } from "@/lib/services/organization";
import { zoneOfEvent } from "@/lib/services/club-clock";
import { matchCardFor, matchStrokeCardFor } from "@/lib/services/match-card";
import { matchStartsFor } from "@/lib/services/match-start";
import type { HoleResult } from "@/lib/domain/types";
import { matchKeptBy } from "@/lib/domain/match-kept-by";
import { oneCardPerSide } from "@/lib/domain/team-entry";
import { PlayClient } from "@/components/PlayClient";
import { playerFrameShown } from "@/lib/domain/console-merges";
import { DistanceUnitProvider } from "@/components/DistanceUnitProvider";
import { distanceUnitFor } from "@/lib/services/round-card";
import { NOINDEX } from "@/lib/site";
import { holeStrokesReceived } from "@/lib/domain/stroke";
import { isHeadToHead } from "@/lib/stage-types";
import { needsTeams } from "@/lib/formats";
import { signsCards } from "@/lib/tournament-shape";
import { cardOpensAsDrawn } from "@/lib/domain/card-approval";
import { skinsRoundClosed } from "@/lib/domain/skins";
import { answersOf, figuresOf, keptCard, type KeptHole } from "@/lib/domain/phone-card";
import { cardRevision } from "@/lib/domain/pending-card";
import { storedPickUpMarks } from "@/lib/domain/pick-up-mark";
import { expiryNotice, expiryShort, hoursLeft } from "@/lib/domain/round-expiry";
import { casualKeepRefusalFor } from "@/lib/services/close-terms";
import { holesPlayed } from "@/lib/domain/handicap";
import { cutFeederName, toldCutField } from "@/lib/services/stroke-cut";
import { lineupHidden } from "@/lib/domain/cup-lineup";
import { sidesOf } from "@/lib/domain/drawn-as-seen";
import { isMatch } from "@/lib/tournament-shape";
import { CourseChosenNote } from "@/components/CourseChosenNote";
import { courseChosenNotes } from "@/lib/services/course-chosen-notes";

/**
 * The Round Code surface.
 *
 * Outside the (app) group on purpose: someone here holds a code, not an
 * account, so there is no sidebar, no role and nothing from the organizer
 * console. They can see their own match for one round and report its score.
 */

export const dynamic = "force-dynamic";

// Reached with a Round Code, and it renders the field's names once redeemed.
export const metadata = { title: "Enter your score", robots: NOINDEX };

export default async function PlayPage({ searchParams }: { searchParams: Promise<{ m?: string; stepper?: string; build?: string }> }) {
  const session = await getPlaySession();

  // Out of the field since they opened their card: said, with what to do, above the box for another code.
  if (!session && (await playEndedWords()) === NOT_IN_THIS_ROUND) {
    return (
      <>
        <p role="status" data-testid="play-left-the-field" style={{ maxWidth: 560, width: "calc(100% - 32px)", margin: "16px auto 0", fontSize: 15, lineHeight: 1.5 }}>
          {NOT_IN_THIS_ROUND}
        </p>
        <PlayClient stage="code" />
      </>
    );
  }
  // No session yet — show the code prompt.
  if (!session) return <PlayClient stage="code" />;

  /**
   * PLAY SUSPENDED, ON A ROUND CODE TOO (2026-11-14, safety sweep G-1; Rule
   * 5.7a). This page is the phone a group's scorer keeps the whole group's card
   * on, and the door a player with no email is sent to — and it drew no banner
   * and sounded no siren, so a group could play on through lightning. The
   * banner and the siren's poll both ask `playStatusForScreen("play")`, the
   * round this phone's code opened, so they cannot disagree.
   *
   * The banner's slot is always the first child, drawn or `false`, so a
   * refresh that adds or removes it never remounts the card below it and a
   * score being typed is kept.
   */
  const status = await playStatusForScreen("play");
  const organizer = status.suspended && status.eventId ? (await golfTermsForEvent(status.eventId)).organizer : undefined;
  return (
    <>
      {status.suspended ? (
        <section
          aria-label="Play suspended"
          // `calc` keeps the page's 16px gutter on a phone: /play's padding is inside its <main>, and this sits above it.
          style={{ maxWidth: 560, width: "calc(100% - 32px)", margin: "16px auto 0" }}
        >
          <PlaySuspendedBanner status={status} organizer={organizer} />
        </section>
      ) : (
        false
      )}
      <SuspensionAlarm screen="play" suspended={status.suspended} />
      {/* Awaited here rather than drawn as an async child, so the page is one finished tree — as the
          audit tests that render it (`renderToStaticMarkup(await PlayPage(…))`) need. */}
      {await playRound({ session, searchParams })}
    </>
  );
}

/** Every match of the round with its pair, by id and nothing else of it (`MatchesOnThePage`). */
async function pairsOf(stageId: string) {
  const matches = await prisma.match.findMany({ where: { stageId }, select: { id: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true }, orderBy: { id: "asc" } });
  return matches.map((m) => ({ id: m.id, seen: sidesOf(m) }));
}

async function playRound({ session, searchParams }: { session: PlaySession; searchParams: Promise<{ m?: string; stepper?: string; build?: string }> }) {
  /**
   * EVERY MATCH THIS PLAYER HAS IN THE ROUND, not an arbitrary one.
   *
   * A round robin draws one player into several matches inside one round, and
   * this was `findFirst` with no ordering — so the database chose which one a
   * code holder could score, and the others were unreachable. Found by the
   * player-side audit of 2026-09-19. Now they are listed in a stable order,
   * `?m=` picks one, and the rest are offered as links. Only this player's
   * own matches are ever looked up, so a forged `m` finds nothing and falls
   * back to the first — and the save re-checks membership regardless.
   */
  const { m: pickedMatch, stepper, build } = await searchParams;
  const frame = playerFrameShown(`?stepper=${stepper}&build=${build}`);
  /**
   * AND THE SIDES THIS PLAYER IS ON IN THIS ROUND (2026-10-16).
   *
   * A four-ball or foursomes match is stored between two SIDES, with both
   * player columns empty, so the lookup below found nothing for a pair and a
   * cup's four-ball partner was told they had no match — while
   * `savePlayMatchHoles` has always let a member of either side save it. The
   * page now asks the same question the save asks.
   */
  const mySides = (
    await prisma.teamMember.findMany({
      where: { playerId: session.playerId, team: { stageId: session.stageId } },
      select: { teamId: true },
    })
  ).map((t) => t.teamId);
  const [event, drawn, codeStage] = await Promise.all([
    prisma.event.findUnique({ where: { id: session.eventId }, include: COURSE_REF }),
    prisma.match.findMany({
      where: {
        stageId: session.stageId,
        OR: [
          { playerAId: session.playerId },
          { playerBId: session.playerId },
          ...(mySides.length ? [{ teamAId: { in: mySides } }, { teamBId: { in: mySides } }] : []),
        ],
      },
      orderBy: { id: "asc" },
    }),
    prisma.stage.findUnique({ where: { id: session.stageId }, select: { type: true, courseId: true, lineupPublished: true, accessCode: true, format: true, scoreInput: true, scoringBasis: true, matchKeptBy: true, scoreKeeping: true, endCheck: true } }),
  ]);
  /**
   * WHO KEEPS THIS PLAYER'S GROUP (2026-11-05, sprint 2 part B, phase 2) — on
   * a round kept by ONE SCORER PER GROUP; null on a round where each player
   * keeps their own, and on a tournament round whose draw is not published yet
   * (`groupKeyFor`: no published draw, no groups). The phone that keeps it
   * enters the group's scores; every other phone follows it read-only.
   */
  const keeping = codeStage && roundScoring(codeStage).scoreKeeping === "group" ? await keeperFor(session.eventId, session.stageId, session.playerId) : null;
  const iKeep = keeping?.keeper?.playerId === session.playerId;
  /**
   * THE SCORER KEEPS EVERY MATCH IN THE GROUP, not only their own: a tee group
   * of four singles players is two matches on one phone (`keeperGate` lets
   * the scorer write each). Offered beside their own, as a round robin's are.
   */
  const groupMates = iKeep && keeping ? keeping.members.filter((id) => id !== session.playerId) : [];
  const mateSides = groupMates.length
    ? (await prisma.teamMember.findMany({ where: { playerId: { in: groupMates }, team: { stageId: session.stageId } }, select: { teamId: true } })).map((t) => t.teamId)
    : [];
  const groupDrawn = groupMates.length
    ? await prisma.match.findMany({
        where: {
          stageId: session.stageId,
          NOT: { id: { in: drawn.map((m) => m.id) } },
          OR: [
            { playerAId: { in: groupMates } },
            { playerBId: { in: groupMates } },
            ...(mateSides.length ? [{ teamAId: { in: mateSides } }, { teamBId: { in: mateSides } }] : []),
          ],
        },
        orderBy: { id: "asc" },
      })
    : [];
  // A cup lineup the organizer has not announced is nobody's match yet.
  const myMatches = codeStage && lineupHidden(codeStage) ? [] : [...drawn, ...groupDrawn];
  const match = myMatches.find((x) => x.id === pickedMatch) ?? myMatches[0] ?? null;
  if (!event) return <PlayClient stage="code" />;

  const settings = settingsOf(event);
  // The board a code holder may open: the public one where the organizer made it public, and otherwise
  // `/play/board` — their own door, behind this session — unless the board is kept to staff.
  const boardHref =
    isLeaderboardPublic(settings) && event.shareToken
      ? `/live/${event.shareToken}`
      : mayOpenBoard(settings, "code-holder")
        ? "/play/board"
        : undefined;
  const brand = await brandForEvent(event.id);
  // Every screen below lists what this phone kept that the club did not take, one with no match too: the match may be gone.
  // With it, which copies still on the phone have no card to send them: the matches this phone keeps, one not to be shown yet
  // too, and the round's matches as they are drawn now. No list of a lineup not announced: whoever holds the page could read it.
  const keptCards = {
    reader: { door: "code" as const, eventId: session.eventId, stageId: session.stageId, playerId: session.playerId },
    zone: await zoneOfEvent(event.id),
    locale: (await formattingForEvent(event.id)).locale,
    mine: [...drawn, ...groupDrawn].map((m) => m.id),
    offered: codeStage && lineupHidden(codeStage) ? null : { matches: await pairsOf(session.stageId) },
    // The scorer's card has the whole group's. A phone that follows holds none to send, so the group's are not its to send either.
    cards: { stageId: session.stageId, drawn: keeping ? [session.playerId, ...keeping.members] : [session.playerId] },
  };
  /**
   * This round's course was chosen after it was scored, and his own strokes or his own match moved with it: said over his card.
   * Never in a casual round, which is asked for its course before its first score and is read here on every save.
   */
  const courseChosen = async (roundCourseId: string | null, mine: (typeof drawn)[number] | null) => {
    const lines = isMatch(event.shape)
      ? []
      : await courseChosenNotes({ eventId: event.id, stageId: session.stageId, roundCourseId, playerId: session.playerId, match: mine });
    if (lines.length === 0) return null;
    return (
      <div style={{ maxWidth: 560, width: "calc(100% - 32px)", margin: "16px auto 0" }}>
        <CourseChosenNote lines={lines} />
      </div>
    );
  };
  /**
   * That this round is temporary, worded for somebody who cannot keep it.
   *
   * `keepRound` is staff-only, and the people on this surface are precisely
   * the ones who are not staff — a fourball's other three players, here on a
   * Round Code with no account. So the sentence names the remedy they have,
   * which is to ask whoever set the round up.
   *
   * `hoursLeft` is null for every tournament that has ever existed, and
   * `expiryNotice` returns "" on null, so nothing mounts outside a casual
   * round.
   */
  const keepRefusal = hoursLeft(event) === null ? null : await casualKeepRefusalFor(event.id);
  const expiry = expiryNotice(hoursLeft(event), false, keepRefusal);
  // One line, the sentence above behind its ⓘ — what the host reads too.
  const expiryLine = expiryShort(hoursLeft(event), false);

  /**
   * THE CLUB IS KEEPING THE CARDS, SO THIS PHONE OFFERS NOTHING TO PRESS
   * (2026-10-24).
   *
   * Under "Can players enter scores?: Organizers and assistants only" every save this
   * surface makes is refused — the one gate, `playerEntryRefusal`, in each
   * writer of actions/play.ts — and this page drew the card and the match
   * buttons anyway. A player tapped a hole and was told afterwards that the
   * card would not save. A refusal is said where the press was; better still,
   * the press is never offered. The same function the server refuses by, asked
   * before any card or match is drawn, so the two cannot disagree — and since
   * 2026-11-05 it asks the ROUND too: "Organizer only (paper cards)" on this
   * round alone draws the same screen, worded for the round.
   */
  const refused = playerEntryRefusal(settings, codeStage);
  if (refused) {
    const terms = await golfTermsForEvent(event.id);
    // A match is opened as its group, by either side: headed by the match, as
    // drawn, never by whichever of its players the session happens to hold.
    const kept = match ? (await matchCardFor({ match })).match : null;
    return (
      <PlayClient
        boardHref={boardHref}
        sessionCode={codeStage?.accessCode ?? ""}
        expiryNotice={expiry}
        keptCards={keptCards}
        expiryShort={expiryLine}
        stage="staff-kept"
        staffKeptRound={refused === ORGANIZER_KEEPS_THIS_ROUND}
        organizer={terms.organizer}
        brand={brand}
        playerName={kept ? `${kept.aName} v ${kept.bName}` : session.playerName}
        eventName={event.name}
        roundLabel={session.roundLabel}
      />
    );
  }

  /**
   * THE GROUP, NAMED, for the line above the card (`KeepingBar`): who is in
   * it, who keeps it, and — on this phone, when it is the keeper — the epoch
   * every save carries, so a phone that was taken over is refused in words.
   */
  const memberNames = keeping
    ? new Map(
        (await prisma.player.findMany({ where: { eventId: event.id, id: { in: keeping.members } }, select: { id: true, name: true } })).map(
          (p) => [p.id, p.name] as const,
        ),
      )
    : new Map<string, string>();
  const groupTitle = keeping ? await groupTitleFor(event.id, session.stageId, keeping.groupKey) : "";
  const groupView = (cards?: Record<string, KeptHole[]>): GroupKeepingView | undefined =>
    keeping
      ? {
          title: groupTitle,
          me: session.playerId,
          members: keeping.members.map((id) => ({ id, name: memberNames.get(id) ?? "" })),
          keeperId: keeping.keeper?.playerId ?? null,
          keeperName: keeping.keeper?.name ?? "",
          epoch: iKeep ? keeping.keeper?.epoch ?? null : null,
          ...(cards ? { cards } : {}),
        }
      : undefined;
  // The end-of-round check (`Stage.endCheck`): the other side confirms a match, each player their own card.
  const checkOn = codeStage ? roundScoring(codeStage).endCheck === "on" : false;

  if (!match) {
    /**
     * NO MATCH IS NOT THE SAME AS NOTHING TO DO.
     *
     * A medal has no draw, so every player on a stroke-play round arrived here
     * and was told "you don't have a match scheduled in this round of X. Check
     * with your organizer" — a sentence about a draw problem that does not
     * exist, on a round that is scored from a card.
     *
     * It matters because the charity-day template turns exactly this on:
     * `scoreEntryBy: "players"` with a Round Code, so a roster of names can
     * score without accounts. Walked on 2026-09-10: the code redeemed, the
     * field listed, the player tapped their name, and the flow ended there.
     *
     * So the round decides which surface this is. A round that draws nobody
     * against anybody gets a card; "no match" is kept for a round that DOES
     * draw pairings and simply has none for this player, where the original
     * sentence is exactly right and the organizer really is who to ask.
     */
    const cardStage = await prisma.stage.findUnique({
      where: { id: session.stageId },
      // `format` too: a Modified Stableford round is won on points whatever the
      // basis says, and `cardTotals` needs the format to know that.
      // `closedAt`: a closed round scores a blank as the board does (`blankHolePoints`).
      // `cleared`: the number a card nobody has begun starts from, where a Clear took the one before it (`numberOfANewCard`).
      select: { id: true, type: true, holes: true, nine: true, scoringBasis: true, format: true, courseId: true, closedAt: true, cleared: true },
    });

    /**
     * A SIDE'S ROUND IS KEPT ON ONE PHONE (2026-10-07).
     *
     * A four-ball or foursomes is scored side by side, and this surface keeps
     * a player's own card or their own match — never a side's. Somebody who
     * had a code for one was told "you don't have a match scheduled in this
     * round of Ann & Bea v Cat & Dot": a round they were standing in. The
     * casual round screen no longer hands the code out for these formats;
     * this is the true sentence for anyone who has one anyway.
     */
    if (cardStage && needsTeams(cardStage.format)) {
      return (
        <PlayClient
          boardHref={boardHref}
          sessionCode={codeStage?.accessCode ?? ""}
          expiryNotice={expiry}
          keptCards={keptCards}
          expiryShort={expiryLine}
          stage="no-match"
          sideRound={cardStage.format}
          brand={brand}
          playerName={session.playerName}
          eventName={event.name}
          roundLabel={session.roundLabel}
        />
      );
    }

    // A round a cut was made into: whoever it left out has no card to keep, and `savePlayCard` refuses one.
    const cutField = cardStage ? await toldCutField(event.id, cardStage.id) : null;
    if (cardStage && cutField && !cutField.has(session.playerId)) {
      return (
        <PlayClient
          boardHref={boardHref}
          sessionCode={codeStage?.accessCode ?? ""}
          expiryNotice={expiry}
          keptCards={keptCards}
          expiryShort={expiryLine}
          stage="no-match"
          missedCutAfter={await cutFeederName(event.id, cardStage.id)}
          brand={brand}
          playerName={session.playerName}
          eventName={event.name}
          roundLabel={session.roundLabel}
        />
      );
    }

    if (cardStage && !isHeadToHead(cardStage.type)) {
      const roundVenue = cardStage.courseId
        ? await prisma.course.findUnique({ where: { id: cardStage.courseId } })
        : null;
      // The same chain the console reads, narrowed to the holes this round is
      // played over — so the card on the phone and the card the save is scored
      // against are the same nine.
      const resolved = courseForRound(roundVenue, event);
      const roundCard = resolved ? cardForStage(resolved, cardStage) : null;

      // The card as already returned. Opening blank and then saving would
      // erase a round somebody entered on the ninth tee.
      const existing = await prisma.scorecard.findFirst({
        where: { eventId: event.id, stageId: cardStage.id, playerId: session.playerId },
        select: { strokes: true, pickUpMarks: true, status: true, writeNo: true, certifiedBy: true, certifiedAt: true },
      });
      const holeCount = holesPlayed(cardStage.holes);
      // Each hole's figure with what was said of it, so a pick-up opens as one and a score as a score.
      const keptOf = (row: { strokes: string; pickUpMarks: string | null } | null | undefined): KeptHole[] => {
        let strokes: (number | null)[] = [];
        try {
          const v = JSON.parse(row?.strokes ?? "[]") as unknown;
          strokes = Array.isArray(v) ? v.map((x) => (typeof x === "number" ? x : null)) : [];
        } catch {
          strokes = [];
        }
        return keptCard(strokes, storedPickUpMarks(row?.pickUpMarks, holeCount), holeCount);
      };
      const entered = keptOf(existing);

      /**
       * THE SHOTS THIS ROUND ACTUALLY ALLOCATES THIS PLAYER.
       *
       * Read through `loadEventState`, whose `strokeHandicapFor` is the one
       * resolver — it puts a committee override and the value frozen by the
       * first card ahead of the roster figure, and it returns a PLAYING
       * handicap with the round's allowance already applied.
       *
       * Deliberately not rebuilt from `player.handicap` here. `stroke.ts` and
       * the console's entry screen both record what that costs, in the same
       * words: a card printing a net and a Stableford total derived from the
       * raw index while the dots beside them came from the resolved figure,
       * "three to five strokes apart on the same screen, and one stroke apart
       * at minimum, since Stroke Play carries a 95% allowance". This surface
       * had no totals at all to be wrong, which is why it was never caught.
       *
       * It costs a full state load on a phone. That is the price of the card
       * in somebody's hand agreeing with the board they are on.
       */
      const cardState = await loadEventState(event.id);
      const playing = cardState?.strokeHandicapFor(session.playerId, cardStage.id) ?? 0;
      const shots = roundCard
        ? Array.from({ length: holeCount }, (_, h) =>
            holeStrokesReceived(playing, roundCard.strokeIndex[h] ?? 18, holeCount),
          )
        : [];

      /**
       * THE GROUP'S CARDS (2026-11-05, phase 2): the scorer keeps every card
       * in the group on this one phone (`GroupScoring`, each partner's shots
       * resolved here as the holder's are), and a following phone reads them.
       */
      const mates = keeping && keeping.members.length > 1 ? keeping.members : [];
      const mateCards = mates.length
        ? await prisma.scorecard.findMany({
            where: { eventId: event.id, stageId: cardStage.id, playerId: { in: mates } },
            select: { playerId: true, strokes: true, pickUpMarks: true, status: true, writeNo: true },
          })
        : [];
      const cardsByPlayer: Record<string, KeptHole[]> = Object.fromEntries(
        mates.map((id) => [id, keptOf(mateCards.find((c) => c.playerId === id))]),
      );
      const partners: GroupPartner[] = iKeep
        ? mates
            .filter((id) => id !== session.playerId)
            .map((id) => {
              const theirs = cardState?.strokeHandicapFor(id, cardStage.id) ?? 0;
              return {
                id,
                name: memberNames.get(id) ?? "",
                strokes: cardsByPlayer[id] ?? [],
                revision: "",
                writeNo: mateCards.find((c) => c.playerId === id)?.writeNo ?? numberOfANewCard(cardStage.cleared, cardKey({ playerId: id })),
                status: mateCards.find((c) => c.playerId === id)?.status,
                shots: roundCard
                  ? Array.from({ length: holeCount }, (_, h) => holeStrokesReceived(theirs, roundCard.strokeIndex[h] ?? 18, holeCount))
                  : [],
              };
            })
        : [];
      const ownComplete = figuresOf(entered).filter((h) => h !== null && h > 0).length >= holeCount;
      const signsHere = signsCards(event.shape);
      const cardCheck: EndCheckView | undefined = signsHere
        ? { kind: "card", drawnFor: { stageId: session.stageId, playerId: session.playerId }, revision: cardRevision(answersOf(entered)), complete: ownComplete, status: existing?.status ?? "entered", disputable: checkOn }
        : undefined;

      return (
        // This card's distances in its own course's unit.
        <DistanceUnitProvider unit={await distanceUnitFor(resolved, event.organizationId)}>
        {await courseChosen(cardStage.courseId, null)}
        <PlayClient
          boardHref={boardHref}
          sessionCode={codeStage?.accessCode ?? ""}
          expiryNotice={expiry}
          keptCards={keptCards}
        expiryShort={expiryLine}
          stage="card"
          frame={frame}
          stageId={session.stageId}
          playerId={session.playerId}
          brand={brand}
          playerName={session.playerName}
          eventName={event.name}
          roundLabel={session.roundLabel}
          submitWhole={settings.scoreEntryWindow === "after"}
          holes={holeCount}
          pars={roundCard?.pars ?? []}
          yards={roundCard?.yards ?? []}
          strokeIndex={roundCard?.strokeIndex ?? []}
          firstHole={firstHoleOf(roundCard)}
          card={entered}
          cardWriteNo={existing?.writeNo ?? numberOfANewCard(cardStage.cleared, cardKey({ playerId: session.playerId }))}
          /* Signed already (or approved): the card opens saying so, not offering to be signed again
             (2026-10-21 — found by the first browser test to certify a card by code). */
          signed={existing?.status === "certified" || existing?.status === "approved"}
          flagged={existing?.status === "disputed"}
          certifiedOpens={cardOpensAsDrawn(existing, { staffApproves: !allowsAutoConfirm(settings), roundClosed: skinsRoundClosed(cardStage, event), now: new Date() })}
          /* How the round is scored, so the card reports the figure it is won
             on. A Stableford showed gross and to-par — the two numbers the
             format exists to stop a first-timer reading. */
          scoringBasis={cardStage.scoringBasis}
          roundFormat={cardStage.format}
          // Closed, or the event completed: a blank then scores as the board scores it (`blankHolePoints`).
          roundOver={skinsRoundClosed(cardStage, event)}
          shots={shots}
          /* Whether a signed card then waits for a committee. A casual round is
             set to player confirmation because there is not one. */
          staffApproves={!allowsAutoConfirm(settings)}
          // A casual card is never signed — `signsCards`.
          signs={signsHere}
          voiceEntry={settings.voiceEntry}
          group={groupView(mates.length ? cardsByPlayer : undefined)}
          partners={partners}
          endCheck={cardCheck}
        />
        </DistanceUnitProvider>
      );
    }

    return (
      <PlayClient
        boardHref={boardHref}
        sessionCode={codeStage?.accessCode ?? ""}
        expiryNotice={expiry}
        keptCards={keptCards}
        expiryShort={expiryLine}
        stage="no-match"
        brand={brand}
        playerName={session.playerName}
        eventName={event.name}
        roundLabel={session.roundLabel}
      />
    );
  }

  // The card, built where the player app builds it too — see `matchCardFor`.
  // Side A first, as drawn: nothing on it depends on whose name opened it.
  const card = await matchCardFor({ match });
  // How the organizer has this round kept (`matchKeptBy`): a tap card, or the
  // holder's own stroke card — never both on one round.
  const strokeCard =
    codeStage && matchKeptBy(codeStage) === "cards"
      ? await matchStrokeCardFor({
          match,
          holderId: session.playerId,
          data: card,
          oneBallPerSide: oneCardPerSide(codeStage.format, codeStage.scoreInput, codeStage.scoringBasis),
        })
      : undefined;

  /**
   * EVERY BALL IN THE MATCH, FOR THE GROUP'S SCORER (PM and Golf Pro, 2026-11-05).
   * On a round kept on stroke cards the holder keeps their own ball — and on a
   * round kept by one scorer per group nobody else in the group may write, so
   * the scorer keeps every ball: each player's card, or each side's one card
   * where a side plays one ball. The same reader as the holder's own card
   * (`matchStrokeCardFor`), and each save names the ball (`playerId`).
   */
  const strokeBalls =
    strokeCard && iKeep && codeStage
      ? await (async () => {
          const sides = await matchSidesOf(match);
          const oneBall = oneCardPerSide(codeStage.format, codeStage.scoreInput, codeStage.scoringBasis);
          const ballIds = oneBall ? [sides.sideA[0], sides.sideB[0]].filter((id): id is string => !!id) : [...sides.sideA, ...sides.sideB];
          const names = new Map(
            (await prisma.player.findMany({ where: { eventId: event.id, id: { in: ballIds } }, select: { id: true, name: true } })).map((p) => [p.id, p.name] as const),
          );
          return Promise.all(
            ballIds.map(async (id) => ({
              id,
              name: names.get(id) ?? "",
              card: id === session.playerId ? strokeCard : await matchStrokeCardFor({ match, holderId: id, data: card, oneBallPerSide: oneBall }),
            })),
          );
        })()
      : undefined;

  // The other matches, named by opponent, for the picker above the card.
  const others = myMatches.filter((x) => x.id !== match.id);
  const otherIds = others.map((x) =>
    x.playerAId === "" && x.playerBId === ""
      ? mySides.includes(x.teamAId) ? x.teamBId : x.teamAId
      : x.playerAId === session.playerId ? x.playerBId : x.playerAId,
  );
  const otherNames = otherIds.length
    ? new Map([
        ...(await prisma.player.findMany({ where: { id: { in: otherIds }, eventId: event.id }, select: { id: true, name: true } })).map(
          (p) => [p.id, p.name] as const,
        ),
        ...(await sideNamesOf(event.id, otherIds)),
      ])
    : new Map<string, string>();
  // A groupmate's match the scorer keeps is named by both sides, as drawn.
  const mateMatchNames = new Map(
    await Promise.all(
      others
        .filter((x) => groupDrawn.some((g) => g.id === x.id))
        .map(async (x) => {
          const c = (await matchCardFor({ match: x })).match;
          return [x.id, `${c.aName} v ${c.bName}`] as const;
        }),
    ),
  );
  const otherMatches = others.map((x, i) => ({
    id: x.id,
    label: mateMatchNames.get(x.id) ?? `v ${otherNames.get(otherIds[i]) ?? "opponent"}`,
  }));

  /**
   * THE END-OF-ROUND CHECK for this match (`Stage.endCheck` on): once it is
   * decided, the side that did not enter it confirms it or says it is not
   * right. The facts are the server's own — `effectiveScoreStatus`, the
   * author, `sidesAgree` under the check's rule — so the buttons offered are
   * the ones the actions will take.
   */
  let matchHoles: HoleResult[] = [];
  try {
    const stored: unknown = JSON.parse(match.holes || "[]");
    matchHoles = Array.isArray(stored) ? (stored as HoleResult[]) : [];
  } catch {
    matchHoles = [];
  }
  const wentOff = checkOn ? (await matchStartsFor(event.id))(match).startHole : 1;
  const status = effectiveScoreStatus(match, allowsAutoConfirm(settings));
  const matchCheck: EndCheckView | undefined = checkOn
    ? {
        kind: "match",
        matchId: match.id,
        over: matchIsOver(matchHoles, wentOff),
        status: status === "disputed" ? "disputed" : status === "pending" ? "pending" : "confirmed",
        author: match.enteredById !== "" && match.enteredById === session.playerId,
        inMatch: drawn.some((d) => d.id === match.id),
        agreed: sidesAgree(await matchSidesOf(match), match, endCheckRule(settings.attestBy)),
        result: standingInWords(match, wentOff, { a: card.match.aName, b: card.match.bName }) ?? "",
        seen: { card: matchHoles, forfeitedBy: match.forfeitedBy },
      }
    : undefined;

  return (
    // This match's card in its own course's unit — a match can have a venue
    // of its own, which is why it is asked of the match and not the round.
    <DistanceUnitProvider unit={card.unit}>
    {await courseChosen(codeStage?.courseId ?? null, drawn.find((d) => d.id === match.id) ?? null)}
    <PlayClient
      boardHref={boardHref}
      sessionCode={codeStage?.accessCode ?? ""}
      expiryNotice={expiry}
      keptCards={keptCards}
      expiryShort={expiryLine}
      stage="score"
      frame={frame}
      stageId={session.stageId}
      playerId={session.playerId}
      otherMatches={otherMatches}
      brand={brand}
      playerName={session.playerName}
      eventName={event.name}
      roundLabel={session.roundLabel}
      submitWhole={settings.scoreEntryWindow === "after"}
      match={card.match}
      sides={card.sides}
      drawnAgain={card.drawnAgain}
      matchWord={card.matchWord}
      eventId={session.eventId}
      holes={card.holes}
      pars={card.pars}
      yards={card.yards}
      strokeIndex={card.strokeIndex}
      cardStrokeIndex={card.cardStrokeIndex}
      firstHole={card.firstHole}
      netMode={card.netMode}
      matchShots={card.matchShots}
      strokeCard={strokeCard}
      strokeBalls={strokeBalls}
      voiceEntry={settings.voiceEntry}
      group={groupView()}
      endCheck={matchCheck}
    />
    </DistanceUnitProvider>
  );
}
