import "server-only";
import { prisma } from "../db";
import { organizationAllows } from "./entitlements";
import { loadEventState, placesHeld, titleMatch, type EventState, type TitleMatch } from "./tournament";
import { decidedOnCards, finishingPositions, placesAreTheDraws } from "./finish-order";
import { loneFlightsOf } from "./lone-flights";
import { bracketDraws } from "../domain/my-tie";
import { completedBefore, FLIGHT_OF_ONE_FROM } from "../domain/rule-dates";
import { cupResult } from "./cup";
import { championsToConfirmAgain } from "./confirm-again";
import { firstPlacesOf, sidesFinish } from "./side-finish";
import { hasKnockoutStage } from "../stage-types";
import { playoffHonoursNote, type FirstPlace } from "../domain/first-place";
import {
  asResultsSay,
  forTheCommittee,
  suggestChampion,
  suggestCupChampion,
  suggestSideChampions,
  honoursYear,
  honoursByYear,
  type ChampionSuggestion,
  type FinishingPosition,
  type HonoursEntry,
} from "../domain/honours";

/**
 * The club's board, and what the app would put on it.
 *
 * Two halves that must not be confused. `honoursBoard` reads the CONFIRMED
 * record — rows a committee has accepted, denormalised so they never change
 * again. `championSuggestions` recomputes what the standings currently say, for
 * the tournaments nobody has confirmed yet.
 *
 * Only the first is the board. The second is a proposal, and it is recomputed
 * every time precisely because it is not the record: a scoring correction
 * should change what the app SUGGESTS and must never change what a club has
 * already hung on the wall. REOPENING the tournament is the one thing that takes
 * a name down (`takeBackAwards`): the committee has said the result may be wrong,
 * so the club confirms it again, and is told whose name it was.
 */

/** A confirmed line on the board, exactly as it was recorded. */
export interface BoardLine extends HonoursEntry {
  id: string;
  note: string;
}

/** A finished tournament with nobody's name against it yet. */
export interface PendingChampion {
  eventId: string;
  eventName: string;
  dates: string;
  year: number;
  suggestion: ChampionSuggestion;
  /** The champion a reopening took off the board, and why: to be confirmed again. Absent where none was. */
  confirmAgain?: string;
}

/**
 * Every confirmed entry, newest year first.
 *
 * Read straight from the stored rows and never recomputed. Nothing here loads
 * an event, which is the point: the board renders for a club with twenty years
 * of history in one query, and it renders identically whether or not those
 * tournaments still exist.
 */
export async function honoursBoard(organizationId: string) {
  /**
   * THE TIER, ASKED WHERE THE ROWS ARE BUILT.
   *
   * Gated here and not on the page, for the reason `seriesTable` gives one file
   * over: an unentitled club must not be able to read the names out of the
   * RESPONSE either. A caller trusted to hide what it was handed is a caller
   * that will one day forget to — and this response is a list of every champion
   * the club has ever had.
   *
   * OFF ON PAR, for clubs that joined under its terms (2026-09-29); on for every
   * other tier. `organizationAllows` reads the club's own overrides and whether
   * the terms apply as well as its plan, so a club grandfathered into the board
   * keeps it whatever its tier later says. The screen shows `HONOURS_LOCKED`
   * rather than an empty board, and `confirmChampion` refuses the write.
   *
   * EMPTY, not an error. A board with nothing on it is a state this screen
   * already renders — a club in its first season has one — so an unentitled
   * club sees the same honest "nothing here yet" rather than a broken panel.
   * What it must never see is somebody else's history it has not paid for.
   */
  if (!(await organizationAllows(organizationId, "honours"))) return [];

  const rows = await prisma.honoursEntry.findMany({
    where: { organizationId },
    orderBy: [{ year: "desc" }, { eventName: "asc" }],
  });
  // `id` and `note` travel with the entry: the id is what removing one needs,
  // and the note is the committee's own words about a play-off or a shared
  // title. Dropping them made a board whose remove button had nothing to
  // remove — caught by the type checker on the way in, not by a test.
  return honoursByYear(
    rows.map((r) => ({
      id: r.id,
      eventId: r.eventId,
      eventName: r.eventName,
      dates: r.dates,
      year: r.year,
      championName: r.championName,
      confirmedBy: r.confirmedBy,
      note: r.note,
    })),
  ) as Array<{ year: number; entries: BoardLine[] }>;
}

/**
 * The order a finished tournament ended in.
 *
 * `finishingPositions` is now the single answer, shared with the season table —
 * see the note there. This function used to build its own list, which could not
 * see a knockout (proposing the lowest handicap in the field as champion) and
 * ranked players who had returned nothing, because the filter it applied to
 * stroke play was missing from the branch beside it.
 */
function positionsFrom(state: NonNullable<Awaited<ReturnType<typeof loadEventState>>>): FinishingPosition[] {
  return finishingPositions(state);
}

/** The note a champion's line carries where a play-off decided it. */
const wonBy = (first: FirstPlace | null | undefined) => (first?.playoff ? { note: playoffHonoursNote(first.playoff.endedAt) } : null);

/**
 * What the app would put on the board for one finished tournament.
 *
 * A TEAM CUP FIRST, through `cupResult`: its champion is a team, named with the
 * score. Asked of the standings, a cup has none — its matches are on cup
 * sessions, which the round-robin chain does not read — and the board said
 * "No ranked results yet" under a cup won 6½–3½ (2026-10-30).
 */
async function suggestionFor(eventId: string, completed: boolean): Promise<ChampionSuggestion> {
  const cup = await cupResult(eventId);
  if (cup) return suggestCupChampion(completed, cup);
  const state = await loadEventState(eventId);
  if (!state) return { ok: false, reason: "no-results", tied: [] };
  // A PAIRS EVENT, through `sidesFinish`: its champions are a side, and the players' own table has nobody in it.
  const sides = await sidesFinish(state);
  if (sides) return asResultsSay(suggestSideChampions(completed, sides.sides), wonBy(sides.firstPlace));
  const title = titleMatch(state);
  const positions = positionsFrom(state);
  const { winners } = state.brackets;
  // One read out before the day keeps what was said of it: with its first flight gone, nobody had won it and nobody had lost it.
  const readOut = completedBefore(state.event, FLIGHT_OF_ONE_FROM);
  const vacant = (!!winners.titleVacant && !(readOut && !!state.brackets.draws && winners.kind !== "winners")) || title?.is === "vacant";
  const suggestion = suggestChampion({ completed, positions, vacant });
  // A final names its winner, or leaves the two to share it and the play-off to Results. With nobody first, the committee says.
  if (title?.is === "won" || title?.is === "halved") return asResultsSay(suggestion, wonBy(title.firstPlace));
  if (title || vacant) return forTheCommittee(suggestion, title ? inTheOrderLeft(title, state.players) : positions);
  // The first flight holds one player and nobody is recorded (24 Dec 2026): nobody is first, and whoever is next is not the champion.
  const alone = completed && !readOut && placesAreTheDraws(state) ? loneInTheFirstFlight(state) : null;
  if (alone) return forTheCommittee({ ok: false, reason: "unsettled", tied: [] }, [...alone.mayBeNamed, ...positions]);
  // A tie on match points cannot be settled on Results, so the committee's choice stays here.
  if (!decidedOnCards(state) || hasKnockoutStage(state.stages)) return suggestion;
  return asResultsSay(suggestion, wonBy((await firstPlacesOf(state)).find((p) => p.groupId === "")));
}

/**
 * The only player of the first flight still drawn, where nobody has recorded her as its winner: the committee may name her,
 * before anybody with a place, and never one who has left. Null where that flight has a Final, or she is recorded.
 */
function loneInTheFirstFlight(state: EventState): { mayBeNamed: FinishingPosition[] } | null {
  const first = bracketDraws(state.brackets)[0].view.kind;
  const lone = loneFlightsOf(state).find((f) => f.lone.key === `${first}-0-0`)?.lone;
  if (!lone || lone.recorded) return null;
  return { mayBeNamed: lone.left ? [] : [{ playerId: lone.playerId, name: lone.player, rank: 1 }] };
}

/**
 * Whom the committee may give a title to where its final named nobody: everybody with a place on the table it was played from,
 * the player who lost it first, where the one who won it holds none.
 */
function inTheOrderLeft(title: TitleMatch, players: ReadonlyArray<{ id: string; name: string }>): FinishingPosition[] {
  const names = new Map(players.map((p) => [p.id, p.name]));
  const ahead = (id: string) => (id === title.loserId ? 0 : 1);
  return [...placesHeld(title.before)]
    .sort(([a, at], [b, below]) => ahead(a) - ahead(b) || at - below)
    .map(([playerId, rank]) => ({ playerId, name: names.get(playerId) ?? "", rank }));
}

/**
 * Completed tournaments with no confirmed champion, and what the app would say.
 *
 * Deliberately only the UNCONFIRMED ones. Recomputing a tournament somebody has
 * already signed off would invite the screen to show a suggestion beside a
 * confirmed name and quietly ask which is right — and the answer is always the
 * confirmed one, so the question should not be asked.
 *
 * This loads full event state per tournament, which is expensive. It is bounded
 * by how many finished tournaments a club has left unconfirmed, which is a
 * number that goes DOWN as the feature is used.
 */
export async function championSuggestions(organizationId: string): Promise<PendingChampion[]> {
  const events = await prisma.event.findMany({
    /**
     * TOURNAMENTS ONLY. An honours board is the club's permanent record.
     *
     * A casual round could be marked completed — until 16 Nov `setEventStatus`
     * asked nothing about shape, and rows completed then remain — so a Sunday fourball was offered to the committee as a
     * club champion, under its own auto-generated title ("Ada & Bo v Cal &
     * Dee"). Confirming it writes a `HonoursEntry`, and that row carries
     * `eventId` with NO foreign key, deliberately, so the board line survives
     * the event: the 24-hour sweep then deletes the round and leaves a
     * permanent club record pointing at nothing.
     *
     * A casual round has no field, no flights and no committee. There is no
     * championship in it to win.
     */
    where: { organizationId, status: "completed", shape: { not: "match" } },
    select: { id: true, name: true, dates: true, completedAt: true },
    orderBy: { completedAt: "desc" },
  });
  if (events.length === 0) return [];

  const confirmed = new Set(
    (
      await prisma.honoursEntry.findMany({
        where: { organizationId, eventId: { in: events.map((e) => e.id) } },
        select: { eventId: true },
      })
    ).map((r) => r.eventId),
  );

  // Each unconfirmed event is a full loadEventState; awaiting them one at a time
  // made the honours screen a waterfall. They are independent — resolve in
  // parallel and keep event order.
  const unconfirmed = events.filter((event) => !confirmed.has(event.id));
  const suggestions = await Promise.all(unconfirmed.map((event) => suggestionFor(event.id, true)));
  const again = await championsToConfirmAgain(unconfirmed.map((event) => event.id));
  const pending: PendingChampion[] = unconfirmed.map((event, i) => ({
    eventId: event.id,
    eventName: event.name,
    dates: event.dates,
    year: honoursYear(event.dates, event.completedAt),
    suggestion: suggestions[i],
    ...(again.has(event.id) ? { confirmAgain: again.get(event.id) } : {}),
  }));
  return pending;
}

/**
 * What one tournament's board entry would say, for the confirm action.
 *
 * Recomputed at the moment of confirming rather than trusted from the screen.
 * The name that goes on a board for decades is not a value to accept off the
 * wire — the same rule `acceptClubHandicap` follows, and for the same reason.
 */
export async function championFor(
  organizationId: string,
  eventId: string,
): Promise<{ event: { name: string; dates: string; year: number; completedAt: Date | null }; suggestion: ChampionSuggestion } | null> {
  const event = await prisma.event.findFirst({
    // The same exclusion as the suggestion list, because this is the path that
    // actually WRITES the board — recomputed at the moment of confirming, and
    // reachable with an id that never appeared in that list.
    where: { id: eventId, organizationId, shape: { not: "match" } },
    select: { id: true, name: true, dates: true, status: true, completedAt: true },
  });
  if (!event) return null;

  return {
    event: {
      name: event.name,
      dates: event.dates,
      year: honoursYear(event.dates, event.completedAt),
      // Which completion this answer is about: the write asks again under its lock.
      completedAt: event.completedAt,
    },
    suggestion: await suggestionFor(eventId, event.status === "completed"),
  };
}
