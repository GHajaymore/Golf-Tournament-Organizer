import Link from "next/link";
import { redirect } from "next/navigation";
import type { Match } from "@prisma/client";
import { screenMetadata } from "@/lib/screen-metadata";
import { requirePlayingViewer } from "@/lib/page-helpers";
import { loadEventState, settingsOf } from "@/lib/services/tournament";
import { entryRefusalFor, ORGANIZER_KEEPS_THIS_ROUND } from "@/lib/domain/round-scoring";
import { meFor } from "@/lib/services/me";
import { formattingForEvent, golfTermsForEvent } from "@/lib/services/organization";
import { prisma } from "@/lib/db";
import { sideNamesOf } from "@/lib/services/side-names";
import { matchCardFor, matchStrokeCardFor } from "@/lib/services/match-card";
import { matchStartsFor } from "@/lib/services/match-start";
import { lineupHidden } from "@/lib/domain/cup-lineup";
import { roundCodeName } from "@/lib/domain/round-label";
import { matchIsOver } from "@/lib/domain/match";
import { matchToOpen } from "@/lib/domain/my-match-open";
import type { HoleResult } from "@/lib/domain";
import { MatchKeeper } from "@/components/MatchKeeper";
import { DistanceUnitProvider } from "@/components/DistanceUnitProvider";
import { WayForward } from "@/components/WayForward";
import { CourseChosenNote } from "@/components/CourseChosenNote";
import { courseChosenNotes } from "@/lib/services/course-chosen-notes";
import { keepMyMatchHoles, keepMyMatchResult, keepMyMatchCard } from "@/app/actions/tournament";
import { MatchStrokeKeeper } from "@/components/MatchStrokeKeeper";
import { KeptCards } from "@/components/KeptCards";
import { matchKeptBy } from "@/lib/domain/match-kept-by";
import { oneCardPerSide } from "@/lib/domain/team-entry";

export const metadata = screenMetadata("/me/match");

/**
 * MY MATCH — a signed-in player keeps their own match, who won each hole, one
 * at a time (2026-10-18).
 *
 * At the first real cup every player scored by the round code, and the card
 * they used — one hole, who won it, saved as they go — was praised. Ajay: "keep
 * it in player app along with leaderboard money and other things. it was very
 * simple today and I want to keep it that way". The player app had no such
 * card: a cup's "Score this match" opened the console's stroke cards, which,
 * saved, rebuild the match from strokes and overwrite the holes somebody had
 * tapped. So this is that card — `MatchKeeper`, the very one `/play` draws,
 * built by the same `matchCardFor` — for the player's own matches, singles and
 * four-balls alike.
 *
 * Only the player's own matches are looked up, so `?m=` naming somebody else's
 * finds nothing; and the save asks again regardless (`assertOwnMatch`).
 */
export default async function MyMatchPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const session = await requirePlayingViewer();
  const state = await loadEventState(session.eventId);
  if (!state) redirect("/");
  const me = await meFor(state, session);
  const { locale } = await formattingForEvent(state.event.id);
  const hers = await matchesOf(state.event.id, me.playerId);
  return (
    <>
      {/* Above whatever this page draws, a match or none: what this phone still holds is for a match that may be gone. Every match
          of this player's is named, one whose lineup is not announced too: its own card sends its copy. */}
      <KeptCards
        reader={me.playerId ? { door: "me", eventId: state.event.id, playerId: me.playerId } : null}
        zone={state.timeZone}
        locale={locale}
        mine={hers.mine.map((x) => x.id)}
        offered={null}
        doors={{ holes: keepMyMatchHoles, scores: keepMyMatchCard }}
      />
      {await myMatch({ session, state, me, searchParams, ...hers })}
    </>
  );
}

/** Every match this player is in, their own or a side's, and the sides they are on. */
async function matchesOf(eventId: string, playerId: string | null): Promise<{ sides: string[]; mine: Match[] }> {
  if (!playerId) return { sides: [], mine: [] };
  const sides = (await prisma.teamMember.findMany({ where: { playerId, team: { eventId } }, select: { teamId: true } })).map((t) => t.teamId);
  const mine = await prisma.match.findMany({
    where: {
      eventId,
      OR: [{ playerAId: playerId }, { playerBId: playerId }, ...(sides.length ? [{ teamAId: { in: sides } }, { teamBId: { in: sides } }] : [])],
    },
    orderBy: [{ round: "asc" }, { id: "asc" }],
  });
  return { sides, mine };
}

type Viewer = Awaited<ReturnType<typeof requirePlayingViewer>>;
type State = NonNullable<Awaited<ReturnType<typeof loadEventState>>>;
type Me = Awaited<ReturnType<typeof meFor>>;

/** The match itself, or why there is none to keep. */
async function myMatch({ session, state, me, searchParams, sides, mine }: { session: Viewer; state: State; me: Me; searchParams: Promise<{ m?: string }>; sides: string[]; mine: Match[] }) {
  const settings = settingsOf(state.event);

  const stages = await prisma.stage.findMany({
    where: { eventId: state.event.id },
    orderBy: { position: "asc" },
    select: {
      id: true,
      type: true,
      position: true,
      courseId: true,
      format: true,
      holes: true,
      nine: true,
      lineupPublished: true,
      // How the organizer has each round's matches kept (`matchKeptBy`).
      scoreInput: true,
      scoringBasis: true,
      matchKeptBy: true,
      // Who enters this round's scores (`roundScoring`).
      scoreKeeping: true,
      endCheck: true,
    },
  });
  const stageById = new Map(stages.map((s) => [s.id, s]));
  // A cup lineup the organizer has not announced is nobody's match yet.
  const open = mine
    .filter((x) => {
      const s = stageById.get(x.stageId);
      return s && !lineupHidden(s);
    })
    .sort((a, b) => (stageById.get(a.stageId)?.position ?? 0) - (stageById.get(b.stageId)?.position ?? 0) || a.round - b.round);

  const holesOf = (json: string): HoleResult[] => {
    try {
      return JSON.parse(json) as HoleResult[];
    } catch {
      return [];
    }
  };
  const startOf = await matchStartsFor(state.event.id);
  const { m: picked } = await searchParams;
  // The one asked for; otherwise the first still being played; otherwise the last. Once open it stays open (`pin`, below).
  const { match, pin } = matchToOpen({ mine: open, asked: picked, isOver: (x) => matchIsOver(holesOf(x.holes), startOf(x).startHole) });

  if (!match || !me.playerId) {
    return (
      <div>
        <h1 style={{ fontFamily: "var(--font-heading)", fontSize: 22, margin: 0 }}>My match</h1>
        <p style={{ marginTop: 10, fontSize: 14.5, lineHeight: 1.6, color: "var(--color-neutral-400)" }}>
          You have no match to keep in this tournament. A match appears here once the draw puts you in one.
        </p>
        <WayForward
          links={[
            { href: "/me", label: "Back to Today", icon: "flag" },
            { href: "/me/board", label: "See the board", icon: "ranking" },
          ]}
        />
      </div>
    );
  }

  // The one gate (`entryRefusalFor`): the tournament's "staff" setting, and a
  // round the organizer keeps from paper cards (2026-11-04).
  const entryRefused = entryRefusalFor(settings, session.role, stageById.get(match.stageId) ?? null);
  if (entryRefused) {
    return (
      <div>
        <h1 style={{ fontFamily: "var(--font-heading)", fontSize: 22, margin: 0 }}>My match</h1>
        <p style={{ marginTop: 10, fontSize: 14.5, lineHeight: 1.6, color: "var(--color-neutral-400)" }}>
          {entryRefused === ORGANIZER_KEEPS_THIS_ROUND
            ? "The organizer enters this round's scores from paper cards."
            : "The organizer enters the scores in this tournament."}{" "}
          Your match appears on the board as they go in.
        </p>
        <WayForward links={[{ href: "/me/board", label: "See the board", icon: "ranking" }]} />
      </div>
    );
  }
  /**
   * A GUEST'S MATCH IS KEPT FROM THE ROUND CODE (J39/J40 PR 1). Match presses
   * are not on the link's closed list yet (`GUEST_ACTIONS`); the code the
   * organizer gives the field opens the same match at /play, as it always has.
   */
  if (session.guest) {
    const terms = await golfTermsForEvent(session.eventId);
    return (
      <div>
        <h1 style={{ fontFamily: "var(--font-heading)", fontSize: 22, margin: 0 }}>My match</h1>
        <p style={{ marginTop: 10, fontSize: 14.5, lineHeight: 1.6, color: "var(--color-neutral-400)" }}>
          Enter your match&rsquo;s score at tourneyhq.club/play with the round code from your {terms.organizer}.
          It appears on the board as it goes in.
        </p>
        <WayForward links={[{ href: "/play", label: "Enter the round code", icon: "arrow-right" }, { href: "/me/board", label: "See the board", icon: "ranking" }]} />
      </div>
    );
  }

  // The match is named in the address before its card is drawn, so winning it does not turn the card into the next one.
  if (pin) redirect(`/me/match?m=${encodeURIComponent(match.id)}`);

  const holderSides = sides;
  // Side A first, as drawn: the card does not turn to face the player holding it.
  const card = await matchCardFor({ match });
  const stage = stageById.get(match.stageId);

  // The other matches, named by opponent — a round robin, or the cup's two sessions.
  const others = open.filter((x) => x.id !== match.id);
  const otherIds = others.map((x) =>
    x.playerAId === "" && x.playerBId === ""
      ? holderSides.includes(x.teamAId) ? x.teamBId : x.teamAId
      : x.playerAId === me.playerId ? x.playerBId : x.playerAId,
  );
  const otherNames = otherIds.length
    ? new Map([
        ...(await prisma.player.findMany({ where: { id: { in: otherIds }, eventId: state.event.id }, select: { id: true, name: true } })).map((p) => [p.id, p.name] as const),
        ...(await sideNamesOf(state.event.id, otherIds)),
      ])
    : new Map<string, string>();

  /** The pair on this card, and whose phone it is: a save names both, so one made for the pair before is never the new pair's (n13). */
  const drawnHere = {
    sides: card.sides,
    drawnAgain: card.drawnAgain,
    kept: { door: "me" as const, playerId: me.playerId, eventId: state.event.id, stageId: match.stageId, matchWord: card.matchWord },
  };
  const otherMatches = others.map((x, i) => ({ href: `/me/match?m=${encodeURIComponent(x.id)}`, label: `v ${otherNames.get(otherIds[i]) ?? "opponent"}` }));
  const backToToday = (
    <Link className="btn btn-secondary" href="/me" style={{ minHeight: 44 }}>
      Back to Today
    </Link>
  );

  // Its round's course was chosen after it was played, and his strokes or this result moved with it.
  const courseChosen = <CourseChosenNote lines={await courseChosenNotes({ eventId: state.event.id, stageId: match.stageId, roundCourseId: stage?.courseId ?? null, playerId: me.playerId, match })} />;

  // A round the organizer keeps on stroke cards: the player's own ball, and the
  // app works the match out. Never a tap card on that round, nor the reverse.
  if (stage && matchKeptBy(stage) === "cards") {
    const strokeCard = await matchStrokeCardFor({
      match,
      holderId: me.playerId,
      data: card,
      oneBallPerSide: oneCardPerSide(stage.format, stage.scoreInput, stage.scoringBasis),
    });
    return (
      <DistanceUnitProvider unit={card.unit}>
        {courseChosen}
        <MatchStrokeKeeper
          {...drawnHere}
          match={card.match}
          card={strokeCard}
          holes={card.holes}
          pars={card.pars}
          yards={card.yards}
          strokeIndex={card.strokeIndex}
          firstHole={card.firstHole}
          voiceEntry={settings.voiceEntry}
          submitWhole={settings.scoreEntryWindow === "after"}
          stageId={match.stageId}
          holderId={me.playerId}
          holderName={me.name ?? "You"}
          roundLabel={roundCodeName(stages, stage)}
          eventName={state.event.name}
          otherMatches={otherMatches}
          save={keepMyMatchCard}
          next={backToToday}
        />
      </DistanceUnitProvider>
    );
  }

  return (
    <DistanceUnitProvider unit={card.unit}>
      {courseChosen}
      <MatchKeeper
        {...drawnHere}
        match={card.match}
        holes={card.holes}
        pars={card.pars}
        yards={card.yards}
        strokeIndex={card.strokeIndex}
        cardStrokeIndex={card.cardStrokeIndex}
        firstHole={card.firstHole}
        matchShots={card.matchShots}
        submitWhole={settings.scoreEntryWindow === "after"}
        stageId={match.stageId}
        roundLabel={stage ? roundCodeName(stages, stage) : ""}
        eventName={state.event.name}
        otherMatches={otherMatches}
        saveHoles={keepMyMatchHoles}
        saveResult={keepMyMatchResult}
        next={backToToday}
      />
    </DistanceUnitProvider>
  );
}
