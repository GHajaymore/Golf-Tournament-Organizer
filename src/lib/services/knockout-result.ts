import "server-only";
import type { BracketReport, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { disqualifiedInDrawWords, drawnWithoutWords, type DisqualifiedInDraw } from "@/lib/domain/disqualified-in-the-draw";
import {
  buildBracket,
  cardAsRoundClosedLine,
  DRAW_CHECK_BUSY_WORDS,
  DRAW_MADE_WORDS,
  DRAW_NOT_CHECKED_WORDS,
  DRAW_STANDS_WORDS,
  drawAskedWords,
  drawBrackets,
  drawFollowsTheScores,
  drawIsPublished,
  drawTakesMorePlayers,
  drawMadeWith,
  drawnByHandicapWords,
  drawNotCheckedLine,
  drawStillHolds,
  flightsOwedACheck,
  isBracketMode,
  parseBracketDraw,
  reportsHoldWords,
  reportWaitsWords,
  resultsWaitWords,
  resultWaitsWords,
  sameSetting,
  serializeBracketDraw,
  setAsideWords,
  settingInUse,
  tieNotReady,
  type BracketMatch,
  type DrawAsked,
  type DrawAskedOver,
  type GoneFromATie,
  type TieNamed,
} from "@/lib/domain/bracket";
import { dividedAgainAs, parseFlightPlan, planWithoutLeavers, serializeFlightPlan } from "@/lib/domain/bracket-flights";
import { LONE_WINNER_RECORDED } from "@/lib/domain/confirm-again";
import { flightLabel } from "@/lib/domain/flight-label";
import { loneFlightWords, loneHasLeftRefusal, wonWithoutAMatch, type LoneFlight } from "@/lib/domain/flight-of-one";
import { firstPlaceLineOf } from "@/lib/domain/prize-line";
import { bracketDraws, myTie, tieByKey, tieReportRefusal } from "@/lib/domain/my-tie";
import { drawRoundWords, laterTieHold, playOffShows, thirdPlaceCard, thirdPlaceFrom, type OtherResult, type TieHold } from "@/lib/domain/knockout-ties";
import { beatWords } from "@/lib/domain/knockout-play-by";
import { matchHasBegun } from "@/lib/domain/single-match";
import { resolveThirdPlace, THIRD_PLACE_IN_FLIGHTS } from "@/lib/domain/third-place";
import {
  asThePageShowed, cleanShowed, drawnAsSeen, reportAsThePageShowed, reportShown, sidesRead, sidesWritten,
  type PressedAs, type ReportShown, type Sides, type TieDoes,
} from "@/lib/domain/drawn-as-seen";
import { qualifyingPlayed } from "@/lib/domain/draw-seeding";
import { pairsDrawRefusal } from "@/lib/domain/round-shape";
import { outOfDateWords } from "@/lib/domain/card-write";
import { fieldsAt } from "@/lib/domain/date-words";
import { cleanMargin } from "@/lib/domain/score-payload";
import { aTieIsPlayedIn, inNoFlightRefusal } from "@/lib/domain/who-may-be-drawn";
import { flightEntrants } from "./bracket-flights-props";
import { actorName, takeBackFirstPrizes } from "./confirm-again";
import { divisionFollowsTheCut } from "./cut-record";
import { logAudit, roundWordsFor } from "./action-shared";
import { levelForTheLastPlace, roundInTheDrawsWords } from "./bracket-view";
import { drawWasEverPublished, roundsOnceClosed } from "./flights-fixed";
import { loneFlightsOf } from "./lone-flights";
import { matchStartsFor } from "./match-start";
import { takeOffLinesOfFlightsGone } from "./prize-lines-follow-a-flight";
import { refuseScoreWriteIfCompleted } from "./tournament-status";
import { EVENT_BUSY_REFUSAL, lockEventFirst, redrawBusy, redrawMatchSides, refusedIfBusy, reportBusy } from "./round-cards";
import { isKnockoutRound, isPlayingRound, isStraightKnockout, KNOCKOUT_STAGE_TYPES } from "@/lib/stage-types";
import { loadEventState, loadEventStateUncached } from "./tournament";

type EventState = NonNullable<Awaited<ReturnType<typeof loadEventState>>>;

/** The limits of a knockout write behind the event's lock: the close's own, which is the longest thing it waits for. */
const UNDER_THE_EVENT_LOCK = { maxWait: 5_000, timeout: 15_000 } as const;

/**
 * THE ROUND THAT CARRIES A DIVISION'S OWN MARK: the knockout's, while it is played in flights. A mark there says that Complete left the
 * division owed a check for who has left (`flightsOwedACheck`), and nothing else. So a score's ask takes none off there
 * (`keepPublishedDraw`), and a score or a cut puts none on (`markTheDrawOwed`): one constant, so the two cannot come to differ.
 */
const A_DIVISIONS_OWN_ROUND = { type: { in: [...KNOCKOUT_STAGE_TYPES] }, event: { bracketMode: "flights" } };

/** A report on a tie the reporter is not in, whichever of the two draws it is held to. */
const NOT_IN_THE_TIE = "You can only report a tie you are playing in.";

/**
 * HAS THIS KNOCKOUT BEEN PLAYED (5.3, design-redraw-race-final, 23 Dec 2026): the ONE answer for every door that asks
 * whether a draw may move. A result is played; so is a result a player has REPORTED and the club has not answered yet
 * (Golf Product Lead, Q3, 22 Dec 2026: the two players saying they played it is the strongest sign they did). Asked on
 * the transaction that holds the event's lock, so a report filed this instant is counted or waits.
 *
 * `reportKeys`, the ties holding a report, so a refusal can name them (`reportedTies`).
 */
export type KnockoutPlayed = { results: number; reports: number; reportKeys: string[] };

export async function knockoutHasBeenPlayed(db: Prisma.TransactionClient, eventId: string): Promise<KnockoutPlayed> {
  const results = await db.bracketWinner.count({ where: { eventId } });
  const reports = await db.bracketReport.findMany({ where: { eventId }, select: { key: true } });
  return { results, reports: reports.length, reportKeys: reports.map((r) => r.key) };
}

/** Played at all: a result, or a report waiting. */
export function playedAtAll(played: KnockoutPlayed): boolean {
  return played.results > 0 || played.reports > 0;
}

/** The ties holding a report, named off the draw as it stands, in the draw's order (a key no longer in it is left out). */
export function reportedTies(state: EventState, keys: readonly string[]): TieNamed[] {
  const wanted = new Set(keys);
  return bracketDraws(state.brackets).flatMap(({ view }) =>
    view.rounds.flatMap((rd) => rd.matches.filter((m) => wanted.has(m.key)).map((m) => ({ a: m.a.name, b: m.b.name }))),
  );
}

/**
 * MAY THE DRAW OR ITS ARRANGEMENT MOVE NOW (5.3, second read of the redraw PR, 23 Dec 2026): asked by every door that
 * moves one (the arrangement, the flights divided, cleared, moved or reseeded, the number that go through) on its transaction, AFTER it has taken
 * the event's lock, so a report filed while the door was deciding is seen here and not written over. "" where nothing
 * has been played. A report waiting: 5.3-b's words naming its ties, the names read on the same transaction and only
 * then. A result: the door's own sentence (`results`).
 */
export async function drawHeldUnderLock(tx: Prisma.TransactionClient, eventId: string, what: "draw" | "flights" | "number", results: string): Promise<string> {
  const played = await knockoutHasBeenPlayed(tx, eventId);
  if (played.reports > 0) {
    const state = await loadEventStateUncached(eventId, undefined, tx);
    return reportsHoldWords(state ? reportedTies(state, played.reportKeys) : [], what);
  }
  return played.results > 0 ? results : "";
}

/** An instant as the club's clock reads it, "14:05": a line in Recent changes says when, in the club's own zone. */
function clubClock(at: Date, zone: string): string {
  const f = fieldsAt(at, zone || undefined);
  if (!f) return "";
  return `${String(f.hour).padStart(2, "0")}:${String(f.minute).padStart(2, "0")}`;
}

const marginSaid = (margin: string) => (margin ? ` ${margin}` : "");

/**
 * Q2 (Golf Product Lead, 22 Dec 2026): the draw's press, or the To play list, on a place that holds another tie now.
 * It names the tie as it is and says nothing was recorded; never "record it again" (that tie was never played).
 */
export function drawChangedWords(now: TieNamed): string {
  return `The draw has changed: that place now holds ${now.a} v ${now.b}, so nothing was recorded. Reload to see the draw as it is.`;
}

/** The place a press named is not in the draw at all any more. */
export const TIE_GONE_WORDS = "That tie isn't in the draw any more, so nothing was recorded. Reload to see the draw as it is.";

/** How a report reads in a sentence: who reported, whether they won, and the other player of the tie they reported. */
type ReportSaid = { reporter: string; won: boolean; other: string; margin: string };
const reportedHow = (r: ReportSaid) => `${r.reporter} reported ${r.won ? "beating" : "losing to"} ${r.other}${marginSaid(r.margin)}`;

/**
 * 5.2-a (Golf Product Lead, 23 Dec 2026): a report refused at filing, from a page drawn before the draw changed. Said
 * only once its line (5.2-b) has been written: "The club has been told" is true then and only then.
 */
export function reportNotTakenWords(input: { inTheTie: boolean; now: TieNamed; winner: string; loser: string; margin: string }): string {
  const result = `your result, ${input.winner} beat ${input.loser}${marginSaid(input.margin)}, was not sent on. The club has been told.`;
  return input.inTheTie
    ? `The draw has changed: your match is now ${input.now.a} v ${input.now.b}, so ${result}`
    : `The draw has changed and you are no longer in that tie, so ${result}`;
}

/** 5.2-b: the Recent changes line of a report refused at filing, with the time it reached the club. */
export function reportNotTakenLine(said: ReportSaid & { clock: string; now: TieNamed }): string {
  return `Report not taken: ${reportedHow(said)} at ${said.clock}, after the draw changed; that place now holds ${said.now.a} v ${said.now.b}.`;
}

/** Q2 / 5.2-c: Approve, on a report whose tie has changed since it was filed (the belt). */
export function reportSetAsideWords(said: ReportSaid & { now: TieNamed }): string {
  return `The draw has changed since ${reportedHow(said)}: that place now holds ${said.now.a} v ${said.now.b}, so the report was set aside and nothing was recorded.`;
}

/** Q4 / 5.2-c: its Recent changes line: who reported what, when, and the tie that place holds now. */
export function reportSetAsideLine(said: ReportSaid & { clock: string; now: TieNamed }): string {
  return `Report set aside: ${reportedHow(said)} at ${said.clock}; the draw changed and that place now holds ${said.now.a} v ${said.now.b}.`;
}

/**
 * The same line where the other player of the tie it was filed on cannot be named (second addendum, G2, 24 Dec 2026): a report never goes
 * without a trace. The one sentence for Approve and for a first result (`reportAnswered`).
 */
function reportOfTheirTieLine(said: { reporter: string; now: TieNamed }): string {
  return `Report set aside: ${said.reporter}'s report of their tie, after the draw changed; that place now holds ${said.now.a} v ${said.now.b}.`;
}

/** Who reported it, by the name the club has for that player now; one who has left the field, by the name kept with the report. */
const reporterNow = (state: EventState, report: BracketReport): string => state.players.find((p) => p.id === report.reportedById)?.name ?? report.reportedBy;

/** The club's own Set aside (the press "Turn down"), on the record: who reported what, when, and that the tie is open. */
function reportTurnedDownLine(said: ReportSaid & { clock: string; draw: string }): string {
  return [`Report set aside: ${reportedHow(said)} at ${said.clock}; the tie stays open.`, said.draw].filter(Boolean).join(" ");
}

/**
 * A report put over the other player's, who named the other winner (Golf Product Lead, 24 Dec 2026, fourteenth sheet, section 1, "Follows"):
 * a tie holds one report, so what the first said is kept here.
 */
function reportReplacedLine(was: ReportSaid & { clock: string }, now: ReportSaid): string {
  return `Report replaced: ${reportedHow(was)} at ${was.clock}; ${reportedHow({ ...now, reporter: `${now.reporter} then` })}.`;
}

/**
 * Two margins read as one, FOR THE ONE QUESTION BELOW and nowhere else (Golf Product Lead, 24 Dec 2026, sixteenth sheet's addendum, 1):
 * "3 and 2", "3 & 2" and "3&2" are one margin, and so are "1 UP" and "1up". What is stored, and the margin box's own check, stay as typed.
 */
const marginRead = (margin: string): string => margin.toLowerCase().replace(/ and /g, "&").replace(/\s/g, "");

/** What the desk is told of a report its result has answered, and the report's line on Recent changes; "" where there is none. */
type Answered = { told: string; line: string };

/**
 * A FIRST RESULT RECORDED WHILE A PLAYER'S REPORT WAITS IS STORED, AND THE DESK IS TOLD WHAT THE REPORT SAID (Golf Product Lead,
 * 24 Dec 2026, sixteenth sheet and its addendum). The one place that decides it, and the one home of its sentences. In this order:
 *
 *   of another tie        left from before the draw changed: the line Approve writes for one, and the words that say so. Where the other
 *                         player cannot be named, the words name nobody, and the line is still Approve's for that (`reportOfTheirTieLine`);
 *   the other winner      told, and a line: the claim was set aside by the club;
 *   the same winner       told that it is answered, and no line. Its margin is named where it had one and the one recorded is another
 *                         (none is another), and is never copied in: the Committee did not type it.
 *
 * It says what the ROW said, and nothing of what the page showed. Who is who is asked by id, and each is called what he is called now.
 */
function reportAnswered(state: EventState, m: BracketMatch, report: BracketReport, recorded: { winnerId: string; margin: string }): Answered {
  const clock = clubClock(report.createdAt, state.timeZone);
  const inTheTie = (id: string) => id === m.a.playerId || id === m.b.playerId;
  // As Approve reads it: its own two, or for one filed before the tie was kept, the two that place held before the draw changed.
  const pair = sidesRead(report.players) ?? tieInTheDrawBefore(state, m.key);
  const ofThisTie = pair ? tieHolds(m, pair) : inTheTie(report.reportedById) && inTheTie(report.winnerId);
  const won = report.winnerId === report.reportedById;
  const sides: Sides | null = ofThisTie ? [m.a.playerId ?? "", m.b.playerId ?? ""] : pair;
  const otherId = sides ? (sides[0] === report.reportedById ? sides[1] : sides[0]) : won ? "" : report.winnerId;
  const reporter = reporterNow(state, report);
  if (!ofThisTie && !otherId) return { told: "A report from before the draw changed was set aside.", line: reportOfTheirTieLine({ reporter, now: tieNamed(m) }) };
  const said = { reporter, won, other: nameIn(state, otherId), margin: report.result };
  const how = `${reportedHow(said)} at ${clock}`;
  if (!ofThisTie) return { told: `A report from before the draw changed was set aside: ${how}.`, line: reportSetAsideLine({ ...said, clock, now: tieNamed(m) }) };
  if (report.winnerId !== recorded.winnerId) {
    const winner = recorded.winnerId === m.a.playerId ? m.a.name : m.b.name;
    return {
      told: `${how}. That report was set aside: ${winner} is recorded as the winner. Ask both players if you had not seen it.`,
      line: `Report set aside: ${how}; the club recorded ${winner} as the winner.`,
    };
  }
  const marginGone = report.result !== "" && marginRead(report.result) !== marginRead(recorded.margin);
  return { told: `${how}: the same winner, so that report is answered.${marginGone ? ` Its margin, ${report.result}, was not recorded.` : ""}`, line: "" };
}

/** The Recent changes line of every report a player files. Its words are for a person: what it says is read back from `reportSubject`. */
function reportLine(said: { round: string; winner: string; loser: string; margin: string; reporter: string }): string {
  return `${said.round}: ${said.winner} beat ${said.loser}${marginSaid(said.margin)}, reported by ${said.reporter} for approval`;
}

/**
 * WHAT THAT LINE IS ABOUT, by id and never by name (`AuditLog.matchId`, a line's subject): the report's own row, the player who reported
 * and the one reported as the winner. Two players may have one name, and a club may correct a name between two reports. An id holds no
 * colon. Written and read here and nowhere else.
 */
const reportSubject = (r: { id: string; reporterId: string; winnerId: string }): string => [r.id, r.reporterId, r.winnerId].join(":");
/** The same read back, or null for a line that does not say all three: one written before 24 Dec 2026 names nothing. */
function reportSubjectRead(subject: string | null): { id: string; reporterId: string; winnerId: string } | null {
  const [id, reporterId, winnerId] = (subject ?? "").split(":");
  return id && reporterId && winnerId ? { id, reporterId, winnerId } : null;
}

/**
 * WHERE THE TWO PLAYERS DISAGREE, for each report that waits, by tie (Golf Product Lead, 24 Dec 2026, fifteenth sheet, item 9): the LAST
 * thing the player whose report is not waiting reported names the other winner. Who that is, and when, on the club's clock. A player who
 * corrects his own report is still disagreed with, and two who come to agree are not.
 *
 * A tie holds one report, so what the other said last is on the line his own report wrote (`reportSubject`). The report's row goes when it
 * is approved, turned down or set aside: the next starts afresh.
 *
 * The two are told apart by id, and `players` is the field as the page has it, for the name he has now. Somebody who is not in it, and a
 * line that does not say who reported, are said nothing of: a note left out is only a note, and an untrue one sends the desk to the
 * wrong player.
 *
 * One read, and none where no report waits.
 */
export async function otherResultsReported(
  eventId: string,
  timeZone: string,
  players: readonly { id: string; name: string }[],
  waiting: readonly { id: string; key: string; reportedById: string; winnerId: string }[],
): Promise<Map<string, OtherResult>> {
  if (waiting.length === 0) return new Map();
  const lines = await prisma.auditLog.findMany({
    where: { eventId, action: "knockout.report", OR: waiting.map((r) => ({ matchId: { startsWith: `${r.id}:` } })) },
    orderBy: { createdAt: "desc" },
    select: { matchId: true, createdAt: true },
  });
  const said = lines.map((l) => ({ at: l.createdAt, of: reportSubjectRead(l.matchId) }));
  return new Map(
    waiting.flatMap((r): [string, OtherResult][] => {
      const other = said.find((l) => l.of?.id === r.id && l.of.reporterId !== r.reportedById);
      if (!other?.of || other.of.winnerId === r.winnerId) return [];
      const { reporterId } = other.of;
      const by = players.find((p) => p.id === reporterId)?.name;
      return by ? [[r.key, { by, at: clubClock(other.at, timeZone) }]] : [];
    }),
  );
}

/** What every line calls somebody whose row is gone. */
const NOBODY_IN_THE_FIELD = "somebody no longer in the field";

/** A player's name as the state holds it, or the words for somebody whose row is gone. */
function nameIn(state: EventState, id: string): string {
  return state.players.find((p) => p.id === id)?.name ?? NOBODY_IN_THE_FIELD;
}

/** The two players at a tie now, named. */
function tieNamed(m: BracketMatch): TieNamed {
  return { a: m.a.name, b: m.b.name };
}

/** The tie's two players as they are written down beside a result or a report: "a|b". */
const tiePlayers = (m: BracketMatch) => sidesWritten([m.a.playerId ?? "", m.b.playerId ?? ""]);

/** Whether the tie at a place still holds the two players a page drew: in either order (`drawnAsSeen`, not slotted). */
function tieHolds(m: BracketMatch, seen: Sides): boolean {
  return drawnAsSeen({ now: [m.a.playerId ?? "", m.b.playerId ?? ""], seen, slotted: false, drawnAgain: true });
}

/**
 * THE FIRST-ROUND TIE AT A PLACE IN THE DRAW AS IT WAS BEFORE IT CHANGED (5.4, the belt for a report filed before A074,
 * whose `players` is ""): built from `Event.bracketDrawWas` the way the draw is built from `bracketDraw`. Null where it
 * cannot be said: no earlier draw, flights or a plate (a plate is filled by results), or a key that is not there.
 * Only a first-round tie can have moved: a draw is made again only with nothing played.
 */
function tieInTheDrawBefore(state: EventState, key: string): Sides | null {
  const ids = parseBracketDraw(state.event.bracketDrawWas);
  const mode = isBracketMode(state.event.bracketMode) ? state.event.bracketMode : "split";
  if (!ids || mode === "flights" || mode === "plate") return null;
  const seats = ids.map((id, i) => ({ id, name: nameIn(state, id), handicap: 0, seed: i + 1 }));
  const drawn = drawBrackets(seats, mode);
  for (const view of [buildBracket("winners", drawn.main, {}), buildBracket("consolation", drawn.second, {})]) {
    const m = view.rounds[0]?.matches.find((t) => t.key === key);
    if (m) return m.a.playerId && m.b.playerId ? [m.a.playerId, m.b.playerId] : null;
  }
  return null;
}

/**
 * THE DRAW WRITTEN DOWN AT THE FIRST RESULT, OR AT A REPORT (today's rule, now under the lock): a draw not written down
 * yet is written as the page saw it, and with nothing played yet it keeps anybody the Committee let in since. A report
 * writes it down only where there is none (5.3: so a correction cannot move the tie under it); it never rewrites one.
 *
 * A draw scored by hand keeps the setting it was made with (`drawMadeWith`); one written down here for the first time is made with
 * the one in use.
 *
 * A DIVISION INTO FLIGHTS is written down as the page drew it too (G4): less anybody the cut as it now stands leaves out, and
 * less whoever left before the draw was published out of a flight that is short because of it (`leaversOutOfTheFlights`): one that now
 * holds one player, or nobody. From this row on the flight stands as it is stored, so a name still stored there would come back into a
 * draw being played. A flight with two or more still to play is written as it stands, and whoever has left it is a walkover.
 */
async function writeTheDrawDown(tx: Prisma.TransactionClient, eventId: string, state: EventState, by: "result" | "report", actor: string): Promise<void> {
  const stored = state.event.bracketDraw;
  if (parseFlightPlan(stored)) {
    if (by === "result" && (await flightsNotFixedYet(tx, eventId))) await leaversOutOfTheFlights(tx, eventId, "result", actor);
    return divisionFollowsTheCut(tx, eventId);
  }
  if (stored && by === "report") return;
  const unplayed = (await knockoutHasBeenPlayed(tx, eventId)).results === 0;
  if (stored && !unplayed) return;
  if (state.qualifiers.length === 0) return;
  const setting = drawMadeWith(stored) ?? (state.scoredByHand?.decides && !stored ? settingInUse(state.event) : null);
  await tx.event.update({ where: { id: eventId }, data: { bracketDraw: serializeBracketDraw(state.qualifiers.map((p) => p.id), setting) } });
}

/**
 * WHETHER A DIVISION INTO FLIGHTS IS STILL OPEN TO ANYBODY LEAVING (ruling of 24 Dec 2026): no tie has a result, and the players have
 * never been shown the draw. A round opened again after it was shown takes nothing back (G1), so who left since keeps the place. One that
 * only Complete closed is open still, until it has been checked (`flightsOwedACheck`).
 * Asked BEFORE the write that fixes it (a close, the launch, the first result), on that write's own transaction.
 */
export async function flightsNotFixedYet(tx: Prisma.TransactionClient, eventId: string): Promise<boolean> {
  const event = await tx.event.findUnique({ where: { id: eventId }, select: { status: true, bracketMode: true, bracketDraw: true } });
  if (!event || event.bracketMode !== "flights" || !parseFlightPlan(event.bracketDraw)) return false;
  if ((await knockoutHasBeenPlayed(tx, eventId)).results > 0) return false;
  const stages = await tx.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, type: true, closedAt: true, drawOwedAt: true } });
  // Complete closed the round and asked nothing, so for a division it left owed a check no close has fixed it yet.
  if (flightsOwedACheck(event, stages)) return true;
  return !(await drawWasEverPublished(tx, eventId, event, stages));
}

/**
 * THE FLIGHTS AS THE PAGE DREW THEM, WRITTEN DOWN AS THEY ARE FIXED (ruling of 24 Dec 2026, `planWithoutLeavers`): a flight whose
 * players had left before that holds one, or has gone, and publishing the draw does not bring them back. "published": only where
 * the write just made has published it; closing one round of two has not. The caller asked `flightsNotFixedYet` before its write.
 * A division owed a check is answered for by this and by nothing else, so its mark comes off here, before a player is read.
 *
 * The prize lines of a flight that has gone go with it (`takeOffLinesOfFlightsGone`), and the answer is what to say of them, or "".
 */
export async function leaversOutOfTheFlights(tx: Prisma.TransactionClient, eventId: string, by: "published" | "result", actor: string): Promise<string> {
  const event = await tx.event.findUnique({ where: { id: eventId }, select: { status: true, bracketDraw: true } });
  const plan = event ? parseFlightPlan(event.bracketDraw) : null;
  if (!event || !plan) return "";
  if (by === "published") {
    const stages = await tx.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { type: true, closedAt: true } });
    if (!drawIsPublished(event, stages)) return "";
  }
  await tx.stage.updateMany({ where: { eventId, type: { in: [...KNOCKOUT_STAGE_TYPES] }, drawOwedAt: { not: null } }, data: { drawOwedAt: null } });
  const stillIn = await tx.player.findMany({ where: { eventId, status: "confirmed" }, select: { id: true } });
  const next = planWithoutLeavers(plan, stillIn.map((p) => p.id));
  const bracketDraw = serializeFlightPlan(next);
  if (bracketDraw === serializeFlightPlan(plan)) return "";
  const said = await takeOffLinesOfFlightsGone(tx, eventId, plan, next, actor);
  await tx.event.update({ where: { id: eventId }, data: { bracketDraw } });
  return said;
}

/**
 * A DIVISION JUST MADE IS OWED NO CHECK (24 Dec 2026): it holds the field as it stands, so whoever had left is out of it already. The
 * knockout round's mark is of the division before it, or of the draw before there was one, and left on it would take out, at the next
 * result, a player who leaves after this division is made: his opponent is due a walkover. Only where the FIELD is divided (`keepDivision`).
 * A player moved or a flight reseeded is the same division still, so what Complete left owed on it stands.
 */
export async function aNewDivisionOwesNothing(tx: Prisma.TransactionClient, eventId: string): Promise<void> {
  await tx.stage.updateMany({ where: { eventId, ...A_DIVISIONS_OWN_ROUND, drawOwedAt: { not: null } }, data: { drawOwedAt: null } });
}

/**
 * The result's own row. Every write of one names the tie it was recorded on (`players`, A074): the database refuses a
 * row with none on a tournament whose draw has changed (TQ014).
 */
export async function writeBracketWinner(
  db: Prisma.TransactionClient,
  input: { eventId: string; key: string; winnerId: string; result: string | undefined; players: string },
): Promise<void> {
  const { eventId, key, winnerId, players } = input;
  const margin = input.result === undefined ? {} : { result: cleanMargin(input.result) };
  const existing = await db.bracketWinner.findFirst({ where: { eventId, key }, select: { id: true } });
  if (existing) {
    await db.bracketWinner.update({ where: { id: existing.id }, data: { winnerId, players, ...margin } });
  } else {
    await db.bracketWinner.create({ data: { eventId, key, winnerId, players, ...margin } });
  }
}

/** Who has won a tie of two players as it stands, for the one check (`asThePageShowed`). */
export const tieStands = (m: BracketMatch) => ({ now: m.winnerId ?? "", stands: m.winnerId ? beatWords(m) : "" });

/** The same of a flight of one: she is its winner once the Committee has recorded her, and nobody was beaten. */
export const loneStands = (lone: LoneFlight | undefined) => ({
  now: lone?.recorded ? lone.playerId : "",
  stands: lone?.recorded ? wonWithoutAMatch(lone.flight, lone.player).replace(/\.$/, "") : "",
});

/**
 * What a knockout write under the lock answered: the tie as it was read there and what the press does to it (`TieDoes`), or the refusal
 * in words. `heldBy` and `undoes`, on the refusal of a tie that a later result rests on: where the way out is (`TieHold`).
 * `report`: what a first result says of the report it answered (`reportAnswered`), or "" for none; left out where no result was a first.
 */
export type TieUnderLock =
  | { ok: true; state: EventState; tie: NonNullable<ReturnType<typeof tieByKey>>; players: string; does: TieDoes; report?: string }
  | { ok: false; error: string; heldBy?: string; undoes?: number };

/**
 * THE TIE A PRESS NAMED, READ UNDER THE EVENT'S LOCK, before its result is changed or taken back: only while it still holds the two
 * players the page drew (`seen`), and only while the result in is the one the page showed (`pressed`, 24 Dec 2026). The draw it is
 * checked against is the one a close or a correction waiting on the same lock cannot move. And no later result rests on it
 * (`resultHeldBecause`), asked last, of the result the page did see. `margin` is that result's own, for the record.
 * The caller has called `lockEventFirst(tx, eventId)`.
 */
export async function tieAsSeenUnderLock(
  tx: Prisma.TransactionClient,
  input: { eventId: string; key: string; seen: Sides; pressed: PressedAs },
): Promise<(Extract<TieUnderLock, { ok: true }> & { margin: string }) | Extract<TieUnderLock, { ok: false }>> {
  const state = await loadEventStateUncached(input.eventId, undefined, tx);
  const tie = state ? tieByKey(bracketDraws(state.brackets), input.key) : null;
  if (!state || !tie) return { ok: false, error: TIE_GONE_WORDS };
  if (!tieHolds(tie.match, input.seen)) return { ok: false, error: drawChangedWords(tieNamed(tie.match)) };
  const asked = asThePageShowed(tieStands(tie.match), input.pressed);
  if (!asked.ok) return asked;
  const held = asked.does === "in already" ? null : resultHeldBecause(state, input.key);
  if (held) return { ok: false, error: held.said, heldBy: held.heldBy, undoes: held.undoes };
  const row = await tx.bracketWinner.findFirst({ where: { eventId: input.eventId, key: input.key }, select: { result: true } });
  return { ok: true, state, tie, players: tiePlayers(tie.match), does: asked.does, margin: row?.result ?? "" };
}

/**
 * THE PLAY-OFF FOR THIRD IS A MATCH AND NOT A TIE OF THE DRAW, so its result is taken back by the match's own door (`clearMatch`), which
 * asks this once it holds the event: "" where the result in is the one its card showed, else why nothing is cleared. The two sides
 * are that door's to check, as any match's are. Its card is read from the hole its round's sheet sent it off (`matchStartsFor`), as
 * the screen reads it: off the 10th, a match won 5&4 is still under way read from the 1st, and nobody could have cleared it.
 *
 * THE MATCH'S OWN ROW IS HELD FIRST. A hole saved on it is one write of that row and never asks for the event, so the event's lock does
 * not keep it out: one that landed after this read would be cleared unread. THE ORDER IS EVENT, THEN MATCH, THEN ITS CARDS, as at every
 * door that takes more than one of them (`redrawRefusalUnderLock`, `followTheSemiFinals`; a side's card takes Event, then Match, in
 * `putSideCard`), and a save of a hole holds the match and waits for nothing: nobody can hold this row and wait for the event.
 */
export async function playOffRefusedUnderLock(tx: Prisma.TransactionClient, input: { eventId: string; matchId: string; showed: unknown }): Promise<string> {
  const showed = cleanShowed(input.showed);
  const notSaid = outOfDateWords("press");
  if (showed === null) return notSaid;
  await tx.$queryRaw`SELECT id FROM "Match" WHERE id = ${input.matchId} AND "eventId" = ${input.eventId} FOR UPDATE`;
  const row = await tx.match.findFirst({
    where: { id: input.matchId, eventId: input.eventId, round: 0 },
    select: { id: true, round: true, stageId: true, playerAId: true, playerBId: true, teamAId: true, teamBId: true, holes: true, forfeitedBy: true },
  });
  if (!row) return TIE_GONE_WORDS;
  const { startHole } = (await matchStartsFor(input.eventId, tx))(row);
  const players = await tx.player.findMany({ where: { eventId: input.eventId, id: { in: [row.playerAId, row.playerBId] } }, select: { id: true, name: true } });
  const names = new Map(players.map((p) => [p.id, p.name]));
  const card = thirdPlaceCard([{ ...row, startHole }], (id) => names.get(id) ?? "A player no longer in the field", false);
  if (!card) return TIE_GONE_WORDS;
  const { a, b, winnerId } = card;
  const stands = winnerId ? beatWords({ a: { playerId: a.id, seed: null, name: a.name }, b: { playerId: b.id, seed: null, name: b.name }, winnerId }) : "";
  const asked = asThePageShowed({ now: playOffShows(card), stands }, { press: "take back", showed });
  return asked.ok ? "" : asked.error;
}

/** A first result, as its door sends it. A name pressed on the draw is one only where the page showed nobody (`pressed`). */
export type FirstResult = {
  eventId: string;
  key: string;
  winnerId: string;
  result: string | undefined;
  seen: Sides;
  pressed: { press: "first"; showed: string } | { press: "winner"; winnerId: string; showed: "" };
  actor: string;
  /** The report this result is made from, by its id: it is taken off and has nothing said of it. Every other report is answered. Null where it is made from none, and said, so that no caller can forget its own. */
  own: string | null;
};

/**
 * THE ONE WRITE OF A FIRST KNOCKOUT RESULT ON A TIE (n14, design section 5.1, 23 Dec 2026). The draw's press, the To
 * play list and an approved report all come through here, on a transaction whose first act was `lockEventFirst`, so a
 * close or a corrected card that would make the draw again waits for it, or it waits for them and is judged on what
 * they left. A draw owed a check has been asked by then (`askTheOwedDraw`). In order: the tie at the place; not a pairs
 * knockout still unpublished (`pairsDrawRefusal`); both players known (`tieNotReady`); the two the page drew (`seen`) still in it; the winner one of them; no result
 * in that the page did not show (`asThePageShowed`), whether it landed minutes ago or while this
 * waited; and, where this would be the result that first holds the draw, no round before the knockout open (`openRoundThisWaitsFor`). Then the draw is written down (as the first result always has), the row with the tie it names, and a player's report waiting
 * at that place is answered: read here and not before the lock, taken off, and handed back in words (`report`), with its line on Recent
 * changes in this transaction where it named the other winner or was of another tie (`reportAnswered`). An approval names its report as its
 * own (`own`), so nothing is asked of that one, whichever tie it would read as being of.
 *
 * The winner who is in already, named on the draw by a page that showed nobody: the answer is yes, and nothing is written (`does`).
 *
 * Not a server action: it trusts its caller to have asked who may. The day of play, the record and the screens are
 * told after the commit.
 */
export async function tieWriteUnderLock(
  tx: Prisma.TransactionClient,
  /** `actor`: who the record names for what the first result does to the flights, read before the transaction opened. */
  input: FirstResult,
): Promise<TieUnderLock> {
  const state = await loadEventStateUncached(input.eventId, undefined, tx);
  const tie = state ? tieByKey(bracketDraws(state.brackets), input.key) : null;
  if (!state || !tie) return { ok: false, error: TIE_GONE_WORDS };
  const m = tie.match;
  const notReady = pairsDrawRefusal(state) ?? tieNotReady(m);
  if (notReady) return { ok: false, error: notReady };
  if (!tieHolds(m, input.seen)) return { ok: false, error: drawChangedWords(tieNamed(m)) };
  if (input.winnerId !== m.a.playerId && input.winnerId !== m.b.playerId) return { ok: false, error: "The winner of a tie is one of the two players in it." };
  const asked = asThePageShowed(tieStands(m), input.pressed);
  if (!asked.ok) return asked;
  const players = tiePlayers(m);
  if (asked.does === "in already") return { ok: true, state, tie, players, does: asked.does };
  const open = await openRoundThisWaitsFor(tx, input.eventId, state, input.key, "result");
  if (open) return { ok: false, error: resultWaitsWords(open.words, await openAgain(tx, input.eventId, state, open)) };
  await writeTheDrawDown(tx, input.eventId, state, "result", input.actor);
  // No margin said is none: a row the draw does not read (its winner is not in this tie) keeps none of its own.
  await writeBracketWinner(tx, { eventId: input.eventId, key: input.key, winnerId: input.winnerId, result: input.result ?? "", players });
  // A player's report of the same tie has been answered: never without a word of what it said.
  const waiting = await tx.bracketReport.findUnique({ where: { eventId_key: { eventId: input.eventId, key: input.key } } });
  if (!waiting) return { ok: true, state, tie, players, does: asked.does, report: "" };
  await tx.bracketReport.delete({ where: { id: waiting.id } });
  // The report this result was made from: its line is the approval's, and a second beside it could only contradict it.
  if (waiting.id === input.own) return { ok: true, state, tie, players, does: asked.does, report: "" };
  const { told, line } = reportAnswered(state, m, waiting, { winnerId: input.winnerId, margin: input.result ?? "" });
  if (line) await tx.auditLog.create({ data: { eventId: input.eventId, actor: input.actor, action: "knockout.set-aside", detail: line } });
  return { ok: true, state, tie, players, does: asked.does, report: told };
}

/** A first result recorded, and what the same press did to the draw: its words where it was owed a check and was made again, or "" (`askTheOwedDraw`). */
export type TieRecorded = (Extract<TieUnderLock, { ok: true }> & { draw: string }) | { ok: false; error: string };

/** `tieWriteUnderLock` in its own transaction, the event locked first; a tournament busy with another save is told so. */
export async function recordTieUnderLock(input: FirstResult): Promise<TieRecorded> {
  return refusedIfBusy(
    () =>
      prisma.$transaction(async (tx): Promise<TieRecorded> => {
        await lockEventFirst(tx, input.eventId);
        const draw = await askTheOwedDraw(tx, input.eventId, input.actor);
        const written = await tieWriteUnderLock(tx, input);
        return written.ok ? { ...written, draw } : written;
      }, UNDER_THE_EVENT_LOCK),
    EVENT_BUSY_REFUSAL,
  );
}

/** What the press on a flight of one answered: the flight and the player as the record names them, with what it did to the draw (`TieRecorded`) and whether she was recorded by it (`does`), or the refusal in words. */
export type LoneWinnerUnderLock = { ok: true; flight: string; player: string; draw: string; does: TieDoes } | { ok: false; error: string };

/**
 * THE COMMITTEE RECORDS THE ONLY PLAYER OF A FLIGHT AS ITS WINNER, WITHOUT A MATCH (ruling of 24 Dec 2026), under the event's lock:
 * a colleague moving her out, or pressing the same, waits for it or is judged first. Refused: over; not a flight, or not one that
 * holds her and nobody else; she has left; or a round before the knockout is open, when the cut may still put
 * somebody in with her. Recorded already, by a colleague: the answer is yes and nothing is written, as on any tie (`asThePageShowed`:
 * the press is offered only where nobody is recorded). The row is a result like any other, on the one tie of her flight, and names her and nobody (`players`).
 * A prize for a 1st place that is hers from now, and that somebody else was given before, is asked again with it.
 *
 * A DRAW OWED A CHECK IS ASKED BEFORE IT IS READ, as at every door that writes a first result (`askTheOwedDraw`). In Two flights by
 * number the scores decide who is in which, so she may have a match to play by then, or somebody else be alone in her place: refused,
 * and the new draw stands. Asked only once the tournament is known not to be over, because nothing is asked of a completed one's draw.
 *
 * Not a server action: it trusts its caller to have asked who may. No day of play is marked, because nobody played.
 */
export async function recordLoneWinnerUnderLock(input: { eventId: string; key: string; playerId: string }): Promise<LoneWinnerUnderLock> {
  const { eventId, key, playerId } = input;
  const actor = await actorName();
  return refusedIfBusy(
    () =>
      prisma.$transaction(async (tx): Promise<LoneWinnerUnderLock> => {
        await lockEventFirst(tx, eventId);
        const over = await refuseScoreWriteIfCompleted(eventId, "record a tie's result", tx);
        if (over) return { ok: false, error: over };
        const draw = await askTheOwedDraw(tx, eventId, actor);
        const state = await loadEventStateUncached(eventId, undefined, tx);
        const m = state ? tieByKey(bracketDraws(state.brackets), key)?.match : undefined;
        if (!state || !m) return { ok: false, error: TIE_GONE_WORDS };
        const notYet = pairsDrawRefusal(state);
        if (notYet) return { ok: false, error: notYet };
        if (m.a.playerId && m.b.playerId) return { ok: false, error: drawChangedWords(tieNamed(m)) };
        const lone = loneFlightsOf(state).find((f) => f.lone.key === key && f.lone.playerId === playerId)?.lone;
        if (!lone) return { ok: false, error: TIE_GONE_WORDS };
        const asked = asThePageShowed(loneStands(lone), { press: "winner", winnerId: playerId, showed: "" });
        if (!asked.ok) return asked;
        if (asked.does === "in already") return { ok: true, flight: lone.flight, player: lone.player, draw, does: asked.does };
        if (lone.left) return { ok: false, error: loneHasLeftRefusal(lone.flight, lone.player) };
        // Always, and not only where hers would be the first result: she plays no tie, so there is no golf to hold up.
        const open = roundOpenBeforeTheKnockout(state);
        if (open) return { ok: false, error: resultWaitsWords(open.words, await openAgain(tx, eventId, state, open)) };
        await writeTheDrawDown(tx, eventId, state, "result", actor);
        await writeBracketWinner(tx, { eventId, key, winnerId: playerId, result: undefined, players: sidesWritten([playerId, ""]) });
        await takeBackFirstPrizes(tx, eventId, { winner: playerId, for1st: prizesFor1stNow(state, lone), cause: LONE_WINNER_RECORDED, actor });
        return { ok: true, flight: lone.flight, player: lone.player, draw, does: asked.does };
      }, UNDER_THE_EVENT_LOCK),
    EVENT_BUSY_REFUSAL,
  );
}

/** Which prize lines are for a 1st that the record gives her: her own flight's, always, and the tournament's where hers is the first flight still drawn. */
function prizesFor1stNow(state: EventState, lone: LoneFlight): (category: string) => boolean {
  const draws = bracketDraws(state.brackets);
  const theFields = state.groups.length > 1 ? state.groups.map((g, i) => flightLabel(g.name, i)) : [];
  // A flight that has gone is still in the plan by its name, so its line is read as its own and never as the tournament's.
  const inThePlan = state.flights?.plan.brackets.map((b) => b.name) ?? [];
  const flights = [...draws.map((d) => d.label), ...inThePlan, ...theFields];
  const inTheFirst = lone.key === `${draws[0].view.kind}-0-0`;
  return (category) => {
    const line = firstPlaceLineOf(category, flights);
    return line !== null && (line.flight === null ? inTheFirst : line.flight.toLowerCase() === lone.flight.toLowerCase());
  };
}

/** A round before the knockout that is open: the words the draw's sentences name it by, and whether a cut is taken between it and the knockout. */
type OpenRound = { id: string; words: string; cutAfter: boolean };

/** The first playing round before the knockout that is open, or null. */
function roundOpenBeforeTheKnockout(state: EventState): OpenRound | null {
  const before = state.stages.slice(0, Math.max(state.stages.findIndex((s) => isKnockoutRound(s.type)), 0));
  const at = before.findIndex((s) => isPlayingRound(s.type) && !s.closedAt);
  if (at < 0) return null;
  return { id: before[at].id, words: roundInTheDrawsWords(state, before[at].id), cutAfter: before.slice(at + 1).some((s) => s.cutEnabled) };
}

/**
 * THE OPEN ROUND A FIRST RESULT WAITS FOR, or null (Golf Product Lead, 24 Dec 2026, KO-1 to KO-10). A result holds the draw for good, so
 * the one that would FIRST hold it is not taken while a card that decides the draw can still be corrected. Once the draw is held,
 * whatever is open, results are recorded as always: a corrected card can move nobody then, and refusing would only stop play.
 *
 * Held already is `keepPublishedDraw`'s own answer: a result, or a report waiting (`knockoutHasBeenPlayed`). The report on the very tie
 * a RESULT is pressed for is not counted, because the result answers it and it goes. A DIVISION that a cut is taken into is held flight
 * by flight, as that ask leaves it (`divisionFollowsTheCut`): a cut made again takes a player out of a flight nobody has played in,
 * whatever another flight has played. With no cut after the open round nothing moves a division once any flight has a result.
 *
 * Asked behind the event's lock, by the one write of a first result (`tieWriteUnderLock`) and by a report's door.
 */
async function openRoundThisWaitsFor(tx: Prisma.TransactionClient, eventId: string, state: EventState, key: string, press: "result" | "report"): Promise<OpenRound | null> {
  const open = roundOpenBeforeTheKnockout(state);
  if (!open) return null;
  const { results, reportKeys } = await knockoutHasBeenPlayed(tx, eventId);
  const reported = press === "result" ? reportKeys.filter((k) => k !== key) : reportKeys;
  if (results === 0 && reported.length === 0) return open;
  if (state.event.bracketMode !== "flights" || !open.cutAfter) return null;
  const recorded = await tx.bracketWinner.findMany({ where: { eventId }, select: { key: true } });
  return aTieIsPlayedIn(key.slice(0, key.indexOf("-")), [...recorded.map((r) => r.key), ...reported]) ? null : open;
}

/** Whether it was closed once. A flat draw written down was published by the close; a division was made before it, so for that the record is asked. */
async function openAgain(tx: Prisma.TransactionClient, eventId: string, state: EventState, open: OpenRound): Promise<boolean> {
  return parseBracketDraw(state.event.bracketDraw) !== null || (await roundsOnceClosed(eventId, tx)).has(open.id);
}

/**
 * WHAT THE PRESS THAT OPENS A ROUND SAYS OF THE KNOCKOUT (the same ruling): until it is closed again no result can be recorded. "" for a
 * round that is not before the knockout, and once a result or a waiting report holds the draw. On the press's own transaction.
 */
export async function openingHoldsBackResults(tx: Prisma.TransactionClient, eventId: string, stageId: string): Promise<string> {
  const stages = await tx.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, type: true } });
  if (stages.findIndex((s) => s.id === stageId) >= stages.findIndex((s) => isKnockoutRound(s.type))) return "";
  if (playedAtAll(await knockoutHasBeenPlayed(tx, eventId))) return "";
  const state = await loadEventStateUncached(eventId, undefined, tx);
  return state ? resultsWaitWords(roundInTheDrawsWords(state, stageId)) : "";
}

/**
 * WHAT THE CLOSE OF A ROUND SAYS OF A FLIGHT LEFT WITH ONE PLAYER (ruling of 24 Dec 2026): the cut it made may have left her alone, and
 * the secretary is told there and then what may be done. "" for a round that is not before the knockout, and where the flights are
 * by number, while a round before the knockout is still open: nobody is in either flight yet. Read after the close has committed.
 */
export async function loneFlightsSaid(eventId: string, stageId: string): Promise<string> {
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { status: true, bracketMode: true } });
  if (!event || (event.bracketMode !== "flights" && event.bracketMode !== "split")) return "";
  const stages = await prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, type: true, closedAt: true } });
  const closed = stages.findIndex((s) => s.id === stageId);
  if (closed < 0 || closed > stages.findIndex((s) => isKnockoutRound(s.type))) return "";
  if (event.bracketMode === "split" && drawTakesMorePlayers(event, stages)) return "";
  const state = await loadEventStateUncached(eventId);
  return state ? loneFlightsInWords(state) : "";
}

/** Every flight that holds one player not yet recorded, and what may be done about each, in one line. */
function loneFlightsInWords(state: EventState): string {
  return loneFlightsOf(state)
    .filter(({ lone }) => !lone.recorded && !lone.left)
    .map(({ lone, choices }) => loneFlightWords(lone.flight, lone.player, choices))
    .join(" ");
}

/**
 * A PLAYER'S REPORT OF THEIR TIE, FILED UNDER THE EVENT'S LOCK (n14, design 5.2, 23 Dec 2026). The page sent the two
 * players it drew (`seen`); the report is taken only while that place still holds them, and is written down with them
 * (`BracketReport.players`), and the draw with it where it is not written yet, so a correction cannot move the tie
 * under a report (5.3).
 *
 * A page drawn before the draw changed (5.2-a/b): the report from the old tie is the strongest sign that tie was
 * played (Q3), so the club is told. One Recent changes line is written FIRST, deduplicated on the tie, the reporter and
 * the result, on this transaction; then the refusal is RETURNED (not thrown) so the line commits, and only then does
 * the answer say "The club has been told". The line failing is not caught: no line, no "told", the action throws.
 * No report waits and no result is recorded.
 */
export async function fileTieReportUnderLock(input: {
  eventId: string;
  key: string;
  winnerId: string;
  result: string;
  seen: Sides;
  reporterIds: ReadonlySet<string>;
  actor: string;
  at: Date;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  return refusedIfBusy(
    () =>
      prisma.$transaction(async (tx) => {
        await lockEventFirst(tx, input.eventId);
        // Somebody who is not in the tie the page drew: there is nothing of his to judge, so the draw is not asked for him.
        if (!input.seen.some((id) => input.reporterIds.has(id))) return { ok: false as const, error: NOT_IN_THE_TIE };
        await askTheOwedDraw(tx, input.eventId, input.actor);
        const state = await loadEventStateUncached(input.eventId, undefined, tx);
        const tie = state ? tieByKey(bracketDraws(state.brackets), input.key) : null;
        if (!state || !tie) return { ok: false as const, error: "That tie isn't in the draw." };
        const m = tie.match;
        if (!tieHolds(m, input.seen)) return notTakenUnderLock(tx, { ...input, state, now: m });
        const refusal = tieReportRefusal({ tie, reporterIds: input.reporterIds, winnerId: input.winnerId });
        if (refusal) return { ok: false as const, error: refusal };
        const open = await openRoundThisWaitsFor(tx, input.eventId, state, input.key, "report");
        if (open) return { ok: false as const, error: reportWaitsWords(open.words) };
        const reporterId = input.reporterIds.has(m.a.playerId!) ? m.a.playerId! : m.b.playerId!;
        const reportedBy = m.a.playerId === reporterId ? m.a.name : m.b.name;
        await writeTheDrawDown(tx, input.eventId, state, "report", input.actor);
        const players = tiePlayers(m);
        const margin = cleanMargin(input.result);
        const tieAt = { eventId_key: { eventId: input.eventId, key: input.key } };
        // One report a tie: what this one is written over goes with it, so the other player's other result is put on the record first.
        const was = await tx.bracketReport.findUnique({ where: tieAt });
        const inThisTie = (id: string) => id === m.a.playerId || id === m.b.playerId;
        const wasOf = was ? sidesRead(was.players) : null;
        const ofThisTie = was !== null && (wasOf ? tieHolds(m, wasOf) : inThisTie(was.reportedById) && inThisTie(was.winnerId));
        // One left waiting from before the draw changed is nobody's in this tie: its row goes, and what was said on it is not said of this one.
        if (was && !ofThisTie) await tx.bracketReport.delete({ where: { id: was.id } });
        if (was && ofThisTie && was.reportedById !== reporterId && was.winnerId !== input.winnerId) {
          const first = { reporter: was.reportedBy, won: was.winnerId === was.reportedById, other: reportedBy, margin: was.result };
          const second = { reporter: reportedBy, won: input.winnerId === reporterId, other: was.reportedBy, margin };
          const detail = reportReplacedLine({ ...first, clock: clubClock(was.createdAt, state.timeZone) }, second);
          await tx.auditLog.create({ data: { eventId: input.eventId, actor: input.actor, action: "knockout.report-replaced", detail, createdAt: input.at } });
        }
        const filed = await tx.bracketReport.upsert({
          where: tieAt,
          create: { eventId: input.eventId, key: input.key, winnerId: input.winnerId, result: margin, reportedById: reporterId, reportedBy, players, createdAt: input.at },
          update: { winnerId: input.winnerId, result: margin, reportedById: reporterId, reportedBy, players, createdAt: input.at },
        });
        const [winner, loser] = m.a.playerId === input.winnerId ? [m.a.name, m.b.name] : [m.b.name, m.a.name];
        const line = reportLine({ round: tie.round, winner, loser, margin, reporter: reportedBy });
        const about = reportSubject({ id: filed.id, reporterId, winnerId: input.winnerId });
        await tx.auditLog.create({ data: { eventId: input.eventId, matchId: about, actor: input.actor, action: "knockout.report", detail: line, createdAt: input.at } });
        return { ok: true as const };
      }, UNDER_THE_EVENT_LOCK),
    EVENT_BUSY_REFUSAL,
  );
}

/** No tie the draw has held: nobody on either side. */
const NO_TIE = ["", ""] as const;

/**
 * A report from a page drawn before the draw changed: its line, then its answer (5.2-a/b). On the report's transaction.
 * The line records the draw as held: the tie this place held before the change (`tieInTheDrawBefore`). Where there is
 * none, the page is out of date (7-b's report sentence) and nothing is written.
 */
async function notTakenUnderLock(
  tx: Prisma.TransactionClient,
  input: { eventId: string; key: string; winnerId: string; result: string; seen: Sides; reporterIds: ReadonlySet<string>; actor: string; at: Date; state: EventState; now: BracketMatch },
): Promise<{ ok: false; error: string }> {
  const before = tieInTheDrawBefore(input.state, input.key);
  const [x, y] = before && drawnAsSeen({ now: before, seen: input.seen, slotted: false, drawnAgain: true }) ? before : NO_TIE;
  if (!x) return { ok: false, error: outOfDateWords("report") };
  const reporterId = input.reporterIds.has(x) ? x : input.reporterIds.has(y) ? y : "";
  if (!reporterId) return { ok: false, error: NOT_IN_THE_TIE };
  if (input.winnerId !== x && input.winnerId !== y) return { ok: false, error: "Choose who won the tie." };
  const other = reporterId === x ? y : x;
  const margin = cleanMargin(input.result);
  const now = tieNamed(input.now);
  const said = { reporter: nameIn(input.state, reporterId), won: input.winnerId === reporterId, other: nameIn(input.state, other), margin };
  const line = reportNotTakenLine({ ...said, clock: clubClock(input.at, input.state.timeZone), now });
  // Deduplicated on the tie, the reporter and the result: a second press of the same report writes no second line.
  const [head, tail] = [`Report not taken: ${reportedHow(said)} at `, `, after the draw changed; that place now holds ${now.a} v ${now.b}.`];
  const told = await tx.auditLog.findFirst({ where: { eventId: input.eventId, action: "knockout.report-not-taken", detail: { startsWith: head, endsWith: tail } }, select: { id: true } });
  if (!told) await tx.auditLog.create({ data: { eventId: input.eventId, actor: input.actor, action: "knockout.report-not-taken", detail: line } });
  const inTheTie = input.now.a.playerId === reporterId || input.now.b.playerId === reporterId;
  const winner = nameIn(input.state, input.winnerId);
  const loser = nameIn(input.state, input.winnerId === x ? y : x);
  return { ok: false, error: reportNotTakenWords({ inTheTie, now, winner, loser, margin }) };
}

/**
 * THE REPORT A PRESS IS FOR, READ UNDER THE EVENT'S LOCK (Golf Product Lead, 24 Dec 2026, fourteenth sheet, section 1): Approve's and
 * Turn down's first question, before a draw is asked or a row is touched, so a press that is refused writes nothing at all. Gone: a
 * colleague has dealt with it. Another than the page showed: `reportAsThePageShowed` says what waits now, and it goes on waiting
 * (`changed`: the page is left as it is, so a second press is never on a report nobody has read).
 */
async function reportAsSeenUnderLock(
  tx: Prisma.TransactionClient,
  input: { eventId: string; key: string; showed: ReportShown },
  press: "approve" | "turn down",
): Promise<{ ok: true; report: BracketReport } | { ok: false; error: string; changed?: true }> {
  const report = await tx.bracketReport.findUnique({ where: { eventId_key: { eventId: input.eventId, key: input.key } } });
  if (!report) return { ok: false, error: "That report has already been dealt with." };
  // The other player of the tie it was filed on. One filed before the tie was kept names only a winner.
  const otherId = sidesRead(report.players)?.find((id) => id !== report.reportedById) ?? (report.winnerId === report.reportedById ? "" : report.winnerId);
  const row = otherId ? await tx.player.findFirst({ where: { id: otherId, eventId: input.eventId }, select: { name: true } }) : null;
  const other = otherId ? (row?.name ?? NOBODY_IN_THE_FIELD) : "the other player";
  const said = reportedHow({ reporter: report.reportedBy, won: report.winnerId === report.reportedById, other, margin: report.result });
  const asked = reportAsThePageShowed({ ...reportShown(report), said }, input.showed, press);
  return asked.ok ? { ok: true, report } : { ...asked, changed: true };
}

/**
 * APPROVE A PLAYER'S REPORT, UNDER THE EVENT'S LOCK (n14, design 5.2, 23 Dec 2026). It is the report the page showed, or nothing is
 * recorded (`reportAsSeenUnderLock`), asked before the draw is asked anything. It is read on this
 * transaction, and recorded only on the tie it was filed on: its own `players`, or for a report filed before A074 the
 * tie at that place in the draw as it was before it changed (`tieInTheDrawBefore`, 5.4), or, where neither can be said,
 * today's check that the winner is still in the tie. A tie that has changed since: the report is SET ASIDE, off the
 * waiting list and on the record (Q4, 5.2-c), in this transaction, and nothing is recorded. A fresh one goes through
 * `tieWriteUnderLock`, as the draw's press does.
 */
export async function approveTieReportUnderLock(input: {
  eventId: string;
  key: string;
  /** The report its page showed, made safe at the door (`cleanReportShowed`). */
  showed: ReportShown;
  actor: string;
}): Promise<
  | { ok: true; tie: NonNullable<ReturnType<typeof tieByKey>>; winnerId: string; result: string; reportedBy: string; draw: string }
  | { ok: false; error: string; changed?: true }
> {
  return refusedIfBusy(
    () =>
      prisma.$transaction(async (tx) => {
        await lockEventFirst(tx, input.eventId);
        const asSeen = await reportAsSeenUnderLock(tx, input, "approve");
        if (!asSeen.ok) return asSeen;
        const draw = await askTheOwedDraw(tx, input.eventId, input.actor);
        const { report } = asSeen;
        const state = await loadEventStateUncached(input.eventId, undefined, tx);
        const tie = state ? tieByKey(bracketDraws(state.brackets), input.key) : null;
        const m = tie?.match;
        const pair = state ? (sidesRead(report.players) ?? tieInTheDrawBefore(state, input.key)) : null;
        const stale = !m || (pair ? !tieHolds(m, pair) : m.a.playerId !== report.winnerId && m.b.playerId !== report.winnerId);
        if (stale) {
          await tx.bracketReport.delete({ where: { id: report.id } });
          if (!state || !m) return { ok: false as const, error: "The draw has changed since that was reported, so the report was set aside and nothing was recorded." };
          const otherId = pair ? (pair[0] === report.reportedById ? pair[1] : pair[0]) : report.winnerId === report.reportedById ? "" : report.winnerId;
          const reporter = reporterNow(state, report);
          const said = { reporter, won: report.winnerId === report.reportedById, other: otherId ? nameIn(state, otherId) : "", margin: report.result };
          const now = tieNamed(m);
          if (said.other) {
            const line = reportSetAsideLine({ ...said, clock: clubClock(report.createdAt, state.timeZone), now });
            await tx.auditLog.create({ data: { eventId: input.eventId, actor: input.actor, action: "knockout.set-aside", detail: line } });
            return { ok: false as const, error: reportSetAsideWords({ ...said, now }) };
          }
          await tx.auditLog.create({
            data: { eventId: input.eventId, actor: input.actor, action: "knockout.set-aside", detail: reportOfTheirTieLine({ reporter, now }) },
          });
          return { ok: false as const, error: `The draw has changed since ${reporter} reported this result: that place now holds ${now.a} v ${now.b}, so the report was set aside and nothing was recorded.` };
        }
        if (m.winnerId) {
          await tx.bracketReport.delete({ where: { id: report.id } });
          return { ok: false as const, error: "That tie already has a result, so the report was set aside." };
        }
        const seen: Sides = pair ?? [m.a.playerId ?? "", m.b.playerId ?? ""];
        const written = await tieWriteUnderLock(tx, { eventId: input.eventId, key: input.key, winnerId: report.winnerId, result: report.result, seen, pressed: { press: "first", showed: "" }, actor: input.actor, own: report.id });
        if (!written.ok) return written;
        return { ok: true as const, tie: written.tie, winnerId: report.winnerId, result: report.result, reportedBy: report.reportedBy, draw };
      }, UNDER_THE_EVENT_LOCK),
    EVENT_BUSY_REFUSAL,
  );
}

/**
 * THE CLUB SETS A REPORT ASIDE (the press "Turn down"; n14 2d, 5.2-d, 23 Dec 2026), under the event's lock. The draw may
 * have been kept only for this report (a close or a correction that found it waiting), so with it gone the draw is asked
 * again there and then (`keepPublishedDraw`, `again`), and the answer says which it did: made again, or it stands.
 * It is the report the page showed, or nothing is set aside and the draw is asked nothing (`reportAsSeenUnderLock`).
 */
export async function setTieReportAsideUnderLock(input: { eventId: string; key: string; showed: ReportShown; actor: string }): Promise<{ ok: true; said: string } | { ok: false; error: string }> {
  return refusedIfBusy(
    () =>
      prisma.$transaction(async (tx) => {
        await lockEventFirst(tx, input.eventId);
        const asSeen = await reportAsSeenUnderLock(tx, input, "turn down");
        if (!asSeen.ok) return asSeen;
        const { report } = asSeen;
        const before = await loadEventStateUncached(input.eventId, undefined, tx);
        await tx.bracketReport.delete({ where: { id: report.id } });
        const asked = await keepPublishedDraw(tx, input.eventId, { again: true });
        const after = await loadEventStateUncached(input.eventId, undefined, tx);
        const reported = after ? reportedTies(after, (await knockoutHasBeenPlayed(tx, input.eventId)).reportKeys) : [];
        const said = setAsideWords(asked, reported);
        const m = before ? tieByKey(bracketDraws(before.brackets), input.key)?.match : undefined;
        const pair = sidesRead(report.players) ?? (m?.a.playerId && m.b.playerId ? ([m.a.playerId, m.b.playerId] as const) : null);
        const otherId = pair ? (pair[0] === report.reportedById ? pair[1] : pair[0]) : "";
        const zone = before?.timeZone ?? "";
        const clock = clubClock(report.createdAt, zone);
        const won = report.winnerId === report.reportedById;
        const draw = asked === "drawn" || asked === "held" || asked === "kept" || asked === "reported" || asked === "level" ? drawAskedWords(asked, [], reported) : "";
        const detail =
          before && otherId
            ? reportTurnedDownLine({ reporter: report.reportedBy, won, other: nameIn(before, otherId), margin: report.result, clock, draw })
            : [`Report set aside: ${report.reportedBy}'s report of their tie; the tie stays open.`, draw].filter(Boolean).join(" ");
        await tx.auditLog.create({ data: { eventId: input.eventId, actor: input.actor, action: "knockout.reject", detail } });
        return { ok: true as const, said };
      }, UNDER_THE_EVENT_LOCK),
    EVENT_BUSY_REFUSAL,
  );
}

/**
 * A press that may change who is in a published knockout, made OUTSIDE any transaction (the line or the tie-breakers
 * moved, a straight knockout published, a card corrected in a closed round): the draw is asked on a transaction of its
 * own whose first act is `lockEventFirst`, so it never moves a tie a result or a report is landing on. A tournament
 * busy this instant is asked at its next such press (said in the server's log, never thrown into a save that is made).
 */
export async function askTheDrawAgain(eventId: string): Promise<DrawAsked> {
  return (await askAgainUnderLock(eventId, false)).asked;
}

/**
 * The same, and where `say`, what it answered in words (`whatTheDrawAnswered`), read on that transaction. `busy`: it was not asked
 * at all, because the tournament stayed busy.
 */
async function askAgainUnderLock(eventId: string, say: boolean): Promise<{ asked: DrawAsked; said: string; busy: boolean }> {
  const actor = say ? await actorName() : "";
  const told = await refusedIfBusy(
    () =>
      prisma.$transaction(async (tx) => {
        await lockEventFirst(tx, eventId);
        const answer = await askedInWords(tx, eventId, say ? { actor, press: "check" } : null);
        return { ok: true as const, ...answer };
      }, UNDER_THE_EVENT_LOCK),
    EVENT_BUSY_REFUSAL,
  );
  if (told.ok) return { asked: told.asked, said: told.said, busy: false };
  console.error("[knockout] the draw could not be asked again: the tournament was busy", eventId);
  return { asked: "unasked", said: "", busy: true };
}

/** Who the record names for what the ask does, and whether a result is recorded straight after it. */
type AskedAloud = { actor: string; press: "check" | "result" };

/** The draw asked as a corrected card asks it, on a transaction that holds the event; and, asked `aloud`, its answer in words. */
async function askedInWords(tx: Prisma.TransactionClient, eventId: string, aloud: AskedAloud | null): Promise<{ asked: DrawAsked; said: string }> {
  const before = await drawWrittenDown(tx, eventId);
  const asked = await keepPublishedDraw(tx, eventId, { again: true });
  // Only where somebody is told: the mark stays for the next ask that is.
  const flights = aloud ? await flightsAskedAsACloseAsks(tx, eventId, aloud) : null;
  if (flights) return flights;
  // It stands: who qualified is who is drawn, so this press is no news of the draw.
  const said = aloud && asked !== "stands" ? await whatTheDrawAnswered(tx, eventId, asked, before) : "";
  return { asked, said };
}

const divisionAsWritten = (tx: Prisma.TransactionClient, eventId: string) =>
  tx.event.findUnique({ where: { id: eventId }, select: { status: true, bracketMode: true, bracketDraw: true } });

/**
 * A DIVISION THAT COMPLETE LEFT OWED A CHECK, REOPENED AND ASKED (Golf Product Lead, 24 Dec 2026, item 4 of the tenth sheet): whoever had
 * left is taken out as a close takes them out (`leaversOutOfTheFlights`), and a flight that leaves with one player is said as a close
 * says it. Null where no division is owed one, or a round before the knockout is open again: its close is the check then.
 *
 * NOR WHERE A RESULT HAS FIXED THE FLIGHTS (`flightsNotFixedYet`): whoever left since keeps the place, whatever wrote the mark, so it
 * comes off and nobody is moved. With no result in, a mark alone cannot be told from Complete's, which is why nothing else writes one.
 *
 * With a result about to be recorded the lone player's sentence is left out: it offers to move her, and from that result nobody is moved.
 */
async function flightsAskedAsACloseAsks(tx: Prisma.TransactionClient, eventId: string, { actor, press }: AskedAloud): Promise<{ asked: DrawAsked; said: string } | null> {
  const stages = await tx.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { type: true, closedAt: true, drawOwedAt: true } });
  const was = await divisionAsWritten(tx, eventId);
  if (!was || !flightsOwedACheck(was, stages) || !drawIsPublished(was, stages)) return null;
  if (!(await flightsNotFixedYet(tx, eventId))) {
    await tx.stage.updateMany({ where: { eventId, drawOwedAt: { not: null }, ...A_DIVISIONS_OWN_ROUND }, data: { drawOwedAt: null } });
    return null;
  }
  const ofThePrizes = await leaversOutOfTheFlights(tx, eventId, "published", actor);
  if ((await divisionAsWritten(tx, eventId))?.bracketDraw === was.bracketDraw) return { asked: "stands", said: "" };
  const state = press === "check" ? await loadEventStateUncached(eventId, undefined, tx) : null;
  const said = [drawAskedWords("drawn", [], []), state ? loneFlightsInWords(state) : "", ofThePrizes].filter(Boolean).join(" ");
  return { asked: "drawn", said };
}

/**
 * NO KNOCKOUT RESULT IS RECORDED ON A DRAW OWED A CHECK (row 45; Golf Product Lead, 23 Dec 2026). A round marked
 * (`Stage.drawOwedAt`) has a score the draw was never asked about, so every door that records a result or files a player's report
 * asks it first, behind the event's lock and before it reads the tie. The door then judges the press on the draw as it now is: a
 * tie that has gone is refused in the words it already has, and that refusal is RETURNED, so the new draw commits with it.
 *
 * With nothing owed this is one small read. What the draw answered goes on the record, on this transaction and in the name of
 * whoever pressed; a draw that stands is no news.
 *
 * ANSWERS THE DRAW'S WORDS WHERE THIS PRESS MADE IT AGAIN, "" for every other answer (review of 24 Dec 2026, M1). The tie pressed may
 * still stand in the new draw: its result is recorded, the draw is held for good from then, and the Committee who pressed has to
 * tell the players. So the three doors that record hand it back; a player's report does not, because a player is told nothing of it.
 */
async function askTheOwedDraw(tx: Prisma.TransactionClient, eventId: string, actor: string): Promise<string> {
  const owed = await tx.stage.findFirst({ where: { eventId, drawOwedAt: { not: null } }, select: { id: true } });
  if (!owed) return "";
  const { asked, said } = await askedInWords(tx, eventId, { actor, press: "result" });
  if (said) await tx.auditLog.create({ data: { eventId, actor, action: "round-closed", detail: said } });
  return asked === "drawn" || asked === "published" ? said : "";
}

/**
 * THE COMMITTEE'S PRESS "Check the draw" (part 4 of the same ruling): asks what a corrected card asks, and says what was answered,
 * a draw that stands included. On the record as a corrected card's answer is. Busy, nothing was asked and the mark stays.
 */
export async function checkTheOwedDraw(eventId: string): Promise<{ ok: true; said: string } | { ok: false; error: string }> {
  const { asked, said, busy } = await askAgainUnderLock(eventId, true);
  if (busy) return { ok: false, error: DRAW_CHECK_BUSY_WORDS };
  if (said) await logAudit(eventId, "round-closed", said);
  // Still waiting for a level place to be settled is no news to a card, and is the answer to this press.
  return { ok: true, said: said || (asked === "level" ? drawAskedWords(asked, [], []) : DRAW_STANDS_WORDS) };
}

/**
 * WHY THIS TIE'S RESULT IS HELD, asked of the tournament as it stands, or null.
 * `laterTieHold` given every fact it needs, read ONE way for every door that
 * changes or takes back a knockout result: the bracket's tap (`setBracketWinner`)
 * and Undo / Change result (`undoTieResult`). The draw's later ties, a plate drawn
 * from the first round's losers, and the play-off for third (a stored match).
 */
export function resultHeldBecause(state: EventState, key: string): TieHold | null {
  return laterTieHold(bracketDraws(state.brackets), key, {
    plate: state.event.bracketMode === "plate",
    thirdPlace: thirdPlaceFrom(state.matches, !!state.brackets.draws),
  });
}

/** A tie named as every sentence and audit line names it: "Flight 2 · Semi-finals", or "" when it is not in the draw. */
export function tieRoundWords(state: EventState, key: string): string {
  const tie = tieByKey(bracketDraws(state.brackets), key);
  return tie ? drawRoundWords(tie.draw, tie.round) : "";
}

/**
 * THE DRAW, WRITTEN DOWN WHEN IT IS PUBLISHED TO THE PLAYERS (ruling 14, 12 Dec
 * 2026; `drawIsPublished` says when). It was written down at the first result, so
 * one withdrawal in a published knockout with nothing played yet drew everybody
 * again: a field of eight went out reading "Ann v Hal" and came in reading "Ann v
 * Gil". The man who withdraws keeps his place, and his tie is a walkover.
 *
 * Called by every act that can publish a draw (launching, closing a round,
 * leaving flights) and, for a tournament already under way, before and after
 * somebody leaves the field. Does nothing to a draw already written down, to one
 * with a result in it, to a division into flights (the organizer wrote that down),
 * or while two are level for the last qualifying place: until that is settled
 * nobody can say who is in it.
 *
 * RE-OPENING A ROUND TAKES NOTHING DOWN (G1, 13 Dec 2026). It wiped the draw, so the close had nothing to compare with
 * and drew from the field as it stood: one withdrawal, a round re-opened and closed with no card changed, and somebody
 * had a new opponent. The players go on seeing the draw they were told while the round is open, and the close asks.
 *
 * `again` is for an act that may have changed who is in it: a round closed, the
 * line or the tie-breakers corrected, a card in a closed round. With
 * nothing played the draw is made again from the field as it stands, but only where who
 * qualified, or their order, has changed (`whoQualifiedNow`): somebody leaving
 * the field is not such a change, and gives nobody a new opponent at the next save.
 *
 * `closing` is the Committee closing a round, and only that (G1 addendum, 13 Dec 2026): somebody disqualified since has no
 * score in it (Rule 1.3c), so he is no longer ranked as if he were here and the next player comes in. On any other press
 * he is, as one who withdrew always is: the app cannot know why he was disqualified, and a draw that is out moves only on
 * a press made to move it. What the Committee is told of the two answers is `disqualifiedInDraw`.
 *
 * ON A TRANSACTION THAT HOLDS THE EVENT'S LOCK, ALWAYS (n14, 23 Dec 2026): `db` comes first and is required, a transaction whose
 * first act was `lockEventFirst`. Asked bare, a close could make the draw again between a result's read of the tie and
 * its write, and the result was recorded against somebody its winner never played. A tie with a result keeps the draw
 * ("held"); so does a tie with a REPORT waiting ("reported", Q3: the players say they played it). A draw made again
 * keeps the one it replaced in `bracketDrawWas` (the database does too, trigger `event_keeps_the_draw_it_had`).
 *
 * NEVER TAKEN DOWN BEFORE THERE IS ANOTHER TO PUT UP (ruling, 20 Dec 2026). It was emptied first and worked out afterwards,
 * so a round closed again with no card in it left the players with no draw and nobody told. Asked in this order: nothing
 * has changed, a tie has a result, a tie has a report waiting, fewer than two hold a qualifying place, two are level. Only the
 * last of these empties it.
 *
 * A ROUND SCORED BY HAND HOLDS ITS PLACES (ruling, 20 Dec 2026). The app has no score for it and never will, so "kept, and
 * checked again as scores go in" would leave a draw of sixteen beside a line that says eight for good. It is drawn again.
 *
 * AND NOTHING BUT A PRESS MADE TO MOVE IT MOVES IT (rulings, 20 Dec 2026). Its order is the handicaps', which go on changing: a new
 * index, strokes given, a tie-breaker or a late entry is never a reason to draw again, at any close. It is drawn again by
 * `newSetting`, the press that changed who goes through; by a close after somebody in it was disqualified; and by a close that
 * finds another setting in use than the one the draw was made with, changed while the round was open. So the draw is stored with
 * its setting (`drawMadeWith`). One stored before it was is held to its count alone. A close writes down the setting in use.
 *
 * ASKED `again`, IT ANSWERS FOR EVERY ROUND OWED A QUESTION (`Stage.drawOwedAt`, 23 Dec 2026), so the marks come off here and
 * nowhere else. FIRST, before a score is read: a mark taken off was written after its score was saved, so what is read below
 * counts it, and one written while this runs is left for the next to ask. An ask that is rolled back puts them back. All but a
 * division's own, on the knockout's round (`flightsOwedACheck`): that asks who has left, and nothing here answers it.
 */
export async function keepPublishedDraw(db: Prisma.TransactionClient, eventId: string, opts: AskedHow = {}): Promise<DrawAsked> {
  if (opts.again) await db.stage.updateMany({ where: { eventId, drawOwedAt: { not: null }, NOT: A_DIVISIONS_OWN_ROUND }, data: { drawOwedAt: null } });
  const event = await db.event.findUnique({
    where: { id: eventId },
    select: { status: true, bracketMode: true, bracketDraw: true, bracketDrawWas: true, qualifyMode: true, qualifyOverall: true, qualifyPerGroup: true },
  });
  // A division is the organizer's to make again, but what is written down follows the cut wherever the draw is asked again (G4).
  if (event?.bracketMode === "flights" && opts.again) await divisionFollowsTheCut(db, eventId);
  if (!event || (event.bracketDraw && !opts.again)) return "unasked";
  const stages = await db.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { type: true, closedAt: true } });
  // Not flights, nor one not published yet; and a straight knockout, once written down, stands.
  if (!drawFollowsTheScores(event, stages)) return "unasked";
  const drawn = parseBracketDraw(event.bracketDraw);
  const played = await knockoutHasBeenPlayed(db, eventId);
  const inUse = settingInUse(event);
  const now = drawn ? await whoQualifiedNow(eventId, drawn, db, !!opts.closing) : null;
  if (drawn && now) {
    const madeWith = drawMadeWith(event.bracketDraw);
    const anotherSetting = madeWith ? !sameSetting(madeWith, inUse) : drawn.length !== now.qualified.length;
    const toMoveIt = !!opts.newSetting || (!!opts.closing && (now.ruledOut || anotherSetting));
    if (now.holds || (now.byHand && !toMoveIt)) {
      const writesItDown = now.byHand && played.results === 0 && (!!opts.newSetting || !!opts.closing);
      if (writesItDown) await writeTheDraw(db, eventId, event, serializeBracketDraw(drawn, inUse));
      return "stands";
    }
  }
  if (played.results > 0) return drawn ? "held" : "unasked";
  if (played.reports > 0) return drawn ? "reported" : "unasked";
  // Read off the scores, the draw written down left where it is.
  const state = await loadEventStateUncached(eventId, undefined, db, { whoQualified: true });
  if (!state) return "unasked";
  // With no score before the knockout, its qualifiers go by handicap and then by entry, and nobody in it holds a place: unless
  // a round was scored by hand. Every round before the knockout is closed here (`drawIsPublished`), that one with them.
  const byHand = !!state.scoredByHand?.decides;
  const held = qualifyingPlayed(state.stages, state.roundsWithResults) || byHand;
  const holders = held ? state.qualifiers.length : 0;
  if (drawn && holders < 2) return "kept";
  if (state.qualifiers.length === 0) return "unasked";
  if (levelForTheLastPlace(state).some((g) => g.length > 1)) {
    await writeTheDraw(db, eventId, event, "");
    return "level";
  }
  await writeTheDraw(db, eventId, event, serializeBracketDraw(state.qualifiers.map((p) => p.id), byHand ? inUse : null));
  return drawn ? "drawn" : "published";
}

/** Which press asks: see `keepPublishedDraw`. */
interface AskedHow {
  again?: boolean;
  closing?: boolean;
  newSetting?: boolean;
}

/**
 * Writes the draw down, on the transaction that read it (`was`) behind the event's lock: nothing it was made on can have moved since.
 *
 * `bracketDrawWas` holds the last draw of OTHER players, for a report from a page that drew it. The setting written down beside the
 * same players is no other draw, and the database keeps what was there before any new text of it: so what it held is put back.
 */
async function writeTheDraw(db: Prisma.TransactionClient, eventId: string, was: { bracketDraw: string; bracketDrawWas: string }, bracketDraw: string): Promise<void> {
  if (bracketDraw === was.bracketDraw) return;
  const sameTies = !!bracketDraw && parseBracketDraw(bracketDraw)?.join() === parseBracketDraw(was.bracketDraw)?.join();
  const replaced = was.bracketDraw && !sameTies ? was.bracketDraw : was.bracketDrawWas;
  await db.event.update({ where: { id: eventId }, data: { bracketDraw, bracketDrawWas: replaced } });
  if (sameTies) await db.event.update({ where: { id: eventId }, data: { bracketDrawWas: replaced } });
}

/**
 * THE DRAW IS NOT PUBLISHED WHILE SOMEBODY WHO MADE THE CUT IS IN NO FLIGHT (the Golf Professional's ruling G4, 22 Dec 2026).
 * A cut made again after the field was divided lets in a player nobody has seeded: putting him in, or dividing the field again,
 * is the organizer's, so the close that would publish the draw is refused, in words, until he has a place. A draw already out
 * is not held: the close that publishes it again is the Committee correcting it. Asked by the close before it writes, on its
 * own transaction; "" where it may go on.
 *
 * NOR ONCE A TIE HAS BEEN PLAYED (review of 24 Dec 2026, F1), whatever round is open again: the flights are fixed then, so a place by
 * hand and a division are both refused, and a round held here could not be closed until a played result was taken back.
 *
 * IT ASKS OF THE CUT IN FORCE, NOT OF THE CUT THIS CLOSE IS ABOUT TO MAKE (F4), and that is meant. While the round a cut is taken on is
 * open that cut is in force for nobody (`cutField`, "made"), so before the press nobody can be told who it lets in, and dividing again
 * would divide on no cut at all: a refusal would ask for what cannot be done yet. With the round into closed already, the players had
 * their draw when it was closed, so this is the Committee correcting a draw and publishing it again (ruling 7e), and the flights
 * panel says so with the press that puts it right (`cutMadeAgainWords`).
 */
export async function closingLeavesSomebodyInNoFlight(tx: Prisma.TransactionClient, eventId: string, closingId: string): Promise<string> {
  const event = await tx.event.findUnique({ where: { id: eventId }, select: { status: true, bracketMode: true, bracketDraw: true } });
  if (!event || event.bracketMode !== "flights" || !parseFlightPlan(event.bracketDraw)) return "";
  if (playedAtAll(await knockoutHasBeenPlayed(tx, eventId))) return "";
  const stages = await tx.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, type: true, closedAt: true } });
  const asClosed = stages.map((s) => (s.id === closingId && !s.closedAt ? { ...s, closedAt: new Date() } : s));
  if (drawIsPublished(event, stages) || !drawIsPublished(event, asClosed)) return "";
  const state = await loadEventStateUncached(eventId, undefined, tx);
  if (!state?.flights || !state.cutMadeBeforeTheKnockout || state.flights.unplaced.length === 0) return "";
  const refused = inNoFlightRefusal(state.flights.unplaced.map((p) => p.name), dividedAgainAs(state.flights.plan, flightEntrants(state)));
  return refused;
}

/**
 * A ROUND IS CLOSED, AND THE DRAW IS ASKED (`keepPublishedDraw`, `closing`): what the organizer is told. Who has gone since
 * and whose tie is still open where it stands; and, where it was made again because somebody was disqualified, who is in it
 * for him. A draw made for the first time says nothing, and neither does one not made yet. Where a waiting report kept
 * it, the ties reported (5.3-a).
 *
 * ON THE CLOSE'S OWN TRANSACTION (n14, 23 Dec 2026), after the mark and the cut: a close and its draw are one act, so a
 * result or a report landing at that moment is either counted by it or waits for it and is judged on the new draw.
 */
export async function closingAsksTheDraw(db: Prisma.TransactionClient, eventId: string): Promise<string> {
  const before = await drawWrittenDown(db, eventId);
  const asked = await keepPublishedDraw(db, eventId, { again: true, closing: true });
  return asked === "published" ? "" : whatTheDrawAnswered(db, eventId, asked, before);
}

/** The seeds as they are written down now, or null with no draw. */
async function drawWrittenDown(db: Prisma.TransactionClient, eventId: string): Promise<string[] | null> {
  const drawn = parseBracketDraw((await db.event.findUnique({ where: { id: eventId }, select: { bracketDraw: true } }))?.bracketDraw ?? "");
  return drawn;
}

/**
 * The answer in words, for the close, for a correction and for a press that changed who goes through: one wording of them all, on
 * the transaction that asked. `before` is the draw as it was written down. A draw still waiting is news to the press that tried to
 * settle it, and to no other.
 */
export async function whatTheDrawAnswered(db: Prisma.TransactionClient, eventId: string, asked: DrawAsked, before: string[] | null, newSetting = false): Promise<string> {
  if (asked === "published") return DRAW_MADE_WORDS;
  if (asked === "unasked" || (asked === "level" && !before && !newSetting)) return "";
  if (asked === "level") return drawAskedWords(asked, [], []);
  const state = await loadEventStateUncached(eventId, undefined, db);
  if (!state) return "";
  const byHand = state.scoredByHand?.decides ?? null;
  const again = byHand ? drawnByHandicapWords(roundInTheDrawsWords(state, byHand)) : drawAskedWords("drawn", [], []);
  // The number moved it, and the number is what is said: who went out with it is not.
  if (asked === "drawn" && newSetting) return again;
  if (asked === "drawn" && before) {
    const now = state.qualifiers.map((p) => p.id);
    const named = (ids: string[]) => ids.map((id) => state.players.find((p) => p.id === id)?.name ?? "somebody no longer in the field");
    const out = before.filter((id) => !now.includes(id));
    const ruledOut = out.some((id) => state.players.find((p) => p.id === id)?.status === "disqualified");
    return ruledOut ? drawnWithoutWords(named(now.filter((id) => !before.includes(id))), named(out)) : again;
  }
  const reported = asked === "reported" ? reportedTies(state, (await knockoutHasBeenPlayed(db, eventId)).reportKeys) : [];
  return drawAskedWords(
    asked,
    walkoversDue(state),
    reported,
  );
}

/** Everybody who has left with his tie still to play against somebody who is here: a walkover, whatever the scores or the card say. */
export function walkoversDue(state: EventState): GoneFromATie[] {
  const draws = bracketDraws(state.brackets);
  const here = new Set(state.confirmed.map((p) => p.id));
  return state.players.flatMap((p) => {
    if (p.status === "confirmed") return [];
    const tie = myTie(draws, p.id);
    // Both gone from one tie is nobody's walkover: the Committee decides it.
    return tie?.state === "to-play" && here.has(tie.opponentId ?? "") ? [{ name: p.name, disqualified: p.status === "disqualified", opponent: tie.opponent }] : [];
  });
}

/**
 * WHO QUALIFIED NOW, AND WHETHER THE DRAW WRITTEN DOWN IS STILL THEM, on the scores as they are (`drawStillHolds`). Asked of the
 * qualifying itself, top N or by flight, with those in the draw who have since left ranked as if they had not: compared
 * with the field as it stands, every withdrawal would read as a change. Two level for the last place is a change too:
 * until that is settled nobody can say who qualified. On the close, somebody disqualified is not among those: he has no score.
 */
async function whoQualifiedNow(eventId: string, drawn: string[], db: Prisma.TransactionClient, closing: boolean): Promise<WhoQualifiedNow | null> {
  const gone = await db.player.findMany({ where: { eventId, id: { in: drawn }, status: { not: "confirmed" } }, select: { id: true, status: true } });
  const left = new Set(gone.filter((p) => !closing || p.status !== "disqualified").map((p) => p.id));
  const state = await loadEventStateUncached(eventId, undefined, db, { stillIn: left, whoQualified: true });
  if (!state) return null;
  const qualified = state.qualifiers.map((p) => p.id);
  const undecided = levelForTheLastPlace(state).some((g) => g.length > 1);
  const holds = !undecided && drawStillHolds(drawn, qualified, left);
  return { qualified, holds, byHand: !!state.scoredByHand?.decides, ruledOut: gone.some((p) => p.status === "disqualified") };
}

interface WhoQualifiedNow {
  /** In order, with those in the draw who have left ranked as if they had not. */
  qualified: string[];
  /** The draw is those players, in that order, and nobody is level for the last place. */
  holds: boolean;
  /** A round scored by hand decides, so the order is the handicaps' (`EventState.scoredByHand`). */
  byHand: boolean;
  /** Somebody in the draw has been disqualified. */
  ruledOut: boolean;
}

/**
 * EVERY DISQUALIFIED PLAYER STILL WAITING TO PLAY IN A DRAW THAT QUALIFYING MADE, with what the Committee is told of it
 * (`disqualifiedInDrawWords`): beside the Disqualify press and on the Bracket, one answer. Nothing for a straight knockout,
 * flights the organizer made, or a draw nobody has seen: there his tie is a walkover and there is no round to close again.
 * Nothing on a completed tournament either: its rounds are closed and final, and Reopen brings the advice back with them.
 */
export async function disqualifiedInDraw(eventId: string): Promise<DisqualifiedInDraw[]> {
  const out = await prisma.player.findMany({ where: { eventId, status: "disqualified" }, select: { id: true } });
  if (out.length === 0) return [];
  const state = await loadEventStateUncached(eventId);
  const drawn = state ? parseBracketDraw(state.event.bracketDraw) : null;
  if (!state || !drawn || state.event.status === "completed" || state.event.bracketMode === "flights" || isStraightKnockout(state.stages)) return [];
  const at = state.stages.findIndex((s) => isKnockoutRound(s.type));
  const before = state.stages.slice(0, Math.max(at, 0)).filter((s) => isPlayingRound(s.type));
  // The round to open: one that is open already, or the last of them, which is the one that published the draw.
  const round = before.find((s) => !s.closedAt) ?? before[before.length - 1];
  if (!round) return [];
  const draws = bracketDraws(state.brackets);
  const rows = out.flatMap((p) => {
    const tie = drawn.includes(p.id) ? myTie(draws, p.id) : null;
    return tie?.state === "to-play" && (tie.opponent || tie.waitingOn) ? [{ id: p.id, tie }] : [];
  });
  if (rows.length === 0) return [];
  const here = new Set(state.confirmed.map((p) => p.id));
  // A tie with a result, or a report waiting: the draw stands for it (`knockoutHasBeenPlayed`).
  const tiePlayed = playedAtAll(await knockoutHasBeenPlayed(prisma, eventId));
  // Who would be drawn were the round closed now: the field as it stands, read off the scores and not the draw.
  const again = tiePlayed ? null : await loadEventStateUncached(eventId, undefined, prisma, { whoQualified: true });
  const next = again && levelForTheLastPlace(again).some((g) => g.length > 1) ? "level" : (again?.qualifiers ?? []).filter((p) => !drawn.includes(p.id)).map((p) => p.name);
  const name = await roundWordsFor(eventId, round.id);
  const open = !round.closedAt;
  return rows.map(({ id, tie }) => ({
    playerId: id,
    said: disqualifiedInDrawWords({
      name: state.players.find((p) => p.id === id)?.name ?? "",
      opponent: !tie.opponentId ? "" : here.has(tie.opponentId) ? tie.opponent : null,
      tiePlayed,
      round: { name, open },
      next,
    }),
    round: tiePlayed ? null : { stageId: round.id, name, open },
  }));
}

/** Who the record names for a card from the round code: a name there is not proved, so it is never the player's. */
const ROUND_CODE_PHONE = "A phone at the round code";

/**
 * A SCORE CORRECTED IN A ROUND ALREADY CLOSED (PE review, 12 Dec 2026): who qualified may have changed, so the draw is
 * asked again, and is made again only where it has (`keepPublishedDraw`). Called by every press that changes a result,
 * after the write (`a-corrected-card-asks-the-draw-again.test.ts`). A round still open has published nothing, and closing it asks.
 *
 * Never on a DISPUTE: somebody saying a score is wrong has changed nobody's score, and a player's press must not give
 * anybody a new opponent. The Committee settling it is what asks, by correcting the score or letting it stand.
 *
 * Answers what the Committee is told, "" where nothing changed, and puts it on the record as closing a round does, here
 * and not at each press: the answer was dropped, and a draw made again under the players was told to nobody (20 Dec 2026).
 * For the staff to read: a press that a player can make does not hand it on.
 *
 * A CARD LANDING AS ITS ROUND IS BEING CLOSED, AND ONE CORRECTED WHILE THE TOURNAMENT IS BUSY (row 44, 23 Dec 2026). Two ways
 * the question was never put: the round was read as open while its close was still to commit, and an ask that waited too
 * long was forgotten. So the round is read behind any close of it that is under way (`roundIsClosed`); the question is written
 * down on the round before it is put (`Stage.drawOwedAt`), and only an answer takes it off (`keepPublishedDraw`); and the
 * Committee is told where there was none. What this costs a score in an open round: that one read, and no lock on the event.
 *
 * CALLED AFTER THE SCORE IS SAVED, NEVER INSIDE ITS TRANSACTION: the read and the mark each hold the round's row alone. Held
 * beside anything else, a first card and a close of its round would each wait for what the other holds.
 *
 * `from` the round code, the press is a player's in a round that was open to them as they pressed: counted, and the Committee is
 * told on the record whatever the draw answered (Golf Product Lead, 23 Dec 2026). It answers "": a player is told nothing of it.
 *
 * `answered` hears that the question was put AND answered, which "" does not say: a draw that stands has no words, and neither has a
 * round still open. A screen that saves several cards in one press needs to know (`drawSaidInOnePress`; Golf Product Lead, 24 Dec 2026).
 * Never called where the tournament was busy, nor where it has no draw the scores decide.
 *
 * NO WAIT HERE FAILS A SCORE THAT IS SAVED (review of 24 Dec 2026, M2). The read and the mark wait 8 s each and the ask 3 s, its line waits
 * for whoever holds the event, and one that runs out, or that the database ends, is busy: whoever pressed is never answered with an
 * error for a score the club has.
 */
export async function drawAgainIfClosed(eventId: string, stageId: string, from: DrawAskedOver = "desk", answered?: () => void): Promise<string> {
  if (!(await roundIsClosed(eventId, stageId))) return "";
  await markTheDrawOwed(eventId, stageId);
  const { asked, said, busy } = await askAgainUnderLock(eventId, true);
  const told = (line: string) =>
    orBusy(logAudit(eventId, "round-closed", line, { matchId: stageId, ...(from === "round code" ? { actor: ROUND_CODE_PHONE } : {}) }), "what the draw answered is not on the record", eventId);
  if (busy) {
    // A tournament with no draw the scores decide is told of none. The line waits for whoever holds the event, 15 s at most.
    if (!(await scoresDecideItsDraw(eventId))) return "";
    await told(drawNotCheckedLine(await roundWordsFor(eventId, stageId), from));
    return from === "round code" ? "" : DRAW_NOT_CHECKED_WORDS;
  }
  if (asked !== "unasked") answered?.();
  if (from === "round code") {
    if (asked !== "unasked") await told(cardAsRoundClosedLine(await roundWordsFor(eventId, stageId), asked, said));
    return "";
  }
  if (said) await told(said);
  return said;
}

/**
 * THE SAME, AFTER A CUT WAS SET, MOVED OR MADE AGAIN BY A STAFF PRESS (the cut's Save, drawing the round after a round robin, a round
 * deleted; review of 24 Dec 2026, F3). `stageId` is the round the cut is into, which is the one marked. The cut is saved whether or not
 * the draw could be asked, and a cut player would stay on the players' draw with nobody told. So a draw that could not be asked is owed
 * a check like any other: the person is told, the Bracket says so with **Check the draw**, and no result is recorded on it first.
 */
export async function drawAgainAfterACut(eventId: string, stageId: string): Promise<string> {
  return drawAgainIfClosed(eventId, stageId, "cut");
}

/**
 * Whether the round is closed, ONCE ANY CLOSE OF IT UNDER WAY HAS FINISHED: a bare read answered "open" until the close
 * committed, and its draw was then made without the score that had just landed. Savers share the row and never wait for each
 * other. The array form, holding this row and nothing else: `drawAgainIfClosed` says why. A close holds it from its mark to its
 * commit, for the cut and the draw it makes; past 8 s the round is taken for closed, so the question is put rather than dropped.
 */
async function roundIsClosed(eventId: string, stageId: string): Promise<boolean> {
  try {
    const [, rows] = await prisma.$transaction([
      prisma.$executeRaw`SET LOCAL lock_timeout = '8s'`,
      prisma.$queryRaw<{ closedAt: Date | null }[]>`SELECT "closedAt" FROM "Stage" WHERE id = ${stageId} AND "eventId" = ${eventId} FOR SHARE`,
    ]);
    return !!rows[0]?.closedAt;
  } catch (e) {
    if (!redrawBusy(e)) throw e;
    console.error("[knockout] a round was held too long to read whether it is closed", stageId);
    return true;
  }
}

/**
 * The round is marked: its draw is owed a check, until it has been asked. The same wait as the read before it and no longer: the two
 * together outlast the longest close (its transaction ends at 15 s), so only something else holding the round leaves it unmarked,
 * and then the draw is asked all the same.
 *
 * All but a division's own round, which is Complete's to mark (`A_DIVISIONS_OWN_ROUND`): strokes given for the knockout, or a cut into
 * it, say nothing of who has left. A cut is followed at the ask and at the first result without a mark (`divisionFollowsTheCut`).
 */
async function markTheDrawOwed(eventId: string, stageId: string): Promise<void> {
  const mark = prisma.$transaction([
    prisma.$executeRaw`SET LOCAL lock_timeout = '8s'`,
    prisma.stage.updateMany({ where: { id: stageId, eventId, NOT: A_DIVISIONS_OWN_ROUND }, data: { drawOwedAt: new Date() } }),
  ]);
  await orBusy(mark, "a round was held too long to mark that its draw is owed a check", stageId);
}

/** What follows a score that is saved. A wait that ran out goes in the server's log and the save goes on; anything else is thrown. */
async function orBusy(write: Promise<unknown>, what: string, id: string): Promise<void> {
  try {
    await write;
  } catch (e) {
    if (!redrawBusy(e)) throw e;
    console.error(`[knockout] ${what}`, id);
  }
}

/** Whether this tournament has a draw the scores decide (`drawFollowsTheScores`), read bare: a busy tournament still answers. */
async function scoresDecideItsDraw(eventId: string): Promise<boolean> {
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { status: true, bracketMode: true, bracketDraw: true } });
  const stages = await prisma.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { type: true, closedAt: true } });
  return !!event && drawFollowsTheScores(event, stages);
}

/**
 * TAKE A KNOCKOUT RESULT BACK — the one delete of a `BracketWinner`, shared by
 * the bracket's tap (`setBracketWinner`, tapping the winner again) and Undo /
 * Change result on Score entry (`undoTieResult`). Not a server action: it
 * trusts its caller to have asked who may, and `resultHeldBecause` whether it may.
 *
 * Answers whether there was a result to take back. Runs on the client it is given: the caller takes the awards given on
 * the result back in the same transaction (`takeBackAwardsWith`).
 */
export async function clearTieResult(eventId: string, key: string, db: Prisma.TransactionClient): Promise<boolean> {
  const gone = await db.bracketWinner.deleteMany({ where: { eventId, key } });
  if (gone.count === 0) return false;
  /**
   * Clearing the last result re-opens the draw.
   *
   * Without this a frozen draw would be a one-way door: an organizer who
   * recorded a result by mistake, undid it, and then fixed the qualifying
   * scores would be stuck with a bracket seeded from the wrong standings and
   * no way in the UI to say so. A bracket with no results has not started,
   * so there is no draw to protect. Unless it has been published: then it is the
   * draw the players hold, and taking a result back gives nobody a new opponent,
   * the round before it re-opened meanwhile or not (G1).
   */
  // With a report still waiting on another tie the draw is not re-opened either: the players say that tie was played.
  if (!playedAtAll(await knockoutHasBeenPlayed(db, eventId))) {
    // A FLAT draw is what the first result wrote down, and is what this
    // re-opens. A division into flights was made by the organizer before any
    // result and is not a by-product of one: clearing the last result leaves
    // it exactly as they arranged it.
    const kept = await db.event.findUnique({ where: { id: eventId }, select: { status: true, bracketDraw: true } });
    const stages = await db.stage.findMany({ where: { eventId }, orderBy: { position: "asc" }, select: { id: true, type: true, closedAt: true } });
    if (kept && !parseFlightPlan(kept.bracketDraw) && !(await drawWasEverPublished(db, eventId, kept, stages))) {
      await db.event.update({ where: { id: eventId }, data: { bracketDraw: "" } });
    }
  }
  return true;
}

/** On the record when the event stayed busy: nothing else would say the play-off may still show the old pair. */
export const PLAY_OFF_NOT_CHECKED = "The play-off for third could not be checked after a semi-final was changed. Open Rounds to check who plays it";

/** What became of the play-off, and the line for the club's record where it moved. */
type PlayOffMoved = { did: "none" | "kept" | "redrawn" | "removed"; line?: string };

/**
 * A PLAY-OFF FOR THIRD THAT HAS NOT BEEN PLAYED FOLLOWS THE SEMI-FINALS (review of
 * #1143, F1). It is made from the two beaten semi-finalists and stored as a match
 * outside the draw, so a semi-final changed after it was made left it between the
 * wrong players, and `createThirdPlaceMatch` refuses a second one. Called after
 * every change to a knockout result:
 *
 *   - begun (a hole, a stroke, conceded)  untouched, asked before it is taken down as before it is drawn again;
 *   - the semi-finals still have losers  its two sides drawn again from them;
 *   - a semi-final has no result now      taken down, to be made again on Rounds
 *                                         when both are played;
 *   - the knockout is in flights         taken down: each flight's beaten two share third.
 *
 * Each move is on the record. Answers what it did, for the caller's sentence.
 *
 * ONE TRANSACTION BEHIND THE EVENT'S LOCK (n13, 23 Dec 2026): a hole tapped as a semi-final was being taken back landed
 * between the look at the play-off and its delete, and went with it, nobody told. Now the row is held first, so that hole
 * is counted and the play-off stands, or it arrives after and is told. Call it AFTER the caller's own transaction has
 * committed, never inside it: this one would wait for a lock its caller holds.
 *
 * THE RESULT IT FOLLOWS IS ALREADY SAVED, so a busy lock never fails the press: it is tried three times, and then the record
 * says the play-off was not checked. Anything else is thrown, as it was.
 */
export async function syncThirdPlace(eventId: string): Promise<"none" | "kept" | "redrawn" | "removed"> {
  for (let tries = 1; tries <= 3; tries++) {
    try {
      return await followTheSemiFinals(eventId);
    } catch (e) {
      if (!redrawBusy(e)) throw e;
      reportBusy(e);
    }
  }
  await logAudit(eventId, "third-place", PLAY_OFF_NOT_CHECKED);
  return "kept";
}

async function followTheSemiFinals(eventId: string): Promise<"none" | "kept" | "redrawn" | "removed"> {
  const done = await prisma.$transaction(async (tx): Promise<PlayOffMoved> => {
    await lockEventFirst(tx, eventId);
    await tx.$queryRaw`SELECT id FROM "Match" WHERE "eventId" = ${eventId} AND round = 0 ORDER BY id FOR UPDATE`;
    const playoff = await tx.match.findFirst({
      where: { eventId, round: 0 },
      select: { id: true, playerAId: true, playerBId: true, holes: true, forfeitedBy: true, scoreStatus: true, matchScorecards: { select: { strokes: true } } },
    });
    if (!playoff) return { did: "none" };
    if (matchHasBegun(playoff, playoff.matchScorecards)) return { did: "kept" };
    const state = await loadEventStateUncached(eventId, undefined, tx);
    if (state?.brackets.draws) {
      await tx.match.deleteMany({ where: { id: playoff.id, eventId } });
      return { did: "removed", line: `Took down the play-off for third. ${THIRD_PLACE_IN_FLIGHTS}` };
    }
    const pairing = state ? resolveThirdPlace(state.brackets.winners).pairing : null;
    if (!pairing?.a.playerId || !pairing.b.playerId) {
      await tx.match.deleteMany({ where: { id: playoff.id, eventId } });
      return { did: "removed", line: "Took down the play-off for third: a semi-final has no result now. Make it again on Rounds once both are played" };
    }
    const same = [playoff.playerAId, playoff.playerBId].sort().join("|") === [pairing.a.playerId, pairing.b.playerId].sort().join("|");
    if (same) return { did: "kept" };
    const moved = await redrawMatchSides(tx, { eventId, matchId: playoff.id, to: [pairing.a.playerId, pairing.b.playerId] });
    if (moved !== "drawn") return { did: "kept" };
    return { did: "redrawn", line: `The play-off for third is now ${pairing.a.name} v ${pairing.b.name}, after a semi-final was changed` };
  }, UNDER_THE_EVENT_LOCK);
  if (done.line) await logAudit(eventId, "third-place", done.line);
  return done.did;
}
