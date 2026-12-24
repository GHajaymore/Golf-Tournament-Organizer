/**
 * A card that has not reached the server yet.
 *
 * The scoring screen writes the whole card on a 600ms debounce and, until now,
 * kept it nowhere else. A failed write set a flag and left the strokes in React
 * state — so a scorer behind the 12th with no signal, who then locked their
 * phone or let the tab be evicted, lost the holes they had entered. Not
 * delayed: LOST, with a card that still looked filled in until it reloaded.
 *
 * That is the most damaging failure this app can have. A wrong number can be
 * corrected by anybody who was there; a hole nobody recorded is gone, and the
 * player finds out at the scorer's table.
 *
 * So the rule is: **the local copy is written before the network is tried, and
 * cleared only when the server has confirmed.** Everything here decides what to
 * do with that copy and what to tell the person holding the phone.
 *
 * WHAT THIS IS NOT. It is not a sync engine and does not merge anything. The
 * card is written whole, so a queued card replaces what the server holds — see
 * `staleAgainst` below, which is about noticing that rather than resolving it.
 * Merging needs the server to say what it had, and that is a later change.
 */

import { takeInStored, type AnyHole, type KeptOnThePhone } from "@/lib/domain/card-write";
import type { AsideHole } from "@/lib/domain/club-card";
import { cleanMadeIn, cleanSeen, madeHere, type Sides } from "@/lib/domain/drawn-as-seen";
import { holeNumber } from "@/lib/domain/hole-number";
import { saidOnTheCopy, type QueuedMatchCard, type RefusalMarks } from "@/lib/domain/match-card-base";
import { holeWords, sameAnswer, type KeptHole } from "@/lib/domain/phone-card";
import { ROUND_DELETED_HEADING, ROUND_DELETED_LINE } from "@/lib/domain/round-gone";
import { orderOnACopy, type SaveFrom } from "@/lib/domain/save-order";

/**
 * The score pad's words for a round the sweep deleted before this phone's score arrived (`round-gone.ts`): the card
 * queue's own, so the line the queue says and the pad's heading cannot drift apart.
 */
export { ROUND_DELETED_HEADING, ROUND_DELETED_LINE };

/** How long a queued card may sit before the wording stops being reassuring. */
export const NAG_AFTER_MS = 120_000;

/** Between retries. Long enough not to burn battery hunting for a signal. */
export const RETRY_EVERY_MS = 15_000;

/**
 * How long one send may be out before another may be started beside it.
 *
 * One card goes at a time (`usePendingCard`), because a second sent beside the
 * first carries a revision the first is about to make stale. But a request can
 * hang — a phone that walked out of coverage mid-send hears nothing for as long
 * as the network stack cares to wait — and "one at a time" must not become
 * "none, until that one gives up". Past this, the one that is out is treated
 * as lost and the newest card may go. Far longer than any save that is merely
 * slow, so two are never out together on a connection that is working.
 */
export const SEND_PATIENCE_MS = 20_000;

/** Whether a send may start now, given whether one is out and for how long. */
export function mayStartSend(input: { out: boolean; outForMs: number }): boolean {
  return !input.out || input.outForMs >= SEND_PATIENCE_MS;
}

/**
 * What one attempt to send actually did.
 *
 * There are THREE outcomes, and the type exists because the code was written as
 * if there were two. A send could resolve (taken) or throw (retry) — so a
 * conflict, where the server answers and deliberately does not take the card,
 * had nowhere to go. It resolved, which the caller read as success: the device
 * copy was deleted and the queue cleared while the chooser was still on screen,
 * leaving the scorer's holes in React state and nowhere else.
 *
 * `held` is that third outcome. The server was reached and said no for a reason
 * a person has to settle, so the copy stays on the phone and retrying is
 * pointless until somebody decides.
 *
 * `gone on` (19 Dec 2026): it said no, and nobody has to be asked. The caller has already put the card to go on with in the
 * queue, so that one is sent and retried like any other. Answered "held" it was not: with no signal it sat until the next tap,
 * under a line telling the person to choose between two cards that were not on the screen.
 */
export type SendOutcome<T = unknown> =
  | "sent"
  | "held"
  | "gone on"
  | {
      serverHolds: T;
      /**
       * The server's card replaces the phone's and the queue is done — a
       * partner's own entry winning over their marker's (`GroupScoring`). The
       * caller has put that card on screen; without this, a read-back that
       * differs from what was sent is a send that did not land.
       */
      theirsWins?: boolean;
    };

/**
 * WHAT A REFUSAL MEANS FOR THE PHONE'S COPY (n13, 23 Dec 2026). THE ONE READER of the marks a door can put on its answer.
 *
 *   taken       the club has it
 *   again       refused only for now, or with no mark, or an answer nobody can read: it stays in the queue, and is tried again
 *   forgotten   refused, and every figure of it is on the club's record: the copy goes
 *   kept        refused, and the club holds nothing of it: the copy leaves the queue and stays on the phone (`keepNotTaken`)
 *
 * `plain` is what a refusal with NO mark is to whoever asks. A card on the screen can be put right by the person holding it, so
 * there it is tried again. A copy whose card is on no screen cannot, so there it is the last word (`StrandedCopy`), unless the
 * club may hold it after all (`mayHold`).
 */
export type SendFate = "taken" | "again" | "forgotten" | "kept";
export function sendFate(res: unknown, plain: "again" | "kept" = "again"): SendFate {
  if (!res || typeof res !== "object") return "again";
  const said = res as { ok?: unknown } & { [mark in keyof RefusalMarks]?: unknown };
  if (said.wait || said.waits) return "again";
  if (said.ok === true) return "taken";
  if (said.forGood === true) return "forgotten";
  if (said.stopped === "kept") return "kept";
  return said.mayHold === true ? "again" : plain;
}

/** A refusal no other try can change, on its way from a keeper's send to the queue: thrown, as every refusal there is. */
export class NeverTaken extends Error {
  constructor(
    message: string,
    readonly fate: "forgotten" | "kept",
    /** The club's instant, where it said one. */
    readonly at: string,
  ) {
    super(message);
    this.name = "NeverTaken";
  }
}

/**
 * A refusal the club RETURNED that is no last word by any mark on it: on its way to the queue like the one above, with what it
 * said. A send that threw is never one of these. It is no answer at all, and nothing may be read out of it.
 */
export class ReturnedRefusal extends Error {
  constructor(
    message: string,
    readonly said: RefusalMarks,
  ) {
    super(message);
    this.name = "ReturnedRefusal";
  }
}

/** A refused save as the error its keeper throws: every keeper's `send` goes through here, so none can drop the mark. */
export function refusalThrown(res: { error: string } & RefusalMarks): Error {
  const fate = sendFate(res);
  return fate === "forgotten" || fate === "kept" ? new NeverTaken(res.error, fate, res.at ?? "") : new ReturnedRefusal(res.error, res);
}

/**
 * THE CARD THE SERVER SAYS IT HOLDS, READ BACK FROM THE ROW IT WROTE.
 *
 * A send that resolves is not, on its own, proof of anything about any hole.
 * The server may have fitted the card to the round, or a second writer may
 * have landed between the read and the write. So a send that can, answers
 * with what the database row holds after the write (`writeScorecard`'s
 * `stored`), and a hole is "Sent" only where THAT says what the phone says.
 * A plain "sent" is the older answer, from a save that cannot read back yet:
 * the server took the card as it was sent.
 */
export function serverHoldsAfter<T>(outcome: SendOutcome<T>, sent: T): T | null {
  if (outcome === "held" || outcome === "gone on") return null;
  if (outcome === "sent") return sent;
  return outcome.serverHolds;
}

/**
 * WHERE EACH HOLE'S SCORE IS — the honest card (2026-10-25).
 *
 *   none     nothing on this hole, here or there
 *   phone    "On your phone": kept on this device, the server does not have it yet
 *   sent     "Sent": the server said, after writing, that it holds exactly this
 *   refused  "Not sent": the server answered and would not take the card
 *   notSaved "Not saved": it would not, and no other try can change that, so none is made (`sendFate`)
 *
 * Worked out from the SENDER'S OWN STATE and nothing else: what the queue is
 * holding to send (the newest card pushed) against what the last answered send
 * read back. So the screen cannot say "Sent" for a hole the queue still holds —
 * the two are one comparison, not two opinions. A hole cleared on the phone and
 * not yet cleared on the server is "phone" too: the server still has the old
 * score, and that is the honest thing to say about it.
 */
export type HoleSync = "none" | "phone" | "sent" | "refused" | "notSaved" | "changed";

/** What a golfer reads beside a hole. A few words, no jargon. "Not sent" is tried again; "Not saved" never is. */
export const HOLE_SYNC_WORDS: Record<Exclude<HoleSync, "none">, string> = {
  phone: "On your phone",
  sent: "Sent",
  refused: "Not sent",
  notSaved: "Not saved",
  changed: "Changed",
};

export function holeSyncs(input: {
  /** The card the queue holds — what it will send next. */
  onPhone: readonly unknown[];
  /** What the last answered send read back, or what the page was drawn from. Null for no card. */
  onServer: readonly unknown[] | null;
  /** The last attempt was answered with a refusal. */
  refused: boolean;
  /** That refusal was the last word on this card: it is not being sent any more. */
  stopped: boolean;
  holes: number;
}): HoleSync[] {
  return Array.from({ length: input.holes }, (_, i) => {
    const here = input.onPhone[i] ?? null;
    const there = input.onServer?.[i] ?? null;
    if (here === there) return here === null ? "none" : "sent";
    return input.stopped ? "notSaved" : input.refused ? "refused" : "phone";
  });
}

/**
 * One hole for several cards — the group's hole on a phone keeping the
 * foursome. The worst of them, because "Sent" for the hole must be true of
 * every card on it: one that is not sent any more outranks a refusal, which
 * outranks a hole still on the phone, which outranks one changed at the club,
 * which outranks a hole that is sent.
 */
export function combineHoleSyncs(cards: ReadonlyArray<readonly HoleSync[]>, holes: number): HoleSync[] {
  const rank: Record<HoleSync, number> = { none: 0, sent: 1, changed: 2, phone: 3, refused: 4, notSaved: 5 };
  return Array.from({ length: holes }, (_, i) =>
    cards.reduce<HoleSync>((worst, c) => {
      const s = c[i] ?? "none";
      return rank[s] > rank[worst] ? s : worst;
    }, "none"),
  );
}

/**
 * "Changed" on a hole where the press here was an older one than what the club holds (`OrderAnswer`): the card is sent, and that
 * press is not on it. Only over "Sent" and a blank: a hole pressed again since says where that press is.
 */
export const withChanged = (holes: readonly HoleSync[], changed: readonly number[]): HoleSync[] =>
  holes.map((sync, i) => (changed.includes(i) && (sync === "sent" || sync === "none") ? "changed" : sync));

/** How many holes are on the phone and not on the server. */
export function unsentHoles(holes: readonly HoleSync[]): number {
  return holes.filter((h) => h === "phone" || h === "refused" || h === "notSaved").length;
}

/**
 * WHEN A CARD THAT CANNOT BE SENT SAYS SO — a few holes, not a few seconds.
 *
 * Measured with a golf professional's eye rather than a network engineer's.
 * A course has dead spots, and a hole or two in one is the ordinary day: the
 * scores go when the player walks back into coverage on the next tee, and a
 * warning there is a warning about nothing, which teaches people to ignore
 * the one that matters. Three holes unsent is a player who has walked a
 * stretch of the course with nothing reaching the clubhouse, and is when a
 * marker would want to know before they reach the 18th.
 *
 * But three holes typed in one breath — a player catching up on the next tee
 * — are three holes unsent for the two seconds a save takes, and "nothing has
 * reached the club for a while" would be false. So the three holes must also
 * have been waiting longer than any save that is merely slow (`NAG_AFTER_MS`,
 * the point this file already stops being reassuring). And for a player who
 * stopped entering, half an hour — about two holes' play — with the oldest
 * change still on the phone, however few holes it is.
 */
export const LONG_WAIT_HOLES = 3;
export const LONG_WAIT_MS = 30 * 60_000;

export function isLongWait(unsent: number, waitingMs: number): boolean {
  return (unsent >= LONG_WAIT_HOLES && waitingMs >= NAG_AFTER_MS) || (unsent > 0 && waitingMs >= LONG_WAIT_MS);
}

/**
 * The server's own sentence, when it gave one worth reading.
 *
 * A server action's thrown message does not survive a production build — the
 * framework puts its own "An error occurred in the Server Components render"
 * in its place. That is not a reason a golfer can act on, so it is dropped
 * and the screen says what to do in its own words. A network failure has no
 * sentence at all.
 */
export function refusalWords(message: string): string {
  const m = message.trim();
  if (!m) return "";
  if (/Server Components render|omitted in production|Failed to fetch|NetworkError|Load failed/i.test(m)) return "";
  return m;
}

/** A send that never reached the server, or never answered: the phone is offline, or the request itself failed. */
export function noSignal(error: unknown): boolean {
  return error instanceof TypeError || (typeof navigator !== "undefined" && navigator.onLine === false);
}

/** Said of a Save that met no signal, where the browser's own words were "Failed to fetch". */
export const NO_SIGNAL_WORDS = "not saved, because there is no signal.";

/** Said of a press that met no signal and is not sent later: a result, a hand-over, a confirmation. */
export const NO_SIGNAL_PRESS_AGAIN =
  "Not saved, because there is no signal. What you entered is still on this screen. Press it again when the signal is back.";

/** The same for a choice in a list that went back to the club's: what was chosen is NOT still on the screen. */
export const NO_SIGNAL_CHOOSE_AGAIN =
  "Not changed, because there is no signal. This shows what it was before. Choose it again when the signal is back.";

/** Said of Certify with no signal. The holes are kept and go by themselves; a signature is pressed, never sent later. */
export const NOT_SIGNED_NO_SIGNAL =
  "Not certified, because there is no signal. Your scores are still on this phone. Press Certify again when the signal is back.";

/** The same for a card flagged as wrong, which sends nothing but the flag. */
export const NOT_FLAGGED_NO_SIGNAL =
  "Not flagged, because there is no signal. Press Something on this card is wrong again when the signal is back.";

/** A hole tapped while a Final result is on its way. It said "This tournament takes the whole card", of one that does not. */
export const KEPT_WHILE_RESULT_OUT = "This hole is kept on this phone while your result is being saved. It is sent if the result is not saved.";
/** And once the club has taken that result: the hole has gone from the card, and the person is told. */
export const RESULT_SAVED_NOT_THE_HOLE =
  "The result is saved. The hole you tapped while it was being saved is not. Tap it again if you are entering the match hole by hole.";

export interface PendingState {
  /** Holes typed and not yet confirmed by the server. */
  queued: boolean;
  /** A request is in flight right now. */
  sending: boolean;
  /** The browser's view of connectivity. */
  online: boolean;
  /** How long the oldest unsent change has been waiting, in ms. */
  waitingMs: number;
  /** The last attempt came back with an error the server chose to send. */
  refused: boolean;
  /**
   * The server answered and did not take the card — a conflict awaiting a
   * person. Distinct from `refused`, which is the server saying no for a reason
   * nobody can act on here (a locked card, a closed round).
   */
  held: boolean;
  /**
   * Refused, and no other try can change it (`sendFate`): nothing is queued and nothing is sent again. `refusal` is the
   * club's sentence. Until the next hole is entered, which is a new decision.
   */
  stopped: boolean;
  /**
   * The card is being kept on the phone ON PURPOSE, because this tournament
   * takes whole cards and this one is not finished.
   *
   * Distinct from every other state here, and the distinction is the point.
   * `queued` normally means "on its way"; under `scoreEntryWindow: "after"` a
   * part-filled card is not on its way to anywhere and no amount of waiting or
   * signal will change that. The screen used to describe it as a failure —
   * "This card wouldn't save. Show it to the committee before you sign." — from
   * the first hole of the round, because the server's refusal is not a network
   * error and nothing told the screen to expect it.
   */
  holding: boolean;
  /** `holding` is for a Final result on its way, which replaces the holes: not for a whole card. */
  resultOut?: boolean;
  /**
   * How many holes are on the phone and not on the server (`unsentHoles`).
   * Optional so a caller that cannot count holes keeps the time-only rules.
   */
  unsent?: number;
  /** The server's own words for a refusal (`refusalWords`), or "". */
  refusal?: string;
  /** Refused only for now, and those words say all of it, where the scores are kept included (`RefusalMarks`). */
  waits?: boolean;
  /**
   * The phone would not keep the card — private browsing, or a full store — so
   * the holes waiting are in this tab's memory and nowhere else.
   */
  unkept?: boolean;
  /**
   * The club answered that the round was DELETED (`round-gone.ts`): final. Nothing will ever take these holes, so
   * nothing is sent again, no clock runs, and they stay on the phone, shown, until the person presses Done.
   */
  gone?: boolean;
}

export type SyncTone = "idle" | "working" | "queued" | "warn";

export interface SyncStatus {
  tone: SyncTone;
  label: string;
  /**
   * Whether it is safe to walk away. The single most important thing on the
   * screen: a scorer needs to know whether their holes are somewhere other
   * than this phone before they put it in a pocket.
   */
  safeToLeave: boolean;
}

export function syncStatus(s: PendingState): SyncStatus {
  if (s.gone) {
    // First: final, whatever else is true. The holes are on this phone, and nothing will take them anywhere.
    return { tone: "warn", label: `${ROUND_DELETED_HEADING} ${ROUND_DELETED_LINE}`, safeToLeave: true };
  }
  if (s.held) {
    /**
     * Checked FIRST, and it must never read as saved.
     *
     * This state used to be indistinguishable from a clean save: the status
     * line said "Saved", tone idle, while the card sat unsent and the device
     * copy had already been deleted. A scorer reading that puts the phone in
     * their pocket, which is the one thing that loses the holes for good.
     */
    return {
      tone: "warn",
      label: "This card also changed elsewhere — choose which to keep. Your holes are still on this phone.",
      safeToLeave: false,
    };
  }

  if (s.stopped) {
    // Asked before `queued`: nothing is, and "Sent" would be said of a card the club never took. The club's sentence says
    // what became of it, so nothing is added after it.
    const why = s.refusal?.trim() ?? "";
    return { tone: "warn", label: `${HOLE_SYNC_WORDS.notSaved}. ${why && !/[.!?]$/.test(why) ? `${why}.` : why}`.trim(), safeToLeave: false };
  }

  if (s.refused) {
    // The server understood and said no — a locked card, a closed round.
    // Retrying cannot fix it, so the wording must not promise that it will.
    // Its own sentence when it gave one: "the committee has closed this
    // round" is something a player can act on; "wouldn't save" is not.
    const why = s.refusal?.trim() ?? "";
    if (s.waits && why) return { tone: "warn", label: `Not sent: ${why}`, safeToLeave: false };
    return {
      tone: "warn",
      // Short sentences: this is read on a tee (`e2e/player-words.spec.ts`).
      label: why
        ? `Not sent: ${/[.!?]$/.test(why) ? why : `${why}.`} Your holes are kept on this phone. Show this card to the committee.`
        : "Not sent. This card wouldn't save. Your holes are kept on this phone. Show it to the committee before you sign.",
      safeToLeave: false,
    };
  }

  if (!s.queued) {
    // "Sent", the hole's own word for the same fact (`HOLE_SYNC_WORDS`): the
    // card line and the marks on the strip must not use two words for one state.
    return { tone: "idle", label: HOLE_SYNC_WORDS.sent, safeToLeave: true };
  }

  if (s.unkept) {
    // Every other branch below says, or implies, the holes are on the phone.
    // Here they are not: closing the tab would lose them.
    return {
      tone: "warn",
      label: "This phone won’t keep your holes. Private browsing, or is it full? Leave this screen open until they say “Sent”.",
      safeToLeave: false,
    };
  }

  // On the phone and nowhere else, and not sent at all if the result is taken.
  if (s.holding && s.resultOut) return { tone: "queued", label: KEPT_WHILE_RESULT_OUT, safeToLeave: false };

  if (s.holding) {
    /**
     * Kept back deliberately, and SAFE TO LEAVE.
     *
     * That last part is the whole reason this branch exists rather than
     * falling through to "Saving…". The holes are on the phone — `push` writes
     * the device copy before anything else, whether or not a request follows —
     * so a player who pockets the phone on the 9th loses nothing. Reporting
     * `safeToLeave: false` for a state that will not resolve until they have
     * played nine more holes would make the one line this screen has for
     * "are my holes safe" permanently false, which is how a warning stops
     * being read.
     *
     * Placed after `held` and `refused` so a real conflict or a real server
     * refusal still wins: those need a person, and this does not.
     */
    return {
      tone: "queued",
      label: "Saved on this phone. This tournament takes the whole card, so it goes in when you finish.",
      safeToLeave: true,
    };
  }

  const unsent = s.unsent ?? 0;
  if (isLongWait(unsent, s.waitingMs)) {
    /**
     * A LONG OUTAGE IS SAID, not left to a spinner or a calm "no signal" that
     * has been on screen since the 4th. Still kept — `push` wrote every one of
     * these to the phone — and still on its way by itself, so it is safe to
     * play on; what the player needs is the one thing to do if it never goes.
     * Before the in-flight branch, so a slow send that is out at the moment
     * does not hide it behind "Saving…".
     */
    const n = unsent > 0 ? `${unsent} hole${unsent === 1 ? " is" : "s are"}` : "Your holes are";
    return {
      tone: "warn",
      label: `${n} only on this phone. Nothing has reached the club for a while. They send by themselves when there’s signal. Still “${HOLE_SYNC_WORDS.phone}” when you finish? Show this card to the committee.`,
      safeToLeave: true,
    };
  }

  if (s.sending) {
    return { tone: "working", label: "Saving…", safeToLeave: false };
  }

  if (!s.online) {
    /**
     * The case this whole file exists for, and the wording matters.
     *
     * "Failed" would be a lie — nothing has failed, and the holes are on the
     * phone. But "saved" would be a worse lie. What a scorer needs is that
     * their entry is kept and will go when the signal comes back, so they can
     * carry on scoring rather than standing still waving the phone about.
     */
    return {
      tone: "queued",
      label: "No signal — your holes are saved on this phone and will send when it returns.",
      safeToLeave: true,
    };
  }

  if (s.waitingMs >= NAG_AFTER_MS) {
    // Online, not sending, and still waiting. Something is wrong that is not
    // the golf course, and saying so is better than a spinner forever.
    return {
      tone: "warn",
      label: "Still trying to send your holes. They are kept on this phone.",
      safeToLeave: true,
    };
  }

  return { tone: "working", label: "Saving…", safeToLeave: false };
}

/** Should another attempt be made right now? */
export function shouldRetry(s: {
  queued: boolean;
  sending: boolean;
  online: boolean;
  sinceLastAttemptMs: number;
  /** A conflict is waiting on a person; replaying it just conflicts again. */
  held?: boolean;
  /**
   * The card is whole-card-only and not whole yet. Retrying cannot help — the
   * server will refuse every one — and the timer would fire every fifteen
   * seconds for the length of a round.
   */
  holding?: boolean;
  /** The club said the round was deleted: final, so sending again could only be refused again (`round-gone.ts`). */
  gone?: boolean;
  /** Refused only for now (`wait`: "code" or "later"): what has to happen first is nothing a timer can bring about. */
  forNow?: boolean;
}): boolean {
  if (s.gone) return false;
  if (s.forNow) return false;
  if (s.held) return false;
  if (s.holding) return false;
  if (!s.queued || s.sending) return false;
  // Offline attempts fail instantly and cost battery for nothing. The `online`
  // event is what wakes this up, not a timer grinding away in a pocket.
  if (!s.online) return false;
  return s.sinceLastAttemptMs >= RETRY_EVERY_MS;
}

/**
 * Is the screen's clock worth running at all?
 *
 * The hook polls on a timer to do two things, and in most states NEITHER
 * applies:
 *
 *   - retry a send — `shouldRetry` returns false on its first three lines for
 *     `held`, `holding` and `!queued`;
 *   - re-render so the label ages — and `syncStatus` reads the clock in
 *     exactly ONE branch, `waitingMs >= NAG_AFTER_MS`, which is reached only
 *     while the card is queued and not held. Every other label it returns is a
 *     pure function of booleans, so a tick produces the identical string.
 *
 * It ran every five seconds regardless, for the life of the page, and the two
 * states it is worst in are the two that last longest:
 *
 *   - A WHOLE-CARD round holds the card on purpose until the eighteenth hole.
 *     `shouldRetry`'s note on `holding` already says the timer must not "fire
 *     every fifteen seconds for the length of a round" — that was fixed for
 *     the retry and left in place for the re-render, which is the expensive
 *     half on a phone in a pocket.
 *   - A CONFLICT is waiting on a PERSON. The chooser is on screen asking which
 *     card to keep, and the subtree holding it re-rendered under their finger
 *     every five seconds.
 *
 * Deliberately NOT a function of `online` or `sending`, though both make the
 * next tick a no-op. Those flip in the ordinary course of sending and would
 * have the timer stopping and starting for a second at a time; these three are
 * the states a card SITS in.
 */
export function shouldPoll(s: { queued: boolean; held?: boolean; holding?: boolean; gone?: boolean; forNow?: boolean }): boolean {
  // A deleted round's card SITS until Done: nothing on it can change by waiting.
  if (s.gone) return false;
  // Refused only for now: it goes with the signal and on the next opening, on no timer.
  if (s.forNow) return false;
  if (s.held) return false;
  if (s.holding) return false;
  return s.queued;
}

/**
 * A card's revision — derived from its CONTENT, not from a clock.
 *
 * The obvious choice is a timestamp, and `Scorecard` does not carry one, which
 * turns out to be the better outcome. A content revision answers the question
 * actually being asked: has this card's numbers changed since I read them.
 *
 * Two consequences that a timestamp gets wrong:
 *
 *   - saving the SAME strokes twice is not a conflict. A retry that already
 *     succeeded, or two people typing the same number, produces no argument to
 *     put in front of anybody;
 *   - a write that changed nothing does not invalidate everybody else's copy.
 *
 * Not cryptographic and does not need to be. It compares two values this app
 * produced a moment apart; there is no adversary, and a hole that could not be
 * distinguished from another would have to differ by a multiple of 2^32.
 *
 * A match's hole-by-hole card ("A" / "B" / "H" per hole) is hashed the same
 * way (2026-11-09), so the console's match card asks the same question of the
 * same revision — see `overwritesUnseen`.
 */
export function cardRevision(strokes: ReadonlyArray<number | string | null>): string {
  let h = 2166136261;
  const s = JSON.stringify(strokes ?? []);
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    // FNV-1a, written as shifts because Math.imul on the prime is the same
    // thing spelled less obviously.
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return `r${h.toString(36)}`;
}

/**
 * What a screen reports when it loaded and there was NO card on the server.
 *
 * "There was no card when I read this" and "I have the card in front of me,
 * write unconditionally" are opposite situations, and both used to arrive at
 * `saveScorecard` as the empty string — one because the page did
 * `card?.revision ?? ""`, the other because the console omits the argument.
 * The staleness check is skipped for a falsy revision, so the offline player
 * got the console's unconditional write.
 *
 * What that costs: a player opens their card before any row exists, loses
 * signal, enters nine holes. A staff member enters their full eighteen on the
 * console. The queue drains, and the phone's nine replace all of it with no
 * conflict raised and "Saved" on screen.
 *
 * Derived rather than a magic string, and deliberately the revision of an
 * EMPTY array: every real card is hashed at the round's length, 9 or 18, so
 * this cannot collide with one. Any card at all on the server differs from it,
 * which is exactly the comparison wanted.
 */
export const NO_CARD_REVISION = cardRevision([]);

/**
 * Whether a queued card is about to overwrite somebody else's work.
 *
 * A card is written WHOLE, so replaying one that was typed twenty minutes ago
 * replaces whatever the server holds now — including a correction an organizer
 * made in the meantime. This does not resolve that; it detects it, so the
 * screen can ask a human instead of silently picking a winner.
 *
 * Compares the server's revision as it was when this card was last read
 * against what it is now. Equal means nobody else has touched it and the
 * replay is safe.
 */
export function staleAgainst(readAt: string, serverNow: string): boolean {
  if (!readAt || !serverNow) return false;
  return readAt !== serverNow;
}

/**
 * THE CONFLICT RULE, for every card written whole: whether this write would
 * replace something its sender never saw.
 *
 * `readAt` is the revision of the card the sender STARTED FROM, `stored` what
 * the server holds now, `sent` the card arriving. Refused only when the sender
 * started from an older card (`staleAgainst`) AND is not simply saying what is
 * already stored — the same card twice overwrites nothing (see `cardRevision`).
 * No `readAt` is the old unconditional write.
 *
 * One rule for the stroke card (`services/scorecard-write.ts`) and the
 * console's match card (`saveMatchHoles`, 2026-11-09). The match card had no
 * check at all: on an iPhone in round G571-4 a hole saved on one page was sent
 * AGAIN, byte for byte, after the page had been reloaded and the committee had
 * signed off a corrected 5&4 — and the replay put the match back to one hole
 * played and "pending".
 */
export function overwritesUnseen(readAt: string | undefined, stored: string, sent: string): boolean {
  if (!readAt) return false;
  return staleAgainst(readAt, stored) && sent !== stored;
}

/**
 * THE SAME RULE, FOR A SENDER THAT CANNOT KNOW WHICH OF SEVERAL CARDS IS STORED.
 *
 * On a course a save can fail with no signal (never stored) or land with its
 * reply lost (stored, though the screen thinks it failed). The scorer taps on
 * either way, so the console's next save names EVERY card the server might be
 * holding as far as that screen knows: the last one the server acknowledged,
 * each sent since whose outcome is unknown, and the card just before this tap.
 * Refused only when the write would overwrite something unseen from ALL of
 * them — `overwritesUnseen` asked of each, so the rule stays one rule. A
 * replay from a page that loaded before a committee's correction names only
 * cards from before it, and none matches (round G571-4).
 */
export function overwritesUnseenFromAll(readAts: readonly string[], stored: string, sent: string): boolean {
  if (readAts.length === 0) return false;
  return readAts.every((readAt) => overwritesUnseen(readAt, stored, sent));
}

/**
 * How many starting cards one save may name. The screen keeps the newest; a
 * scorer twenty failed taps deep has a card to reload, not a list to grow.
 */
export const MAX_STARTING_CARDS = 20;

/** What the console's match card says when `overwritesUnseen` refuses its save. */
export const MATCH_CHANGED_ELSEWHERE = "This match was changed elsewhere — reload to see it.";

/**
 * What `saveMatchHoles` says to a save that does NOT name a card it started
 * from (the tap card every phone and Score entry's cup view keep, `MatchKeeper`)
 * when it would change a result the committee has signed off.
 */
export const SIGNED_OFF_MATCH_REFUSAL = "This result has been signed off. An organizer has to reopen it before it can be changed.";

/**
 * What a PLAYER's save is told while the result is in dispute (`mayWriteMatch`, 2026-12-18): a phone's late save took
 * the dispute off and put the result back on the board. The committee settles it, or reopens it for the players.
 */
export const DISPUTED_MATCH_REFUSAL = "This result is in dispute. An organizer has to settle it before it can be changed.";

/**
 * Whether a match save that does not say what it started from may be written
 * (2026-11-09). Such a save cannot be asked `overwritesUnseen`: nothing says
 * what its sender saw. So it is not allowed to change a result the committee
 * has SIGNED OFF ("confirmed") — that sign-off is the one thing a stale copy
 * must never undo, and an organizer reopens a result on purpose. The same card
 * twice changes nothing and is answered as taken, without a write.
 *
 *   "write"    store it (the old behaviour, for any card not signed off)
 *   "same"     the row already holds exactly this card: nothing to write
 *   "refuse"   it would change a signed-off result (`SIGNED_OFF_MATCH_REFUSAL`)
 *
 * Found by `match-kept-by.spec.ts` and `stale-match-save.spec.ts`: the hole-1
 * save of a match kept by tapping, left on the phone because the page was left
 * before its answer came back, was sent again by the reloaded page AFTER the
 * committee confirmed a corrected 5&4 — and wrote it back to one hole played
 * and "pending". The tap card says what it read since 12 Dec (`writeTappedHoles`); an older page still comes here.
 */
export function unanchoredMatchSave(storedStatus: string, stored: string, sent: string): "write" | "same" | "refuse" {
  if (sent === stored) return storedStatus === "confirmed" ? "same" : "write";
  return storedStatus === "confirmed" ? "refuse" : "write";
}

/**
 * A HOLE THE COMMITTEE CLEARED IS A HOLE IT CHANGED (N-CLEARBACK, 12 Dec 2026).
 *
 * A copy kept on a phone said nothing of what the club held when it was made, so a blank hole at the club always read as
 * one it had never been sent, and a score the Committee had taken out went back in with nobody asked. The phone now keeps
 * the club's card beside its own (`clubHeldKey`), so the two kinds of blank are told apart. A copy from an older page does
 * not say, and is read as before: never drop a score on a guess.
 */
export const clearedSince = (had: unknown, now: unknown): boolean => (had ?? null) !== null && (now ?? null) === null;

/**
 * WHAT A RECOVERED TAP CARD MAY DO (2026-11-09).
 *
 * `MatchKeeper` keeps each change on the phone before sending it, and a copy
 * still there when the card is drawn again is "work nobody else has seen" —
 * so it was sent again, whole, unconditionally. But a copy is also left when
 * the save LANDED and its answer did not (the page was left, the signal went
 * as the reply came back), and by the time the card is drawn again the
 * committee may have corrected the match. Sending that copy replaced their
 * correction with the phone's older card.
 *
 * So the copy is compared with the card the server drew, hole by hole:
 *
 *   "drop"      every hole the phone holds the server already holds the same —
 *               nothing of the phone's is missing (its save landed, and maybe
 *               more since). Forgotten, quietly.
 *   "send"      the phone holds holes the server does not, and changes none the
 *               server has — holes kept with no signal. Sent, as before.
 *   "conflict"  both: the phone holds holes the server does not AND would change
 *               holes the server has. The server's card (the committee's, as a
 *               rule) wins and the copy is forgotten — but said, so the scorer
 *               taps again whatever is missing (`RECOVERED_MATCH_SUPERSEDED`).
 *
 * A hole cleared on the phone and never sent (null against the server's result)
 * counts as the server's: it is the one loss this accepts, against a stale copy
 * wiping out a committee's correction.
 */
export function recoveredMatchCard(
  recovered: ReadonlyArray<string | null>,
  drawn: ReadonlyArray<string | null>,
  holes: number,
  /** What the club held when the copy was made, where the copy says; [] where it does not. */
  had: ReadonlyArray<string | null>,
): "drop" | "send" | "conflict" {
  // A hole the club had and has cleared since is a hole it has changed (`clearedSince`).
  if (Array.from({ length: holes }, (_, i) => (recovered[i] ?? null) !== null && clearedSince(had[i], drawn[i])).some(Boolean)) return "conflict";
  let phoneHasMore = false;
  let wouldChangeServer = false;
  for (let i = 0; i < holes; i += 1) {
    const here = recovered[i] ?? null;
    const there = drawn[i] ?? null;
    if (here === there) continue;
    if (here !== null) phoneHasMore = true;
    if (there !== null) wouldChangeServer = true;
  }
  if (!phoneHasMore) return "drop";
  return wouldChangeServer ? "conflict" : "send";
}

/** What the tap card says when `recoveredMatchCard` finds the server's card has moved on. */
export const RECOVERED_MATCH_SUPERSEDED =
  "This match was changed elsewhere since this phone last saved it. The card shows the club’s copy — tap again anything that is missing.";

/**
 * HOLES KEPT FOR SOMEBODY ELSE ARE PUT BACK WHERE THE CARD IS BLANK (11 Dec 2026).
 *
 * The copy a marker's phone kept of a partner's card and never heard was saved,
 * against the card the club holds. A blank hole takes the kept score. A hole the
 * club already has keeps the club's: the copy may be hours old, and the partner or
 * the committee may have put it right since. Those holes come back in `differs`,
 * because a score dropped with nothing said is a score lost.
 *
 * `ours` (20 Dec 2026): a hole put back over a score this phone sent there itself, whose answer it never heard. Nobody else has
 * scored it, so it is what the copy says, and nothing is said of it (`useClubCard`, `keptOverOurOwn`).
 */
export function keptHolesOver(
  kept: readonly KeptHole[],
  club: readonly KeptHole[],
  holes: number,
  /** The club's card when the copy was made (`clubHeldKey`); [] where the copy does not say. */
  had: readonly KeptHole[],
  ours: (hole: number) => boolean,
): { card: KeptHole[]; differs: number[] } {
  const fitted = (c: readonly KeptHole[]) => Array.from({ length: holes }, (_, i) => c[i] ?? null);
  // A copy does not say what it had read: nothing, then, so every score in it is this phone's own.
  const taken = takeInStored({ shown: fitted(kept), base: [], stored: fitted(club) });
  const cleared = (i: number) => (kept[i] ?? null) !== null && clearedSince(had[i], club[i]);
  return {
    card: taken.card.map((v, i) => (ours(i) ? (kept[i] ?? null) : cleared(i) ? null : v)),
    differs: taken.card.flatMap((_, i) => (!ours(i) && (taken.both.includes(i) || cleared(i)) ? [i] : [])),
  };
}

/**
 * THE PLAYER'S OWN CARD, FOUND ON THE PHONE WITH HOLES THE CLUB MAY NOT HAVE (12 Dec 2026).
 *
 * The same rule as a card kept for somebody else (`keptHolesOver`): a hole the club has no score for takes the phone's and
 * goes. Where the club holds ANOTHER score, or has cleared the one it held (`clearedSince`), the player is asked, and until then the card shows their own: every press goes
 * to the phone as one card, so a score left out of it is a score gone. A card already SIGNED (Rule 3.3b) takes nothing in
 * without asking, so there every hole the two disagree on is asked about, and every other hole is the club's own value, its
 * mark included: a mark sent alone takes the signature off.
 */
export function foundOnThePhone(input: { kept: readonly KeptHole[]; club: readonly KeptHole[]; had: readonly KeptHole[]; holes: number; signed: boolean; ours: (hole: number) => boolean }): {
  card: KeptHole[];
  asked: number[];
} {
  const { kept, club, had, holes, signed, ours } = input;
  const put = keptHolesOver(kept, club, holes, had, ours);
  const asked = signed ? put.card.flatMap((v, i) => (put.differs.includes(i) || !sameAnswer(v, club[i]) ? [i] : [])) : put.differs;
  return { card: put.card.map((v, i) => (asked.includes(i) ? (kept[i] ?? v) : signed ? (club[i] ?? null) : v)), asked };
}

/**
 * THE NOTE ABOUT THE HOLES SET ASIDE (`club-card.ts`; QA's ruling U6, 20 Dec 2026): each is named, with the score this phone had there,
 * until it is pressed or the club is heard on it. A score and a cleared hole are two sentences. `partner`: whose card it is, where it
 * is not the player's own.
 */
export function setAsideWords(aside: readonly AsideHole<KeptHole>[], partner: string | null, firstHole: number): string[] {
  const scores = aside.filter(([, v]) => v !== null).map(([hole, v]) => `${holeNumber(hole, firstHole)} (${holeWords(v)})`);
  const cleared = aside.filter(([, v]) => v === null).map(([hole]) => holeNumber(hole, firstHole));
  const one = cleared.length === 1;
  const holes = `${partner ? `${partner}: hole` : "Hole"}${one ? "" : "s"}`;
  return [
    ...(scores.length > 0 ? [`${partner ? `${partner}: this` : "This"} phone had another score, not sent, for hole ${scores.join(", ")}. The club’s is shown. Check it.`] : []),
    ...(cleared.length > 0
      ? [`${holes} ${cleared.join(", ")} ${one ? "was" : "were"} cleared on this phone, not sent. The club’s is shown. Clear ${one ? "it" : "them"} again if ${one ? "it" : "they"} should be blank.`]
      : []),
  ];
}

/** Is that question still open on this card? Typed to agree with the club, it is answered. */
export const stillAsked = (open: { club: readonly KeptHole[]; asked: readonly number[] }, card: readonly KeptHole[]): boolean =>
  open.asked.some((i) => !sameAnswer(card[i], open.club[i]));

/**
 * Where the scores sent from this phone and not yet answered for are remembered, hole by hole (`memoryKept`), the holes set aside
 * among them. Not under `pendingKey`'s name: that one means "holes are still on this phone", and this one sends nothing.
 */
export function unansweredKey(stageId: string, playerId: string): string {
  return `tourneyhq:unanswered-card:${stageId}:${playerId}`;
}

/**
 * Where the order of the presses on a kept stroke card is (`domain/page-presses.ts`), with the card it was made for: the copy itself
 * is a list of holes and has no place for it. A match's copy carries its own.
 */
export function pressOrderKey(stageId: string, playerId: string): string {
  return `tourneyhq:press-order:${stageId}:${playerId}`;
}

/**
 * The last card this phone sent and was told is stored, for as long as the tab lives (`sessionStorage`).
 *
 * A page loaded again while a save is on its way is drawn without that hole, and the save is answered to the page being
 * left, so nothing is waiting to be sent and nothing says whose score the club then turns out to hold (F-CARD-1).
 */
export function landedKey(stageId: string, playerId: string): string {
  return `tourneyhq:landed-card:${stageId}:${playerId}`;
}

const PENDING = "tourneyhq:pending-card:";

/** Where one card's pending copy lives. One key per card, never per player. */
export function pendingKey(stageId: string, playerId: string): string {
  // Both ids, because a player has a card per ROUND and a phone may hold
  // several. Keying on the player alone would make Saturday's card overwrite
  // Sunday's the moment both were unsent.
  return `${PENDING}${stageId}:${playerId}`;
}

/** Where the club's card, as it stood when a copy was made, is kept beside that copy. Written and removed with it. */
export function clubHeldKey(stageId: string, playerId: string): string {
  return `tourneyhq:club-held:${stageId}:${playerId}`;
}

/* ── A CARD THE CLUB DID NOT TAKE, KEPT ON THE PHONE (n13, 23 Dec 2026) ────────────────────────────────────────────────
 *
 * Out of the send queue, under a key of its own, so nothing sends it again: not a reload, not the signal, not a timer. It
 * is the only place those figures are, so nothing but the player's own Remove takes it away. The key names no person, and
 * one phone is used by several, so whose it is and which door kept it are written in the RECORD and every reader asks it.
 */

const NOT_TAKEN = "tourneyhq:not-taken:";

/** Where the cards the club did not take are kept, for one card of one round. A short list of `KeptCopy`. */
export function notTakenKey(stageId: string, id: string): string {
  return `${NOT_TAKEN}${stageId}:${id}`;
}

/**
 * Whose copy of a stroke card it is, beside the copy (24 Dec 2026): the copy is a list of holes and says neither who pressed them nor
 * whose card they are for, and once a player is out of the group no page can say. Not under `PENDING`: it is no card, and is never sent.
 */
export function madeByKey(stageId: string, playerId: string): string {
  return `tourneyhq:card-made-by:${stageId}:${playerId}`;
}

/** What was sent of a card and how it was pressed, once the club has answered for it. Left behind, that player's next card would be read by it. */
export function forgetSentAndOrder(stageId: string, playerId: string, store: Pick<Storage, "removeItem">): void {
  for (const key of [unansweredKey, pressOrderKey]) store.removeItem(key(stageId, playerId));
}

/** THE ONE LIST of what goes with a stroke copy: the copy, and all that stands beside it. */
export function forgetStrokeCopy(stageId: string, playerId: string, store: Pick<Storage, "removeItem">): void {
  for (const key of [pendingKey, clubHeldKey, madeByKey]) store.removeItem(key(stageId, playerId));
  forgetSentAndOrder(stageId, playerId, store);
}

export type KeptCopy = KeptOnThePhone & {
  v: 1;
  /** Whose session was on the phone, and by which door: the person who pressed, never the ball's holder. */
  by: { door: "me" | "code"; playerId: string; eventId: string; stageId: string };
  /** The match, and for a card of a round (`card`) its player. */
  matchId: string;
  /** The club's sentence, as it answered. */
  words: string;
  /** The club's instant. */
  at: string;
  /** The club HAS every figure of it, on its record: this is its answer, kept until it is read, and holds none of them. */
  told?: true;
};

/** What a card on screen knows of itself, for the record of a copy the club did not take: once the match is gone nothing can be looked up. */
export type KeptAs = Pick<KeptCopy, "by" | "matchId" | "kind" | "matchWord" | "holder" | "firstHole" | "round">;

/** Who keeps stroke cards on this screen, by which door, and the round by its label: what the page says of itself (`strokeCardKeptAs`). */
export type CardsKeptBy = { door: "me" | "code"; eventId: string; playerId: string; round: string };

/** A stroke card on the screen, as its record says it: whose card, which round, and who keeps it. Null where the page does not say. */
export function strokeCardKeptAs(by: CardsKeptBy | null | undefined, card: { stageId: string; playerId: string; name: string; firstHole: number }): KeptAs | null {
  if (!by) return null;
  const { door, eventId, playerId, round } = by;
  return { by: { door, eventId, playerId, stageId: card.stageId }, matchId: card.playerId, kind: "card", matchWord: null, holder: card.name || null, firstHole: card.firstHole, round };
}

/** That record, for one copy refused. The names are the copy's own: the page may draw another pair by now. */
export function keptCopy(as: KeptAs, refused: { copy: unknown; words: string; at: string; kind?: KeptCopy["kind"] }): KeptCopy {
  const { by, matchId, matchWord, holder, firstHole, round } = as;
  return {
    v: 1,
    by,
    matchId,
    kind: refused.kind ?? as.kind,
    names: namesRead((refused.copy as { names?: unknown } | null)?.names),
    matchWord,
    holder,
    firstHole,
    ...(round ? { round } : {}),
    copy: refused.copy,
    words: refused.words,
    at: refused.at,
  };
}

/** The club's answer to a copy it has on its record, kept until the person has read it: whose match, the sentence, and no figures. */
export function toldCopy(as: KeptAs, answered: { copy: unknown; words: string; at: string }): KeptCopy {
  return { ...keptCopy(as, answered), copy: undefined, told: true };
}

/** Who is reading. A round code is a code and a name picked from a list; `me` is a person who signed in. */
export type KeptReader =
  | { door: "me"; eventId: string; playerId: string }
  | { door: "code"; eventId: string; stageId: string; playerId: string };

/** The phone's store, as these ask it: passed in, never reached for (the server has none). */
type KeptStore = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

/** Two names, as a copy on the device holds them; null for anything else found there. */
export function namesRead(raw: unknown): readonly [string, string] | null {
  if (!Array.isArray(raw) || raw.length !== 2) return null;
  const [a, b] = raw as unknown[];
  return typeof a === "string" && typeof b === "string" && a && b ? [a, b] : null;
}

/** An entry as it was written, or null for anything else found there: passed over, and never removed. */
function readKept(entry: unknown): KeptCopy | null {
  if (!entry || typeof entry !== "object") return null;
  const kept = entry as Partial<KeptCopy>;
  const { by } = kept;
  if (kept.v !== 1 || !by || typeof by !== "object" || typeof kept.matchId !== "string") return null;
  if (kept.kind !== "holes" && kept.kind !== "scores" && kept.kind !== "result" && kept.kind !== "card") return null;
  const words = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
  const round = words(kept.round);
  return {
    v: 1,
    by,
    matchId: kept.matchId,
    kind: kept.kind,
    names: namesRead(kept.names),
    matchWord: words(kept.matchWord),
    holder: words(kept.holder),
    copy: kept.copy,
    firstHole: kept.firstHole === 10 ? 10 : 1,
    words: words(kept.words) ?? "",
    at: words(kept.at) ?? "",
    ...(round ? { round } : {}),
    ...(kept.told === true ? { told: true as const } : {}),
  };
}

/** The list under one key, entries as found. Something there that is no list is one entry of it, so writing beside it loses nothing. */
function entriesAt(raw: string | null): unknown[] {
  if (raw === null || raw === "") return [];
  try {
    const found: unknown = JSON.parse(raw);
    return Array.isArray(found) ? found : [found];
  } catch {
    return [raw];
  }
}

/** The pair a record says it was for: by id on a copy, by name on the club's answer, which holds no copy. "" where it does not say. */
function pairKept({ told, names, copy }: KeptCopy): string {
  if (told) return names ? names.join("|") : "";
  const seen = cleanSeen((copy as { seen?: unknown } | null)?.seen);
  return seen === "bad" || seen === null ? "" : seen.join("|");
}

/**
 * The same card, stopped again: the same match, pair and kind, by the same door for the same person. The club's answer and a
 * card it does not have are never the same: one must not take the place of the only copy of the other's figures.
 */
const sameCard = (a: KeptCopy, b: KeptCopy): boolean =>
  a.told === b.told && a.matchId === b.matchId && a.kind === b.kind && a.by.door === b.by.door && a.by.playerId === b.by.playerId && pairKept(a) === pairKept(b);

/**
 * THE ONE WRITER. A newer copy of the same card takes the older one's place: it holds the older one's holes too, because
 * the cells stayed on the screen. Anything else is added. Throws where the store will not have it, and then the caller
 * leaves the queue's copy where it is: never a moment on neither.
 */
export function keepNotTaken(store: Pick<Storage, "getItem" | "setItem">, key: string, record: KeptCopy): void {
  const others = entriesAt(store.getItem(key)).filter((entry) => {
    const kept = readKept(entry);
    return !kept || !sameCard(kept, record);
  });
  store.setItem(key, JSON.stringify([...others, record]));
}

/**
 * MAY THIS PERSON SEE IT, the one rule for the list and for a card on screen. Not the same both ways, on purpose: the round
 * code opens only what its own round and name kept by code; somebody signed in opens whatever this phone kept as theirs.
 */
function keptFor(reader: KeptReader, { by }: Pick<KeptCopy, "by">): boolean {
  if (by.playerId !== reader.playerId || by.eventId !== reader.eventId) return false;
  return reader.door === "me" || (by.door === "code" && by.stageId === reader.stageId);
}

/** The reader a card on screen is, from what it keeps by. */
const readerAt = (by: KeptCopy["by"]): KeptReader =>
  by.door === "me" ? { door: "me", eventId: by.eventId, playerId: by.playerId } : { door: "code", eventId: by.eventId, stageId: by.stageId, playerId: by.playerId };

const newestFirst = (a: KeptCopy, b: KeptCopy): number => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0);

/**
 * AT THE ROUND CODE THE ONLY COPY OF A CARD IS THE PHONE'S TOO, once the round's list no longer offers that match with that pair
 * (Golf, 24 Dec 2026, 5.2): the same condition as a copy still to be sent. Nobody opens that name again, so kept for its maker
 * alone it was on the phone and on no screen. The club's answer (`told`) is not: it was said to one person, and may say "you".
 * Nor is a card that says no pair: the list cannot be asked about it, so it stays its maker's.
 */
const isThePhones = (reader: KeptReader, kept: KeptCopy, offered: OfferedMatches | null): boolean => {
  const { told, by, matchId, copy } = kept;
  return reader.door === "code" && !told && by.door === "code" && by.eventId === reader.eventId && by.stageId === reader.stageId && pairKept(kept) !== "" &&
    offered !== null && !stillOffered(offered, matchId, (copy as { seen?: unknown } | null | undefined)?.seen);
};

/** THE ONE READER, newest first: what this phone kept for this person, whatever became of the match. Changes nothing. `offered`: the round's list, where the page has one. */
export function keptCopiesFor(reader: KeptReader, store: KeptStore, offered: OfferedMatches | null = null): KeptCopy[] {
  return keptKeys(store)
    .flatMap((key) => entriesAt(store.getItem(key)))
    .flatMap((entry) => {
      const kept = readKept(entry);
      return kept && (keptFor(reader, kept) || isThePhones(reader, kept, offered)) ? [kept] : [];
    })
    .sort(newestFirst);
}

/** The newest of them for the card on this screen, by the same rule; null for none. `raw` is what the store holds under its `notTakenKey`. */
export function keptForThisCard(raw: string | null, card: { by: KeptCopy["by"]; matchId: string; kind: KeptCopy["kind"] }): KeptCopy | null {
  const reader = readerAt(card.by);
  const mine = entriesAt(raw).flatMap((entry) => {
    const kept = readKept(entry);
    return kept && !kept.told && kept.matchId === card.matchId && kept.kind === card.kind && keptFor(reader, kept) ? [kept] : [];
  });
  return mine.sort(newestFirst)[0] ?? null;
}

/** THE ONE REMOVER: this record and no other. The key goes with its last entry. */
export function removeKept(record: KeptCopy, store: KeptStore): void {
  for (const key of keptKeys(store)) {
    const entries = entriesAt(store.getItem(key));
    const left = entries.filter((entry) => {
      const kept = readKept(entry);
      return !kept || !(sameCard(kept, record) && kept.at === record.at && kept.by.eventId === record.by.eventId && kept.by.stageId === record.by.stageId && kept.holder === record.holder);
    });
    if (left.length === entries.length) continue;
    if (left.length === 0) store.removeItem(key);
    else store.setItem(key, JSON.stringify(left));
  }
}

/**
 * THE CLUB HAS TAKEN THIS CARD AFTER ALL, so what was kept of it as not taken goes: `card` is the card it took. Only a copy of the
 * same card, and only one that is in it: `laid`, put back on the card and gone on from, or every hole it changed is there. An
 * older copy this card never held is still the only one of its figures. Answers whether anything went.
 */
export function clearKeptOnceTaken(store: Pick<Storage, "getItem" | "setItem" | "removeItem">, key: string, card: KeptCopy, laid: boolean): boolean {
  const entries = entriesAt(store.getItem(key));
  const left = entries.filter((entry) => {
    const kept = readKept(entry);
    return !kept || !sameCard(kept, card) || !(laid || everyHoleIsIn(kept.copy, card.copy));
  });
  if (left.length === entries.length) return false;
  if (left.length === 0) store.removeItem(key);
  else store.setItem(key, JSON.stringify(left));
  return true;
}

/** Every hole a copy changed, as another card has it. */
function everyHoleIsIn(copy: unknown, card: unknown): boolean {
  const cells = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const { strokes, read } = (copy ?? {}) as { strokes?: unknown; read?: unknown };
  const has = cells((card as { strokes?: unknown } | null)?.strokes);
  const held = cells(strokes);
  return held.every((v, i) => (v ?? null) === (cells(read)[i] ?? null) || (v ?? null) === (has[i] ?? null));
}

/** Every key of the kind, listed before anything is taken away: removing one moves the rest along. */
function keysOf(kind: string, store: KeptStore): string[] {
  return Array.from({ length: store.length }, (_, i) => store.key(i)).filter((key): key is string => key !== null && key.startsWith(kind));
}
function keptKeys(store: KeptStore): string[] {
  return keysOf(NOT_TAKEN, store);
}

/* ── A COPY STILL TO BE SENT, FOR A MATCH THE PAGE DOES NOT DRAW (24 Dec 2026) ──────────────────────────────────────────
 *
 * Only a card on the screen sends its copy, and a final drawn again takes the card away: Bea's hole for Ann v Bea sat on her
 * phone, nothing sent it and nothing said so. This finds those copies. It reads the send queue and changes nothing in it.
 *
 * WHOSE IT IS. At My match a person has signed in, so a copy is its maker's and nobody else's; one made at the round code is
 * shown to its maker and sent by the round code's page, which holds that session. At the round code a name is chosen from a
 * list and never proved, so a copy made in this round is THE PHONE'S, tapped or strokes, once the round's list no longer
 * offers that match with that pair: nobody can open its card again. While it does, or where the page was handed no list, it
 * is its maker's only. A copy that does not say whose it is, or where it was made, is nobody's: left alone, on the phone.
 */

/** Every match of the round with its pair as it is drawn now, as the round code's page was handed it. */
export type OfferedMatches = { matches: readonly { id: string; seen: Sides }[] };

/** What a page knows of the matches it draws. */
export type MatchesOnThePage = {
  /** The matches that are this person's, one whose card is not on this screen too: that card has the copy, and sends it. */
  mine: readonly string[];
  /** The round code's list. Null: a lineup not announced yet, so it may not be handed over; and at My match, which has none. */
  offered: OfferedMatches | null;
};

export type StrandedMatchCopy = {
  key: string;
  stageId: string;
  /** The rest of its key, which is what `pendingKey` calls the player. */
  id: string;
  matchId: string;
  kind: "holes" | "scores";
  /** Whose ball a stroke card is. Null for a tapped one, which is nobody's. */
  ball: string | null;
  /** False: this page shows it, and the round code's page is the one that sends it. */
  sends: boolean;
  copy: QueuedMatchCard<AnyHole> & { over?: boolean };
};

export function strandedCopiesFor(reader: KeptReader, page: MatchesOnThePage, store: KeptStore): StrandedMatchCopy[] {
  return keysOf(PENDING, store)
    .sort()
    .flatMap((key) => {
      const card = matchCardAt(key);
      if (!card || page.mine.includes(card.matchId)) return [];
      const copy = copyRead(store.getItem(key));
      const sends = copy && sentFromHere(reader, card.matchId, copy, page.offered);
      return copy && sends !== null ? [{ key, ...card, sends, copy }] : [];
    });
}

/** Which match card a key of the send queue is for: `match-a:<match>` tapped, `<ball>:<match>` strokes. Null for any other card. */
function matchCardAt(key: string): Pick<StrandedMatchCopy, "stageId" | "id" | "matchId" | "kind" | "ball"> | null {
  const parts = key.slice(PENDING.length).split(":");
  const [stageId, whose, matchId] = parts;
  // "match:": a tapped card from when it turned round for a holder on side B (`MatchKeeper`). Nothing picks one up.
  if (parts.length !== 3 || !stageId || !whose || !matchId || whose === "match") return null;
  const tapped = whose === "match-a";
  return { stageId, id: `${whose}:${matchId}`, matchId, kind: tapped ? "holes" : "scores", ball: tapped ? null : whose };
}

/** A copy as it was made, or null for anything else found there. */
function copyRead(raw: string | null): StrandedMatchCopy["copy"] | null {
  try {
    const found: unknown = JSON.parse(raw ?? "null");
    const { strokes, read } = (found ?? {}) as { strokes?: unknown; read?: unknown };
    return Array.isArray(strokes) && Array.isArray(read) ? (found as StrandedMatchCopy["copy"]) : null;
  } catch {
    return null;
  }
}

/** Whether this page sends it (true), only shows it (false), or has nothing to say of it (null). */
function sentFromHere(reader: KeptReader, matchId: string, copy: StrandedMatchCopy["copy"], offered: OfferedMatches | null): boolean | null {
  const { by } = saidOnTheCopy(copy);
  const madeIn = cleanMadeIn(copy.madeIn);
  if (!by || madeIn === null) return null;
  // Tapped over a Final result and every hole taken off again: there is nothing on it, and sent it would blank that result.
  if (copy.over === true && copy.strokes.every((v) => (v ?? null) === null)) return null;
  const { eventId, playerId } = reader;
  const makers = by.playerId === playerId && by.eventId === eventId;
  if (reader.door === "me") {
    if (!makers) return null;
    if (madeHere(madeIn, { eventId })) return true;
    return madeHere(madeIn, { eventId, stageId: by.stageId }) ? false : null;
  }
  if (!madeHere(madeIn, { eventId, stageId: reader.stageId })) return null;
  const phones = offered !== null && !stillOffered(offered, matchId, copy.seen);
  return makers || phones ? true : null;
}

/** Whether the list holds this match with the pair the copy was made for: a match with a side to be decided has none, nor has its copy. */
function stillOffered(offered: OfferedMatches, matchId: string, seen: unknown): boolean {
  const pair = cleanSeen(seen);
  if (pair === "bad") return false;
  return offered.matches.some((m) => m.id === matchId && (pair ? m.seen[0] === pair[0] && m.seen[1] === pair[1] : !m.seen[0] || !m.seen[1]));
}

/* ── A STROKE COPY STILL TO BE SENT, FOR A PLAYER THE PAGE DRAWS NO CARD FOR (24 Dec 2026) ──────────────────────────────
 *
 * The scorer of a group keeps a card for each of them, and only a card on the screen sends its copy. A partner moved to another
 * group, withdrawn, or with the card approved since is on that screen no more: the holes sat on the phone, or went to the next
 * page's refusal, and nobody was told. This finds those copies, by the record made beside each (`madeByKey`). One made before
 * there was a record says nothing of whose it is: it is left alone, on the phone.
 */

/** What a page knows of the stroke cards it draws. */
export type RoundCardsOnThePage = {
  /** The round on the screen. Null where there is no card to draw at all: then every round of the event is asked about. */
  stageId: string | null;
  /** Every player whose card on this phone is that screen's to send, or not to be sent from this phone at all. */
  drawn: readonly string[];
};

export type StrandedStrokeCopy = {
  key: string;
  stageId: string;
  /** Whose card it is for. */
  playerId: string;
  /** Who made it, by which door, and whose card, in words. */
  kept: KeptAs;
  card: KeptHole[];
  /** What the club held when it was made; null where the phone does not say. */
  read: KeptHole[] | null;
  /** The order of its presses, where it was kept with the copy. */
  from: SaveFrom | undefined;
};

const parsed = (raw: string | null): unknown => {
  try {
    return JSON.parse(raw ?? "null") as unknown;
  } catch {
    return null;
  }
};

/** The order kept beside a stroke copy, if it was made for this very card. */
function orderBeside(raw: string | null, card: readonly KeptHole[]): SaveFrom | undefined {
  const { card: of, from } = (parsed(raw) ?? {}) as { card?: unknown; from?: unknown };
  const same = Array.isArray(of) && of.length === card.length && card.every((v, i) => sameAnswer(v, of[i] as KeptHole));
  return same ? (orderOnACopy(from, card.length) ?? undefined) : undefined;
}

export function strandedCardsFor(reader: KeptReader, page: RoundCardsOnThePage, store: KeptStore): StrandedStrokeCopy[] {
  return keysOf(PENDING, store)
    .sort()
    .flatMap((key) => {
      const [stageId, playerId, ...more] = key.slice(PENDING.length).split(":");
      if (!stageId || !playerId || more.length > 0) return [];
      if (page.stageId !== null && page.stageId !== stageId) return [];
      if (page.drawn.includes(playerId)) return [];
      const kept = readKept(parsed(store.getItem(madeByKey(stageId, playerId))));
      if (!kept || kept.kind !== "card" || kept.by.stageId !== stageId || !keptFor(reader, kept)) return [];
      const card = parsed(store.getItem(key));
      if (!Array.isArray(card)) return [];
      const held = parsed(store.getItem(clubHeldKey(stageId, playerId)));
      return [{ key, stageId, playerId, kept, card: card as KeptHole[], read: Array.isArray(held) ? (held as KeptHole[]) : null, from: orderBeside(store.getItem(pressOrderKey(stageId, playerId)), card as KeptHole[]) }];
    });
}

/**
 * HOLES THIS PHONE HOLDS FOR THE GROUP'S PARTNERS, NOT SENT (c2b-3). A partner's card is kept on the phone from the
 * first press until the club has it (`pendingKey`), and is sent only while the group's screen is open, so a scorer who
 * looks at Me after a reload may think the group is saved. `read` is the phone's store (passed in, so this is told what
 * is there and never reaches for it: the server has no store, and a read at render time would draw two screens).
 */
export function partnersHoldUnsent(
  stageId: string,
  partnerIds: readonly string[],
  read: (key: string) => string | null,
): boolean {
  return partnerIds.some((id) => {
    const raw = read(pendingKey(stageId, id));
    return raw !== null && raw !== "";
  });
}

/** What Me says while `partnersHoldUnsent`. */
export const GROUP_KEPT_ON_PHONE = "Scores for your group are kept on this phone and not sent. Open Group to send them.";
