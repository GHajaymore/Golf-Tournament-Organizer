import { prisma } from "../db";
import { liveBoard, type LiveBoardView } from "./live-board";
import { flightFinals, loadEventState, playingStages, publishedOnCards, resultView, titleMatch } from "./tournament";
import { firstPlacesOf } from "./side-finish";
import { OVERALL_VIEW, ranksPlayersAlone, roundWithItsWay } from "../domain/overall-rounds";
import { roundOutcomesFor } from "./tournament-result";
import { finishingPositions } from "./finish-order";
import { flightStandings } from "./me";
import { formattingForEvent } from "./organization";
import {
  boardOpenToPlayers,
  comingUpFor,
  highlightRoundsFor,
  moneySections,
  movementRoundsFor,
  showsAmounts,
  venueNames,
  type ReportAudience,
  type ReportViewer,
  type ReportMoney,
  type ReportPot,
} from "./event-report-sections";
import { tournamentResult, type RoundOutcome } from "../domain/tournament-result";
import { averageWords, reportHighlights, toParWords, type HoleStat } from "../domain/report-highlights";
import { movementStory, placeIn, whoWords } from "../domain/report-movement";
import { cleanIsoDate, shortDate } from "../domain/round-dates";
import { placeOrdinal } from "../format";
import { finalReport, recapParagraphs, type FinalReport } from "./final-report";
import { TEAM_SESSION } from "./cup";
import { isMatch } from "../tournament-shape";
import { roundLabel } from "../domain/round-label";
import { holdsNoOverallTotal, missedTheCut, rankedScore, unitIsNet } from "../domain/ranked-score";
import { holdsPosition, placeText, sharedRanks } from "../domain/shared-position";
import { placeTexts } from "../domain/flight-places";
import { isStablefordRound } from "../domain/week-basis";
import { namedAfterPlayers, sideTitles } from "../domain/side-name";
import { LOST_THE_PLAYOFF } from "../domain/first-place";
import { finalNote, HALVED_THE_FINAL, wonTheFinal } from "../domain/title-match";
import { lookupFormat } from "../formats";
import { marginWords } from "../domain/my-tie";
import { isStraightKnockout } from "../stage-types";
import { bracketFinishOrder, knockoutProgress, playersInDraw, stillInTheDraw } from "../domain/bracket";
import { noWinnerRecorded, wonWithoutAMatch } from "../domain/flight-of-one";
import { completedBefore, FLIGHT_OF_ONE_FROM } from "../domain/rule-dates";
import { loneFlightsOf } from "./lone-flights";
import { unrankedNote, type StandingRow } from "@/components/LeaderboardTable";
import { leadFor, picturesFor, type LeadGroup, type ReportKind } from "./event-report-rich";
import { clubsResult } from "./league-report";
import { casualStanding } from "./casual-round";
import { contestStatesFor } from "./expenses";
import { stillToSettle } from "../domain/money-layout";
import type { HeroGraphic, HoleStripGraphic } from "../domain/report-graphics";
import type { MovementRound } from "../domain/report-movement";
import { individualAllowanceFor, isSinglesMatchRound, singlesMatchAllowance, teamAllowanceShort } from "../round-allowance";
import { bestBallSheetFacts } from "./round-handicap";
import { needsTeams } from "../formats";
import { reportFoot, type ReportFoot } from "./report-foot";
import type { ReportCardInput } from "../domain/report-card";
import { publicCopy } from "./public-names";
import { amountsNoteFor } from "../domain/report-settings";
import {
  countWords,
  eventRibbon,
  eventStory,
  halves,
  listWords,
  nineWords,
  placeFigure,
  sharedFigure,
  sideFigure,
  type Place,
  type RankBasis,
} from "../domain/final-report";

/**
 * THE FINAL REPORT OF ANY TOURNAMENT THAT IS NOT A CUP (2026-10-19; Ajay:
 * "go ahead", then "go with your recommendations" — docs/final-report-every-format.md).
 *
 * A champion where a cup has a score. Every figure is read from a reader the
 * app already has, so the report cannot disagree with the board or the honours
 * board ("one rule, one place"):
 *
 *   the leaderboard     `liveBoard` — the public board's own rows, unit and
 *                       basis, on the OVERALL (`overallRounds`): the total of
 *                       the rounds that make it
 *   the figure          `placeFigure`, on the board's basis (`rankedScore`'s)
 *   a knockout's places `finishingPositions` — the draw, not a table
 *   the champion        a CONFIRMED honours entry wins over anything worked out
 *   each round          `resultLinesFor`, as the board words it
 *   prizes, contests    the winners the organizer recorded on Prizes
 *
 * A tie at the top is said as shared and never broken: the committee settles
 * it. A casual round has no report, as it has no honours board.
 *
 * WIDENED 2026-10-21 into the tournament's conclusion (Ajay: "the highlights
 * and player accomplishments, leaderboard movement, any schedule deadline …
 * THE REPORT CAN INCLUDE EVERYTHING THE TOURNAMENT IS USING INCLUDING MONEY").
 * Each section appears only where the tournament used that part of the app,
 * and each is a read of the reader the screen holding it uses — see
 * `event-report-sections.ts` for the list, and `report-highlights.ts` for the
 * one new piece of arithmetic (what the cards show: aces, birdies, runs).
 *
 * WHO SEES AMOUNTS (decided by recommendation, 2026-10-21; the owner may
 * change it). This header used to say prize amounts were left off because the
 * report goes to everybody. That was a recommendation and it is superseded:
 *
 *   the organizer's copy (Reports)      amounts, the costs, the whole settle-up
 *   a signed-in player in the field     the same, with their own line first
 *   the public link, signed out         winners, NEVER what they won; no costs,
 *                                       no settle-up, no pinned notices
 *
 * The rule is `showsAmounts(audience)`, decided once where the report is
 * built, so a section written later cannot print an amount on the public copy
 * by forgetting to ask. Money itself is reported FINAL ONLY: a pot still being
 * played is absent, exactly as it is absent from the settle-up.
 */

export { reportAudienceFor, type ReportAudience, type ReportViewer } from "./event-report-sections";

export interface EventReportRow {
  /** "1", "T2", or "" for somebody who holds no position. */
  place: string;
  name: string;
  /** The figures, as the board prints them; "" where there is none. */
  cells: string[];
  /** The board's own words for somebody without a position: "Withdrew", "Missed the cut". */
  note: string;
  first: boolean;
}

export interface EventReport {
  name: string;
  where: string;
  /** The club, first on the masthead: its name and its logo, each "" when it has none. */
  club: { name: string; logoUrl: string };
  /** Which kind of result this is — what the report leads with and draws. */
  kind: ReportKind;
  /** The prize list: overall, then each flight; empty before anybody has a place. */
  lead: LeadGroup[];
  /** The one picture chosen for the format, or null where none means anything. */
  hero: HeroGraphic | null;
  /** The hole-difficulty strip, beside a hero that is not itself the strip. */
  holeStrip: HoleStripGraphic | null;
  /** Twos, nearest the pin, longest drive — each only where it ran. */
  onTheCourse: Array<{ what: string; who: string; detail: string }>;
  /** "by 3", "by 2 points", "on countback" — the winner's margin, for the news line; "" where none. */
  margin: string;
  /** Where it was played, for the news line. */
  venue: string;
  /** "Side games settle when the last card is in." while a game can still change; else "". */
  moneyPending: string;
  /** Each player's net once the side games are final: "+$12.00", "−$4.00", "square". Null on the public copy. */
  standing: Array<{ name: string; net: string }> | null;
  /** "Results by TourneyHQ", and where it links — which follows the launch switch. */
  foot: ReportFoot;
  completed: boolean;
  first: Place | null;
  ribbon: string;
  story: string[];
  storyByOrganizer: boolean;
  facts: Array<{ label: string; value: string }>;
  /** "Ranked by net strokes" — the board's own caption. */
  rankedBy: string;
  /** "The leaderboard", "The sides", or a knockout's "The qualifying round". */
  boardTitle: string;
  /** Which rounds the leaderboard is the total of, where the rounds are scored in different ways; "" elsewhere. */
  totalNote: string;
  columns: string[];
  rows: EventReportRow[];
  /** `amount` is "" on the public copy, and for a prize or contest with none. */
  prizes: Array<{ what: string; winners: string[]; amount: string }>;

  /** Who this copy is for — and so whether `amounts` appear anywhere in it. */
  audience: ReportAudience["kind"];
  amounts: boolean;
  /** Who sees the amounts, in a sentence for a copy that carries them (`amountsNoteFor`). */
  amountsNote: string;
  /** Each flight's winner, when the field is divided into flights. */
  flights: Array<{ label: string; names: string[]; figure: string }>;
  /** A knockout's ties, round by round, as the draw holds them. */
  draw: Array<{ label: string; ties: string[] }>;
  /** Each round's result, when there is more than one — `resultLinesFor`'s sentence. */
  rounds: Array<{ label: string; date: string; result: string }>;
  /** How it was won, and the podium's place after each round. Null with one round. */
  movement: {
    story: Array<{ label: string; text: string }>;
    columns: string[];
    rows: Array<{ name: string; places: string[]; up: boolean[] }>;
  } | null;
  /** One line each: the label, who, and what. Aces and eagles first. */
  highlights: Array<{ label: string; who: string; what: string }>;
  /** A number and what it counts. */
  numbers: Array<{ figure: string; label: string }>;
  skins: ReportPot[];
  sideGames: ReportPot[];
  costs: ReportMoney["costs"];
  settleUp: ReportMoney["settleUp"];
  comingUp: Array<{ when: string; text: string }>;
}

export type AnyReport = { kind: "cup"; report: FinalReport } | { kind: "event"; report: EventReport };

/**
 * The report for any tournament: a cup's, or a champion's. Null for a casual
 * round. The audience defaults to the PUBLIC copy — the safe direction: a
 * caller that forgets to say who is looking shows nobody an amount.
 */
export async function reportFor(eventId: string, audience: ReportViewer = { kind: "public" }): Promise<AnyReport | null> {
  // Asked again here, at the sink: a caller that names the audience itself cannot hand a player the standings early.
  if (audience.kind === "nobody") return null;
  if (audience.kind === "player" && !(await boardOpenToPlayers(eventId))) return null;
  const cupRounds = await prisma.stage.count({ where: { eventId, type: TEAM_SESSION } });
  let found: AnyReport | null = null;
  if (cupRounds > 0) {
    const cup = await finalReport(eventId);
    found = cup ? { kind: "cup", report: cup } : null;
  } else {
    const event = await eventReport(eventId, audience);
    found = event ? { kind: "event", report: event } : null;
  }
  // The signed-out copy names nobody who asked not to be named (`publicCopy`).
  return found && audience.kind === "public" ? publicCopy(eventId, found) : found;
}

/**
 * What the report's share card and news line say, read off the report itself
 * (`domain/report-card.ts` decides what a private board may show). No amount
 * is ever handed over: the card has no field for one.
 */
export function reportCardInput(found: AnyReport): ReportCardInput {
  if (found.kind === "cup") {
    const r = found.report;
    return {
      event: r.name,
      club: r.club.name,
      // "dates · course": the course, where there is one.
      venue: r.where.split(" · ")[1] ?? "",
      completed: r.verdict.kind !== "open",
      names: [],
      figure: "",
      margin: "",
      highlight: r.progress.clinch,
      cup: { score: `${halves(r.score[0])}–${halves(r.score[1])}`, verdict: r.ribbon },
    };
  }
  const r = found.report;
  const h = r.highlights[0];
  return {
    event: r.name,
    club: r.club.name,
    venue: r.venue,
    completed: r.completed,
    names: r.first?.names ?? [],
    // With nobody first, the first group of the prize list is a flight, whose winner's figure is not the tournament's.
    figure: r.first ? r.first.figure || r.lead[0]?.lines[0]?.figure || "" : "",
    margin: r.margin,
    highlight: h ? `${h.label} · ${h.who}` : "",
    cup: null,
  };
}

/**
 * Why a row holds no position, in the BOARD's own words (`unrankedNote`, the
 * printed sheet's reader) — "Missed the cut after Round 1", "WD — withdrew".
 * The board leaves a player who returned nothing uncaptioned; a report sent
 * after the event says so.
 */
export function unrankedWords(r: StandingRow, completed: boolean): string {
  // While the tournament is still being played, somebody with nothing on a
  // card has not FAILED to return one — they have not teed off yet.
  return unrankedNote(r) || (completed ? "No return" : "Not started");
}

/** What a placed row is placed on: the board's figure, or the score it missed the cut with (`StandingRow.cutScore`). */
export const rowFigure = (r: StandingRow, basis: RankBasis): string => (r.cutScore ? missedTheCut(r.cutScore) : placeFigure(r, basis));

/** A side on the report's table: the round's side, or a pair's total over every team round. */
export interface ReportStandingSide {
  name: string;
  members: string[];
  /** Who is on it, by id — so a member's own screen finds THEIR side, never one sharing a name. */
  memberIds: string[];
  gross: number;
  net: number;
  points: number;
  played: number;
  place: number | null;
  /** What the board itself prints a dash for (`TeamStanding`, `PairTotal`). Absent is known. */
  grossKnown?: boolean;
  netKnown?: boolean;
  pointsKnown?: boolean;
  /** The side has no score for the round (`sideHasNoScore`). */
  noScore?: boolean;
  /** Why a pair has no total over the rounds (`PairTotal.noTotal`). */
  noTotal?: string | null;
}

/**
 * WHO HOLDS WHICH PLACE, AS THE REPORT AND THE PUBLIC BOARD PLACE THEM — the
 * report's table and a member's own season (`services/my-season.ts`, 2026-10-24)
 * both read this, so the two cannot place one player two ways. Built from the
 * public board's own view (`liveBoard`), at its default round:
 *
 *   a player board   the board's rows; "T2" is `placeText` over `sharedRanks`
 *   a team round     the sides as `teamStandings` placed them, countback and
 *                    all — or, over several team rounds, the pairs' TOTALS,
 *                    placed as the board's totals table places them
 *   a hand-scored    nothing at all: the app does not rank that round
 *   no result        nothing either: rounds that make no total (`LiveBoardView.noResult`), whose last one names no champion.
 *                    Where it is the final that is still to be won, the table it is played from, and no place on it is final
 *
 * A pure read of the board: nothing here decides a figure.
 */
export function reportStandings(board: LiveBoardView): {
  team: boolean;
  individual: boolean;
  teamBasis: LiveBoardView["teamBasis"];
  /** The pairs' totals, when the team event is decided on them. */
  totals: LiveBoardView["pairTotals"];
  rows: StandingRow[];
  sides: ReportStandingSide[];
  /** Each side's place as the team board writes it ("T1", "2"); "" for one with no card. */
  sidePlaces: string[];
  shared: Set<number>;
} {
  /**
   * A TEAM EVENT OF SEVERAL ROUNDS is decided on its TOTALS — the pairs' total
   * over every team round (`pairTotals`), in the place it decided (`PairTotal.place`),
   * which the board's totals table prints too. The
   * team board itself shows one round at a time; a report of one round would
   * name that round's winner as the event's.
   */
  // Nobody won a tournament whose rounds make no total: each round has its own line, and the last one's best side is only that.
  const totals = board.teamRound && !board.noResult ? board.pairTotals : null;
  const teamBasis = totals?.basis ?? board.teamBasis;
  const team = board.teamRound && !board.noResult && (board.teamRows.length > 0 || (totals?.rows.length ?? 0) > 0);
  const individual = !board.teamRound && !board.manualFormat;
  const rows = individual && (!board.noResult || board.awaitsFinal) ? board.rows : [];
  const sides: ReportStandingSide[] = !team
    ? []
    : totals
      ? totals.rows
      : board.teamRows;
  return {
    team,
    individual,
    teamBasis,
    totals,
    rows,
    sides,
    // A side's place is the one `teamStandings` decided, countback and all,
    // written the way the team board writes it (`placeTexts`).
    sidePlaces: placeTexts(sides.map((s) => s.place)).map((p) => p ?? ""),
    shared: sharedRanks(rows),
  };
}

/** A player's place on the board, as the board prints it: "1", "T2" — or "" for no position. */
export function reportPlace(r: StandingRow, shared: ReadonlySet<number>): string {
  return holdsPosition(r) ? placeText(r, shared) : "";
}

export async function eventReport(eventId: string, audience: ReportAudience = { kind: "public" }): Promise<EventReport | null> {
  const [event, loaded, board] = await Promise.all([
    prisma.event.findUnique({
      where: { id: eventId },
      select: { name: true, dates: true, course: true, status: true, completedAt: true, shape: true, reportRecap: true, reportAmounts: true },
    }),
    loadEventState(eventId),
    liveBoard(eventId, OVERALL_VIEW),
  ]);
  if (!event || !loaded || !board) return null;
  // THE EVENT'S RESULT IS THE OVERALL'S (ruling 1, 13 Dec 2026), never the last round's: a medal and then a scramble named
  // the scramble's winners here and the medal's on the honours board.
  // …nor the last day's pair, where a round of matches decided it or the rounds make no total (`decidedBy`).
  const state = resultView(loaded);
  // The single match for first place, where there is one: over, it names the winner; until then nobody is first.
  const title = titleMatch(loaded);
  const theFinal = title?.is === "won" || title?.is === "halved" ? title : null;
  /**
   * A CASUAL ROUND HAS A REPORT NOW (2026-10-23, the panel): one short screen —
   * who won, the side games and the settle-up — with nothing a four-ball on a
   * Saturday does not need (no story, no leaderboard of the field, no
   * numbers). `shape: "match"` is how a casual round is stored.
   */
  const casual = isMatch(event.shape);
  const completed = event.status === "completed";

  const basis: RankBasis = { isStroke: board.isStroke, isStableford: board.isStableford, isNet: unitIsNet(board.unit) };
  // Who holds which place — the one reading of the board, shared with a member's own season.
  const { totals, teamBasis, team, individual, rows, sides, sidePlaces, shared } = reportStandings(board);
  /**
   * A TABLE ONLY ONCE SOMEBODY HAS A RESULT (walked 2026-10-23). A tournament
   * taking entries printed its whole field as "No return", and a knockout
   * drawn in flights — which has no qualifying round — printed "The qualifying
   * round" as thirty-six rows of dashes. Nothing has been played, so there is
   * no table to send.
   */
  const anyResult = rows.some((r) => r.started);
  /**
   * HOW FAR ROUND, while any card is still open: the board prints "Thru 8"
   * beside a part-played card, and without it a gross 44 above a gross 75
   * reads as a 31-shot lead.
   */
  const thruColumn =
    !completed && board.isStroke && rows.some((r) => r.started && r.holesOwed > 0 && r.thru < r.holesOwed);

  /**
   * The places: off the draw for a knockout, off the sides for a team round,
   * off the board's rows otherwise. A KNOCKOUT STILL BEING PLAYED has no
   * leader — only players still in — so it names nobody until it is over; and
   * its table is the qualifying round, said as such.
   */
  const knockout = board.draws.length > 0;
  const placeAt = (rank: number): Place | null => {
    if (knockout) {
      const at = finishingPositions(state).filter((p) => p.rank === rank);
      return at.length ? { names: at.map((p) => p.name), figure: "" } : null;
    }
    if (team) {
      const at = sides.filter((s) => s.place === rank);
      return at.length ? { names: at.map((s) => s.name), figure: sharedFigure(at.map((s) => sideFigure(s, teamBasis))) } : null;
    }
    const at = rows.filter((r) => holdsPosition(r) && r.rank === rank);
    // What the two of a final won is the final, never the score they came to it with.
    if (at.some((r) => r.id === theFinal?.winnerId || r.id === theFinal?.loserId)) return { names: at.map((r) => r.name), figure: "" };
    // "Shared second, on Missed the cut (34 points)" is no score: the table beside the sentence says it.
    return at.length ? { names: at.map((r) => r.name), figure: at.some((r) => r.cutScore) ? "" : sharedFigure(at.map((r) => rowFigure(r, basis))) } : null;
  };
  const ranks = (
    knockout
      ? finishingPositions(state).map((p) => p.rank)
      : team
        ? sides.flatMap((s) => (s.place === null ? [] : [s.place]))
        : rows.filter(holdsPosition).map((r) => r.rank)
  )
    .filter((v, i, all) => all.indexOf(v) === i)
    .sort((a, b) => a - b);
  /**
   * A KNOCKOUT IS OVER WHEN ITS FINAL IS PLAYED (2026-10-23), whether or not
   * the secretary has pressed Complete yet. A draw of 129 with all 128 ties
   * played read "The results so far … Still in: 1 of 129" and named nobody,
   * over a Final line that said who won it.
   */
  // The Final is that of the first flight that has one: a player recorded as the winner of a flight of one played none (24 Dec 2026).
  const withAFinal = board.draws.find((d) => playersInDraw(d.view) > 1);
  const finalPlayed = !withAFinal || bracketFinishOrder(withAFinal.view).length > 0;
  // A casual round is over when every card is in: nobody presses Complete on a Saturday four-ball.
  const over = completed || (knockout && finalPlayed && finishingPositions(state).length > 0) || (casual && board.allIn);
  // Nor while no round of the total has a card: the table is the played rounds' own, and nobody leads the event on it.
  const placesKnown = (!knockout || over) && state.tableIs !== "so-far" && !board.awaitsFinal;
  // A knockout whose winner was disqualified has nobody first, and its runner-up is still second.
  let first = placesKnown && ranks.length ? placeAt(knockout ? 1 : ranks[0]) : null;
  let second = placesKnown && ranks.length > (knockout ? 0 : 1) ? placeAt(knockout ? 2 : ranks[1]) : null;

  // A champion the committee CONFIRMED for the honours board is the record.
  // A title shared is a line for each who has it: one player's note is about him alone, so a shared one carries none here.
  const onTheBoard = completed
    ? await prisma.honoursEntry.findMany({ where: { eventId }, orderBy: [{ confirmedAt: "asc" }, { championName: "asc" }], select: { championName: true, note: true } })
    : [];
  const confirmed = onTheBoard.length === 1 ? onTheBoard[0] : null;
  // Nobody is first on Results and the committee has said who has the title (`forTheCommittee`): that is the winner, and why.
  const given = title && !theFinal ? confirmed : null;
  // A LEAGUE OF CLUBS is won by a club, on its table and its play-offs (`clubsResult`): the board's rows are its players,
  // none of whom has a match of their own.
  const clubs = casual || knockout ? null : await clubsResult(eventId, over, confirmed);
  if (clubs) first = clubs.first;
  // The sides' own first place, said as a winner is written ("Kit Rowan & Sam Oake"), is that first place and no other.
  const sidesAsSaid = team && sideTitles(sides.filter((s) => s.place === ranks[0])) === confirmed?.championName;
  if (onTheBoard.length > 0 && !sidesAsSaid) {
    const names = onTheBoard.map((c) => c.championName);
    const held = first;
    first = { names, figure: held && names.every((n) => held.names.includes(n)) ? held.figure : "" };
    // A halved final the committee has settled: the other of the two is second, and not the player third behind them both.
    const other = theFinal?.is === "halved" && names.length === 1 ? (held?.names ?? []).filter((n) => n !== names[0]) : [];
    if (other.length === 1) second = { names: other, figure: "" };
    // The runner-up of a knockout whose title was given to him is its champion, and not second as well.
    const behind = (second?.names ?? []).filter((n) => !names.includes(n));
    if (second && behind.length < second.names.length) second = behind.length > 0 ? { ...second, names: behind } : null;
  }
  // Every reader here follows the places, which the play-off is already in (`settleFirstPlaces`): these are its words.
  const firstPlaces = (placesKnown || board.awaitsFinal) && (individual || team) && !knockout && !clubs ? await firstPlacesOf(state) : [];
  const playoff = firstPlaces.find((p) => p.groupId === "")?.playoff ?? null;

  const stages = playingStages(state.stages);
  // The rounds the leaderboard adds up, for the pictures and the weeks: every round, where they are all scored one way. On
  // match points it is every round too: six match nights and a medal are a league of seven weeks, and the medal is not its total.
  const counted = individual && basis.isStroke && state.overallRounds.lead ? state.overallRounds.counting : stages;
  const outcomes = await roundOutcomesFor(state);
  const lines = tournamentResult(outcomes.map((o) => o.outcome));
  const recap = recapParagraphs(event.reportRecap);
  // Each round's result has its own table now (`rounds` below), so the story
  // told from the results says who won and leaves the rounds to the table.
  const story = recap.length ? recap : clubs ? clubs.story : eventStory({ completed: over, first, second, rounds: [], decided: theFinal?.is === "won" && first?.names[0] === theFinal.names[0] ? "final" : playoff ? "play-off" : onTheBoard.length > 1 ? "shared" : undefined, how: theFinal?.how ?? "" });

  // The leaderboard, the whole field: a club sends this to everybody, and
  // everybody looks for themselves. Gross AND net wherever there are strokes.
  const columns = clubs
    ? clubs.columns
    : team
    ? teamBasis === "stableford"
      ? ["Points", "Gross"]
      : ["Gross", "Net"]
    : !basis.isStroke
      ? ["Played", "Points"]
      : [...(basis.isStableford ? ["Points", "Gross"] : ["Gross", "Net", "To par"]), ...(thruColumn ? ["Thru"] : [])];
  // A figure the board dashes is empty here: a closed round's side with a hole missing has no total (Rule 3.3c),
  // and the report printed its sixty-five beside the winner's seventy-one.
  const sideCells = (s: ReportStandingSide): string[] => {
    const cell = (figure: number, known: boolean | undefined) => (known === false ? "" : String(figure));
    const gross = cell(s.gross, s.grossKnown);
    return teamBasis === "stableford" ? [cell(s.points, s.pointsKnown), gross] : [gross, cell(s.net, s.netKnown)];
  };
  const sideRows: EventReportRow[] = sides.map((s, i) => ({
    place: sidePlaces[i] ?? "",
    name: namedAfterPlayers(s.name, s.members) || s.members.length === 0 ? s.name : `${s.name} (${s.members.join(", ")})`,
    cells: s.played === 0 ? columns.map(() => "") : sideCells(s),
    note: s.place !== null ? "" : s.noTotal ? s.noTotal.replace(/\.$/, "") : s.played === 0 ? "No return" : "Not placed",
    first: !!first && s.place !== null && s.place === ranks[0],
  }));
  // The position and the to-par through the board's own readers: "T2" is
  // `placeText` over `sharedRanks` (`reportPlace`), and "To par" is the figure
  // the public board prints, on the basis it ranks on (`rankedScore`) — so a
  // net board's to-par is net to par, as it is on the board.
  const playerRows: EventReportRow[] = rows.map((r) => {
    const thru = thruColumn ? [r.holesOwed > 0 && r.thru >= r.holesOwed ? "F" : String(r.thru)] : [];
    const cells = !r.started || r.cutScore
      ? columns.map(() => "")
      : !basis.isStroke
        ? [String(r.played), r.pts]
        : basis.isStableford
          ? [holdsNoOverallTotal(r) ? "" : String(r.points), r.noStrokeTotal ? "" : String(r.gross), ...thru]
          : [String(r.gross), String(r.net), rankedScore(r, basis).text, ...thru];
    return {
      place: board.awaitsFinal ? "" : reportPlace(r, shared),
      name: r.name,
      cells,
      note: r.ranked && !r.cutScore ? "" : unrankedWords(r, completed),
      first: !!first && r.ranked && first.names.includes(r.name) && r.rank === ranks[0],
    };
  });

  const cardRounds = await highlightRoundsFor(state);
  const [prizeRows, contests, money, foot, contestStateOf] = await Promise.all([
    prisma.prize.findMany({
      where: { eventId, winnerId: { not: null } },
      orderBy: { position: "asc" },
      select: { category: true, winnerId: true, amount: true },
    }),
    prisma.contest.findMany({
      where: { eventId },
      orderBy: { createdAt: "asc" },
      select: { id: true, stageId: true, name: true, hole: true, entrants: { where: { won: true }, select: { playerId: true } } },
    }),
    moneySections(state, audience, cardRounds),
    reportFoot(),
    contestStatesFor(eventId),
  ]);
  const nameOf = new Map(state.players.map((p) => [p.id, p.name]));
  const prizes = prizeRows
    .map((p) => ({
      what: p.category,
      winners: [nameOf.get(p.winnerId ?? "") ?? ""].filter(Boolean),
      amount: money.prizeAmount(p.amount),
    }))
    .filter((p) => p.winners.length > 0);
  /**
   * ON THE COURSE, next after the prizes (2026-10-23): the twos, nearest the
   * pin and the longest drive — each only where it ran and somebody won it.
   * A contest's amount is the pot the money screen holds for it (`moneyFor`),
   * shared where it was shared, and only on a copy that shows amounts. One that
   * is not over yet is only led (`contestState`), and says so with no amount.
   */
  const onTheCourse = [
    ...money.twos,
    ...contests
      .filter((c) => c.entrants.length > 0)
      .map((c) => {
        const pot = money.contestPots.get(c.id) ?? 0;
        const leading = contestStateOf({ id: c.id, stageId: c.stageId, winnerIds: c.entrants.map((e) => e.playerId) }) === "leading";
        return {
          what: c.hole > 0 && !c.name.includes(String(c.hole)) ? `${c.name}, hole ${c.hole}` : c.name,
          who: listWords(c.entrants.map((e) => nameOf.get(e.playerId) ?? "").filter(Boolean)),
          detail: leading ? "Leading" : pot > 0 ? `${money.money(pot)}${c.entrants.length > 1 ? ", shared" : ""}` : "",
        };
      })
      .filter((c) => c.who),
  ];

  // ── Flights: each flight's winner, from the reader Prizes and Today use ──
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const finals = flightFinals(state);
  const flights =
    individual && !knockout && !clubs && state.groups.length > 1
      ? flightStandings(state).flatMap((f) => {
          const top = f.rows.filter((r) => r.rank === 1);
          if (top.length === 0) return [];
          const row = rowById.get(top[0].id);
          // What he won with a final of the flight's own is that final, never his score before it.
          const own = finals.get(f.groupId);
          const figure = own ? (own.is === "halved" ? HALVED_THE_FINAL : wonTheFinal(own.how)) : row ? rowFigure(row, basis) : "";
          return [{ label: f.label, names: top.map((t) => nameOf.get(t.id) ?? "").filter(Boolean), figure }];
        })
      : [];

  // ── A knockout's draw, round by round, with the margins the committee recorded ──
  const margins = knockout
    ? new Map((await prisma.bracketWinner.findMany({ where: { eventId }, select: { key: true, result: true } })).map((w) => [w.key, w.result.trim()]))
    : new Map<string, string>();
  // At the finish, a flight that held one player says how it ended. One read out before the day has no line it did not have.
  const aloneIn = new Map(
    (completed && !completedBefore(event, FLIGHT_OF_ONE_FROM) ? loneFlightsOf(state) : []).map(({ lone }) => [
      lone.key,
      lone.recorded && !lone.left ? wonWithoutAMatch(lone.flight, lone.player) : noWinnerRecorded(lone.flight),
    ]),
  );
  const draw = board.draws.flatMap((d) => {
    const alone = aloneIn.get(d.view.rounds[0]?.matches[0]?.key ?? "");
    if (alone) return [{ label: d.label, ties: [alone] }];
    const ties = d.view.rounds.flatMap((round) =>
      round.matches.flatMap((m) => {
        if (!m.winnerId || !m.a.playerId || !m.b.playerId) return [];
        const [w, l] = m.winnerId === m.a.playerId ? [m.a, m.b] : [m.b, m.a];
        return [`${round.label}: ${w.name} beat ${l.name}${marginWords(margins.get(m.key))}`];
      }),
    );
    return ties.length ? [{ label: board.draws.length > 1 ? d.label : "The draw", ties }] : [];
  });

  // ── Each round, when there is more than one ──────────────────────────────
  const { locale } = await formattingForEvent(eventId);
  const rounds =
    stages.length > 1
      ? lines.map((l, i) => {
          // Where the rounds are scored in different ways, each says its own: "Round 2 (Medal, net)", and "Ann · 70" beside it.
          const named = state.overallRounds.differ && !!stages[i];
          return {
            label: named ? roundWithItsWay(state.stages, stages[i]) : l.label,
            date: shortDate(cleanIsoDate(stages[i]?.playedOn), locale),
            result: named && ranksPlayersAlone(stages[i]) ? l.result.replace(/ (net|gross)\b/, "") : l.result,
          };
        })
      : [];

  // ── How it was won: the week sheet's table after each round ──────────────
  let movement: EventReport["movement"] = null;
  let climb: ReturnType<typeof movementStory>["climb"] = null;
  let movedRounds: MovementRound[] = [];
  // …except one published as strokes whose board is on matches: its cards were added up, which is not how those were won.
  if (individual && !knockout && !clubs && !board.awaitsFinal && stages.length > 1 && (basis.isStroke || publishedOnCards(state) !== true)) {
    const moved = await movementRoundsFor(state, basis.isStableford ? "stableford" : basis.isNet ? "net" : "gross");
    if (moved.rounds.length > 1) {
      const words = (v: number) =>
        !basis.isStroke
          ? `${halves(v)} match points`
          : moved.basis === "stableford"
            ? `${v} points`
            : moved.basis === "gross"
              ? `gross ${v}`
              : `net ${v}`;
      const told = movementStory(moved.rounds, words);
      // A match is won against one opponent, not a field: no "biggest climb".
      climb = basis.isStroke ? told.climb : null;
      movedRounds = moved.rounds;
      // The podium, by the BOARD's places — the table under the champion.
      const podium = rows.filter((r) => holdsPosition(r) && r.rank <= 3);
      // The last round's places are the final ones, unless a final was played after it.
      const earlier = theFinal ? moved.rounds : moved.rounds.slice(0, -1);
      movement = {
        story: told.story,
        // The board's own places — the final ones only once it is over.
        columns: [...earlier.map((r) => shortRound(r.label)), completed ? "Final" : "Now"],
        rows: podium.map((r) => {
          const places = [...earlier.map((round) => placeIn(round.rows, r.id)), placeText(r, shared)];
          const nums = places.map((p) => Number(p.replace(/^T/, "")) || 0);
          return { name: r.name, places, up: nums.map((n, i) => i > 0 && n > 0 && nums[i - 1] > 0 && n < nums[i - 1]) };
        }),
      };
    }
  }

  // ── Highlights and the numbers, off the cards ────────────────────────────
  const found = reportHighlights(cardRounds);
  const venues = await venueNames(
    state,
    cardRounds.map((r) => r.venue),
  );
  const severalVenues = new Set(cardRounds.filter((r) => r.strokePlay).map((r) => r.venue)).size > 1;
  const holeWords = (h: HoleStat) => `Hole ${h.hole}${severalVenues && venues.get(h.venue) ? ` at ${venues.get(h.venue)}` : ""}`;
  const best = bestRoundOf(outcomes, stages);
  const several = stages.length > 1;
  // The names once each, however many rounds they did it in, and the rounds beside them.
  const whoOf = (holders: Array<{ name: string }>) => whoWords([...new Set(holders.map((h) => h.name))]);
  const whereOf = (holders: Array<{ name: string; round: string }>) => (several ? holdersWords(holders, true, 3) : "");
  const feat = (label: string, feats: typeof found.eagles) =>
    feats.length <= 4
      ? feats.map((e) => ({
          label: label === "Hole-in-one" ? label : e.what === "albatross" ? "Albatross" : "Eagle",
          who: e.name,
          what: e.what === "hole-in-one" ? `Hole ${e.hole}${e.par ? `, par ${e.par}` : ""}${several ? `, ${e.round}` : ""}` : `${e.strokes} on the par-${e.par} hole ${e.hole}${several ? `, ${e.round}` : ""}`,
        }))
      : [{ label: label === "Hole-in-one" ? "Holes-in-one" : "Eagles", who: whoOf(feats), what: `${feats.length} of them` }];
  // On a gross board the best round IS the lowest gross; said once.
  const lowSameAsBest = !!best && !!found.lowestGross && best.figure === `gross ${found.lowestGross.score}`;
  const highlights = [
    ...feat("Hole-in-one", found.aces),
    ...feat("Eagle", found.eagles),
    ...(best ? [{ label: "Best round", who: `${whoWords(best.names)} · ${best.figure}`, what: listWords(best.rounds) }] : []),
    ...(found.lowestGross && !lowSameAsBest
      ? [{ label: "Lowest gross", who: `${whoOf(found.lowestGross.holders)} · ${found.lowestGross.score}`, what: whereOf(found.lowestGross.holders) }]
      : []),
    ...(found.bestNine
      ? [
          {
            label: "Best nine holes",
            who: `${whoOf(found.bestNine.holders)} · ${found.bestNine.score}`,
            what: [`${capital(toParWords(found.bestNine.toPar))} on the ${found.bestNine.holders[0].nine} nine`, whereOf(found.bestNine.holders)].filter(Boolean).join(", "),
          },
        ]
      : []),
    ...(found.longestRun
      ? [
          {
            label: "Longest run at par or better",
            who: `${whoOf(found.longestRun.holders)} · ${found.longestRun.length} holes`,
            what:
              found.longestRun.holders.length === 1
                ? `Hole ${found.longestRun.holders[0].from} to ${found.longestRun.holders[0].to}${several ? `, ${found.longestRun.holders[0].round}` : ""}`
                : whereOf(found.longestRun.holders),
          },
        ]
      : []),
    ...(found.mostBirdiesInARound
      ? [
          {
            label: several ? "Most birdies in a round" : "Most birdies",
            who: `${whoOf(found.mostBirdiesInARound.holders)} · ${found.mostBirdiesInARound.count}`,
            what: whereOf(found.mostBirdiesInARound.holders),
          },
        ]
      : []),
    ...(found.mostBirdies
      ? [{ label: "Most birdies in the tournament", who: `${whoWords(found.mostBirdies.names)} · ${found.mostBirdies.count}`, what: "Across every round" }]
      : []),
    ...(climb
      ? [
          {
            label: "Biggest climb",
            who: `${whoWords(climb.names)} · up ${climb.places}`,
            what: climb.place ? `To ${climb.place.startsWith("T") ? `share ${placeOrdinal(Number(climb.place.slice(1)))}` : placeOrdinal(Number(climb.place))} after ${climb.round}` : `After ${climb.round}`,
          },
        ]
      : []),
  ];
  const n = found.numbers;
  // Counted off hole scores, so where nobody wrote one there is nothing to
  // count: a knockout kept by "tap who won" said "0 birdies" over 128 ties,
  // and one with no cards at all said the same.
  const anyHoleScored = cardRounds.some((r) => r.cards.some((c) => c.strokes.some((s) => s !== null)));
  const numbers: Array<{ figure: string; label: string }> =
    !anyHoleScored
      ? []
      : [
          ...(n.cards > 0 ? [{ figure: String(n.cards), label: n.cards === 1 ? "card returned" : "cards returned" }] : []),
          { figure: String(n.birdies), label: n.birdies === 1 ? "birdie" : "birdies" },
          ...(n.eagles > 0 ? [{ figure: String(n.eagles), label: n.eagles === 1 ? "eagle or better" : "eagles or better" }] : []),
          ...(n.everyRound ? [{ figure: String(n.everyRound), label: "played every round" }] : []),
          ...n.hardest.slice(0, 1).map((h) => ({ figure: holeWords(h), label: `hardest: par ${h.par}, average ${averageWords(h.average)}` })),
          ...n.easiest.slice(0, 1).map((h) => ({ figure: holeWords(h), label: `easiest: par ${h.par}, average ${averageWords(h.average)}` })),
        ];

  const comingUp = await comingUpFor(state, audience);

  // ── The rich report (2026-10-23): what it leads with, and its picture ────
  const playedRounds = counted.filter((s) => state.roundsWithResults.has(s.id)).length;
  const league = individual && !knockout && playedRounds >= 3 && (basis.isStableford || !basis.isStroke);
  const baseKind: ReportKind = clubs ? "league" : knockout ? "knockout" : team ? "team" : league ? "league" : !basis.isStroke ? "match" : basis.isStableford ? "stableford" : "stroke";
  const kind: ReportKind = casual ? "casual" : baseKind;
  const casualLine = casual ? (await casualStanding(state)).matchLine : "";
  /**
   * BY HOW MUCH, for the news line: the strokes (or points) between the
   * winner and second on the figure the board ranks on — "by 3", "by 2
   * points", "on countback" where they were level. Only for a finished stroke
   * or points board with one winner; a match is won by a margin of its own.
   */
  const margin = (() => {
    if (theFinal) return !over || theFinal.is !== "won" ? "" : theFinal.firstPlace ? "in a play-off" : `${theFinal.how} in the final`;
    if (clubs || !over || (kind !== "stroke" && kind !== "stableford" && kind !== "league")) return "";
    if (!basis.isStroke) return "";
    const winners = rows.filter((r) => r.ranked && r.rank === ranks[0]);
    const next = rows.find((r) => r.ranked && r.rank === ranks[1]);
    if (winners.length !== 1 || !next || next.cutScore) return "";
    const v = (r: StandingRow) => (basis.isStableford ? r.points : basis.isNet ? r.net : r.gross);
    const by = Math.abs(v(winners[0]) - v(next));
    if (by === 0) return "on countback";
    return basis.isStableford ? `by ${by} ${by === 1 ? "point" : "points"}` : `by ${by}`;
  })();
  // A casual match is summed up in the one line its own screen uses ("Bea Zed won 2&1").
  const lead = casualLine
    ? [{ label: "Overall", lines: [{ place: over ? "The match" : "So far", names: [casualLine], figure: "", how: "" }] }]
    : clubs
      ? clubs.lead
      : state.tableIs === "so-far"
      ? []
      : [
          // Nobody is first on Results: whom the committee named, and every flight's own places all the same.
          ...(given ? [{ label: "Overall", lines: [{ place: "Winner", names: [given.championName], figure: "", how: given.note }] }] : []),
          ...(await leadFor({
            state,
            board,
            rows,
            sides,
            teamBasis,
            basis,
            kind: baseKind,
            over,
            completed,
            knockout,
            margins,
            rowById,
            nameOf,
            firstPlaces,
            theFinal,
            finals,
            confirmedNote: confirmed?.note ?? "",
            confirmedChampion: confirmed?.championName ?? "",
          })),
        ];
  // A casual round's picture is its settle-up, drawn by the page itself.
  // Nor is there one for a league of clubs: every picture is drawn from the players' own rows.
  const pictures = casual || clubs
    ? { hero: null, holeStrip: null }
    : await picturesFor({
        state,
        board,
        rows,
        sides,
        totals,
        teamBasis,
        basis,
        kind,
        over,
        cardRounds,
        stages: counted,
        shared,
        margins,
        movedRounds,
        completed,
        publicCopy: audience.kind === "public",
      });

  // A Best Ball round's sides as drawn, so the report says each side's figure (S7, PE M2); null for any other round.
  const bestBallFacts = new Map(await Promise.all(stages.map(async (s) => [s.id, await bestBallSheetFacts(eventId, s)] as const)));
  const facts: Array<{ label: string; value: string }> = [
    { label: "Format", value: stages.length === 1 ? "One round" : `${countWords(stages.length).replace(/^./, (c) => c.toUpperCase())} rounds` },
    ...stages.map((s) => {
      const f = lookupFormat(s.format.trim());
      const name = f?.name ?? s.format;
      // A Stableford is a FORMAT, whatever basis it is stored on — the one
      // reader of that is `isStablefordRound`, never the basis alone.
      const what = isStablefordRound(s.scoringBasis, s.format)
        ? /stableford/i.test(name)
          ? name
          : `${name}, Stableford`
        : `${s.scoringBasis === "gross" ? "Gross" : "Net"} ${name.toLowerCase()}`;
      /**
       * THE ALLOWANCE IT WAS PLAYED OFF ("95% of handicap"), where the round
       * has one: an individual net round by `individualAllowanceFor`, a team
       * round off handicap by `teamAllowanceShort` (a Best Ball round by size of side) — the figures the board
       * priced it with. A net round of singles matches says the share the rules pages say (`singlesMatchAllowance`); a gross round has none.
       */
      const individualPct = (isSinglesMatchRound(s) ? singlesMatchAllowance(s) : individualAllowanceFor(s))?.allowance ?? null;
      const teamPct =
        needsTeams(s.format) && s.scoringBasis.trim().toLowerCase() !== "gross" ? teamAllowanceShort(s, bestBallFacts.get(s.id) ?? null) : null;
      const pct = individualPct !== null ? (individualPct > 0 ? `${individualPct}%` : null) : teamPct;
      return {
        label: roundLabel(stages, s.id) || s.description || "Round",
        value: `${what}, ${nineWords(s.holes, s.nine)}${pct ? `, ${pct} of handicap` : ""}`,
      };
    }),
    { label: "Field", value: `${state.confirmed.length} ${state.confirmed.length === 1 ? "player" : "players"}` },
    /**
     * A KNOCKOUT STILL BEING PLAYED SAYS HOW FAR IT HAS GOT (2026-10-23). It
     * names no leader, rightly, and said nothing else either: sixty-five
     * results of a draw of 129 and no word of how many were left. One draw
     * only — a plate's field is the main draw's losers, counted twice.
     */
    ...(knockout && !over && board.draws.length === 1
      ? (() => {
          const views = board.draws.map((d) => d.view);
          const ties = knockoutProgress(...views);
          const left = stillInTheDraw(...views);
          return [
            { label: "Ties played", value: `${ties.decided} of ${ties.total}` },
            { label: "Still in", value: `${left.stillIn} of ${left.drawn}` },
          ];
        })()
      : []),
  ];

  return {
    name: event.name,
    where: [event.dates.trim(), event.course.trim()].filter(Boolean).join(" · "),
    club: { name: board.brand?.name ?? "", logoUrl: board.brand?.logoUrl ?? "" },
    kind,
    lead,
    // A ladder or a bar chart says who won on the rounds; where a final decided it, or is still to, they did not say who won.
    hero: title && pictures.hero?.kind !== "holes" ? null : pictures.hero,
    holeStrip: pictures.holeStrip,
    onTheCourse,
    // Second place "lost the play-off": recorded in the Make results final box, or (older events) by the confirmed champion.
    margin: first && lead[0]?.lines[1]?.how.startsWith(LOST_THE_PLAYOFF) ? "in a play-off" : margin,
    venue: event.course.trim(),
    moneyPending: [money.pending ? "Side games settle when the last card is in." : "", ...money.notWorkedOut, stillToSettle(money.waitingContests, false)].filter(Boolean).join(" "),
    standing: money.standing,
    foot,
    // What the report calls finished: a knockout with its final played is (`over`).
    completed: over,
    // A casual round names nobody "Champion": its one line says who won the match.
    first: casual ? null : first,
    ribbon: casual ? "" : eventRibbon({ completed: over, first }),
    story,
    storyByOrganizer: recap.length > 0,
    facts,
    rankedBy: clubs
      ? clubs.rankedBy
      : totals?.none
      ? ""
      : team
      ? `Ranked by ${teamBasis === "stableford" ? "Stableford points" : `${teamBasis} strokes`}${totals ? ", every round added together" : ""}`
      : anyResult
        ? `Ranked by ${board.unit}${theFinal ? ", then the final" : ""}`
        : "",
    // A knockout's table is the round that seeded the draw, and says so. A
    // STRAIGHT knockout has no such round (2026-10-23: a draw of 129 printed
    // "The qualifying round" over 129 rows of dashes): its draw is the result.
    boardTitle: clubs ? "The league table" : knockout ? "The qualifying round" : team ? "The sides" : "The leaderboard",
    totalNote: casual || clubs ? "" : (totals?.none ?? (given && title ? board.totalNote.replace(finalNote(title), "").trim() : board.totalNote)),
    columns,
    // No empty tables (the report while it is played): sides only once one has
    // played, players only once there is a result — and never for a straight
    // knockout, whose draw is its result.
    rows: clubs
      ? clubs.rows
      : team
      ? sides.some((s) => s.played > 0)
        ? sideRows
        : []
      : (knockout && isStraightKnockout(stages)) || !anyResult
        ? []
        : playerRows,
    prizes,
    audience: audience.kind,
    amounts: showsAmounts(audience, event.reportAmounts),
    amountsNote: amountsNoteFor(event.reportAmounts),
    flights,
    draw,
    rounds,
    movement,
    highlights,
    numbers,
    skins: money.skins,
    sideGames: money.sideGames,
    costs: money.costs,
    settleUp: money.settleUp,
    comingUp,
  };
}

/** "Round 2" → "R2" for a narrow column; anything else as it is. */
function shortRound(label: string): string {
  const m = /^Round (\d+)$/.exec(label.trim());
  return m ? `R${m[1]}` : label;
}

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * "Round 1 and Round 2" for one holder, "Ann in Round 1; Bob and Cat in Round 2"
 * for several — or just the rounds once there are more holders than a line holds.
 */
function holdersWords(holders: Array<{ name: string; round: string }>, rounds: boolean, most: number): string {
  const names = [...new Set(holders.map((h) => h.name))];
  if (!rounds) return names.length > most ? "" : listWords(names);
  const roundsIn = [...new Set(holders.map((h) => h.round))];
  if (names.length === 1 || roundsIn.length === 1 || names.length > most) return listWords(roundsIn);
  return roundsIn
    .map((round) => `${listWords([...new Set(holders.filter((h) => h.round === round).map((h) => h.name))])} in ${round}`)
    .join("; ");
}

/**
 * THE BEST ROUND OF A TOURNAMENT OF SEVERAL, read off the board's own winner
 * of each round (`roundOutcomesFor` — the reader `resultLinesFor` words) and
 * never worked out again. Only where every counted round is scored in the same
 * unit over the same holes: a Stableford round is not compared with a medal,
 * nor a nine with an eighteen. Null with one round — the champion is that.
 */
function bestRoundOf(
  outcomes: Array<{ stageId: string; outcome: RoundOutcome }>,
  stages: Array<{ id: string; holes: number }>,
): { names: string[]; figure: string; rounds: string[] } | null {
  if (stages.length < 2) return null;
  const scored = outcomes.flatMap(({ stageId, outcome }) =>
    outcome.kind === "stroke" &&
    (outcome.unit === "net" || outcome.unit === "gross" || outcome.unit === "pts") &&
    outcome.winners.length > 0 &&
    Number.isFinite(Number(outcome.winners[0].score))
      ? [{ stageId, unit: outcome.unit, label: outcome.label, value: Number(outcome.winners[0].score), names: outcome.winners.map((w) => w.name) }]
      : [],
  );
  if (scored.length < 2) return null;
  const unit = scored[0].unit;
  const holes = stages.find((s) => s.id === scored[0].stageId)?.holes;
  if (scored.some((s) => s.unit !== unit || stages.find((x) => x.id === s.stageId)?.holes !== holes)) return null;
  const higher = unit === "pts";
  const top = higher ? Math.max(...scored.map((s) => s.value)) : Math.min(...scored.map((s) => s.value));
  const at = scored.filter((s) => s.value === top);
  return {
    names: [...new Set(at.flatMap((s) => s.names))],
    figure: unit === "pts" ? `${top} points` : `${unit} ${top}`,
    rounds: at.map((s) => s.label),
  };
}
