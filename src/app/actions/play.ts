"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { boardChanged } from "@/lib/services/board-refresh";
import { prisma } from "@/lib/db";
import { CODE_WORDS, codeShapeOf } from "@/lib/domain/code-shape";
import { guessGate, lookupEight, openAnyCode } from "@/lib/services/code-door";
import { createPlaySession, destroyPlaySession, getPlaySession } from "@/lib/play-auth";
import { playEnded, playEndedWords } from "@/lib/play-ended";
import { settingsOf } from "@/lib/services/tournament";
import { canPlayerSavePartial, allowsAutoConfirm } from "@/lib/tournament-settings";
import { playerEntryRefusal, roundScoring } from "@/lib/domain/round-scoring";
import { isInMatch, mayWriteMatch, playersInMatch } from "@/lib/services/match-membership";
import { keeperGate, claimGroup, handOverKeeping } from "@/lib/services/group-keeping";
import { attestMatch, matchSidesOf, endCheckRule } from "@/lib/services/attestation";
import { effectiveScoreStatus } from "@/lib/services/tournament";
import { certificateSays, isPartnerCardSigned, SIGNED_PARTNER_REFUSAL, type CardOpens } from "@/lib/domain/card-approval";
import { assertSignsCards } from "@/lib/services/scorecard-write";
import { checkRateLimit, clearRateLimit } from "@/lib/rate-limit";
import { clientAddress } from "@/lib/client-address";
// The machine's play refusal (`refusals.play`, state machine PR 4).
import { playRefusedBecause, refuseScoreWriteIfCompleted } from "@/lib/services/tournament-status";
import { courseNotChosenRefusal } from "@/lib/services/course-not-chosen";
import { archiveRefusalFor } from "@/lib/services/club-archive";
import { cleanHoleResults, cleanStrokes, strokeFault } from "@/lib/domain/score-payload";
import { matchIsOver, storedMatchIsOver } from "@/lib/domain/match";
import { marginRefusal } from "@/lib/domain";
import { MATCH_CHANGED_ELSEWHERE, SIGNED_OFF_MATCH_REFUSAL } from "@/lib/domain/pending-card";
import { ordered, readSends, type OrderAnswer } from "@/lib/domain/save-order";
import { notTaken, ScoreRefused } from "@/lib/domain/score-refusal";
import { matchStartsFor } from "@/lib/services/match-start";
import { finalResultWrite, landedMeanwhile, overConcession } from "@/lib/services/final-result";
import { concessionStands } from "@/lib/domain/concession-stands";
import { writeScorecard, certifyCard, flagCard, CardChangedBeforeSigning, assertRoundOpen, type CardAtTheClub } from "@/lib/services/scorecard-write";
import { MISSED_THE_CUT_REFUSAL, toldCutField } from "@/lib/services/stroke-cut";
import { writeMatchSideCard } from "@/lib/services/match-side-card";
import { EVENT_BUSY_REFUSAL, redrawBusy, reportBusy } from "@/lib/services/round-cards";
import { scoresNotTaken } from "@/lib/services/scores-not-taken";
import { ClubNotTold, DRAWN_ROW, noSuchMatchAnswer, outOfDate, refuseIfDrawnAgain, type DrawnAgainRefusal, type DrawnRow, type HeldPress } from "@/lib/services/drawn-again";
import { codeWriter, firstHoleOf, JUDGED_AT_MOST, keepThePress, namedNotIn, onlyAPressCame, pageOf, pressInOrder, stampsOf } from "@/lib/services/save-order";
import { FINAL_RESULT_ELSEWHERE, blanksOverAReplacedResult, storedHoles, writeTappedHoles } from "@/lib/services/tapped-holes-write";
import { concessionBeneath, concessionTerms, concessionThroughAPress, overTheConcession, recordConcession } from "@/lib/services/concession-kept";
import { sentCells, strokesOfCells, writeTeamCard } from "@/lib/services/team-card-write";
import type { HeldMatch } from "@/lib/domain/entry-under";
import { NOT_FINISHED_TO_DISPUTE, RESULT_STANDS_MEANWHILE, asRead, type SeenResult } from "@/lib/domain/match-started-from";
import { enteredAgain, heldMatch, judgedMeanwhile, pressesOnTheCards, whyNotJudged, type OverAMatch } from "@/lib/services/match-started-from";
import { readResultOnly } from "@/lib/domain/result-only";
import type { CardCell } from "@/lib/domain/card-write";
import { asDrawn, cleanSeen, STAMPED, stillThisDraw, type Sides } from "@/lib/domain/drawn-as-seen";
import { markScoreDay } from "@/lib/services/score-day";
import { holesPlayed } from "@/lib/domain/handicap";
import { firstHoleForRound } from "@/lib/domain/hole-number";
import { drawnForAnother, type DrawnFor } from "@/lib/domain/card-drawn-for";
import { asTheClubHadIt, changedSince, ninesOnIt, refusedOver, resultOver, stoodInstead, type ResultOver, type ResultSaved } from "@/lib/domain/result-over-holes";
import { logAudit } from "@/lib/services/action-shared";
import { lineupHidden, LINEUP_HIDDEN } from "@/lib/domain/cup-lineup";
import { keptByRefusal } from "@/lib/services/match-kept-by";
import { clearsConcession, deriveMatchFromItsCards, recomputeTeamMatch } from "@/lib/services/match-from-cards";
import { resultsUnderAwards, takeBackAwardsIfChanged } from "@/lib/services/confirm-again";
// Every save below asks it: the round was open as the player pressed, and may have been closed as the score landed. The
// player is told nothing of a draw; the Committee's record is.
import { drawAgainIfClosed } from "@/lib/services/knockout-result";
import { SCORE_CORRECTED } from "@/lib/domain/confirm-again";
import { oneCardPerSide } from "@/lib/domain/team-entry";
import { groupNeedsName, type PlayGroup, type PlayTarget } from "@/lib/domain/play-groups";
import { scoreReachedTheRound } from "@/lib/services/casual-day";

/**
 * A ROUND CODE'S SECOND STEP: say which player you are, and start the play
 * session.
 *
 * The FIRST step — a code typed in any box, or a scanned sign — is the one
 * door for a typed code (`openAnyCode` in `services/code-door.ts`, pressed
 * through `actions/code-box.ts`). This step asks the same door's budgets
 * (`guessGate`, the per-code `round-code`) and its one lookup (`lookupEight`),
 * so there is no second reader of `Stage.accessCode` to guess through, and it
 * answers a code that opens nothing in the door's one sentence.
 *
 * The code is a shared secret announced to a field, so the security here rests
 * on rate limiting rather than on the code's length (`domain/rate-limit.ts`).
 */

export interface ClaimResult {
  ok: boolean;
  error?: string;
  /** Not ok, and the club may hold the card all the same: it failed once the card was in (`notTaken`). */
  mayHold?: boolean;
  /**
   * What a save left on the server, read back from the row it wrote — the
   * honest card's "Sent" is measured against this, never against the card
   * that was sent (2026-10-25). A stroke card's strokes; a match's holes,
   * A-relative as stored.
   */
  card?: (number | null)[];
  /** What that row says of each hole beside those strokes: true picked up, false holed out, null not said. */
  pickUps?: (boolean | null)[];
  /** The status that card has after a save (`SaveCardResult`): whether it is still certified is the club's to say, never the phone's to guess. */
  status?: string;
  /**
   * Refused: the player's own card is certified, and no save changes it (`SaveCardResult`). Whether they may still open it, by the
   * club's clock; and that card, under a name of its own: a page from before 26 Dec 2026 reads `card` beside a refusal as two scores
   * to choose between, and would ask for ever.
   */
  certified?: CardOpens;
  certifiedCard?: { strokes: (number | null)[]; pickUps: (boolean | null)[] };
  /** Certify: signed, and whether the card still opens, by the certificate now on it. */
  opens?: CardOpens;
  /** Certify: not signed, because the club's card is another one than the screen's. */
  cardChanged?: true;
  /** Beside `cardChanged`: that card. */
  now?: CardAtTheClub;
  /** A side's card in a match, beside `card`: "P" where the ball was picked up (C3, 12 Dec 2026). */
  cells?: CardCell[];
  /** A match card refused because it changed since it was read: the card as it stands, "P" where the ball was picked up. */
  theirs?: CardCell[];
  /** A match's holes as its row holds them, after a save or beside a refusal: another phone's hole is taken in from here. */
  holes?: Array<"A" | "B" | "H" | null>;
  /** Refused, because the Final result this phone read has since been replaced: the match as it stands (`writeTappedHoles`). */
  replaced?: Array<"A" | "B" | "H" | null>;
  /**
   * On a round kept by ONE SCORER PER GROUP: the epoch this phone now holds
   * as its group's scorer, to send with its next save (`keeperGate`). Absent
   * on a round where each player keeps their own.
   */
  epoch?: number;
  /**
   * A save REFUSED because the group's card is kept on another phone: whose
   * (2026-11-05, phase 2). The screen then stops claiming progress — the pad
   * read "18/18 holes" under the refusal — and follows the group instead.
   */
  keptBy?: string;
  /** A Final result not saved, because the club holds something this phone had not seen (`resultOver`): the person is asked. */
  changed?: ResultOver;
  /** Who won each nine as the club holds it, to a result that gave some. */
  nines?: ResultSaved["nines"];
  /**
   * Refused, and the club holds every figure of it: the match was drawn again with other players after this was entered
   * (`refuseIfDrawnAgain`), or conceded as this was sent (`landedMeanwhile`). The phone may forget its copy, and must not send it again.
   */
  forGood?: true;
  /**
   * Refused, no other try can change that, and the club holds nothing of it (`stoppedKept`): the phone keeps the card, says
   * so, and does not send it again. `at` is the club's instant.
   */
  stopped?: "kept";
  at?: string;
  /** Refused only for now: the tee sheet is hidden, and the same card is taken once it is shown again (`scoresNotTaken`). */
  waits?: true;
  /** The press beside those words, for a player still in the match: "Open zz-Cat v zz-Ann". */
  open?: string;
  /** The match as the club holds it after a stroke card, with the entry kept under its scores (`domain/entry-under.ts`). */
  match?: HeldMatch;
  /** Taken, but for these holes, by number: the press on each is an older one than what the card holds (`OrderAnswer`, `domain/save-order.ts`). */
  notIn?: number[];
  /** Of `notIn`, the holes where what stands is that same page's own later score on a stroke card: its screen says nothing of them. */
  own?: number[];
  /** Refused, and these are the holes in dispute, by number. */
  disputed?: number[];
  /** The number of the card (or the match) now, taken or refused: what the page says it has seen from here on. */
  writeNo?: number;
  /**
   * Refused only for now, on a match card (`RefusalMarks`): the code's session has ended, or play has not begun, no course is
   * chosen, the lineup is not announced, or another save landed first. A copy with no card on the screen waits for it, and is not put away as not saved.
   */
  wait?: "code" | "later" | "moment";
}

/**
 * What a save from the round-code surface may carry beyond the score itself
 * (2026-11-04, sprint 2 part B). Optional, so a screen written before it goes
 * on working: it sends neither, and is held to its own card or match.
 *
 *   epoch     the epoch the phone holds as its group's scorer; a stale one is
 *             refused in words (the card moved to another phone).
 *   playerId  WHOSE card or ball, when the scorer keeps a groupmate's. Only on
 *             a round kept by one scorer per group, and only for somebody in
 *             the group whose card this phone keeps.
 */
export interface PlaySaveOptions {
  epoch?: number;
  playerId?: string;
  /**
   * The card this phone READ — what the server last said it held — before the
   * holes it is now sending were changed. With it, only the changed holes are
   * written and only where the stored hole is still the one read
   * (`writeWhatChanged`); a hole the committee or the group's scorer saved
   * since survives, and a hole both changed is refused with the newer value.
   */
  read?: CardCell[];
  /** The same for a match kept by tapping who won each hole (`savePlayMatchHoles`), or saved as a result (`savePlayMatchResult`): the holes this phone last heard. */
  readHoles?: Array<"A" | "B" | "H" | null>;
  /**
   * Every match this phone knows the club may hold, for a Final result (`savePlayMatchResult` only): what it read, and the
   * holes it sent over that with no answer yet. One card was not enough: a hole tapped over a result and taken off was the
   * phone's own, and the club asked about it. A page from before 19 Dec 2026 sends `readHoles`. Checked by `resultOver`.
   */
  startedFrom?: Array<Array<"A" | "B" | "H" | null>>;
  /** Whose concession the page drew when a Final result was pressed (`savePlayMatchResult` only; `concessionMark`). "" from a copy the phone sends by itself. */
  concession?: string;
  /**
   * True where the phone sent the result back by itself and nobody pressed it (`savePlayMatchResult` only): it is never
   * written over a cleared match (`resultOver`). Whatever was posted: only `true` says so, and a page that says nothing pressed.
   */
  unpressed?: unknown;
  /**
   * What the scorer SAID of each hole of a player's own stroke card: true picked up, false holed out, null not
   * said (`domain/pick-up-mark.ts`; `savePlayCard` only). `readPickUps` is what `read` carried. Validated by
   * `writeScorecard`. A phone that sends neither says nothing, and its card is read as it always was.
   */
  pickUps?: (boolean | null)[];
  readPickUps?: (boolean | null)[];
  /**
   * The round and player this card was drawn for (`savePlayCard` only). The round written is the one the phone is
   * signed in to NOW, so a tab left open on Round 1 while Round 2's code was typed in another would save to Round 2.
   */
  drawnFor?: DrawnFor;
  /**
   * The two sides of the match this card was entered for, in slot order (`sidesOf`; the three match saves). A match drawn
   * again keeps its place with other players in it, so a card that does not say whose it was is refused there. Whatever was
   * posted, read by `cleanSeen`.
   */
  seen?: unknown;
  /** Where that card was made (`madeInOf`), as its copy on the phone says. Whatever was posted, read by `cleanMadeIn`. */
  madeIn?: unknown;
  /** Which page sends it, and which press on each hole is its last: `{ p, seen, n }` (`domain/save-order.ts`). Whatever was posted, read by `pageOf`. */
  from?: unknown;
  /** "open": the player's own Change my card (`CertificateSays`; `savePlayCard` only), pressed and never sent later. Whatever was posted. */
  certificate?: unknown;
}

/** The epoch as sent, or undefined — a `"use server"` argument is whatever was posted. */
function sentEpoch(opts: PlaySaveOptions | undefined): number | undefined {
  const e = opts?.epoch;
  return typeof e === "number" && Number.isInteger(e) && e > 0 ? e : undefined;
}

/** A match this round does not hold, answered to the phone that sent a card for one: the three match saves' one answer. */
const notInThisRound = (session: { eventId: string; stageId: string }, opts: PlaySaveOptions | undefined): DrawnAgainRefusal =>
  noSuchMatchAnswer({ madeIn: opts?.madeIn, here: { eventId: session.eventId, stageId: session.stageId }, plain: "That match isn't in your round.", now: new Date() });

/**
 * WAS THIS CARD ENTERED FOR A PAIR NO LONGER IN THE MATCH (`refuseIfDrawnAgain`), asked of a holder of this round's code:
 * of the row the door read, and again, by its id, once a write has found the match moved, or gone. Null: it was not.
 */
async function drawnAgainAtTheCode(
  session: { eventId: string; stageId: string; playerId: string },
  match: string | DrawnRow,
  asked: { opts: PlaySaveOptions | undefined; seen: Sides | null; sent: HeldPress },
): Promise<DrawnAgainRefusal | null> {
  const row = typeof match !== "string" ? match : await prisma.match.findFirst({ where: { id: match, eventId: session.eventId, stageId: session.stageId }, select: DRAWN_ROW });
  if (!row) return notInThisRound(session, asked.opts);
  return refuseIfDrawnAgain({
    eventId: session.eventId,
    row,
    actor: { at: "phone", staff: false, playerIds: async () => [session.playerId], epoch: sentEpoch(asked.opts), code: { madeIn: asked.opts?.madeIn } },
    seen: asked.seen,
    sent: asked.sent,
  });
}

/**
 * MAY A PLAYER ENTER SCORES ON THE ROUND THIS CODE OPENED — the one gate
 * (`playerEntryRefusal`): the tournament's "staff" setting wins, and a round
 * the organizer keeps from paper cards refuses players on its own.
 */
async function entryRefusal(session: { eventId: string; stageId: string }, settings: { scoreEntryBy: string }): Promise<string | null> {
  const stage = await prisma.stage.findFirst({
    where: { id: session.stageId, eventId: session.eventId },
    select: { scoreKeeping: true, endCheck: true },
  });
  return playerEntryRefusal(settings, stage);
}

/**
 * Say which player you are, and start the play session.
 *
 * Re-checks the code rather than trusting the stageId the browser sends back:
 * without that, someone who once saw a valid code could keep claiming slots
 * after it was reissued.
 */
export async function claimPlayerSlot(rawCode: unknown, playerId: unknown): Promise<ClaimResult> {
  // Only a round code has a second step: a personal code, or no code, opens nothing here.
  const shape = codeShapeOf(rawCode);
  if (shape.shape !== "eight") return { ok: false, error: CODE_WORDS.opensNothing };
  const code = shape.code;

  // The door's own budgets, on the same keys, and they must be: this performs
  // the door's lookup, so without them an attacker simply guesses codes through
  // this action instead and the door's limit counts for nothing. Sharing the
  // keys means attempts against a code are capped however they arrive.
  const gate = await guessGate("eight", await clientAddress());
  if (gate.refused) return { ok: false, error: gate.refused };
  const limit = await checkRateLimit("round-code", code);
  if (!limit.allowed) return { ok: false, error: limit.message };

  const found = await lookupEight(code);
  // An entry code has no second step here: it is a refusal like any other code that is not a round's.
  if (!found || found.kind !== "round") return { ok: false, error: CODE_WORDS.opensNothing };
  const stage = found.stage;

  const player = await prisma.player.findFirst({
    where: { id: typeof playerId === "string" ? playerId.slice(0, 64) : "", eventId: stage.eventId, status: "confirmed" },
    select: { id: true, name: true },
  });
  // Same message as a bad code. Saying "pick your name from the list" here
  // would confirm that the code was real — turning a failed claim into a
  // reliable oracle for which codes exist.
  if (!player) return { ok: false, error: CODE_WORDS.opensNothing };

  // A genuine claim resets the budget, so a fourball fumbling the code on the
  // first tee doesn't lock the group out of the round they're about to play.
  await gate.opened();
  await clearRateLimit("round-code", code);
  // The stored code, not the typed one, so the session is bound to the row a
  // reissue will overwrite.
  await createPlaySession(stage.id, player.id, stage.accessCode);
  /**
   * THE ONE CONFIRMATION IS THE CLAIM (2026-11-05, phase 2). "You're keeping
   * Group 3: …" was said and answered yes, so on a round kept by one scorer per
   * group this phone keeps the group's card — unless somebody already does, in
   * which case nothing moves and the card opens following theirs ("Group 3 is
   * being kept on Ann's phone"), with Take over one press away. Never a
   * take-over: a second phone confirming the same group must not cut the first
   * one off. An upsert (`claimGroup`), so two phones confirming at once leave
   * one scorer. Only where a player may enter at all.
   */
  if (roundScoring(stage).scoreKeeping === "group" && playerEntryRefusal(settingsOf(stage.event), stage) === null) {
    await claimGroup({ eventId: stage.eventId, stageId: stage.id, actorId: player.id, actorName: player.name, takeOver: false });
  }
  revalidatePath("/play");
  return { ok: true };
}

/**
 * A group or a name tapped with no script: the steps the page takes, drawn by
 * the server instead (2026-11-04). The one confirmation first ("You're keeping
 * Group 3 …" — `keepingSentence`), then, in a group of somebody's own cards,
 * whose card; then the session starts and the card is drawn, or the refusal is.
 * The same groups the page draws, from the same door (`openAnyCode`), so the
 * same answer: a code that is not a round's is answered here exactly as in
 * the box, and a personal code goes on to Today.
 */
export interface ClaimFormState extends ClaimResult {
  /** The step to draw next: the confirmation, or whose card in the group. */
  step?: { kind: "confirm"; target: PlayTarget } | { kind: "pick"; group: PlayGroup };
  code?: string;
  stageId?: string;
  eventId?: string;
  eventName?: string;
  roundLabel?: string;
  keepsGroups?: boolean;
}

export async function claimPlayerSlotForm(_before: ClaimFormState | null, form: FormData): Promise<ClaimFormState> {
  const code = String(form.get("code") ?? "").slice(0, 64);
  const playerId = String(form.get("playerId") ?? "").slice(0, 64);
  const groupKey = String(form.get("group") ?? "").slice(0, 128);
  const confirmed = form.get("confirmed") === "yes";
  let res: ClaimResult;
  if (!confirmed || (groupKey && !playerId)) {
    const opened = await openAnyCode(form.get("code"), await clientAddress());
    if (!opened.ok) return { ok: false, error: opened.error };
    // Outside any try: `redirect` works by throwing.
    if (opened.kind !== "round") redirect(opened.href);
    const round = opened.round;
    const context = {
      code: opened.code,
      stageId: round.stageId,
      eventId: round.eventId,
      eventName: round.eventName,
      roundLabel: round.roundLabel,
      keepsGroups: round.keepsGroups,
    };
    const group = groupKey ? round.groups.find((g) => g.key === groupKey) : undefined;
    const player = playerId ? round.players.find((p) => p.id === playerId) : undefined;
    if (!group && !player) return { ok: false, error: CODE_WORDS.opensNothing, ...context };
    if (!confirmed) {
      const target: PlayTarget = group ? { kind: "group", group } : { kind: "player", id: player!.id, name: player!.name };
      return { ok: false, step: { kind: "confirm", target }, ...context };
    }
    // Confirmed, a group: its one match, or whose card in it.
    // One scorer per group: the phone says which one it is (`groupNeedsName`).
    if (!groupNeedsName(group!, round.keepsGroups ?? false)) res = await claimPlayerSlot(code, group!.players[0]?.id ?? "");
    else return { ok: false, step: { kind: "pick", group: group! }, ...context };
  } else {
    res = await claimPlayerSlot(code, playerId);
  }
  // Outside any try: `redirect` works by throwing.
  if (res.ok) redirect("/play");
  return res;
}

export async function leavePlay(): Promise<void> {
  await destroyPlaySession();
  revalidatePath("/play");
}

/**
 * Save the signed-in play session's own match card.
 *
 * A separate action from the console's `saveMatchHoles` because the
 * authorization is completely different: this trusts a Round Code rather than
 * an account, so it re-derives everything from the session and refuses to
 * touch any match the holder isn't playing in.
 */
export async function savePlayMatchHoles(
  matchId: string,
  holes: Array<"A" | "B" | "H" | null>,
  opts?: PlaySaveOptions,
): Promise<ClaimResult> {
  // One match, by its id.
  matchId = String(matchId ?? "");
  const session = await getPlaySession();
  if (!session) return { ok: false, ...(await playEnded()) };
  // Paused in a lapsed club's read-only archive (2026-10-21), said beside the press.
  const archived = await archiveRefusalFor(session.eventId, "player");
  if (archived) return { ok: false, error: archived };

  const [event, match] = await Promise.all([
    prisma.event.findUnique({ where: { id: session.eventId } }),
    // A match of this tournament and of the round this code opened, and no other.
    prisma.match.findFirst({ where: { id: matchId, eventId: session.eventId, stageId: session.stageId }, omit: { sends: false } }),
  ]);
  if (!event) return { ok: false, error: "That match isn't in your round." };
  if (!match) return notInThisRound(session, opts);

  const settings = settingsOf(event);
  // The tournament decides who reports scores, and this surface has to ask the
  // same question the console does — see requireScoreEntry in
  // actions/tournament.ts and the same check in actions/courses.ts.
  //
  // A round code identifies a player and never staff, so a committee-scored
  // tournament must refuse it outright. Without this, an organizer who handed
  // out round codes purely so the field could sign in believed nobody but the
  // committee could touch a result, while any code holder could overwrite a
  // card and — because a score edit always resets approval — send one the
  // committee had already confirmed back to pending with nobody told.
  // And a round the organizer keeps from paper cards refuses it too.
  const refused = await entryRefusal(session, settings);
  if (refused) return { ok: false, error: refused };
  await scoreReachedTheRound(session.eventId, new Date());

  // AND THE TOURNAMENT HAS TO HAVE STARTED. Launch is the transition from
  // setting up to playing and it gated nothing, so a tournament left in draft
  // played a whole round with only a banner to say so. See playRefusal: a
  // tournament already under way is deliberately NOT stopped halfway.
  const notStarted = await playRefusedBecause(session.eventId);
  if (notStarted) return { ok: false, error: notStarted, wait: "later" };
  const scoresClosed = await refuseScoreWriteIfCompleted(session.eventId);
  if (scoresClosed) return { ok: false, error: scoresClosed };

  const noCourse = await courseNotChosenRefusal(match.stageId, matchId, "player", "holes");
  if (noCourse) return { ok: false, error: noCourse, wait: "later" };
  // Not on a round kept on stroke cards (`matchKeptBy`).
  const keptOnCards = await keptByRefusal(match.stageId, "holes");
  if (keptOnCards) return { ok: false, error: keptOnCards };
  // Entered for the two players in the match now, or for a pair it had before: asked first, so somebody no longer in it is
  // told why, and the club has what was entered.
  const seen = cleanSeen(opts?.seen);
  if (seen === "bad") return outOfDate();
  const entered = { opts, seen, sent: { kind: "holes", sent: holes, read: opts?.readHoles } } as const;
  const drawnAgain = await drawnAgainAtTheCode(session, match, entered);
  if (drawnAgain) return drawnAgain;
  // Their own match — on either side, a four-ball partner included — or, on a
  // round kept by one scorer per group, a match in the group whose card this
  // phone keeps (`mayWriteMatch`, services/match-membership.ts).
  const may = await mayWriteMatch({ eventId: session.eventId, match, actorIds: [session.playerId], epoch: sentEpoch(opts) });
  if (!may.ok) return { ok: false, error: may.error, ...(may.keeperName !== undefined ? { keptBy: may.keeperName } : {}) };

  // The payload itself, which nothing checked until now. The signature says
  // Array<"A"|"B"|"H"|null> and that type is erased at runtime, so what
  // arrives is whatever was posted. It is not inert once stored: holes.length
  // decides how nassau segments a match and which holes the tiebreakers read,
  // so a wrong-length array changes the RESULT rather than just the row.
  const stage = await prisma.stage.findUnique({
    where: { id: match.stageId },
    select: { holes: true, nine: true, type: true, lineupPublished: true },
  });
  // A cup lineup not yet announced is nobody's match to score — the same
  // refusal the console's paths give (`assertOwnMatch`).
  if (stage && lineupHidden(stage)) return { ok: false, error: LINEUP_HIDDEN, wait: "later" };
  const roundHoles = holesPlayed(stage?.holes);
  const clean = cleanHoleResults(holes, roundHoles);
  if (!clean) {
    return { ok: false, error: "Those scores aren't valid. Reload the round and try again." };
  }
  // A prize given on the result this changes is confirmed again, as at the desk; and no card of a player's sets a concession aside, won or not.
  const stood = await resultsUnderAwards(session.eventId, match.stageId);
  const terms = await concessionTerms(matchId);
  // A phone that says what it READ writes only the holes it changed (C2). One that does not is an older page: below.
  if (opts?.readHoles !== undefined) {
    const wrote = await writeTappedHoles({
      eventId: session.eventId,
      matchId,
      holes: roundHoles,
      firstHole: firstHoleForRound(stage),
      read: opts.readHoles,
      sent: clean,
      seen,
      mayBePartial: canPlayerSavePartial(settings),
      enteredBy: { name: session.playerName, playerId: session.playerId },
      terms,
      by: "player",
      order: { from: opts.from, writer: codeWriter(session) },
    });
    if (!wrote.ok) {
      const told = wrote.redrawn || wrote.gone ? await drawnAgainAtTheCode(session, matchId, entered) : null;
      return told ?? { ok: false, error: wrote.error, ...ordered(wrote), ...(wrote.holes ? { holes: wrote.holes } : {}), ...(wrote.replaced ? { replaced: wrote.replaced } : {}), ...(wrote.wait ? { wait: wrote.wait } : {}) };
    }
    await takeBackAwardsIfChanged(session.eventId, match.stageId, stood, SCORE_CORRECTED, session.playerName);
    await logAudit(session.eventId, "score", "Entered via round code", { matchId, actor: session.playerName });
    await drawAgainIfClosed(session.eventId, match.stageId, "round code");
    boardChanged(session.eventId);
    revalidatePath("/", "layout");
    return { ok: true, holes: wrote.holes, ...ordered(wrote), ...(wrote.own ? { own: wrote.own } : {}), ...(may.epoch !== null ? { epoch: may.epoch } : {}) };
  }

  // An older page does not say what it had read, so it changes no Final result and nothing signed off. The same card sent
  // again is taken with nothing written (`match-started-from.ts`).
  const finalResult = readResultOnly(match) !== null;
  if (finalResult || match.scoreStatus === "confirmed") {
    if (JSON.stringify(storedHoles(match.holes, roundHoles)) !== JSON.stringify(clean)) {
      return { ok: false, error: finalResult ? FINAL_RESULT_ELSEWHERE : SIGNED_OFF_MATCH_REFUSAL, writeNo: match.writeNo };
    }
    return { ok: true, holes: clean, writeNo: match.writeNo, ...(may.epoch !== null ? { epoch: may.epoch } : {}) };
  }
  if (blanksOverAReplacedResult(match, clean)) return { ok: false, error: MATCH_CHANGED_ELSEWHERE, writeNo: match.writeNo };

  // Over when one side is up more holes than are left (Rule 3.2a(3)), as the
  // console's path asks it: "every hole filled" kept a match won 5&4 from ever
  // being submitted whole, or stamped as scored.
  const { startHole } = (await matchStartsFor(session.eventId))(match, clean);
  if (!matchIsOver(clean, startHole) && !canPlayerSavePartial(settings)) {
    return { ok: false, error: "Enter the full round, then submit it.", writeNo: match.writeNo };
  }

  let row = match;
  for (let tried = 1; ; tried += 1) {
    const wrote = { holes: JSON.stringify(clean), ...overTheConcession(terms, { row, holes: clean, startHole, entryUnder: "", by: "player", drew: "" }) };
    const written = await prisma.match.updateMany({
      // A result, a sign-off or a concession recorded since the read is not written over: the page is told, and reads the match again.
      // Nor is a press taken since: what is kept of it would be lost, and an older one still on its way would land.
      where: { id: matchId, eventId: session.eventId, stageId: session.stageId, ...asDrawn(seen, row), ...asRead(row), sends: row.sends },
      data: {
        // It says no order: the holes it changed are stamped, and nobody's press with them.
        ...stampsOf({ writeNo: row.writeNo, sends: readSends(row.sends, roundHoles), before: storedHoles(row.holes, roundHoles) }, clean, null, []),
        ...STAMPED,
        ...wrote,
        scoreStatus: "pending",
        confirmedById: null,
        // Who wrote it down, by name AND by player id. The id is what stops the
        // author signing their own result off — see services/attestation.ts. The
        // round-code surface recorded neither, so a result entered from a phone
        // on the course had no author at all.
        enteredBy: session.playerName,
        enteredById: session.playerId,
        // A new entry supersedes any signatures already collected: they attested
        // a different scoreline.
        attestedBy: "[]",
      },
    });
    if (written.count > 0) {
      await recordConcession(session.eventId, row, wrote, session.playerName);
      break;
    }
    const now = tried < JUDGED_AT_MOST ? await prisma.match.findFirst({ where: { id: matchId, eventId: session.eventId, stageId: session.stageId }, omit: { sends: false } }) : null;
    if (!onlyAPressCame(row, now)) return (await drawnAgainAtTheCode(session, matchId, entered)) ?? { ok: false, error: MATCH_CHANGED_ELSEWHERE };
    row = now;
  }
  await takeBackAwardsIfChanged(session.eventId, match.stageId, stood, SCORE_CORRECTED, session.playerName);
  if (clean.some((h) => h !== null) && JSON.stringify(clean) !== match.holes) await markScoreDay(session.eventId, match.stageId);
  await logAudit(session.eventId, "score", "Entered via round code", { matchId, actor: session.playerName });
  await drawAgainIfClosed(session.eventId, match.stageId, "round code");

  // The standings just moved, so the crowd watching the public board should
  // see it now rather than when its sixty-second backstop expires.
  boardChanged(session.eventId);
  revalidatePath("/", "layout");
  return { ok: true, holes: clean, writeNo: row.writeNo + 1, ...(may.epoch !== null ? { epoch: may.epoch } : {}) };
}

/**
 * The result phoned in from the green: winner and margin, nothing else.
 *
 * The most-used quick path in real match play — "3&2" — brought to the
 * round-code surface with exactly the checks the console path has: the same
 * membership guard as savePlayMatchHoles, and the same refusal of margins
 * that describe no possible match. It reconstructs holes via marginToHoles so
 * every MARGIN reader reads a phoned-in result as it reads a tapped card, and
 * marks it as a result with no card (`Match.resultOnly`, QS2) so no HOLE
 * reader — a Nassau's nines, fewest holes lost, a countback — reads the
 * invented holes as played.
 *
 * No canPlayerSavePartial check here, unlike the hole-by-hole path: a result
 * IS the finished round arriving in one submission, which is precisely what
 * `scoreEntryWindow: "after"` asks for. The nulls marginToHoles leaves for a
 * closed-out "3&2" are holes nobody played, not holes nobody has reached yet,
 * so reading them as a partial card would refuse the most common real result
 * in match play.
 */
/** Hole count from the stored holes array (9 or 18 depending on the round). */
function matchHoleCount(holesJson: string): number {
  try {
    const parsed = JSON.parse(holesJson) as unknown[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed.length : 18;
  } catch {
    return 18;
  }
}

export async function savePlayMatchResult(
  matchId: string,
  winner: "A" | "B" | "H",
  margin: string,
  opts?: PlaySaveOptions,
  /**
   * Who won each nine, where a Nassau reads the match (QS2): "A", "B", "H",
   * or left out to wait. Never required; refused only when the three results
   * cannot all be true (`finalResultWrite`).
   */
  nines?: { front?: unknown; back?: unknown } | null,
): Promise<ClaimResult> {
  // One match, by its id.
  matchId = String(matchId ?? "");
  const session = await getPlaySession();
  if (!session) return { ok: false, error: await playEndedWords() };
  // Paused in a lapsed club's read-only archive (2026-10-21), said beside the press.
  const archived = await archiveRefusalFor(session.eventId, "player");
  if (archived) return { ok: false, error: archived };

  const [event, match] = await Promise.all([
    prisma.event.findUnique({ where: { id: session.eventId } }),
    // A match of this tournament and of the round this code opened, and no other.
    prisma.match.findFirst({ where: { id: matchId, eventId: session.eventId, stageId: session.stageId }, omit: { sends: false } }),
  ]);
  if (!event) return { ok: false, error: "That match isn't in your round." };
  if (!match) return notInThisRound(session, opts);

  // Same entry gate as savePlayMatchHoles. Both write a result, so a guard on
  // only one of them protects nothing: phoning in "3&2" overwrites the card
  // just as completely as tapping eighteen holes.
  const refused = await entryRefusal(session, settingsOf(event));
  if (refused) return { ok: false, error: refused };
  await scoreReachedTheRound(session.eventId, new Date());

  // AND THE TOURNAMENT HAS TO HAVE STARTED. Launch is the transition from
  // setting up to playing and it gated nothing, so a tournament left in draft
  // played a whole round with only a banner to say so. See playRefusal: a
  // tournament already under way is deliberately NOT stopped halfway.
  const notStarted = await playRefusedBecause(session.eventId);
  if (notStarted) return { ok: false, error: notStarted };
  const scoresClosed = await refuseScoreWriteIfCompleted(session.eventId);
  if (scoresClosed) return { ok: false, error: scoresClosed };

  const noCourse = await courseNotChosenRefusal(match.stageId, matchId, "player", "holes");
  if (noCourse) return { ok: false, error: noCourse };
  // A round kept on stroke cards takes strokes, not a phoned-in result.
  const keptOnCards = await keptByRefusal(match.stageId, "holes");
  if (keptOnCards) return { ok: false, error: keptOnCards };
  // As savePlayMatchHoles: a result for a pair this match no longer has is told to the club, and never put on the new one.
  const seen = cleanSeen(opts?.seen);
  if (seen === "bad") return outOfDate();
  const entered = { opts, seen, sent: { kind: "result", winner, margin } } as const;
  const drawnAgain = await drawnAgainAtTheCode(session, match, entered);
  if (drawnAgain) return drawnAgain;

  // Same rule as savePlayMatchHoles (`mayWriteMatch`): their own match, or on
  // a round kept by one scorer per group, a match whose card this phone keeps.
  const may = await mayWriteMatch({ eventId: session.eventId, match, actorIds: [session.playerId], epoch: sentEpoch(opts) });
  if (!may.ok) return { ok: false, error: may.error, ...(may.keeperName !== undefined ? { keptBy: may.keeperName } : {}) };

  const resultStage = await prisma.stage.findUnique({
    where: { id: match.stageId },
    select: { type: true, lineupPublished: true },
  });
  if (resultStage && lineupHidden(resultStage)) return { ok: false, error: LINEUP_HIDDEN };

  if (winner !== "A" && winner !== "B" && winner !== "H") {
    return { ok: false, error: "Pick a winner, or halved." };
  }

  // A winner needs a margin, and one a match can finish on — the one rule every
  // door asks. "I won" with the box left empty was stored as a halved match.
  const total = matchHoleCount(match.holes);
  margin = String(margin ?? "");
  const refusal = marginRefusal(winner, margin, total);
  if (refusal) return { ok: false, error: refusal };

  // The card every margin reader reads, and the mark that it is a result and
  // not a card, with any nines given (QS2) — the one writer, `finalResultWrite`.
  const written = await finalResultWrite({ match, winner, margin, total, nines });
  if (!written.ok) return { ok: false, error: written.error };
  const holes = written.holes;
  // Over holes (or a result) this phone has not seen, the person is asked first (`resultOver`).
  const startedFrom: unknown = opts?.startedFrom !== undefined ? opts.startedFrom : opts?.readHoles === undefined ? undefined : [opts.readHoles];
  // A player's result takes no concession off, whatever his page drew (`concessionStands`): the answer tells him who won.
  const undone = await clearsConcession(matchId);
  const clears = undone.forfeitedBy !== undefined;
  const asks = { by: "player", drew: opts?.concession, cup: !clears } as const;
  const pressed = opts?.unpressed !== true;
  const page = pageOf({ from: opts?.from, writer: codeWriter(session) }, total, matchId);
  // Judged in its order, and judged again where the match has moved, as at the desk (`applyMatchResult`).
  let row = match;
  for (let judged = 1; ; judged += 1) {
    // Drawn again since it was asked: this press is not one of the new pair's, so it is not judged among theirs.
    if (!stillThisDraw(row, seen)) return (await drawnAgainAtTheCode(session, matchId, entered)) ?? { ok: false, error: MATCH_CHANGED_ELSEWHERE };
    const standing = concessionStands({ row, ...asks, beneath: await concessionBeneath(matchId, row) });
    const over = resultOver({ row, total, writing: written, startedFrom, undoesConcession: standing === "may-go", pressed });
    const inOrder = pressInOrder({ page, match: row, no: row.writeNo + 1, stored: storedHoles(row.holes, total), after: holes, cards: page ? await pressesOnTheCards({ id: matchId, eventId: session.eventId }, total) : [] });
    const { writeNo } = row;
    if (inOrder.is === "older") return { ok: true, writeNo, ...stoodInstead(row, total, inOrder.notIn, written), ...ninesOnIt(nines, row), ...namedNotIn(matchId, inOrder.notIn, await firstHoleOf(row.stageId)), ...(may.epoch !== null ? { epoch: may.epoch } : {}) };
    if (over === "already" && (inOrder.pressed === row.sends || (await keepThePress(row, seen, inOrder.pressed)))) {
      await enteredAgain(row);
      return { ok: true, writeNo, ...ninesOnIt(nines, written), ...(may.epoch !== null ? { epoch: may.epoch } : {}) };
    }
    if (over !== "already") {
      if (standing === "stands" || standing === "beneath" || standing === "gone") return { ...(await overConcession({ standing, row, writing: written, phoneOf: session.playerName })), writeNo };
      if (over !== "write") return { ...refusedOver(over), writeNo };
      if (inOrder.is === "since") return { ...changedSince(row, total), writeNo };
      const goesIn = asTheClubHadIt(row, written, pressed);
      /**
       * CONDITIONAL, AS `saveMatchHoles` IS (Security SHOULD 2 on #1659, 9 Dec 2026).
       * `mayWriteMatch` read the row as not signed off; a sign-off landing between
       * that read and this write would be overwritten and reset to pending. So the
       * write asks again, and loses to it: nothing is changed, and the player is
       * told in words beside the press that the result has been signed off and an
       * organizer has to reopen it.
       *
       * AND THE CONCESSION IT READ (24 Dec 2026), which leaves the holes as they were: one recorded in between stands, whatever
       * the page said it started from. Not in a cup, where a result takes none off.
       */
      const stood = await resultsUnderAwards(session.eventId, row.stageId);
      const savedResult = await prisma.match.updateMany({
        where: { id: matchId, eventId: session.eventId, stageId: session.stageId, ...asDrawn(seen, row), scoreStatus: { not: "confirmed" }, ...(clears ? { forfeitedBy: row.forfeitedBy, absentSide: row.absentSide } : {}), ...(startedFrom !== undefined ? { holes: row.holes } : {}), sends: row.sends },
        data: {
          ...STAMPED,
          sends: inOrder.written,
          holes: JSON.stringify(holes),
          resultOnly: goesIn.resultOnly,
          under: "",
          // No concession is left here to come off (asked above). Who was not there does, where the week still waits for its answer.
          ...undone,
          scoreStatus: "pending",
          scoredAt: new Date(),
          confirmedById: null,
          /**
           * WHO PHONED IT IN, and a clean slate of signatures (2026-11-04). The
           * hole-by-hole save beside this has set both since it was written; this
           * one set neither, so a phoned-in "3&2" had no author — its author could
           * confirm it — and a signature collected on the OLD scoreline survived
           * the new one. `attestation.audit.test.ts` holds both.
           */
          enteredBy: session.playerName,
          enteredById: session.playerId,
          attestedBy: "[]",
        },
      });
      if (savedResult.count > 0) {
        await markScoreDay(session.eventId, row.stageId);
        await takeBackAwardsIfChanged(session.eventId, row.stageId, stood, SCORE_CORRECTED, session.playerName);
        await logAudit(session.eventId, "score", `Result entered via round code: ${winner === "H" ? "halved" : margin || "1 UP"}`, { matchId, actor: session.playerName });
        await drawAgainIfClosed(session.eventId, row.stageId, "round code");
        boardChanged(session.eventId);
        revalidatePath("/", "layout");
        return { ok: true, writeNo: writeNo + 1, ...ninesOnIt(nines, goesIn), ...(may.epoch !== null ? { epoch: may.epoch } : {}) };
      }
    }
    const told = await drawnAgainAtTheCode(session, matchId, entered);
    if (told) return told;
    const now = await prisma.match.findFirst({ where: { id: matchId, eventId: session.eventId, stageId: session.stageId }, omit: { sends: false } });
    // Signed off meanwhile, or gone: said below. A save that says no order goes again only over a press, where nothing else moved.
    if (now && now.scoreStatus !== "confirmed" && (page || onlyAPressCame(row, now))) {
      if (judged >= JUDGED_AT_MOST) return { ok: false, error: MATCH_CHANGED_ELSEWHERE, writeNo: now.writeNo };
      row = now;
      continue;
    }
    return (await landedMeanwhile({ match: row, total, writing: written, startedFrom, pressed, ...asks, phoneOf: session.playerName })) ?? { ok: false, error: SIGNED_OFF_MATCH_REFUSAL };
  }
}

/**
 * A stroke card, entered with a Round Code.
 *
 * THE HALF THIS SURFACE DID NOT HAVE. Everything above scores a MATCH, so a
 * medal round with code access — which is exactly what the charity-day
 * template sets up, with `scoreEntryBy: "players"` and a Round Code so a
 * roster of names can get in without accounts — sent every player who
 * redeemed their code to "No match for you in Round 1. Check with your
 * organizer." Walked on 2026-09-10. There was nothing wrong with the draw;
 * there is simply no draw in a medal, and this was the only door.
 *
 * IT WRITES THROUGH `writeScorecard`, the same function the console's own
 * entry screen uses. Validation, the partial-card rule, the revision
 * conflict, whether a save retracts a certification and when a round's
 * handicaps freeze are all rules with real subtlety and a bug behind each —
 * a second copy of them here is how two writers of one card come to disagree.
 *
 * THE AUTHORIZATION IS THIS FILE'S OWN, and that is the half that must never
 * be shared. A round code identifies a player and never staff, so it asks the
 * same two questions `savePlayMatchHoles` asks — does the tournament let
 * players report at all, and is this round the one the code opened — and adds
 * nothing about roles, because there is no role here to add.
 */
export async function savePlayCard(strokes: (number | null)[], opts?: PlaySaveOptions): Promise<ClaimResult> {
  const session = await getPlaySession();
  if (!session) return { ok: false, error: await playEndedWords() };
  const anothers = drawnForAnother(opts?.drawnFor, { stageId: session.stageId, playerId: session.playerId });
  if (anothers) return { ok: false, error: anothers };
  // Paused in a lapsed club's read-only archive (2026-10-21), said beside the press.
  const archived = await archiveRefusalFor(session.eventId, "player");
  if (archived) return { ok: false, error: archived };

  const [event, stage] = await Promise.all([
    prisma.event.findUnique({ where: { id: session.eventId } }),
    prisma.stage.findUnique({ where: { id: session.stageId }, select: { id: true, eventId: true } }),
  ]);
  if (!event || !stage) return { ok: false, error: "Round not found." };

  // The round the code opened has to belong to the tournament the session
  // names. Both come off the signed cookie, so this cannot normally differ —
  // and "cannot normally" is not a reason to write a card without asking.
  if (stage.eventId !== session.eventId) return { ok: false, error: "That round isn't in your tournament." };

  const settings = settingsOf(event);
  /**
   * The same refusal the match path gives, for the same reason. A committee-
   * scored tournament must refuse a round code outright: without this, an
   * organizer who handed out codes purely so the field could sign in believed
   * only the committee could touch a result, while any code holder could
   * overwrite a card — and a score edit always resets approval, so one the
   * committee had already confirmed would go back to pending with nobody told.
   * And a round the organizer keeps from paper cards refuses it too.
   */
  const refused = await entryRefusal(session, settings);
  if (refused) return { ok: false, error: refused };
  await scoreReachedTheRound(session.eventId, new Date());

  // AND THE TOURNAMENT HAS TO HAVE STARTED. Launch is the transition from
  // setting up to playing and it gated nothing, so a tournament left in draft
  // played a whole round with only a banner to say so. See playRefusal: a
  // tournament already under way is deliberately NOT stopped halfway.
  const notStarted = await playRefusedBecause(session.eventId);
  if (notStarted) return { ok: false, error: notStarted };

  const asked = typeof opts?.playerId === "string" && opts.playerId ? opts.playerId : session.playerId;
  // Asked before whose card it is and before the group is claimed (`keeperGate`): the club takes the figures of a player this phone
  // once kept score for. A line that could not be written is thrown past this, and the phone tries again.
  if (asked !== session.playerId) {
    try {
      const notTheirs = await scoresNotTaken({
        eventId: session.eventId,
        stageId: session.stageId,
        playerId: asked,
        by: { door: "code", playerId: session.playerId },
        sent: { strokes, pickUps: opts?.pickUps, read: opts?.read, readPickUps: opts?.readPickUps, from: opts?.from },
      });
      if (notTheirs?.is === "there") return { ok: true, card: notTheirs.sent.strokes, pickUps: notTheirs.sent.marks };
      if (notTheirs) return { ok: false, error: notTheirs.words, ...(notTheirs.is === "told" ? { forGood: true } : { waits: true }) };
    } catch (e) {
      if (!(e instanceof ScoreRefused)) throw e;
      return notTaken(e, "Couldn't save that card.");
    }
  }

  // A closed round takes no more cards from a player — see `assertRoundOpen`.
  try {
    await assertRoundOpen(session.eventId, session.stageId);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "This round is closed." };
  }

  /**
   * The card is written for the player the SESSION names — or, on a round
   * kept by ONE SCORER PER GROUP, for a groupmate whose card this phone keeps
   * (2026-11-04). Never for anybody else: a round code is a shared secret
   * announced to a field, so anybody holding it could otherwise write
   * anybody's card. `keeperGate` decides the second case, and refuses a phone
   * that is not the group's scorer — its own card included.
   */
  const kept = await keeperGate({
    eventId: session.eventId,
    stageId: session.stageId,
    actorIds: [session.playerId],
    targetIds: [asked],
    epoch: sentEpoch(opts),
  });
  if (kept.applies && !kept.ok) return { ok: false, error: kept.error, ...(kept.keeperName !== undefined ? { keptBy: kept.keeperName } : {}) };
  if (asked !== session.playerId) {
    if (!kept.applies) return { ok: false, error: "You can only enter your own card." };
    const target = await prisma.player.findFirst({
      where: { id: asked, eventId: session.eventId, status: "confirmed" },
      select: { name: true },
    });
    if (!target) return { ok: false, error: "That player isn't in this round." };
    // A card its player has signed is the committee's to correct (Rule 3.3b) —
    // the scorer may not step it, as a marker may not on the console.
    const theirs = await prisma.scorecard.findFirst({
      where: { eventId: session.eventId, stageId: session.stageId, playerId: asked },
      select: { status: true },
    });
    if (theirs && isPartnerCardSigned(theirs.status)) return { ok: false, error: SIGNED_PARTNER_REFUSAL(target.name) };
  }
  // A round a cut has been made into belongs to the players who made it, at this door as at the console's (`assertMayKeepCard`).
  const cutField = await toldCutField(session.eventId, session.stageId);
  if (cutField && !cutField.has(asked)) return { ok: false, error: MISSED_THE_CUT_REFUSAL };
  const stood = await resultsUnderAwards(session.eventId, session.stageId);
  // Opened and not entered: the club's record has its own line for it (`card.open`). Their own card alone, as it is handed on below:
  // anybody else's is a score, and has its line.
  const opening = asked === session.playerId && certificateSays(opts?.certificate) === "open";
  let stored: (number | null)[] = [];
  let marks: (boolean | null)[] = [];
  let said: OrderAnswer = {};
  let status = "";
  try {
    const result = await writeScorecard({
      eventId: session.eventId,
      stageId: session.stageId,
      playerId: asked,
      strokes,
      settings,
      role: "player",
      by: session.playerName,
      expectedRevision: undefined,
      ...(opts?.read !== undefined ? { readCard: opts.read as (number | null)[] } : {}),
      pickUps: opts?.pickUps,
      readPickUps: opts?.readPickUps,
      order: { from: opts?.from, writer: codeWriter(session) },
      // Their own card: a scorer never opens a groupmate's.
      certificate: asked === session.playerId ? opts?.certificate : undefined,
    });
    if (!result.ok && result.certified) {
      if (asked === session.playerId) {
        return { ok: false, error: result.refused, ...ordered(result), certified: result.certified, status: result.status, certifiedCard: { strokes: result.conflict.strokes, pickUps: result.conflict.pickUps } };
      }
      // Certified between the question above and the write: a scorer is told what they are told there.
      const target = await prisma.player.findFirst({ where: { id: asked, eventId: session.eventId }, select: { name: true } });
      return { ok: false, error: SIGNED_PARTNER_REFUSAL(target?.name ?? "That player") };
    }
    // Nothing to choose between: the words alone, and the card stays on the phone.
    if (!result.ok && result.refused) return { ok: false, error: result.refused };
    if (!result.ok) {
      // Said with the holes in dispute and the newer card, so the phone can show
      // what is there now; nothing was written.
      return { ok: false, error: result.conflict.words ?? "Somebody else has changed this card. Reload and try again.", ...ordered(result), card: result.conflict.strokes, pickUps: result.conflict.pickUps };
    }
    stored = result.stored;
    marks = result.storedPickUps;
    status = result.status;
    said = ordered(result);
  } catch (e) {
    // `writeScorecard` throws on an invalid payload, a partial card that is
    // not allowed and a locked card, exactly as it did inside the console
    // action. This surface reports rather than crashes: the message is written
    // for a player standing on the 18th green, not for a stack trace.
    return notTaken(e, "Couldn't save that card.");
  }
  await takeBackAwardsIfChanged(session.eventId, session.stageId, stood, SCORE_CORRECTED, session.playerName);

  if (!opening) {
    await logAudit(
      session.eventId,
      "score",
      asked === session.playerId ? "Card entered via round code" : `${asked}'s card entered via round code by the group's scorer`,
      { actor: session.playerName },
    );
  }
  await drawAgainIfClosed(session.eventId, session.stageId, "round code");
  boardChanged(session.eventId);
  revalidatePath("/", "layout");
  // The card as the row holds it, so the phone's "Sent" is the record's word.
  return { ok: true, card: stored, pickUps: marks, status, ...said, ...(kept.applies && kept.ok ? { epoch: kept.epoch } : {}) };
}

/**
 * Signing that card — Rule 3.3b, from the surface the field actually uses.
 *
 * THE HALF #259 LEFT OUT, and the committee saw all of it. A charity day's
 * field submits with a Round Code, and the code surface had no way to
 * certify — so every card arrived at Score entry reading "Not certified yet"
 * and landed in "needs attention", where the only control is "Approve
 * anyway". Measured on 2026-09-10: the same screen cites Rule 3.3b in the
 * sentence above the button that overrides it.
 *
 * Signs through `certifyCard`, the same function the console's own card
 * screen uses, so what a signature MEANS is one rule rather than two.
 *
 * The signer is the player the SESSION names — no id from the caller, for the
 * reason `savePlayCard` gives at length — and is recorded by name, because a
 * code holder has no account and the record's job is to say who claimed the
 * scores were right.
 *
 * `shown`: the card on that screen, by its revision. Another card at the club is not signed (`certifyCard`).
 */
export async function certifyPlayCard(drawnFor?: DrawnFor, shown?: string): Promise<ClaimResult> {
  const session = await getPlaySession();
  if (!session) return { ok: false, error: await playEndedWords() };
  const anothers = drawnForAnother(drawnFor, { stageId: session.stageId, playerId: session.playerId });
  if (anothers) return { ok: false, error: anothers };
  // A signed card is an accepted one: a completed event takes no new signature until it is reopened.
  const resultsClosed = await refuseScoreWriteIfCompleted(session.eventId, "certify a card");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  // Paused in a lapsed club's read-only archive (2026-10-21), said beside the press.
  const archived = await archiveRefusalFor(session.eventId, "player");
  if (archived) return { ok: false, error: archived };

  const [event, stage] = await Promise.all([
    prisma.event.findUnique({ where: { id: session.eventId } }),
    prisma.stage.findUnique({ where: { id: session.stageId }, select: { id: true, eventId: true } }),
  ]);
  if (!event || !stage) return { ok: false, error: "Round not found." };
  if (stage.eventId !== session.eventId) return { ok: false, error: "That round isn't in your tournament." };

  const settings = settingsOf(event);
  // The same question the write asks, and for the same reason: a tournament
  // the committee scores must not have its cards signed by a code holder.
  const refused = await entryRefusal(session, settings);
  if (refused) return { ok: false, error: refused };

  // AND THE TOURNAMENT HAS TO HAVE STARTED. Launch is the transition from
  // setting up to playing and it gated nothing, so a tournament left in draft
  // played a whole round with only a banner to say so. See playRefusal: a
  // tournament already under way is deliberately NOT stopped halfway.
  const notStarted = await playRefusedBecause(session.eventId);
  if (notStarted) return { ok: false, error: notStarted };

  let signed: { writeNo: number; opens: CardOpens };
  try {
    signed = await certifyCard({
      eventId: session.eventId,
      stageId: session.stageId,
      playerId: session.playerId,
      by: session.playerName,
      byRoundCode: true,
      // The session's own player: this door takes nobody else's card.
      own: true,
      staffApproves: !allowsAutoConfirm(settings),
      shown,
    });
  } catch (e) {
    // Refused rather than crashed — no card yet, or one the committee has
    // already accepted. Both are sentences a player should read.
    return { ok: false, error: e instanceof Error ? e.message : "Couldn't certify that card.", ...(e instanceof CardChangedBeforeSigning ? { cardChanged: true as const, now: e.now } : {}) };
  }

  boardChanged(session.eventId);
  revalidatePath("/", "layout");
  return { ok: true, writeNo: signed.writeNo, opens: signed.opens };
}

/**
 * A MATCH KEPT ON STROKE CARDS, FROM A ROUND CODE (2026-10-19).
 *
 * Where the organizer has chosen stroke cards for a round (`matchKeptBy`),
 * each player enters their own strokes and the app works out who won each
 * hole, shots included. The match is stored through the SAME functions the
 * console's Score entry uses (`services/match-from-cards.ts`), so a card typed
 * on the course and a card typed at the desk are one result by construction.
 *
 * The card is the holder's own ball: the slot they play in a singles match,
 * their own card in a four-ball, or their side's one card where the side plays
 * one ball (`oneCardPerSide`). Never a ball the caller names — a round code is
 * a shared secret announced to a field, so anybody holding it could otherwise
 * write anybody's card. The same gates as the tap card, plus the round's own:
 * open, and kept on cards.
 */
export async function savePlayMatchCard(matchId: string, strokes: CardCell[], opts?: PlaySaveOptions): Promise<ClaimResult> {
  // One match, by its id.
  matchId = String(matchId ?? "");
  const session = await getPlaySession();
  if (!session) return { ok: false, ...(await playEnded()) };
  // Paused in a lapsed club's read-only archive (2026-10-21), said beside the press.
  const archived = await archiveRefusalFor(session.eventId, "player");
  if (archived) return { ok: false, error: archived };

  const [event, match] = await Promise.all([
    prisma.event.findUnique({ where: { id: session.eventId } }),
    // A match of this tournament and of the round this code opened, and no other.
    prisma.match.findFirst({ where: { id: matchId, eventId: session.eventId, stageId: session.stageId } }),
  ]);
  if (!event) return { ok: false, error: "That match isn't in your round." };
  if (!match) return notInThisRound(session, opts);
  const settings = settingsOf(event);
  const refused = await entryRefusal(session, settings);
  if (refused) return { ok: false, error: refused };
  await scoreReachedTheRound(session.eventId, new Date());
  const notStarted = await playRefusedBecause(session.eventId);
  if (notStarted) return { ok: false, error: notStarted, wait: "later" };
  const scoresClosed = await refuseScoreWriteIfCompleted(session.eventId);
  if (scoresClosed) return { ok: false, error: scoresClosed };
  const noCourse = await courseNotChosenRefusal(match.stageId, matchId, "player", "strokes");
  if (noCourse) return { ok: false, error: noCourse, wait: "later" };
  // A closed round is refused at the sink, `mayWriteMatch`, below (B128).
  const keptByHoles = await keptByRefusal(match.stageId, "cards");
  if (keptByHoles) return { ok: false, error: keptByHoles };
  // As savePlayMatchHoles. A card says whose ball it is as well: in a match of two players, one of the two it was drawn for.
  const seen = cleanSeen(opts?.seen);
  const ball = typeof opts?.playerId === "string" && opts.playerId ? opts.playerId : null;
  const ofSides = match.teamAId !== "" || match.teamBId !== "";
  if (seen === "bad" || (seen && ball && !ofSides && !seen.includes(ball))) return outOfDate();
  const entered: { opts: PlaySaveOptions | undefined; seen: Sides | null; sent: HeldPress } = {
    opts,
    seen,
    sent: { kind: "strokes", sent: strokes, read: opts?.read, ball: ball ? { playerId: ball } : null },
  };
  const drawnAgain = await drawnAgainAtTheCode(session, match, entered);
  if (drawnAgain) return drawnAgain;

  const stage = await prisma.stage.findUnique({
    where: { id: match.stageId },
    select: { holes: true, nine: true, type: true, lineupPublished: true, format: true, scoreInput: true, scoringBasis: true },
  });
  if (!stage) return { ok: false, error: "Round not found." };
  if (lineupHidden(stage)) return { ok: false, error: LINEUP_HIDDEN, wait: "later" };

  // May this phone write this match at all: its own, or on a round kept by one
  // scorer per group, one in the group whose card it keeps (`mayWriteMatch`).
  const may = await mayWriteMatch({ eventId: session.eventId, match, actorIds: [session.playerId], epoch: sentEpoch(opts) });
  if (!may.ok) return { ok: false, error: may.error, ...(may.keeperName !== undefined ? { keptBy: may.keeperName } : {}) };
  // Whose ball this card is: the session's — or, for the group's scorer, the
  // player they name in the match. Never anybody outside it.
  const asked = ball ?? session.playerId;
  if (asked !== session.playerId && may.epoch === null) return { ok: false, error: "You can only enter your own card." };
  if (!(await playersInMatch(match)).includes(asked)) return { ok: false, error: "You can only enter scores for your own match." };
  const ballOf = asked;
  const sideMatch = match.teamAId !== "" && match.teamBId !== "" && match.playerAId === "" && match.playerBId === "";
  let slot: "A" | "B" | null = null;
  let teamId = "";
  if (!sideMatch) {
    slot = match.playerAId === ballOf ? "A" : match.playerBId === ballOf ? "B" : null;
  } else {
    const mine = await prisma.teamMember.findFirst({
      where: { playerId: ballOf, teamId: { in: [match.teamAId, match.teamBId] } },
      select: { teamId: true },
    });
    teamId = mine?.teamId ?? "";
  }
  if (!slot && !teamId) return { ok: false, error: "You can only enter scores for your own match." };

  const holeCount = holesPlayed(stage.holes);
  // A partner who picked up says so on his side's card ("P"); a singles card holding one is no scorecard, and is refused.
  const sent: ReturnType<typeof sentCells> = teamId ? sentCells(strokes) : { strokes };
  const clean = cleanStrokes(sent.strokes, holeCount);
  if (!clean) return { ok: false, error: strokeFault(sent.strokes, holeCount) };
  if (!canPlayerSavePartial(settings)) {
    // A hole picked up is a hole finished, not one still to enter (C3, 12 Dec 2026).
    const filled = clean.filter((s, h) => sent.pickedUp?.[h] || (typeof s === "number" && s > 0)).length;
    if (filled < clean.length) return { ok: false, error: "Enter the full round, then submit it." };
  }

  // The card as its row holds it after the write, read back for the phone's "Sent".
  const stood = await resultsUnderAwards(session.eventId, match.stageId);
  let stored: (number | null)[] = [];
  let cells: CardCell[] | undefined;
  let said: OrderAnswer = {};
  const order = { from: opts?.from, writer: codeWriter(session) };
  const kept = { ...(may.epoch !== null ? { epoch: may.epoch } : {}) };
  // This phone cannot say which result it had seen, so strokes never go over one somebody entered: an organizer clears it first.
  const over: OverAMatch = { match, startedFrom: undefined, by: session.playerName };
  try {
    if (slot) {
      const wrote = await writeMatchSideCard({
        eventId: session.eventId,
        stageId: match.stageId,
        matchId: match.id,
        slot,
        seen,
        teams: match,
        strokes: clean,
        readCard: opts?.read,
        holes: holeCount,
        firstHole: firstHoleForRound(stage),
        over,
        order,
      });
      // Nothing was written: the card as it stands comes back where that is why, with the match as the club holds it.
      if (!wrote.ok) {
        if (wrote.redrawn) return (await drawnAgainAtTheCode(session, matchId, entered)) ?? { ok: false, error: wrote.words };
        return { ok: false, error: wrote.words, ...ordered(wrote), ...(wrote.theirs ? { card: wrote.theirs, theirs: wrote.theirs } : {}), ...(wrote.wait ? { wait: wrote.wait } : {}), match: await heldMatch(match.id) };
      }
      stored = wrote.stored;
      said = ordered(wrote);
      // An entry the save left, or put back, is not worked over.
      const worked = wrote.then !== "work" || (await deriveMatchFromItsCards(session.eventId, match, { name: session.playerName, playerId: session.playerId, by: "player", drew: "" }, { over: wrote.over }));
      if (!worked) return { ok: false, error: RESULT_STANDS_MEANWHILE, ...said, mayHold: true, match: await heldMatch(match.id) };
    } else {
      // A side playing one ball keeps one card between them; otherwise each
      // partner keeps their own — the committee's shape for this round.
      const playerId = oneCardPerSide(stage.format, stage.scoreInput, stage.scoringBasis) ? "" : ballOf;
      const picksSent = sent.pickedUp ? { pickedUp: sent.pickedUp } : {};
      const wrote = await writeTeamCard({
        eventId: session.eventId,
        round: { id: match.stageId, format: stage.format },
        matchId: match.id,
        teamId,
        playerId,
        strokes: clean,
        ...picksSent,
        readCard: opts?.read,
        holes: holeCount,
        firstHole: firstHoleForRound(stage),
        over,
        byPlayer: true,
        order,
      });
      // Nothing was written: the newer card comes back with the holes in words, and where a ball was picked up.
      if (!wrote.ok) return { ok: false, error: wrote.words, ...ordered(wrote), ...(wrote.theirs ? { card: strokesOfCells(wrote.theirs), theirs: wrote.theirs } : {}), ...(wrote.wait ? { wait: wrote.wait } : {}), match: await heldMatch(match.id) };
      cells = wrote.stored;
      said = ordered(wrote);
      stored = strokesOfCells(cells);
      const worked = wrote.then !== "work" || (await recomputeTeamMatch(session.eventId, match, stage.format, holeCount, { name: session.playerName, playerId: session.playerId, by: "player", drew: "" }, { over: wrote.over }));
      if (!worked) return { ok: false, error: RESULT_STANDS_MEANWHILE, ...said, mayHold: true, match: await heldMatch(match.id) };
    }
  } catch (e) {
    // The club could not be told, so the phone is not answered: it keeps its card and sends it again.
    if (e instanceof ClubNotTold) throw e;
    // It waited too long behind another press, or the database ended one of the two: never the database's own text. The card
    // may be in and only what follows it ended (the round's handicaps are kept after it), so the club may hold it: no card goes
    // back with this, the phone asks and sends its copy again, and a hole put back is still sent.
    if (redrawBusy(e)) {
      reportBusy(e);
      return { ...notTaken(e, EVENT_BUSY_REFUSAL), error: EVENT_BUSY_REFUSAL, mayHold: true };
    }
    // A net round with no course card, said by the deriver in words. The card itself is in by then, and the answer says so.
    return notTaken(e, "Couldn't save that card.");
  }

  await takeBackAwardsIfChanged(session.eventId, match.stageId, stood, SCORE_CORRECTED, session.playerName);
  await logAudit(session.eventId, "score", "Card entered via round code", { matchId: match.id, actor: session.playerName });
  await drawAgainIfClosed(session.eventId, match.stageId, "round code");
  boardChanged(session.eventId);
  revalidatePath("/", "layout");
  return { ok: true, card: stored, ...(cells ? { cells } : {}), ...said, ...kept, match: await heldMatch(match.id) };
}

/* ── Who keeps the card, and who checks it (2026-11-04, sprint 2 part B) ── */

export interface KeepGroupResult {
  ok: boolean;
  error?: string;
  /** The epoch this phone now holds as its group's scorer — send it with every save. */
  epoch?: number;
  /** Who keeps the card now (this phone's player when ok). */
  keeperId?: string;
  /** When refused because somebody else keeps it: their name, for "Take over from …?". */
  keeperName?: string;
  /** Everyone in the group, as player ids. */
  members?: string[];
}

/**
 * "I'LL KEEP SCORE" — this phone keeps its group's card on a round kept by ONE
 * SCORER PER GROUP (`Stage.scoreKeeping: "group"`).
 *
 * Without `takeOver`, it claims a group nobody keeps, or confirms the phone
 * already keeps it; a group somebody else keeps is refused with their name, so
 * the screen can ask "Take over from Ann?". With `takeOver`, the card moves to
 * this phone: the epoch moves on, so the phone that had it is refused from its
 * next save, and the take-over is logged by both names. A claim is an upsert,
 * never a read-then-write (`services/group-keeping.ts`).
 *
 * The group is the session's — the player the round code named — never one
 * the caller sends.
 */
export async function keepGroup(input?: { takeOver?: boolean }): Promise<KeepGroupResult> {
  const session = await getPlaySession();
  if (!session) return { ok: false, error: await playEndedWords() };
  const archived = await archiveRefusalFor(session.eventId, "player");
  if (archived) return { ok: false, error: archived };
  const event = await prisma.event.findUnique({ where: { id: session.eventId } });
  if (!event) return { ok: false, error: "Round not found." };
  const refused = await entryRefusal(session, settingsOf(event));
  if (refused) return { ok: false, error: refused };
  const notStarted = await playRefusedBecause(session.eventId);
  if (notStarted) return { ok: false, error: notStarted };
  const res = await claimGroup({
    eventId: session.eventId,
    stageId: session.stageId,
    actorId: session.playerId,
    actorName: session.playerName,
    takeOver: input?.takeOver === true,
  });
  if (!res.ok) return { ok: false, error: res.error, keeperId: res.keeperId, keeperName: res.keeperName };
  revalidatePath("/play");
  return { ok: true, epoch: res.epoch, keeperId: res.keeperId, members: res.members };
}

/**
 * The scorer hands the group's card to somebody else in the group. Only the
 * phone that keeps it may, and only to a player in the group; the epoch moves
 * on, so this phone is refused from its next save. Logged.
 */
export async function handOverGroup(toPlayerId: string): Promise<KeepGroupResult> {
  const session = await getPlaySession();
  if (!session) return { ok: false, error: await playEndedWords() };
  const archived = await archiveRefusalFor(session.eventId, "player");
  if (archived) return { ok: false, error: archived };
  const res = await handOverKeeping({
    eventId: session.eventId,
    stageId: session.stageId,
    fromId: session.playerId,
    fromName: session.playerName,
    toId: String(toPlayerId ?? "").slice(0, 64),
  });
  if (!res.ok) return { ok: false, error: res.error };
  revalidatePath("/play");
  return { ok: true, epoch: res.epoch, keeperId: res.keeperId, members: res.members };
}

export type PlayCheckResult =
  | { ok: true; status: "confirmed" | "pending" | "disputed"; outstanding: number; agreed: boolean }
  | { ok: false; error: string };

/** The round the session's code opened, with its end-of-round check — or the refusal. */
async function endCheckRound(session: { eventId: string; stageId: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  const stage = await prisma.stage.findFirst({
    where: { id: session.stageId, eventId: session.eventId },
    select: { scoreKeeping: true, endCheck: true },
  });
  if (!stage) return { ok: false, error: "Round not found." };
  if (roundScoring(stage).endCheck !== "on") {
    return { ok: false, error: "This round has no end-of-round check. The organizer approves the results." };
  }
  return { ok: true };
}

/**
 * THE OTHER SIDE CONFIRMS — the end-of-round check for a match, from a round
 * code (sprint 2 part B). A play-session twin of `confirmMatch`: a code holder
 * has no account and no email, so the player is the one the SESSION names.
 *
 * The rule is `attestMatch`'s (services/attestation.ts): the author of the
 * result never confirms it, and a scorer outside the match leaves its sides
 * to confirm. "The other side" is the check's promise, so a club's looser
 * "one playing partner" is read as the other side here; "everyone in the
 * match" stays everyone.
 *
 * WHERE THE COMMITTEE APPROVES (`scoreApproval: "staff"`) the agreement is
 * RECORDED and the result stays pending: the committee's queue then says both
 * sides agree. A player's signature never approves a result the committee was
 * given to approve.
 *
 * `seen` is the result the phone showed: what is confirmed is that one, or nothing (`match-started-from.ts`).
 */
export async function confirmPlayMatch(matchId: string, seen: SeenResult): Promise<PlayCheckResult> {
  const session = await getPlaySession();
  if (!session) return { ok: false, error: await playEndedWords() };
  const archived = await archiveRefusalFor(session.eventId, "player");
  if (archived) return { ok: false, error: archived };
  const resultsClosed = await refuseScoreWriteIfCompleted(session.eventId, "confirm a result");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  const [event, match] = await Promise.all([
    prisma.event.findUnique({ where: { id: session.eventId } }),
    prisma.match.findFirst({ where: { id: String(matchId ?? ""), eventId: session.eventId } }),
  ]);
  if (!event || !match || match.stageId !== session.stageId) return { ok: false, error: "That match isn't in your round." };
  // The same gate as every save: a confirmation is a statement about a result.
  const refused = await entryRefusal(session, settingsOf(event));
  if (refused) return { ok: false, error: refused };
  const round = await endCheckRound(session);
  if (!round.ok) return round;
  if (!(await isInMatch(match, [session.playerId]))) return { ok: false, error: "You can only confirm a match you played in." };
  let holes: unknown = [];
  try {
    holes = JSON.parse(match.holes || "[]");
  } catch {
    holes = [];
  }
  const { startHole } = (await matchStartsFor(session.eventId))(match);
  if (!matchIsOver(Array.isArray(holes) ? holes : [], startHole)) return { ok: false, error: "This match isn't finished yet, so there's no result to confirm." };
  const unseen = await whyNotJudged(match, seen, "confirmed");
  if (unseen) return { ok: false, error: unseen };

  const settings = settingsOf(event);
  const status = effectiveScoreStatus(match, allowsAutoConfirm(settings));
  if (status === "disputed") return { ok: false, error: "This result is disputed. The organizer will settle it." };
  if (status === "confirmed" || status === "auto-confirmed") return { ok: true, status: "confirmed", outstanding: 0, agreed: true };

  const mode = settings.scoreApproval === "staff" ? "record" : "confirm";
  const outcome = attestMatch(await matchSidesOf(match), match, session.playerId, endCheckRule(settings.attestBy), mode);
  if (!outcome.ok) return { ok: false, error: outcome.error };

  // The row as it was read above, which is the one this player was shown (`whyNotJudged`), and the signatures beside it. One
  // that changed in between is not their word.
  const signed = await prisma.match.updateMany({
    where: { id: match.id, eventId: session.eventId, ...asRead(match), attestedBy: match.attestedBy },
    data: {
      scoreStatus: outcome.status,
      attestedBy: JSON.stringify(outcome.attestedBy),
      // Signed, it is this result and no other: what was kept under its scores ends (`domain/entry-under.ts`). A concession beneath
      // ends when the result is approved, so not with a signature the committee or another player has still to follow.
      under: outcome.status === "confirmed" ? "" : await concessionThroughAPress(match.id, match),
      ...(outcome.status === "confirmed" ? { confirmedById: null, confirmedBy: session.playerName } : {}),
    },
  });
  if (signed.count === 0) {
    if (!(await judgedMeanwhile(match, "confirmed"))) return { ok: false, error: MATCH_CHANGED_ELSEWHERE };
    return { ok: true, status: "confirmed", outstanding: 0, agreed: true };
  }
  await logAudit(
    session.eventId,
    "confirm",
    outcome.status === "confirmed"
      ? `Confirmed by ${session.playerName} via round code`
      : outcome.agreed
        ? `Agreed by ${session.playerName} via round code; waiting for the committee`
        : `Signed by ${session.playerName} via round code; ${outcome.outstanding.length} still to sign`,
    { matchId: match.id, actor: session.playerName },
  );
  boardChanged(session.eventId);
  revalidatePath("/", "layout");
  return { ok: true, status: outcome.status, outstanding: outcome.outstanding.length, agreed: outcome.agreed };
}

/**
 * "THAT'S NOT RIGHT" — a player in the match disputes its result, from a round
 * code. The result is then held off every board (`heldFromBoard`) until the
 * committee settles it (Rule 20.1b: a result is the two sides' business, then
 * the committee's). A confirmed result is not disputed from a phone: the
 * player asks the committee to reopen it, as `disputeMatch` says. `seen` as in
 * `confirmPlayMatch`: the result called wrong is the one the phone showed.
 */
export async function disputePlayMatch(matchId: string, seen: SeenResult): Promise<PlayCheckResult> {
  const session = await getPlaySession();
  if (!session) return { ok: false, error: await playEndedWords() };
  const archived = await archiveRefusalFor(session.eventId, "player");
  if (archived) return { ok: false, error: archived };
  const resultsClosed = await refuseScoreWriteIfCompleted(session.eventId, "dispute a result");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  const [event, match] = await Promise.all([
    prisma.event.findUnique({ where: { id: session.eventId } }),
    prisma.match.findFirst({ where: { id: String(matchId ?? ""), eventId: session.eventId } }),
  ]);
  if (!event || !match || match.stageId !== session.stageId) return { ok: false, error: "That match isn't in your round." };
  const refused = await entryRefusal(session, settingsOf(event));
  if (refused) return { ok: false, error: refused };
  const round = await endCheckRound(session);
  if (!round.ok) return round;
  if (!(await isInMatch(match, [session.playerId]))) {
    return { ok: false, error: "Only the players in a match, or the committee, can dispute its result." };
  }
  if (match.enteredById !== "" && match.enteredById === session.playerId) {
    return { ok: false, error: "You entered this result, so correct it rather than dispute it." };
  }
  const status = effectiveScoreStatus(match, allowsAutoConfirm(settingsOf(event)));
  if (status === "confirmed" || status === "auto-confirmed") {
    return { ok: false, error: "That result has been confirmed. Ask the organizer to reopen it." };
  }
  const { startHole } = (await matchStartsFor(session.eventId))(match);
  if (!storedMatchIsOver(match, startHole)) return { ok: false, error: NOT_FINISHED_TO_DISPUTE };
  const unseen = await whyNotJudged(match, seen, "disputed");
  if (unseen) return { ok: false, error: unseen };
  if (status === "disputed") return { ok: true, status: "disputed", outstanding: 0, agreed: false };
  const moved = await prisma.match.updateMany({ where: { id: match.id, eventId: session.eventId, ...asRead(match) }, data: { scoreStatus: "disputed", under: await concessionThroughAPress(match.id, match) } });
  if (moved.count === 0) {
    if (!(await judgedMeanwhile(match, "disputed"))) return { ok: false, error: MATCH_CHANGED_ELSEWHERE };
    return { ok: true, status: "disputed", outstanding: 0, agreed: false };
  }
  await logAudit(session.eventId, "dispute", `Result disputed by ${session.playerName} via round code`, { matchId: match.id, actor: session.playerName });
  boardChanged(session.eventId);
  revalidatePath("/", "layout");
  return { ok: true, status: "disputed", outstanding: 0, agreed: false };
}

/**
 * "MY CARD IS WRONG" — on a stroke round with the end-of-round check, each
 * player confirms their OWN card (`certifyPlayCard`, Rule 3.3b) or disputes
 * it. Their own only: the player the session names, never one the caller
 * sends. A disputed card is held off every board (`heldFromBoard`) until the
 * committee settles it.
 */
export async function disputePlayCard(): Promise<ClaimResult> {
  const session = await getPlaySession();
  if (!session) return { ok: false, error: await playEndedWords() };
  const archived = await archiveRefusalFor(session.eventId, "player");
  if (archived) return { ok: false, error: archived };
  const resultsClosed = await refuseScoreWriteIfCompleted(session.eventId, "dispute a card");
  if (resultsClosed) return { ok: false, error: resultsClosed };
  const event = await prisma.event.findUnique({ where: { id: session.eventId } });
  if (!event) return { ok: false, error: "Round not found." };
  const refused = await entryRefusal(session, settingsOf(event));
  if (refused) return { ok: false, error: refused };
  const round = await endCheckRound(session);
  if (!round.ok) return { ok: false, error: round.error };
  try {
    // Nobody accepts a casual card, so nobody can be asked not to.
    await assertSignsCards(session.eventId);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "This round's cards aren't signed." };
  }
  let flagged: boolean;
  try {
    flagged = await flagCard({ eventId: session.eventId, stageId: session.stageId, playerId: session.playerId, by: session.playerName, byRoundCode: true });
  } catch (e) {
    return notTaken(e, "Couldn't flag that card.");
  }
  if (flagged) {
    boardChanged(session.eventId);
    revalidatePath("/", "layout");
  }
  return { ok: true };
}
